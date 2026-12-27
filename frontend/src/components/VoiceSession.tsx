import { lazy, Suspense, useEffect, useEffectEvent, useRef, type UIEvent } from 'react'
import { AlertCircle, ArrowLeft, AudioLines, Hand, Info, Loader2, Mic, MicOff, RefreshCw, Timer, WifiOff, X } from 'lucide-react'
import type { ChatMessage, Topic, User, VoiceState } from '../types'
import {
  useVoiceSession,
  type ConnectionStatus,
  type HandsFreeStatus,
  type InputMode,
  type Notice,
} from '../hooks/useVoiceSession'
import type { PauseLength } from '../lib/vad'
import { formatMs, perceivedLatency } from '../lib/messages'
import { poseForVoiceState } from '../lib/mascot'
import { cn } from '../lib/utils'
import { AudioWaveform, type WaveMode } from './AudioWaveform'
import { Emoji } from './Emoji'
import { HighlightedText, InlineFeedback, LiveFeedbackPanel } from './LiveFeedback'
import { Mascot } from './Mascot'
import { MicButton } from './MicButton'
import { ThrushMark } from './ThrushMark'

const SessionSummaryModal = lazy(() => import('./SessionSummaryModal'))

interface VoiceSessionProps {
  user: User
  topic: Topic
  onEndSession: () => void
}

const STATE_COPY: Record<VoiceState, { label: string; announce: string }> = {
  IDLE: { label: 'Your turn: hold Space or tap the mic', announce: 'Ready. Your turn to speak.' },
  LISTENING: { label: 'Listening…', announce: 'Listening.' },
  PROCESSING: { label: 'kastu is thinking…', announce: 'kastu is thinking.' },
  SPEAKING: { label: 'kastu is speaking. Talk to interrupt', announce: 'kastu is speaking.' },
}

const CONNECTION_COPY: Partial<Record<ConnectionStatus, string>> = {
  connecting: 'Connecting to kastu…',
  reconnecting: 'Reconnecting…',
  failed: 'Not connected',
}

function waveModeFor(state: VoiceState): WaveMode {
  switch (state) {
    case 'LISTENING':
      return 'listening'
    case 'PROCESSING':
      return 'thinking'
    case 'SPEAKING':
      return 'speaking'
    default:
      return 'idle'
  }
}

/** Space-bar push-to-talk should not hijack typing or activating other controls. */
function isOtherInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[data-ptt]')) return false
  if (target.isContentEditable) return true
  return Boolean(target.closest('input, textarea, select, button, a[href], [role="button"], [role="dialog"]'))
}

function MetricsChip({ message }: { message: ChatMessage }) {
  if (!message.metrics) return null
  const m = message.metrics
  const detail = [
    `speech-to-text ${formatMs(m.sttMs)}`,
    `first words ${formatMs(m.llmFirstTokenMs)}`,
    `first audio ${formatMs(m.firstAudioMs)}`,
    `grammar ${formatMs(m.grammarMs)}`,
    `total ${formatMs(m.totalMs)}`,
  ].join(' · ')
  return (
    <span
      title={detail}
      className="inline-flex items-center gap-1 rounded-full bg-sand px-2 py-0.5 text-[11px] font-semibold text-slate-soft"
    >
      <Timer className="h-3 w-3" aria-hidden="true" />
      replied in {formatMs(perceivedLatency(m))}
    </span>
  )
}

function NoticeBanner({ notice, onDismiss, onRetry }: { notice: Notice; onDismiss: () => void; onRetry: () => void }) {
  const isError = notice.tone === 'error'
  const Icon = notice.retry ? WifiOff : isError ? AlertCircle : Info
  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={cn(
        'mb-4 flex items-start gap-3 rounded-2xl border p-3.5 text-sm animate-fade-up',
        isError ? 'border-error/25 bg-error-soft text-error' : 'border-dusk/30 bg-white/80 text-slate',
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="flex-1 leading-relaxed">{notice.text}</p>
      {notice.retry && (
        <button type="button" onClick={onRetry} className="btn-secondary shrink-0 px-3 py-1 text-xs">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        className="-m-1 shrink-0 rounded-full p-1 opacity-70 transition-opacity hover:opacity-100"
        aria-label="Dismiss message"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}

const HF_COPY: Record<HandsFreeStatus, { label: string; hint: string }> = {
  off: { label: 'Hands-free is ready', hint: 'Tap to start listening' },
  loading: { label: 'Loading the voice detector…', hint: 'First time only, about 6 MB' },
  listening: { label: 'Listening. Just start talking', hint: 'Pause when you’re done and kastu replies' },
  hearing: { label: 'Hearing you…', hint: 'Take your time; kastu waits for a pause' },
  waiting: { label: 'kastu’s turn', hint: 'The mic reopens when kastu finishes' },
  muted: { label: 'Listening paused', hint: 'Tap or press Space to resume' },
  error: { label: 'Hands-free unavailable', hint: 'Use push-to-talk instead' },
}

const PAUSE_OPTIONS: { value: PauseLength; label: string; title: string }[] = [
  { value: 'short', label: 'Short', title: 'Reply after 0.6 s of silence' },
  { value: 'medium', label: 'Medium', title: 'Reply after 1 s of silence' },
  { value: 'long', label: 'Long', title: 'Reply after 1.6 s of silence, good if you pause to think' },
]

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'md',
}: {
  label: string
  value: T
  options: { value: T; label: string; title?: string; icon?: typeof Mic }[]
  onChange: (v: T) => void
  size?: 'sm' | 'md'
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-full rounded-full border border-line bg-cream p-1">
      {options.map((o) => {
        const active = o.value === value
        const Icon = o.icon
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-bold transition-colors',
              size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-2 py-1.5 text-xs',
              active ? 'bg-slate-deep text-cream shadow-soft' : 'text-slate hover:text-slate-deep',
            )}
          >
            {Icon && <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function HandsFreeButton({ status, disabled, onClick }: { status: HandsFreeStatus; disabled: boolean; onClick: () => void }) {
  const active = status === 'listening' || status === 'hearing'
  const Icon =
    status === 'loading' ? Loader2 : status === 'muted' ? MicOff : status === 'error' ? AlertCircle : status === 'off' ? Mic : AudioLines
  const label =
    status === 'off' || status === 'error'
      ? 'Start hands-free listening'
      : status === 'muted'
        ? 'Resume listening'
        : 'Pause listening'
  return (
    <div className="relative inline-flex items-center justify-center">
      {active && (
        <>
          <span
            aria-hidden="true"
            className={cn('motion-decor absolute inset-0 rounded-full animate-ripple', status === 'hearing' ? 'bg-ember/45' : 'bg-moss/30')}
          />
          {status === 'hearing' && (
            <span aria-hidden="true" className="motion-decor absolute inset-0 rounded-full bg-ember/30 animate-ripple" style={{ animationDelay: '0.6s' }} />
          )}
        </>
      )}
      <button
        type="button"
        data-ptt=""
        onClick={onClick}
        disabled={disabled || status === 'loading'}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'relative z-10 flex h-20 w-20 items-center justify-center rounded-full text-white transition-all duration-200 focus-visible:outline-offset-4',
          status === 'hearing' && 'bg-ember-deep shadow-glow',
          status === 'listening' && 'bg-moss shadow-[0_0_0_6px_rgb(47_93_80/0.18)]',
          status === 'waiting' && 'bg-slate-soft',
          (status === 'muted' || status === 'error') && 'bg-slate-deep',
          (status === 'off' || status === 'loading') && 'bg-ember-deep shadow-glow hover:-translate-y-0.5',
          disabled && 'cursor-not-allowed opacity-50 shadow-none',
        )}
      >
        <Icon className={cn('h-8 w-8', status === 'loading' && 'animate-spin')} strokeWidth={2.2} aria-hidden="true" />
      </button>
    </div>
  )
}

export function VoiceSession({ user, topic, onEndSession }: VoiceSessionProps) {
  const session = useVoiceSession({ userId: user.userId, topicId: topic.id })
  const {
    displayState,
    mode,
    pauseLength,
    allowInterrupt,
    handsFreeStatus,
    setMode,
    setPauseLength,
    setAllowInterrupt,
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
  } = session

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  const spaceHeldRef = useRef(false)
  const handsFree = mode === 'handsfree'

  // ---- auto-scroll (unless the learner scrolled up to read) ----
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight
  }, [messages, liveTranscript, displayState])

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }

  // ---- Space: hold-to-talk in push-to-talk mode, pause/resume in hands-free ----
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.code !== 'Space' || summary || isEnding) return
    if (isOtherInteractiveTarget(e.target)) return
    e.preventDefault()
    if (e.repeat || spaceHeldRef.current) return
    spaceHeldRef.current = true
    stickToBottomRef.current = true
    if (handsFree) toggleHandsFree()
    else void startRecording()
  })
  const onKeyUp = useEffectEvent((e: KeyboardEvent) => {
    if (e.code !== 'Space' || !spaceHeldRef.current) return
    e.preventDefault()
    spaceHeldRef.current = false
    if (!handsFree) stopRecording()
  })
  const onBlur = useEffectEvent(() => {
    if (spaceHeldRef.current) {
      spaceHeldRef.current = false
      if (!handsFree) stopRecording()
    }
  })
  useEffect(() => {
    const down = (e: KeyboardEvent) => onKeyDown(e)
    const up = (e: KeyboardEvent) => onKeyUp(e)
    const blur = () => onBlur()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const isConnected = connection === 'open'
  const connectionLabel = CONNECTION_COPY[connection]
  const stateCopy = STATE_COPY[displayState]
  const hfCopy = HF_COPY[handsFreeStatus]
  const stateLabel = handsFree
    ? displayState === 'PROCESSING'
      ? stateCopy.label
      : displayState === 'SPEAKING'
        ? allowInterrupt
          ? stateCopy.label
          : 'kastu is speaking'
        : hfCopy.label
    : stateCopy.label
  const statusLabel = !isConnected && connectionLabel ? connectionLabel : stateLabel
  const announcement = !isConnected && connectionLabel ? connectionLabel : handsFree ? hfCopy.label : stateCopy.announce
  const waveAnalyser = displayState === 'LISTENING' ? micAnalyser : displayState === 'SPEAKING' ? agentAnalyser : null
  const lastMessage = messages[messages.length - 1]
  const showThinking =
    displayState === 'PROCESSING' && !liveTranscript && !(lastMessage?.sender === 'agent' && lastMessage.streaming)

  return (
    <div className="mx-auto flex w-full max-w-[90rem] flex-1 flex-col px-3 py-3 sm:px-5 lg:h-[calc(100dvh-3.6rem)] lg:overflow-hidden">
      {/* Top bar */}
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={endSession}
            className="rounded-full p-2 text-slate transition-colors hover:bg-sand"
            aria-label="Back to topics"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-semibold leading-tight text-slate-deep">{topic.title}</h1>
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-soft">
              <span>{topic.difficulty} practice</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-2 w-2 rounded-full',
                    connection === 'open' && 'bg-moss',
                    (connection === 'connecting' || connection === 'reconnecting') && 'animate-pulse bg-gold',
                    connection === 'failed' && 'bg-error',
                  )}
                />
                {connection === 'open' ? 'Connected' : connectionLabel}
              </span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={endSession}
          disabled={isEnding}
          className="btn-secondary shrink-0 px-4 py-2 text-sm hover:border-error hover:text-error"
        >
          End Session
        </button>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {notice && <NoticeBanner notice={notice} onDismiss={dismissNotice} onRetry={retryConnection} />}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[18.5rem_minmax(0,1fr)_minmax(20rem,25rem)]">
        {/* Stage: mascot, waveform, controls */}
        <section aria-label="Voice controls" className="card relative flex min-h-0 flex-col items-center overflow-y-auto px-4 pt-4 pb-4 text-center">
          <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-56 opacity-80" aria-hidden="true" />

          <div className="relative w-full">
            <Segmented<InputMode>
              label="How you take turns"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'handsfree', label: 'Hands-free', icon: AudioLines, title: 'kastu detects when you start and stop talking' },
                { value: 'ptt', label: 'Push-to-talk', icon: Hand, title: 'Hold Space or the mic while you speak' },
              ]}
            />
          </div>

          <div className="relative mt-3 flex items-center gap-4 lg:flex-col lg:gap-0">
            <div className="relative">
              <div
                aria-hidden="true"
                className={cn(
                  'absolute inset-[6%] rounded-full bg-[radial-gradient(circle,rgb(233_180_76/0.5)_0%,transparent_68%)] transition-opacity duration-500',
                  displayState === 'SPEAKING' ? 'opacity-100' : 'opacity-50',
                )}
              />
              <Mascot
                pose={poseForVoiceState(displayState)}
                preloadAll
                alt={`kastu mascot, ${stateCopy.announce.replace(/\.$/, '').toLowerCase()}`}
                className="relative h-24 w-24 lg:h-32 lg:w-32"
              />
            </div>
            <p
              className={cn(
                'relative rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors lg:mt-2',
                displayState === 'LISTENING' && 'border-ember/40 bg-white text-ember-ink',
                displayState === 'SPEAKING' && 'border-ember/30 bg-ember-soft text-ember-ink',
                displayState === 'PROCESSING' && 'border-line bg-white text-slate',
                displayState === 'IDLE' && 'border-line bg-white/80 text-slate-soft',
              )}
            >
              {statusLabel}
            </p>
          </div>

          <AudioWaveform mode={waveModeFor(displayState)} analyser={waveAnalyser} className="relative my-2" />

          {handsFree ? (
            <HandsFreeButton status={handsFreeStatus} disabled={!isConnected || isEnding} onClick={toggleHandsFree} />
          ) : (
            <MicButton isRecording={isRecording} disabled={!isConnected || isEnding} onClick={toggleRecording} />
          )}
          <p className="mt-3 text-xs text-slate-soft">
            {handsFree ? (
              hfCopy.hint
            ) : isRecording ? (
              <>Release <kbd className="rounded border border-line bg-cream px-1 font-sans">Space</kbd> or tap to send</>
            ) : (
              <>
                <span className="sm:hidden">Tap the mic, speak, then tap again to send</span>
                <span className="hidden sm:inline">
                  Hold <kbd className="rounded border border-line bg-cream px-1 font-sans">Space</kbd> or tap the mic to speak
                </span>
              </>
            )}
          </p>

          {handsFree && (
            <div className="relative mt-4 w-full space-y-3 border-t border-line pt-3 text-left">
              <div>
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate">Reply after a pause of</p>
                <Segmented<PauseLength> label="Pause before kastu replies" value={pauseLength} onChange={setPauseLength} options={PAUSE_OPTIONS} size="sm" />
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate">
                <input
                  type="checkbox"
                  checked={allowInterrupt}
                  onChange={(e) => setAllowInterrupt(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-ember-deep"
                />
                <span>
                  <span className="font-bold">Let me interrupt kastu</span>
                  <span className="block text-slate-soft">Best with headphones, so kastu doesn’t hear itself.</span>
                </span>
              </label>
            </div>
          )}
        </section>

        {/* Live feedback: the point of the app, always in view */}
        <LiveFeedbackPanel messages={messages} className="max-h-[45dvh] lg:order-last lg:max-h-none" />

        {/* Conversation */}
        <section aria-label="Conversation" className="card flex min-h-[360px] flex-col overflow-hidden lg:min-h-0">
          <h2 className="border-b border-line px-5 py-3 text-xs font-bold uppercase tracking-wider text-slate">Conversation</h2>
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="max-h-[60dvh] flex-1 space-y-4 overflow-y-auto scroll-smooth px-4 py-5 sm:px-5 lg:max-h-none"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
          >
            {messages.length === 0 && !liveTranscript && !showThinking && (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                <Emoji name="mic" icon={ThrushMarkIcon} className="mb-3 h-12 w-12" />
                <p className="font-display text-lg font-semibold text-slate-deep">Say hello to begin</p>
                <p className="mt-1 max-w-xs text-sm text-slate-soft">
                  Try “Hi kastu, can we talk about {topic.title.split(' ')[0].toLowerCase()}?”
                </p>
              </div>
            )}

            {messages.map((m) =>
              m.sender === 'user' ? (
                <div key={m.id} className="flex flex-col items-end animate-fade-up">
                  <div className="max-w-[85%] rounded-3xl rounded-br-md bg-slate px-4 py-3 text-sm leading-relaxed text-cream shadow-soft">
                    <span className="sr-only">You: </span>
                    <HighlightedText text={m.text} corrections={m.corrections} tone="dark" />
                  </div>
                  <InlineFeedback message={m} />
                  <span className="mt-1 px-1 text-[11px] text-slate-soft">{m.timestamp}</span>
                </div>
              ) : (
                <div key={m.id} className="flex items-end gap-2 animate-fade-up">
                  <span className="mb-6 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-ember-soft">
                    <ThrushMark className="h-6 w-6" />
                  </span>
                  <div className="flex min-w-0 max-w-[85%] flex-col items-start">
                    <div className="rounded-3xl rounded-bl-md border border-line bg-white px-4 py-3 text-sm leading-relaxed text-slate-deep shadow-soft">
                      <span className="sr-only">kastu: </span>
                      {m.text}
                      {m.streaming && <TypingDots className="ml-1.5 inline-flex" />}
                    </div>
                    <span className="mt-1 flex flex-wrap items-center gap-2 px-1 text-[11px] text-slate-soft">
                      {m.timestamp}
                      <MetricsChip message={m} />
                    </span>
                  </div>
                </div>
              ),
            )}

            {liveTranscript && (
              <div className="flex flex-col items-end">
                <div className="max-w-[85%] rounded-3xl rounded-br-md border-2 border-dashed border-dusk/50 bg-white px-4 py-3 text-sm italic text-slate">
                  {liveTranscript}…
                </div>
                <span className="mt-1 px-1 text-[11px] font-semibold text-slate-soft">Transcribing…</span>
              </div>
            )}

            {showThinking && (
              <div className="flex items-end gap-2" aria-label="kastu is thinking">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-ember-soft">
                  <ThrushMark className="h-6 w-6" />
                </span>
                <div className="rounded-3xl rounded-bl-md border border-line bg-white px-4 py-3.5">
                  <TypingDots />
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {summary && (
        <Suspense fallback={null}>
          <SessionSummaryModal
            isOpen
            durationSeconds={summary.durationSeconds}
            turnCount={summary.turnCount}
            corrections={allCorrections}
            onClose={onEndSession}
          />
        </Suspense>
      )}
    </div>
  )
}

function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cn('items-center gap-1', className ?? 'inline-flex')} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 rounded-full bg-dusk animate-dot" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
    </span>
  )
}

/** lucide-compatible wrapper so the thrush mark can be an Emoji fallback. */
function ThrushMarkIcon({ className }: { className?: string }) {
  return <ThrushMark className={className} />
}

export default VoiceSession
