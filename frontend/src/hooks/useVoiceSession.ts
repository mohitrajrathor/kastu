import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ChatMessage,
  ClientMessage,
  GrammarCorrection,
  ServerMessage,
  TurnMetrics,
  VoiceState,
} from '../types'
import { getToken } from '../lib/api'
import { buildWsUrl } from '../lib/config'
import { AudioPlayer, pickRecorderMimeType } from '../lib/audio'
import { friendlyErrorMessage, normalizeMetrics } from '../lib/messages'

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'failed'

export interface Notice {
  tone: 'error' | 'info'
  text: string
  /** connection problems offer a retry button */
  retry?: boolean
}

export interface QueuedCorrection extends GrammarCorrection {
  key: string
}

export interface SessionSummary {
  durationSeconds: number
  turnCount: number
}

const PING_INTERVAL_MS = 25_000
const MAX_RECONNECT_ATTEMPTS = 5
const SUMMARY_WAIT_MS = 2500
const MAX_UTTERANCE_MS = 55_000
const MIN_UTTERANCE_MS = 350
const RECORDER_TIMESLICE_MS = 250
/** Close codes that mean "your token is bad" — reconnecting won't help. */
const AUTH_CLOSE_CODES = new Set([1008, 4001, 4003, 4401, 4403])

let idCounter = 0
function nextId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${idCounter}-${Math.random().toString(36).slice(2, 8)}`
}

function nowLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'kastu needs microphone access to hear you. Allow it in your browser’s site settings, then try again.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone found. Plug one in (or pick one in your system settings) and try again.'
  }
  if (name === 'NotReadableError') {
    return 'Your microphone is busy in another app. Close it there and try again.'
  }
  return 'We couldn’t start your microphone. Please try again.'
}

function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const data: unknown = JSON.parse(raw)
    if (data && typeof data === 'object' && typeof (data as { type?: unknown }).type === 'string') {
      return data as ServerMessage
    }
  } catch {
    /* not JSON */
  }
  return null
}

interface UseVoiceSessionOptions {
  userId: string
  topicId: string
}

export function useVoiceSession({ userId, topicId }: UseVoiceSessionOptions) {
  const [serverState, setServerState] = useState<VoiceState>('IDLE')
  const [isRecording, setIsRecording] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [connection, setConnection] = useState<ConnectionStatus>('connecting')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [liveTranscript, setLiveTranscript] = useState('')
  const [grammarQueue, setGrammarQueue] = useState<QueuedCorrection[]>([])
  const [allCorrections, setAllCorrections] = useState<GrammarCorrection[]>([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [summary, setSummary] = useState<SessionSummary | null>(null)
  const [isEnding, setIsEnding] = useState(false)
  const [agentAnalyser, setAgentAnalyser] = useState<AnalyserNode | null>(null)
  const [micAnalyser, setMicAnalyser] = useState<AnalyserNode | null>(null)
  const [connectEpoch, setConnectEpoch] = useState(0)
  const [sessionId] = useState(() => nextId('sess'))

  const wsRef = useRef<WebSocket | null>(null)
  const playerRef = useRef<AudioPlayer | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const turnRef = useRef<{ discard: boolean; startedAt: number; bytes: number } | null>(null)
  const micDisposeRef = useRef<(() => void) | null>(null)
  const maxUtteranceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const summaryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wantRecordingRef = useRef(false)
  const serverStateRef = useRef<VoiceState>('IDLE')
  /** drop audio for a turn the learner talked over */
  const ignoreAudioRef = useRef(false)
  const audioEndedRef = useRef(false)
  const agentMsgIdRef = useRef<string | null>(null)
  const pendingMetricsRef = useRef<TurnMetrics | null>(null)
  const endingRef = useRef(false)
  const startedAtRef = useRef(0)
  const userTurnsRef = useRef(0)

  const updateServerState = useCallback((s: VoiceState) => {
    serverStateRef.current = s
    setServerState(s)
  }, [])

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg))
      return true
    }
    return false
  }, [])

  const showLocalSummary = useCallback(() => {
    if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current)
    summaryTimerRef.current = null
    const started = startedAtRef.current || Date.now()
    setSummary(
      (prev) =>
        prev ?? {
          durationSeconds: Math.round((Date.now() - started) / 1000),
          turnCount: userTurnsRef.current,
        },
    )
  }, [])

  // ---- audio player (one AudioContext for the whole session) ----
  useEffect(() => {
    startedAtRef.current = Date.now()
    const player = new AudioPlayer({
      onPlayingChange: (playing) => {
        setIsPlaying(playing)
        if (playing) setAgentAnalyser(player.analyser)
      },
      onDrain: () => {
        if (audioEndedRef.current) {
          audioEndedRef.current = false
          if (serverStateRef.current !== 'LISTENING') updateServerState('IDLE')
        }
      },
    })
    playerRef.current = player
    return () => {
      player.close()
      if (playerRef.current === player) playerRef.current = null
    }
  }, [updateServerState])

  // ---- WebSocket lifecycle ----
  useEffect(() => {
    const token = getToken()
    if (!token) {
      queueMicrotask(() => {
        setConnection('failed')
        setNotice({ tone: 'error', text: 'Your session has expired. Please sign in again.' })
      })
      return
    }

    let disposed = false
    let attempts = 0
    let socket: WebSocket | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let pingTimer: ReturnType<typeof setInterval> | null = null

    const handleText = (raw: string) => {
      const msg = parseServerMessage(raw)
      if (!msg) return
      const player = playerRef.current
      switch (msg.type) {
        case 'voice_state':
          // the client owns LISTENING (it knows when the mic is open)
          if (!wantRecordingRef.current) updateServerState(msg.state)
          break
        case 'transcript':
          if (msg.isPartial) {
            setLiveTranscript(msg.text)
          } else {
            setLiveTranscript('')
            const text = msg.text.trim()
            if (text) {
              userTurnsRef.current += 1
              setMessages((prev) => [
                ...prev,
                { id: nextId('user'), sender: 'user', text, timestamp: nowLabel() },
              ])
            }
          }
          break
        case 'agent_text': {
          const text = msg.text.trim()
          if (!text) break
          let id = agentMsgIdRef.current
          if (!id) {
            id = nextId('agent')
            agentMsgIdRef.current = id
          }
          const msgId = id
          const metrics = pendingMetricsRef.current ?? undefined
          pendingMetricsRef.current = null
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === msgId)
            if (idx < 0) {
              return [
                ...prev,
                {
                  id: msgId,
                  sender: 'agent',
                  text,
                  timestamp: nowLabel(),
                  streaming: !msg.isFinal,
                  metrics,
                },
              ]
            }
            const current = prev[idx]
            const next = [...prev]
            next[idx] = {
              ...current,
              text: msg.isFinal ? text : `${current.text} ${text}`.trim(),
              streaming: !msg.isFinal,
              metrics: current.metrics ?? metrics,
            }
            return next
          })
          break
        }
        case 'tts_fallback':
          if (!ignoreAudioRef.current && !endingRef.current) player?.speakFallback(msg.text)
          break
        case 'audio_end':
          if (ignoreAudioRef.current) break
          audioEndedRef.current = true
          if (!player || player.isDrained) {
            audioEndedRef.current = false
            if (!wantRecordingRef.current) updateServerState('IDLE')
          }
          break
        case 'suggestion':
          if (Array.isArray(msg.corrections) && msg.corrections.length > 0) {
            const queued = msg.corrections.map((c) => ({ ...c, key: nextId('tip') }))
            setGrammarQueue((prev) => [...prev, ...queued].slice(-3))
            setAllCorrections((prev) => [...prev, ...msg.corrections])
          }
          break
        case 'turn_metrics': {
          const metrics = normalizeMetrics(msg)
          const id = agentMsgIdRef.current
          if (id) {
            setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, metrics } : m)))
          } else {
            pendingMetricsRef.current = metrics
          }
          break
        }
        case 'session_summary':
          if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current)
          summaryTimerRef.current = null
          setSummary({
            durationSeconds: Math.max(0, Number(msg.durationSeconds) || 0),
            turnCount: Math.max(0, Number(msg.turnCount) || userTurnsRef.current),
          })
          break
        case 'error':
          setNotice({ tone: 'error', text: friendlyErrorMessage(msg.code, msg.message) })
          if (!wantRecordingRef.current && (player?.isDrained ?? true)) updateServerState('IDLE')
          break
        case 'pong':
          break
      }
    }

    const handleBinary = (data: ArrayBuffer) => {
      if (ignoreAudioRef.current || endingRef.current) return
      playerRef.current?.enqueueWav(data)
    }

    const scheduleReconnect = () => {
      if (disposed) return
      if (attempts >= MAX_RECONNECT_ATTEMPTS) {
        setConnection('failed')
        setNotice({
          tone: 'error',
          text: 'We lost the connection to kastu. Check your network and try again.',
          retry: true,
        })
        return
      }
      const delay = Math.min(10_000, 1000 * 2 ** attempts) + Math.floor(Math.random() * 400)
      attempts += 1
      setConnection('reconnecting')
      reconnectTimer = setTimeout(connect, delay)
    }

    function connect() {
      if (disposed) return
      let ws: WebSocket
      try {
        ws = new WebSocket(buildWsUrl(userId, token as string))
      } catch {
        scheduleReconnect()
        return
      }
      ws.binaryType = 'arraybuffer'
      socket = ws
      wsRef.current = ws

      ws.onopen = () => {
        attempts = 0
        setConnection('open')
        setNotice((n) => (n?.retry ? null : n))
        ws.send(JSON.stringify({ type: 'session_start', topic: topicId, sessionId } satisfies ClientMessage))
        if (pingTimer) clearInterval(pingTimer)
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage))
          }
        }, PING_INTERVAL_MS)
      }

      ws.onmessage = (event: MessageEvent<string | ArrayBuffer | Blob>) => {
        const { data } = event
        if (typeof data === 'string') handleText(data)
        else if (data instanceof ArrayBuffer) handleBinary(data)
        else if (data instanceof Blob) data.arrayBuffer().then(handleBinary, () => undefined)
      }

      ws.onerror = () => {
        /* onclose follows and handles reconnection */
      }

      ws.onclose = (event: CloseEvent) => {
        if (pingTimer) clearInterval(pingTimer)
        pingTimer = null
        if (wsRef.current === ws) wsRef.current = null
        if (disposed) return
        if (endingRef.current) {
          showLocalSummary()
          return
        }
        // an utterance in flight can't be delivered any more
        if (recorderRef.current && turnRef.current) {
          turnRef.current.discard = true
          if (recorderRef.current.state !== 'inactive') recorderRef.current.stop()
        }
        if (AUTH_CLOSE_CODES.has(event.code)) {
          setConnection('failed')
          setNotice({ tone: 'error', text: 'Your session has expired. Please sign in again.' })
          return
        }
        scheduleReconnect()
      }
    }

    const onOnline = () => {
      if (!socket || socket.readyState === WebSocket.CLOSED) {
        if (reconnectTimer) clearTimeout(reconnectTimer)
        attempts = 0
        connect()
      }
    }

    window.addEventListener('online', onOnline)
    connect()

    return () => {
      disposed = true
      window.removeEventListener('online', onOnline)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (pingTimer) clearInterval(pingTimer)
      if (socket) {
        socket.onopen = null
        socket.onmessage = null
        socket.onerror = null
        socket.onclose = null
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close(1000, 'client closed')
        }
      }
      if (wsRef.current === socket) wsRef.current = null
    }
  }, [userId, topicId, sessionId, connectEpoch, updateServerState, showLocalSummary])

  // ---- microphone ----
  const releaseMicAnalyser = useCallback(() => {
    micDisposeRef.current?.()
    micDisposeRef.current = null
    setMicAnalyser(null)
  }, [])

  const stopRecording = useCallback(
    (discard = false) => {
      wantRecordingRef.current = false
      if (maxUtteranceTimerRef.current) clearTimeout(maxUtteranceTimerRef.current)
      maxUtteranceTimerRef.current = null
      const recorder = recorderRef.current
      if (recorder) {
        if (discard && turnRef.current) turnRef.current.discard = true
        if (recorder.state !== 'inactive') recorder.stop()
      }
      releaseMicAnalyser()
      setIsRecording(false)
    },
    [releaseMicAnalyser],
  )

  const startRecording = useCallback(async () => {
    if (wantRecordingRef.current || endingRef.current) return
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setNotice({ tone: 'info', text: 'Still connecting to kastu — one moment…' })
      return
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setNotice({
        tone: 'error',
        text: 'This browser can’t record audio. Please try a recent Chrome, Edge, Firefox or Safari.',
      })
      return
    }
    wantRecordingRef.current = true
    setNotice((n) => (n?.retry ? n : null))

    const player = playerRef.current
    player?.ensureContext() // unlock audio output inside the user gesture

    // barge-in: the learner starts talking while kastu is replying
    const agentBusy =
      (player && !player.isDrained) ||
      serverStateRef.current === 'SPEAKING' ||
      serverStateRef.current === 'PROCESSING'
    if (agentBusy) {
      player?.stop()
      audioEndedRef.current = false
      ignoreAudioRef.current = true
      send({ type: 'interrupt' })
    }

    let stream = streamRef.current
    if (!stream || stream.getAudioTracks().every((t) => t.readyState === 'ended')) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
      } catch (err) {
        wantRecordingRef.current = false
        setNotice({ tone: 'error', text: micErrorMessage(err) })
        return
      }
      streamRef.current = stream
    }

    // released (e.g. Space let go) or session ended while the mic was starting
    if (!wantRecordingRef.current || endingRef.current) return

    const mimeType = pickRecorderMimeType()
    let recorder: MediaRecorder
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    } catch {
      wantRecordingRef.current = false
      setNotice({ tone: 'error', text: 'We couldn’t start recording in this browser.' })
      return
    }

    const turn = { discard: false, startedAt: Date.now(), bytes: 0 }
    turnRef.current = turn

    recorder.ondataavailable = (e: BlobEvent) => {
      if (turn.discard || !e.data || e.data.size === 0) return
      const sock = wsRef.current
      if (sock && sock.readyState === WebSocket.OPEN) {
        // Blob sends are queued in order, so utterance_end always follows the last chunk
        sock.send(e.data)
        turn.bytes += e.data.size
      }
    }

    recorder.onstop = () => {
      if (recorderRef.current === recorder) recorderRef.current = null
      if (turnRef.current === turn) turnRef.current = null
      const tooShort = Date.now() - turn.startedAt < MIN_UTTERANCE_MS
      if (!turn.discard && tooShort) {
        setNotice({ tone: 'info', text: 'Hold the mic (or the Space bar) while you speak, then let go.' })
      }
      const sock = wsRef.current
      if (!turn.discard && !tooShort && turn.bytes > 0 && sock && sock.readyState === WebSocket.OPEN) {
        // a new turn begins: reset per-turn state
        agentMsgIdRef.current = null
        pendingMetricsRef.current = null
        ignoreAudioRef.current = false
        audioEndedRef.current = false
        sock.send(JSON.stringify({ type: 'utterance_end' } satisfies ClientMessage))
        updateServerState('PROCESSING')
      } else {
        updateServerState('IDLE')
      }
    }

    try {
      recorder.start(RECORDER_TIMESLICE_MS)
    } catch {
      wantRecordingRef.current = false
      turnRef.current = null
      setNotice({ tone: 'error', text: 'We couldn’t start recording. Please try again.' })
      return
    }
    recorderRef.current = recorder

    const mic = player?.createMicAnalyser(stream) ?? null
    if (mic) {
      micDisposeRef.current = mic.dispose
      setMicAnalyser(mic.analyser)
    }
    setIsRecording(true)
    updateServerState('LISTENING')
    maxUtteranceTimerRef.current = setTimeout(() => stopRecording(), MAX_UTTERANCE_MS)
  }, [send, stopRecording, updateServerState])

  const toggleRecording = useCallback(() => {
    if (wantRecordingRef.current) stopRecording()
    else void startRecording()
  }, [startRecording, stopRecording])

  const stopMicStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  const endSession = useCallback(() => {
    if (endingRef.current) return
    endingRef.current = true
    setIsEnding(true)
    stopRecording(true)
    stopMicStream()
    playerRef.current?.stop()
    if (send({ type: 'session_end', sessionId })) {
      summaryTimerRef.current = setTimeout(showLocalSummary, SUMMARY_WAIT_MS)
    } else {
      showLocalSummary()
    }
  }, [send, sessionId, showLocalSummary, stopMicStream, stopRecording])

  const retryConnection = useCallback(() => {
    setNotice(null)
    setConnection('connecting')
    setConnectEpoch((e) => e + 1)
  }, [])

  const dismissCorrection = useCallback((key: string) => {
    setGrammarQueue((prev) => prev.filter((c) => c.key !== key))
  }, [])

  const dismissNotice = useCallback(() => setNotice(null), [])

  // ---- teardown: mic tracks, recorder, timers ----
  useEffect(() => {
    return () => {
      wantRecordingRef.current = false
      if (turnRef.current) turnRef.current.discard = true
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          /* ignore */
        }
      }
      recorderRef.current = null
      micDisposeRef.current?.()
      micDisposeRef.current = null
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      if (maxUtteranceTimerRef.current) clearTimeout(maxUtteranceTimerRef.current)
      if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current)
    }
  }, [])

  const displayState: VoiceState = isRecording
    ? 'LISTENING'
    : isPlaying
      ? 'SPEAKING'
      : serverState === 'LISTENING'
        ? 'IDLE'
        : serverState

  return {
    displayState,
    isRecording,
    connection,
    messages,
    liveTranscript,
    grammarQueue,
    allCorrections,
    notice,
    summary,
    isEnding,
    agentAnalyser,
    micAnalyser,
    startRecording,
    stopRecording,
    toggleRecording,
    endSession,
    retryConnection,
    dismissCorrection,
    dismissNotice,
  }
}
