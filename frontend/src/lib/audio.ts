/**
 * Audio helpers for the voice session:
 * - pickRecorderMimeType: choose a MediaRecorder format Groq Whisper accepts
 * - AudioPlayer: one AudioContext, gapless queue of per-sentence WAV buffers,
 *   speechSynthesis fallback kept in order, AnalyserNode for the visualizer.
 */

type AudioContextCtor = typeof AudioContext

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

const RECORDER_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
]

/** Returns a supported mime type, or undefined to let the browser choose. */
export function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined
  }
  return RECORDER_MIME_CANDIDATES.find((t) => {
    try {
      return MediaRecorder.isTypeSupported(t)
    } catch {
      return false
    }
  })
}

let cachedVoice: SpeechSynthesisVoice | null | undefined

/** Prefer an Indian-English voice, then any English voice. */
export function pickSpeechVoice(): SpeechSynthesisVoice | null {
  if (cachedVoice) return cachedVoice
  if (typeof window === 'undefined' || !window.speechSynthesis) return null
  const voices = window.speechSynthesis.getVoices?.() ?? []
  if (voices.length === 0) return null
  const norm = (l: string) => l.toLowerCase().replace('_', '-')
  cachedVoice =
    voices.find((v) => norm(v.lang) === 'en-in') ??
    voices.find((v) => norm(v.lang).startsWith('en-gb')) ??
    voices.find((v) => norm(v.lang).startsWith('en')) ??
    null
  return cachedVoice
}

export interface AudioPlayerOptions {
  /** Called whenever audible output starts or stops (WAV or speech fallback). */
  onPlayingChange?: (playing: boolean) => void
  /** Called when playback finishes and nothing else is queued. */
  onDrain?: () => void
}

export class AudioPlayer {
  private ctx: AudioContext | null = null
  private analyserNode: AnalyserNode | null = null
  private sources = new Set<AudioBufferSourceNode>()
  private nextStartTime = 0
  private chain: Promise<void> = Promise.resolve()
  private pendingTasks = 0
  private speaking = false
  private generation = 0
  private playing = false
  private closed = false
  private onPlayingChange?: (playing: boolean) => void
  private onDrain?: () => void

  constructor(options: AudioPlayerOptions = {}) {
    this.onPlayingChange = options.onPlayingChange
    this.onDrain = options.onDrain
  }

  /** Lazily create (and resume) the shared AudioContext. Call from a user gesture when possible. */
  ensureContext(): AudioContext | null {
    if (this.closed) return null
    if (!this.ctx) {
      const Ctor = getAudioContextCtor()
      if (!Ctor) return null
      try {
        this.ctx = new Ctor()
        this.analyserNode = this.ctx.createAnalyser()
        this.analyserNode.fftSize = 256
        this.analyserNode.smoothingTimeConstant = 0.82
        this.analyserNode.connect(this.ctx.destination)
      } catch {
        this.ctx = null
        return null
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined)
    }
    return this.ctx
  }

  /** Analyser carrying agent output (null until audio is available). */
  get analyser(): AnalyserNode | null {
    return this.analyserNode
  }

  /** Analyser for a microphone stream, on the same AudioContext (not routed to speakers). */
  createMicAnalyser(stream: MediaStream): { analyser: AnalyserNode; dispose: () => void } | null {
    const ctx = this.ensureContext()
    if (!ctx) return null
    try {
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.75
      source.connect(analyser)
      return {
        analyser,
        dispose: () => {
          try {
            source.disconnect()
          } catch {
            /* already disconnected */
          }
        },
      }
    } catch {
      return null
    }
  }

  get isPlaying(): boolean {
    return this.playing
  }

  /** Queue one complete WAV file (one sentence). Plays gaplessly after the previous one. */
  enqueueWav(data: ArrayBuffer): void {
    const gen = this.generation
    this.runInOrder(async () => {
      const ctx = this.ensureContext()
      if (!ctx || gen !== this.generation) return
      let buffer: AudioBuffer
      try {
        buffer = await ctx.decodeAudioData(data.slice(0))
      } catch {
        return // undecodable chunk: skip it rather than stall the queue
      }
      if (gen !== this.generation || this.closed) return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(this.analyserNode ?? ctx.destination)
      const startAt = Math.max(this.nextStartTime, ctx.currentTime + 0.03)
      this.nextStartTime = startAt + buffer.duration
      this.sources.add(source)
      source.onended = () => {
        this.sources.delete(source)
        this.updatePlaying()
      }
      source.start(startAt)
      this.updatePlaying()
    })
  }

  /** Speak text with the browser's speech synthesis, in order with queued audio. */
  speakFallback(text: string): void {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || !text.trim()) return
    const gen = this.generation
    this.runInOrder(async () => {
      // wait for already-scheduled WAV audio to finish first
      if (this.ctx) {
        const remaining = this.nextStartTime - this.ctx.currentTime
        if (remaining > 0) await new Promise((r) => setTimeout(r, remaining * 1000))
      }
      if (gen !== this.generation || this.closed) return
      await new Promise<void>((resolve) => {
        const utterance = new SpeechSynthesisUtterance(text)
        const voice = pickSpeechVoice()
        if (voice) utterance.voice = voice
        utterance.lang = voice?.lang ?? 'en-IN'
        utterance.rate = 1
        // some browsers never fire onend; don't stall the queue forever
        const timer = setTimeout(done, Math.max(4000, text.length * 110))
        function done() {
          clearTimeout(timer)
          resolve()
        }
        utterance.onend = done
        utterance.onerror = done
        this.speaking = true
        this.updatePlaying()
        synth.speak(utterance)
      })
      this.speaking = false
      if (this.ctx) this.nextStartTime = this.ctx.currentTime
      this.updatePlaying()
    })
  }

  /** Stop everything immediately (barge-in / end of session). */
  stop(): void {
    this.generation += 1
    for (const s of this.sources) {
      s.onended = null
      try {
        s.stop()
      } catch {
        /* not started */
      }
      try {
        s.disconnect()
      } catch {
        /* ignore */
      }
    }
    this.sources.clear()
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
    this.speaking = false
    this.nextStartTime = this.ctx ? this.ctx.currentTime : 0
    this.updatePlaying()
  }

  close(): void {
    this.stop()
    this.closed = true
    const ctx = this.ctx
    this.ctx = null
    this.analyserNode = null
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => undefined)
  }

  private runInOrder(task: () => Promise<void>): void {
    this.pendingTasks += 1
    this.chain = this.chain
      .then(task)
      .catch(() => undefined)
      .finally(() => {
        this.pendingTasks -= 1
        this.updatePlaying()
      })
  }

  private updatePlaying(): void {
    const playing = this.sources.size > 0 || this.speaking
    if (playing !== this.playing) {
      this.playing = playing
      this.onPlayingChange?.(playing)
    }
    if (this.isDrained) this.onDrain?.()
  }

  /** True when nothing is playing and nothing is waiting to be decoded/spoken. */
  get isDrained(): boolean {
    return !this.playing && this.pendingTasks === 0
  }
}
