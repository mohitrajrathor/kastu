/**
 * Hands-free turn detection.
 *
 * Silero VAD (a ~2 MB neural voice-activity model, run in the browser through
 * onnxruntime-web) scores every 32 ms audio frame for "is this speech?". A turn
 * starts once speech is confidently detected and ends after the learner has been
 * quiet for `pauseMs`. The model and WASM are self-hosted under /vad/ and only
 * downloaded the first time hands-free mode is switched on.
 */

export type PauseLength = 'short' | 'medium' | 'long'

/** How long a silence ends the learner's turn. Learners often pause mid-sentence
 *  to find a word, so the default is more patient than a typical voice agent. */
export const PAUSE_MS: Record<PauseLength, number> = { short: 600, medium: 1000, long: 1600 }

export interface HandsFreeCallbacks {
  /** speech confidently started (not a cough or click) */
  onSpeechStart: () => void
  /** turn finished; WAV (16 kHz mono 16-bit) ready to send */
  onSpeechEnd: (wav: ArrayBuffer, durationMs: number) => void
  /** speech started but was too short to be a turn */
  onMisfire: () => void
}

export interface HandsFreeOptions extends HandsFreeCallbacks {
  stream: MediaStream
  pause: PauseLength
  /** reuse the session's (already unlocked) AudioContext */
  audioContext?: AudioContext | null
}

export interface HandsFreeVad {
  start: () => Promise<void>
  pause: () => Promise<void>
  setPause: (p: PauseLength) => void
  /** require clearer speech, e.g. while kastu is talking and barge-in is allowed */
  setStrict: (strict: boolean) => void
  destroy: () => Promise<void>
}

const SAMPLE_RATE = 16_000
const NORMAL = { positiveSpeechThreshold: 0.6, negativeSpeechThreshold: 0.45, minSpeechMs: 300 }
const STRICT = { positiveSpeechThreshold: 0.85, negativeSpeechThreshold: 0.6, minSpeechMs: 450 }

export function isHandsFreeSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof WebAssembly !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  )
}

export async function createHandsFreeVad(opts: HandsFreeOptions): Promise<HandsFreeVad> {
  const { MicVAD } = await import('@ricky0123/vad-web')
  const vad = await MicVAD.new({
    model: 'v5',
    ...(opts.audioContext ? { audioContext: opts.audioContext } : {}),
    baseAssetPath: '/vad/',
    onnxWASMBasePath: '/vad/',
    // single-threaded WASM: no cross-origin isolation needed
    ortConfig: (ort) => {
      ort.env.wasm.numThreads = 1
    },
    // share the session's mic stream instead of opening a second one, and never
    // stop its tracks on pause (the session owns them)
    getStream: async () => opts.stream,
    pauseStream: async () => undefined,
    resumeStream: async (s) => s,
    startOnLoad: false,
    redemptionMs: PAUSE_MS[opts.pause],
    preSpeechPadMs: 300,
    submitUserSpeechOnPause: false,
    ...NORMAL,
    onSpeechRealStart: () => opts.onSpeechStart(),
    onVADMisfire: () => opts.onMisfire(),
    onSpeechEnd: (audio: Float32Array) => {
      opts.onSpeechEnd(encodeWav(audio, SAMPLE_RATE), Math.round((audio.length / SAMPLE_RATE) * 1000))
    },
  })
  return {
    start: () => vad.start(),
    pause: () => vad.pause(),
    setPause: (p) => vad.setOptions({ redemptionMs: PAUSE_MS[p] }),
    setStrict: (strict) => vad.setOptions(strict ? STRICT : NORMAL),
    destroy: () => vad.destroy(),
  }
}

/** Float32 PCM [-1, 1] → 16-bit mono WAV. Whisper accepts WAV directly. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeStr(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  let offset = 44
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return buffer
}
