import { vi } from 'vitest'

type Handler<E> = ((ev: E) => void) | null

/** Minimal controllable WebSocket double. */
export class MockWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: MockWebSocket[] = []

  url: string
  readyState = MockWebSocket.CONNECTING
  binaryType: BinaryType = 'blob'
  onopen: Handler<Event> = null
  onmessage: Handler<MessageEvent> = null
  onerror: Handler<Event> = null
  onclose: Handler<CloseEvent> = null
  send = vi.fn<(data: unknown) => void>()
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED
  })

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  static latest(): MockWebSocket {
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1]
    if (!ws) throw new Error('no WebSocket created')
    return ws
  }

  open() {
    this.readyState = MockWebSocket.OPEN
    this.onopen?.(new Event('open'))
  }

  receive(payload: object | ArrayBuffer) {
    const data = payload instanceof ArrayBuffer ? payload : JSON.stringify(payload)
    this.onmessage?.(new MessageEvent('message', { data }))
  }

  serverClose(code = 1006) {
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.(new CloseEvent('close', { code }))
  }

  /** JSON messages the client sent, parsed. */
  jsonSent(): Array<{ type: string } & Record<string, unknown>> {
    return this.send.mock.calls
      .map(([d]) => d)
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as { type: string } & Record<string, unknown>)
  }
}

export class MockMediaRecorder {
  static isTypeSupported = vi.fn((t: string) => t === 'audio/webm;codecs=opus')
  static instances: MockMediaRecorder[] = []

  state: 'inactive' | 'recording' = 'inactive'
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  stream: MediaStream

  constructor(stream: MediaStream, options?: { mimeType?: string }) {
    this.stream = stream
    this.mimeType = options?.mimeType ?? ''
    MockMediaRecorder.instances.push(this)
  }

  start = vi.fn((_timeslice?: number) => {
    void _timeslice
    this.state = 'recording'
    this.ondataavailable?.({ data: new Blob(['chunk-1']) })
  })

  stop = vi.fn(() => {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['chunk-final']) })
    this.onstop?.()
  })
}

export function mockMicrophone() {
  const track = { stop: vi.fn(), readyState: 'live' }
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream
  const getUserMedia = vi.fn(async () => stream)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })
  return { track, stream, getUserMedia }
}

export class MockUtterance {
  text: string
  voice: unknown = null
  lang = ''
  rate = 1
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(text: string) {
    this.text = text
  }
}

export function mockSpeechSynthesis() {
  const synth = {
    speak: vi.fn<(u: MockUtterance) => void>(),
    cancel: vi.fn(),
    getVoices: vi.fn(() => [
      { lang: 'en-US', name: 'US English' },
      { lang: 'en-IN', name: 'Indian English' },
    ]),
  }
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth })
  vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance)
  return synth
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
