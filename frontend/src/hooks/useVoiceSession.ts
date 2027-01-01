import { useCallback, useEffect, useRef, useState } from 'react'
import type { VocabSuggestion, VoiceMode } from '../types/learning'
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
import { createHandsFreeVad, isHandsFreeSupported, type HandsFreeVad, type PauseLength } from '../lib/vad'

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'failed'

/** ptt: hold Space / tap the mic. handsfree: a voice-activity model detects turns. */
export type InputMode = 'ptt' | 'handsfree'

/**
 * off       hands-free selected but not started yet (needs a click to unlock audio)
 * loading   downloading / starting the VAD model
 * listening waiting for the learner to speak
 * hearing   learner is speaking; the turn ends after a pause
 * waiting   kastu is thinking or talking, so the mic is paused (no self-echo)
 * muted     learner paused hands-free listening
 * error     model couldn't start in this browser
 */
export type HandsFreeStatus = 'off' | 'loading' | 'listening' | 'hearing' | 'waiting' | 'muted' | 'error'

const PREFS_KEY = 'kastu_voice_prefs'
interface VoicePrefs {
  mode: InputMode
  pause: PauseLength
  allowInterrupt: boolean
}
function loadPrefs(): VoicePrefs {
  const fallback: VoicePrefs = { mode: 'ptt', pause: 'medium', allowInterrupt: false }
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<VoicePrefs> | null
    if (!raw) return fallback
    return {
      mode: raw.mode === 'handsfree' ? 'handsfree' : 'ptt',
      pause: raw.pause === 'short' || raw.pause === 'long' ? raw.pause : 'medium',
      allowInterrupt: raw.allowInterrupt === true,
    }
  } catch {
    return fallback
  }
}

export interface Notice {
  tone: 'error' | 'info'
  text: string
  /** connection problems offer a retry button */
  retry?: boolean
}

export interface SessionSummary {
  durationSeconds: number
  turnCount: number
  /** the id sent in session_start; the practice `voice` step posts it back */
  sessionId: string
}

/** Server clock for time-bound sessions; `at` is when the client received it. */
export interface SessionTimer {
  elapsedSec: number
  limitSec: number
  at: number
}

export interface SessionEnding {
  reason: 'time_up' | 'free_limit' | string
}

/** Codes after which reconnecting would just fail again. */
const BLOCKING_ERROR_CODES = new Set(['PRO_REQUIRED', 'NOT_FOUND', 'BAD_REQUEST'])

/** lowercase, no punctuation, single spaces: used to match self-corrections */
export function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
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
  topicId?: string
  mode?: VoiceMode
  practiceId?: string
  scenarioId?: string
  attemptId?: string
}

export function useVoiceSession({ userId, topicId, mode: sessionMode = 'free', practiceId, scenarioId, attemptId }: UseVoiceSessionOptions) {
  const [serverState, setServerState] = useState<VoiceState>('IDLE')
  const [isRecording, setIsRecording] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [connection, setConnection] = useState<ConnectionStatus>('connecting')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [liveTranscript, setLiveTranscript] = useState('')
  const [allCorrections, setAllCorrections] = useState<GrammarCorrection[]>([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [summary, setSummary] = useState<SessionSummary | null>(null)
  const [isEnding, setIsEnding] = useState(false)
  const [agentAnalyser, setAgentAnalyser] = useState<AnalyserNode | null>(null)
  const [micAnalyser, setMicAnalyser] = useState<AnalyserNode | null>(null)
  const [connectEpoch, setConnectEpoch] = useState(0)
  const [sessionId] = useState(() => nextId('sess'))
  const [prefs, setPrefs] = useState<VoicePrefs>(loadPrefs)
  const [hfLoading, setHfLoading] = useState(false)
  const [hfError, setHfError] = useState(false)
  const [hfReady, setHfReady] = useState(false)
  const [hfMuted, setHfMuted] = useState(false)
  const [hfHearing, setHfHearing] = useState(false)
  const [timer, setTimer] = useState<SessionTimer | null>(null)
  const [ending, setEnding] = useState<SessionEnding | null>(null)
  const [vocabUsed, setVocabUsed] = useState<string[]>([])
  const [selfCorrectedCount, setSelfCorrectedCount] = useState(0)
  const [proRequired, setProRequired] = useState(false)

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
  const lastUserMsgIdRef = useRef<string | null>(null)
  const vadRef = useRef<HandsFreeVad | null>(null)
  const vadStartingRef = useRef(false)
  const hearingRef = useRef(false)
  /** speech that began while kastu was busy and barge-in is off: don't send it */
  const dropSegmentRef = useRef(false)
  /** latest prefs for VAD callbacks; kept in sync by updatePrefs */
  const prefsRef = useRef(prefs)
  /** the server is wrapping up (session_ending): no new learner turns */
  const serverEndingRef = useRef(false)
  /** a PRO_REQUIRED / NOT_FOUND style error: don't reconnect */
  const blockedRef = useRef(false)
  /** stops hands-free / recording (set once those callbacks exist) */
  const closeInputRef = useRef<(releaseStream: boolean) => void>(() => undefined)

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
          sessionId,
        },
    )
  }, [sessionId])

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
          if (!wantRecordingRef.current && !hearingRef.current) updateServerState(msg.state)
          break
        case 'transcript':
          if (msg.isPartial) {
            setLiveTranscript(msg.text)
          } else {
            setLiveTranscript('')
            const text = msg.text.trim()
            if (text) {
              userTurnsRef.current += 1
              const id = nextId('user')
              lastUserMsgIdRef.current = id
              setMessages((prev) => [
                ...prev,
                { id, sender: 'user', text, timestamp: nowLabel(), checking: true },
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
        case 'suggestion': {
          const corrections = Array.isArray(msg.corrections) ? msg.corrections : []
          const suggestions: VocabSuggestion[] = Array.isArray(msg.suggestions) ? msg.suggestions.slice(0, 2) : []
          const userId = lastUserMsgIdRef.current
          if (userId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === userId ? { ...m, corrections, suggestions, checking: false } : m)),
            )
          }
          if (corrections.length > 0) setAllCorrections((prev) => [...prev, ...corrections])
          break
        }
        case 'turn_metrics': {
          // grammar may have failed silently server-side; stop the "checking" shimmer
          const userId = lastUserMsgIdRef.current
          if (userId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === userId && m.checking ? { ...m, checking: false } : m)),
            )
          }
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
          // the server may end a time-bound session by itself: don't reconnect after it closes
          endingRef.current = true
          setIsEnding(true)
          closeInputRef.current(true)
          setSummary({
            durationSeconds: Math.max(0, Number(msg.durationSeconds) || 0),
            turnCount: Math.max(0, Number(msg.turnCount) || userTurnsRef.current),
            sessionId,
          })
          break
        case 'session_timer': {
          const limitSec = Number(msg.limitSec)
          if (Number.isFinite(limitSec) && limitSec > 0) {
            setTimer({ elapsedSec: Math.max(0, Number(msg.elapsedSec) || 0), limitSec, at: Date.now() })
          }
          break
        }
        case 'session_ending':
          serverEndingRef.current = true
          closeInputRef.current(false)
          setEnding({ reason: msg.reason || 'time_up' })
          break
        case 'vocab_used': {
          const word = String(msg.word ?? '').trim().toLowerCase()
          if (word) setVocabUsed((prev) => (prev.includes(word) ? prev : [...prev, word]))
          break
        }
        case 'self_corrected': {
          const original = normalizePhrase(String(msg.original ?? ''))
          const corrected = normalizePhrase(String(msg.corrected ?? ''))
          setSelfCorrectedCount((n) => n + 1)
          setMessages((prev) => {
            for (let i = prev.length - 1; i >= 0; i--) {
              const m = prev[i]
              if (m.sender !== 'user' || !m.corrections?.length) continue
              const idx = m.corrections.findIndex(
                (c) =>
                  !c.selfCorrected &&
                  normalizePhrase(c.corrected) === corrected &&
                  (!original || normalizePhrase(c.original) === original),
              )
              if (idx < 0) continue
              const next = [...prev]
              next[i] = { ...m, corrections: m.corrections.map((c, j) => (j === idx ? { ...c, selfCorrected: true } : c)) }
              return next
            }
            return prev
          })
          break
        }
        case 'error':
          {
            const userId = lastUserMsgIdRef.current
            if (userId) {
              setMessages((prev) =>
                prev.map((m) => (m.id === userId && m.checking ? { ...m, checking: false } : m)),
              )
            }
          }
          if (BLOCKING_ERROR_CODES.has(msg.code)) blockedRef.current = true
          if (msg.code === 'PRO_REQUIRED') setProRequired(true)
          else setNotice({ tone: 'error', text: friendlyErrorMessage(msg.code, msg.message) })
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
        const start: ClientMessage =
          sessionMode === 'free'
            ? { type: 'session_start', topic: topicId, sessionId }
            : { type: 'session_start', topic: topicId, sessionId, mode: sessionMode, practiceId, scenarioId, attemptId }
        ws.send(JSON.stringify(start))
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
        if (endingRef.current || serverEndingRef.current) {
          showLocalSummary()
          return
        }
        if (blockedRef.current) {
          setConnection('failed')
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
  }, [userId, topicId, sessionMode, practiceId, scenarioId, attemptId, sessionId, connectEpoch, updateServerState, showLocalSummary])

  // ---- microphone ----
  const releaseMicAnalyser = useCallback(() => {
    micDisposeRef.current?.()
    micDisposeRef.current = null
    setMicAnalyser(null)
  }, [])

  /** One mic stream for the whole session (push-to-talk and hands-free share it). */
  const acquireMicStream = useCallback(async (): Promise<MediaStream | null> => {
    const current = streamRef.current
    if (current && current.getAudioTracks().some((t) => t.readyState !== 'ended')) return current
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      streamRef.current = stream
      return stream
    } catch (err) {
      setNotice({ tone: 'error', text: micErrorMessage(err) })
      return null
    }
  }, [])

  /** reset per-turn state right before a new utterance is sent */
  const beginTurn = useCallback(() => {
    agentMsgIdRef.current = null
    pendingMetricsRef.current = null
    ignoreAudioRef.current = false
    audioEndedRef.current = false
  }, [])

  const isAgentBusy = useCallback(() => {
    const player = playerRef.current
    return (
      Boolean(player && !player.isDrained) ||
      serverStateRef.current === 'SPEAKING' ||
      serverStateRef.current === 'PROCESSING'
    )
  }, [])

  /** the learner talks over kastu: stop playback now and drop the rest of that reply */
  const bargeIn = useCallback(() => {
    playerRef.current?.stop()
    audioEndedRef.current = false
    ignoreAudioRef.current = true
    send({ type: 'interrupt' })
  }, [send])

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
    if (wantRecordingRef.current || endingRef.current || serverEndingRef.current) return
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
    if (isAgentBusy()) bargeIn()

    const stream = await acquireMicStream()
    if (!stream) {
      wantRecordingRef.current = false
      return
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
        beginTurn()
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
  }, [acquireMicStream, bargeIn, beginTurn, isAgentBusy, stopRecording, updateServerState])

  const toggleRecording = useCallback(() => {
    if (wantRecordingRef.current) stopRecording()
    else void startRecording()
  }, [startRecording, stopRecording])

  // ---- hands-free (voice-activity detection) ----
  const stopHandsFree = useCallback(() => {
    const vad = vadRef.current
    vadRef.current = null
    hearingRef.current = false
    dropSegmentRef.current = false
    setHfReady(false)
    setHfHearing(false)
    setHfLoading(false)
    releaseMicAnalyser()
    if (vad) void vad.destroy().catch(() => undefined)
  }, [releaseMicAnalyser])

  const startHandsFree = useCallback(async () => {
    if (vadRef.current || vadStartingRef.current || endingRef.current) return
    if (!isHandsFreeSupported()) {
      setHfError(true)
      setNotice({ tone: 'error', text: 'Hands-free mode isn’t supported in this browser. Push-to-talk still works.' })
      return
    }
    vadStartingRef.current = true
    setHfError(false)
    setHfLoading(true)
    setHfMuted(false)
    setNotice((n) => (n?.retry ? n : null))
    const player = playerRef.current
    const ctx = player?.ensureContext() ?? null // inside the click: unlocks audio in and out
    try {
      const stream = await acquireMicStream()
      if (!stream) throw new Error('no mic')
      const vad = await createHandsFreeVad({
        stream,
        audioContext: ctx,
        pause: prefsRef.current.pause,
        onSpeechStart: () => {
          if (endingRef.current) return
          if (isAgentBusy()) {
            if (!prefsRef.current.allowInterrupt) {
              dropSegmentRef.current = true
              return
            }
            bargeIn()
          }
          dropSegmentRef.current = false
          hearingRef.current = true
          setHfHearing(true)
          updateServerState('LISTENING')
        },
        onMisfire: () => {
          hearingRef.current = false
          setHfHearing(false)
          if (serverStateRef.current === 'LISTENING') updateServerState('IDLE')
        },
        onSpeechEnd: (wav, durationMs) => {
          const dropped = dropSegmentRef.current
          dropSegmentRef.current = false
          hearingRef.current = false
          setHfHearing(false)
          if (dropped || endingRef.current || serverEndingRef.current) return
          const sock = wsRef.current
          if (durationMs < MIN_UTTERANCE_MS || !sock || sock.readyState !== WebSocket.OPEN) {
            if (serverStateRef.current === 'LISTENING') updateServerState('IDLE')
            return
          }
          beginTurn()
          sock.send(wav)
          sock.send(JSON.stringify({ type: 'utterance_end' } satisfies ClientMessage))
          updateServerState('PROCESSING')
        },
      })
      if (endingRef.current || prefsRef.current.mode !== 'handsfree') {
        await vad.destroy()
        return
      }
      vadRef.current = vad
      const mic = player?.createMicAnalyser(stream) ?? null
      if (mic) {
        micDisposeRef.current = mic.dispose
        setMicAnalyser(mic.analyser)
      }
      setHfReady(true)
    } catch {
      setHfError(true)
      setNotice({
        tone: 'error',
        text: 'Hands-free listening couldn’t start here. Switch to push-to-talk, or try a recent Chrome or Edge.',
      })
    } finally {
      vadStartingRef.current = false
      setHfLoading(false)
    }
  }, [acquireMicStream, bargeIn, beginTurn, isAgentBusy, updateServerState])

  const updatePrefs = useCallback((patch: Partial<VoicePrefs>) => {
    const next = { ...prefsRef.current, ...patch }
    prefsRef.current = next
    setPrefs(next)
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next))
    } catch {
      /* private mode */
    }
  }, [])

  const setMode = useCallback(
    (mode: InputMode) => {
      if (mode === prefsRef.current.mode) return
      updatePrefs({ mode })
      if (mode === 'ptt') {
        stopHandsFree()
      } else {
        stopRecording(true)
        void startHandsFree()
      }
    },
    [startHandsFree, stopHandsFree, stopRecording, updatePrefs],
  )

  const setPauseLength = useCallback(
    (pause: PauseLength) => {
      updatePrefs({ pause })
      vadRef.current?.setPause(pause)
    },
    [updatePrefs],
  )

  const setAllowInterrupt = useCallback((allowInterrupt: boolean) => updatePrefs({ allowInterrupt }), [updatePrefs])

  /** mic button / Space in hands-free mode: start, or pause/resume listening */
  const toggleHandsFree = useCallback(() => {
    if (!vadRef.current) {
      void startHandsFree()
      return
    }
    setHfMuted((m) => !m)
  }, [startHandsFree])

  const stopMicStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  const endSession = useCallback(() => {
    if (endingRef.current) return
    endingRef.current = true
    setIsEnding(true)
    stopHandsFree()
    stopRecording(true)
    stopMicStream()
    playerRef.current?.stop()
    if (send({ type: 'session_end', sessionId })) {
      summaryTimerRef.current = setTimeout(showLocalSummary, SUMMARY_WAIT_MS)
    } else {
      showLocalSummary()
    }
  }, [send, sessionId, showLocalSummary, stopHandsFree, stopMicStream, stopRecording])

  // The server wraps up a time-bound session by itself: close the mic.
  useEffect(() => {
    closeInputRef.current = (releaseStream: boolean) => {
      stopHandsFree()
      stopRecording(true)
      if (releaseStream) stopMicStream()
    }
  }, [stopHandsFree, stopRecording, stopMicStream])

  const retryConnection = useCallback(() => {
    blockedRef.current = false
    setProRequired(false)
    setNotice(null)
    setConnection('connecting')
    setConnectEpoch((e) => e + 1)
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
      const vad = vadRef.current
      vadRef.current = null
      if (vad) void vad.destroy().catch(() => undefined)
      micDisposeRef.current?.()
      micDisposeRef.current = null
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      if (maxUtteranceTimerRef.current) clearTimeout(maxUtteranceTimerRef.current)
      if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current)
    }
  }, [])

  const displayState: VoiceState = isRecording || hfHearing
    ? 'LISTENING'
    : isPlaying
      ? 'SPEAKING'
      : serverState === 'LISTENING'
        ? 'IDLE'
        : serverState

  // Pause the VAD while kastu thinks/talks (it would otherwise hear itself through
  // the speakers). With barge-in allowed, keep listening but demand clearer speech.
  const agentBusyNow = displayState === 'PROCESSING' || displayState === 'SPEAKING'
  useEffect(() => {
    const vad = vadRef.current
    if (!vad || !hfReady) return
    if (hfMuted || (agentBusyNow && !prefs.allowInterrupt)) {
      if (!hearingRef.current) void vad.pause()
      return
    }
    vad.setStrict(agentBusyNow)
    void vad.start()
  }, [hfReady, hfMuted, agentBusyNow, prefs.allowInterrupt])

  const handsFreeStatus: HandsFreeStatus = hfLoading
    ? 'loading'
    : hfError && !hfReady
      ? 'error'
      : !hfReady
        ? 'off'
        : hfMuted
          ? 'muted'
          : hfHearing
            ? 'hearing'
            : agentBusyNow && !prefs.allowInterrupt
              ? 'waiting'
              : 'listening'

  return {
    displayState,
    mode: prefs.mode,
    pauseLength: prefs.pause,
    allowInterrupt: prefs.allowInterrupt,
    handsFreeStatus,
    setMode,
    setPauseLength,
    setAllowInterrupt,
    startHandsFree,
    toggleHandsFree,
    isRecording,
    connection,
    messages,
    liveTranscript,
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
    dismissNotice,
    sessionId,
    timer,
    ending,
    vocabUsed,
    selfCorrectedCount,
    proRequired,
  }
}
