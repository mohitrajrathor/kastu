import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type UIEvent } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  Check,
  Crown,
  Hand,
  Hourglass,
  Info,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Settings2,
  Timer,
  WifiOff,
  X,
} from 'lucide-react'
import type { ChatMessage, Topic, User, VoiceState } from '../types'
import type { VoiceMode } from '../types/learning'
import {
  useVoiceSession,
  type ConnectionStatus,
  type HandsFreeStatus,
  type InputMode,
  type Notice,
  type SessionEnding,
  type SessionTimer,
} from '../hooks/useVoiceSession'
import { handleLinkClick } from '../lib/router'
import type { PauseLength } from '../lib/vad'
import { useMediaQuery } from '../hooks/useMediaQuery'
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

/** What a finished session hands back to the page that opened it. */
export interface VoiceSessionResult {
  /** the id sent in session_start (the practice `voice` step's voiceSessionId) */
  sessionId: string
  durationSeconds: number
  turnCount: number
  vocabUsed: string[]
  selfCorrected: number
}

interface VoiceSessionProps {
  user: User
  /** free-talk topic; optional in the other modes */
  topic?: Topic
  /** defaults to `free`, which is exactly the original behaviour */
  mode?: VoiceMode
  practiceId?: string
  scenarioId?: string
  attemptId?: string
  title?: string
  subtitle?: string
  /** practice mode: the article's words, shown in a "Today's words" strip */
  targetWords?: string[]
  /** called when the learner closes the summary, before `onEndSession` */
  onComplete?: (result: VoiceSessionResult) => void
  onEndSession?: () => void
  /** label of the summary's close button */
  closeLabel?: string
}

const MODE_SUBTITLE: Record<VoiceMode, string> = {
  free: 'Free talk',
  practice: 'Article discussion',
  scenario: 'Scenario',
  assessment: 'Speaking check',
}

function clock(totalSec: number): string {
  const s = Math.max(0, Math.ceil(totalSec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Countdown from the server's session_timer, ticking locally between updates. */
function TimerPill({ timer, frozen }: { timer: SessionTimer; frozen: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (frozen) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [frozen])
  const elapsed = timer.elapsedSec + Math.max(0, (now - timer.at) / 1000)
  const left = Math.max(0, timer.limitSec - elapsed)
  const frac = timer.limitSec > 0 ? left / timer.limitSec : 0
  const tone = left <= 15 ? 'var(--color-error)' : left <= 60 ? 'var(--color-gold)' : 'var(--color-ember)'
  const r = 9
  const c = 2 * Math.PI * r
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-white/85 py-1 pl-1 pr-2.5 text-xs font-bold tabular-nums text-slate-deep"
      role="timer"
      aria-label={`${clock(left)} left of ${clock(timer.limitSec)}`}
    >
      <svg width="22" height="22" viewBox="0 0 22 22" className="-rotate-90" aria-hidden="true">
        <circle cx="11" cy="11" r={r} fill="none" stroke="var(--color-line)" strokeWidth="3" />
        <circle
          cx="11"
          cy="11"
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
        />
      </svg>
      <span aria-hidden="true">{clock(left)}</span>
    </span>
  )
}

function EndingBanner({ ending }: { ending: SessionEnding }) {
  const free = ending.reason === 'free_limit'
  return (
    <div
      role="status"
      className="mb-3 flex items-center gap-3 rounded-2xl border border-gold/50 bg-gold-soft p-3 text-sm text-slate-deep animate-fade-up"
    >
      <Hourglass className="h-4 w-4 shrink-0 text-ember-ink" aria-hidden="true" />
      <p className="flex-1 leading-relaxed">
        {free ? 'That’s your free voice time for today. kastu is wrapping up.' : 'That’s our time. kastu is wrapping up the session.'}
      </p>
      {free && (
        <a href="/pro" onClick={(e) => handleLinkClick(e, '/pro')} className="btn-secondary shrink-0 px-3 py-1 text-xs">
          <Crown className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
          See Pro
        </a>
      )}
    </div>
  )
}

function UpgradeCard({ onBack }: { onBack: () => void }) {
  return (
    <div role="alert" className="card mb-3 flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gold-soft text-ember-ink">
        <Crown className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-display text-lg font-semibold text-slate-deep">You’ve used today’s free voice time</p>
        <p className="text-sm leading-relaxed text-slate-soft">
          The voice tutor is part of kastu Pro. Your free minutes come back tomorrow.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={onBack} className="btn-secondary px-4 py-2 text-sm">
          Go back
        </button>
        <a href="/pro" onClick={(e) => handleLinkClick(e, '/pro')} className="btn-primary px-4 py-2 text-sm">
          See Pro plans
        </a>
      </div>
    </div>
  )
}

function WordsStrip({ words, used }: { words: string[]; used: string[] }) {
  const usedSet = new Set(used.map((w) => w.toLowerCase()))
  const count = words.filter((w) => usedSet.has(w.toLowerCase())).length
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2 sm:px-5" aria-label="Today's words">
      <p className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate">
        Today’s words <span className="text-moss">{count}/{words.length}</span>
      </p>
      <ul className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {words.map((w) => {
          const on = usedSet.has(w.toLowerCase())
          return (
            <li
              key={w}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold transition-colors',
                on ? 'border-moss bg-moss text-white' : 'border-line bg-cream text-slate',
              )}
              aria-label={on ? `${w}, used` : `${w}, not used yet`}
            >
              {on && <Check className="h-3 w-3" aria-hidden="true" />}
              {w}
            </li>
          )
        })}
      </ul>
    </div>
  )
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
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0 max-[399px]:hidden" aria-hidden="true" />}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function HandsFreeButton({
  status,
  disabled,
  onClick,
  compact = false,
}: {
  status: HandsFreeStatus
  disabled: boolean
  onClick: () => void
  compact?: boolean
}) {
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
          'relative z-10 flex items-center justify-center rounded-full text-white transition-all duration-200 focus-visible:outline-offset-4',
          compact ? 'h-14 w-14' : 'h-20 w-20',
          status === 'hearing' && 'bg-ember-deep shadow-glow',
          status === 'listening' && 'bg-moss shadow-[0_0_0_6px_rgb(47_93_80/0.18)]',
          status === 'waiting' && 'bg-slate-soft',
          (status === 'muted' || status === 'error') && 'bg-slate-deep',
          (status === 'off' || status === 'loading') && 'bg-ember-deep shadow-glow hover:-translate-y-0.5',
          disabled && 'cursor-not-allowed opacity-50 shadow-none',
        )}
      >
        <Icon className={cn(compact ? 'h-6 w-6' : 'h-8 w-8', status === 'loading' && 'animate-spin')} strokeWidth={2.2} aria-hidden="true" />
      </button>
    </div>
  )
}

export function VoiceSession({
  user,
  topic,
  mode: sessionMode = 'free',
  practiceId,
  scenarioId,
  attemptId,
  title,
  subtitle,
  targetWords,
  onComplete,
  onEndSession,
  closeLabel,
}: VoiceSessionProps) {
  const session = useVoiceSession({ userId: user.userId, topicId: topic?.id, mode: sessionMode, practiceId, scenarioId, attemptId })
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
    sessionId,
    timer,
    ending,
    vocabUsed,
    selfCorrectedCount,
    proRequired,
  } = session
  const isFree = sessionMode === 'free'
  const tutorFirst = !isFree
  // self-correction first: practice and scenario modes hide the fix for the newest sentence
  const selfCorrectFirst = sessionMode === 'practice' || sessionMode === 'scenario'
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set())
  const reveal = (id: string) => setRevealed((prev) => new Set(prev).add(id))
  const heading = title ?? topic?.title ?? 'kastu'
  const subheading = subtitle ?? (topic ? `${topic.difficulty} practice` : MODE_SUBTITLE[sessionMode])

  const finish = () => {
    if (summary) {
      onComplete?.({
        sessionId: summary.sessionId || sessionId,
        durationSeconds: summary.durationSeconds,
        turnCount: summary.turnCount,
        vocabUsed,
        selfCorrected: selfCorrectedCount,
      })
    }
    onEndSession?.()
  }

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  const spaceHeldRef = useRef(false)
  const handsFree = mode === 'handsfree'
  const wide = useMediaQuery('(min-width: 1280px)')

  // ---- auto-scroll (unless the learner scrolled up to read) ----
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight
  }, [messages, liveTranscript, displayState])

  // Stay pinned to the newest message when the log or its content changes size
  // (window resize, phone rotation, panels reflowing, a tip expanding the bubble).
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const pin = () => {
      if (stickToBottomRef.current) el.scrollTop = el.scrollHeight
    }
    const ro = new ResizeObserver(pin)
    ro.observe(el)
    for (const child of Array.from(el.children)) ro.observe(child)
    const mo = new MutationObserver(() => {
      for (const child of Array.from(el.children)) ro.observe(child)
      pin()
    })
    mo.observe(el, { childList: true })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [])

  // Only a real user scroll (wheel / touch / keys) may unpin the log. Layout reflows
  // also fire scroll events, and must not be mistaken for "the learner scrolled up".
  const userScrollUntilRef = useRef(0)
  const markUserScroll = () => {
    userScrollUntilRef.current = Date.now() + 800
  }
  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    if (Date.now() > userScrollUntilRef.current) return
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

  const modeSwitch = (
    <Segmented<InputMode>
      label="How you take turns"
      value={mode}
      onChange={setMode}
      options={[
        { value: 'handsfree', label: 'Hands-free', icon: AudioLines, title: 'kastu detects when you start and stop talking' },
        { value: 'ptt', label: 'Push-to-talk', icon: Hand, title: 'Hold Space or the mic while you speak' },
      ]}
    />
  )

  const handsFreeSettings = (
    <div className="space-y-3 text-left">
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
  )

  const talkButton = (compact: boolean) =>
    handsFree ? (
      <HandsFreeButton status={handsFreeStatus} disabled={!isConnected || isEnding} onClick={toggleHandsFree} compact={compact} />
    ) : (
      <MicButton isRecording={isRecording} disabled={!isConnected || isEnding} onClick={toggleRecording} compact={compact} />
    )

  const hint = handsFree ? (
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
  )

  const statusPill = (
    <p
      className={cn(
        'relative truncate rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors',
        displayState === 'LISTENING' && 'border-ember/40 bg-white text-ember-ink',
        displayState === 'SPEAKING' && 'border-ember/30 bg-ember-soft text-ember-ink',
        displayState === 'PROCESSING' && 'border-line bg-white text-slate',
        displayState === 'IDLE' && 'border-line bg-white/80 text-slate-soft',
      )}
    >
      {statusLabel}
    </p>
  )

  const mascot = (size: string) => (
    <div className="relative shrink-0">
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
        className={cn('relative', size)}
      />
    </div>
  )

  // index of the learner's latest sentence: everything before it is "earlier"
  let currentFrom = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].sender === 'user') {
      currentFrom = i
      break
    }
  }
  const latestUser = messages[currentFrom]?.sender === 'user' ? messages[currentFrom] : null
  const hiddenId = selfCorrectFirst && latestUser && !revealed.has(latestUser.id) ? latestUser.id : null

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[90rem] flex-1 flex-col px-3 pt-2 pb-3 sm:px-5 sm:pt-3">
      {/* Top bar */}
      <div className="mb-2 flex shrink-0 items-center justify-between gap-3 sm:mb-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={proRequired ? finish : endSession}
            className="rounded-full p-2 text-slate transition-colors hover:bg-sand"
            aria-label={isFree ? 'Back to topics' : 'Leave the session'}
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate font-display text-lg font-semibold leading-tight text-slate-deep sm:text-xl">{heading}</h1>
            <p className="flex items-center gap-2 truncate text-xs font-semibold text-slate-soft">
              <span className="truncate">{subheading}</span>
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
        <div className="flex shrink-0 items-center gap-2">
          {timer && <TimerPill timer={timer} frozen={Boolean(ending || summary)} />}
          <button
            type="button"
            onClick={endSession}
            disabled={isEnding || proRequired}
            className="btn-secondary shrink-0 px-3.5 py-1.5 text-sm hover:border-error hover:text-error sm:px-4 sm:py-2"
          >
            End Session
          </button>
        </div>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {proRequired && (
        <div className="shrink-0">
          <UpgradeCard onBack={finish} />
        </div>
      )}
      {ending && !summary && (
        <div className="shrink-0">
          <EndingBanner ending={ending} />
        </div>
      )}
      {notice && (
        <div className="shrink-0">
          <NoticeBanner notice={notice} onDismiss={dismissNotice} onRetry={retryConnection} />
        </div>
      )}

      {/*
        Fixed-height app grid. Every row is minmax(0, …) so content can never push the
        layout taller than the screen; panels scroll inside themselves instead.
          phone   : feedback (compact) / conversation / control bar
          tablet  : conversation | feedback, control bar below   (768–1279px)
          desktop : controls | conversation | feedback   (>= 1280px; narrower squeezes the chat)
      */}
      <div
        className={cn(
          'grid min-h-0 flex-1 gap-3',
          'grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto]',
          'md:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] md:grid-rows-[minmax(0,1fr)_auto] md:gap-4',
          'xl:grid-cols-[18.5rem_minmax(0,1fr)_minmax(20rem,25rem)] xl:grid-rows-[minmax(0,1fr)]',
        )}
      >
        {/* Controls */}
        {wide ? (
          <section
            aria-label="Voice controls"
            className="card relative col-start-1 row-start-1 flex min-h-0 flex-col items-center overflow-y-auto px-4 pt-4 pb-4 text-center"
          >
            <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-56 opacity-80" aria-hidden="true" />
            <div className="relative w-full">{modeSwitch}</div>
            <div className="relative mt-3 flex flex-col items-center">
              {mascot('h-28 w-28 xl:h-32 xl:w-32')}
              <div className="mt-2 max-w-full">{statusPill}</div>
            </div>
            <AudioWaveform mode={waveModeFor(displayState)} analyser={waveAnalyser} className="relative my-2" />
            {talkButton(false)}
            <p className="mt-3 text-xs text-slate-soft">{hint}</p>
            {handsFree && <div className="relative mt-4 w-full border-t border-line pt-3">{handsFreeSettings}</div>}
          </section>
        ) : (
          <section
            aria-label="Voice controls"
            className="card relative row-start-3 flex shrink-0 items-center gap-3 px-3 py-2.5 md:col-span-2 md:row-start-2"
          >
            <div className="max-[419px]:hidden">{mascot('h-11 w-11')}</div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="min-w-0">{statusPill}</div>
              <div className="max-w-[17rem]">{modeSwitch}</div>
            </div>
            {handsFree && (
              <details className="group relative">
                <summary
                  className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full border border-line bg-white text-slate hover:text-slate-deep [&::-webkit-details-marker]:hidden"
                  aria-label="Hands-free settings"
                >
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                </summary>
                <div className="absolute right-0 bottom-12 z-30 w-64 rounded-2xl border border-line bg-white p-3 shadow-lift">
                  {handsFreeSettings}
                </div>
              </details>
            )}
            {talkButton(true)}
          </section>
        )}

        {/* Live feedback: the point of the app, always in view */}
        <LiveFeedbackPanel
          messages={messages}
          hideFixFor={hiddenId}
          onReveal={reveal}
          selfCorrected={selfCorrectedCount}
          className="row-start-1 max-h-[30dvh] md:col-start-2 md:row-start-1 md:max-h-none xl:col-start-3"
        />

        {/* Conversation */}
        <section
          aria-label="Conversation"
          className="card row-start-2 flex min-h-0 flex-col overflow-hidden md:col-start-1 md:row-start-1 xl:col-start-2"
        >
          <h2 className="hidden shrink-0 border-b border-line px-5 py-3 text-xs font-bold uppercase tracking-wider text-slate md:block">
            Conversation
          </h2>
          {sessionMode === 'practice' && targetWords && targetWords.length > 0 && <WordsStrip words={targetWords} used={vocabUsed} />}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            onWheel={markUserScroll}
            onTouchMove={markUserScroll}
            onKeyDown={markUserScroll}
            onPointerDown={markUserScroll}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto scroll-smooth px-3 py-4 sm:px-5"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
          >
            {messages.length === 0 && !liveTranscript && !showThinking && (
              <div className="flex h-full min-h-[8rem] flex-col items-center justify-center text-center">
                <Emoji name="mic" icon={ThrushMarkIcon} className="mb-3 h-12 w-12" />
                {tutorFirst ? (
                  <>
                    <p className="font-display text-lg font-semibold text-slate-deep">kastu will start</p>
                    <p className="mt-1 max-w-xs text-sm text-slate-soft">Listen to the first question, then answer when it’s your turn.</p>
                  </>
                ) : (
                  <>
                    <p className="font-display text-lg font-semibold text-slate-deep">Say hello to begin</p>
                    <p className="mt-1 max-w-xs text-sm text-slate-soft">
                      Try “Hi kastu, can we talk about {(topic?.title ?? 'your day').split(' & ')[0].toLowerCase()}?”
                    </p>
                  </>
                )}
              </div>
            )}

            {messages.map((m, i) => {
              const earlier = i < currentFrom
              const divider = i === currentFrom && currentFrom > 0 && (
                <div key={`${m.id}-divider`} className="flex items-center gap-3 pt-1 text-[10px] font-bold uppercase tracking-widest text-ember-ink" aria-hidden="true">
                  <span className="h-px flex-1 bg-ember/25" />
                  Now
                  <span className="h-px flex-1 bg-ember/25" />
                </div>
              )
              const fade = earlier ? 'opacity-45 saturate-50 transition-opacity duration-500 hover:opacity-90' : 'transition-opacity duration-500'
              return m.sender === 'user' ? (
                <div key={m.id} className={cn('space-y-4', fade)} data-earlier={earlier || undefined}>
                  {divider}
                  <div className="flex flex-col items-end animate-fade-up">
                    <div
                      className={cn(
                        'max-w-[85%] rounded-3xl rounded-br-md bg-slate px-4 py-3 leading-relaxed text-cream shadow-soft',
                        earlier ? 'text-[13px]' : 'text-sm ring-2 ring-ember/30 ring-offset-2 ring-offset-white',
                      )}
                    >
                      <span className="sr-only">You: </span>
                      <HighlightedText text={m.text} corrections={m.corrections} tone="dark" />
                    </div>
                    <InlineFeedback message={m} hideFix={m.id === hiddenId} onReveal={() => reveal(m.id)} />
                    <span className="mt-1 px-1 text-[11px] text-slate-soft">{m.timestamp}</span>
                  </div>
                </div>
              ) : (
                <div key={m.id} className={fade} data-earlier={earlier || undefined}>
                <div className="flex items-end gap-2 animate-fade-up">
                  <span className="mb-6 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-ember-soft">
                    <ThrushMark className="h-6 w-6" />
                  </span>
                  <div className="flex min-w-0 max-w-[85%] flex-col items-start">
                    <div
                      className={cn(
                        'rounded-3xl rounded-bl-md border bg-white px-4 py-3 leading-relaxed text-slate-deep shadow-soft',
                        earlier ? 'border-line text-[13px]' : 'border-ember/30 text-sm',
                      )}
                    >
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
                </div>
              )
            })}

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
            onClose={finish}
            closeLabel={closeLabel}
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
