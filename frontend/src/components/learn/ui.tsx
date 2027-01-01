/**
 * Small shared building blocks for the learning pages. They only compose the
 * existing Kasturi utilities (card, btn-primary, btn-secondary, eyebrow).
 */
import type { AnchorHTMLAttributes, ReactNode } from 'react'
import { Crown, RefreshCw } from 'lucide-react'
import type { ThrushPose } from '../ThrushIllustration'
import { handleLinkClick } from '../../lib/router'
import { LEVEL_LABELS } from '../../lib/learning'
import { cn } from '../../lib/utils'
import { Mascot } from '../Mascot'

export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e)
        handleLinkClick(e, href)
      }}
      {...rest}
    />
  )
}

export function Page({ children, className, wide = false }: { children: ReactNode; className?: string; wide?: boolean }) {
  return (
    <div className={cn('mx-auto w-full px-5 pt-6 pb-10 sm:px-8 sm:pt-10', wide ? 'max-w-6xl' : 'max-w-5xl', className)}>
      {children}
    </div>
  )
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  action,
  pose,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  pose?: ThrushPose
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-center gap-4">
        {pose && <Mascot pose={pose} className="h-16 w-16 shrink-0 sm:h-20 sm:w-20" />}
        <div className="min-w-0">
          {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-deep sm:text-4xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm leading-relaxed text-slate-soft">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
    </header>
  )
}

/** Five dots for the 1–5 difficulty scale, with an accessible label. */
export function DifficultyDots({ value, showLabel = false, className }: { value: number; showLabel?: boolean; className?: string }) {
  const v = Math.max(1, Math.min(5, Math.round(value || 1)))
  const label = LEVEL_LABELS[v]
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 text-xs font-bold text-slate', className)}
      role="img"
      aria-label={`Difficulty ${v} of 5, ${label}`}
      title={label}
    >
      <span className="flex items-center gap-0.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={cn('h-1.5 w-1.5 rounded-full', n <= v ? 'bg-ember' : 'bg-line')} />
        ))}
      </span>
      {showLabel && <span aria-hidden="true">{label}</span>}
    </span>
  )
}

export function ProBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-gold-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate',
        className,
      )}
    >
      <Crown className="h-3 w-3 text-ember-ink" aria-hidden="true" />
      Pro
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-3xl bg-sand/70', className)} aria-hidden="true" />
}

export function LoadingBlock({ label = 'Loading…', rows = 3, className }: { label?: string; rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-3', className)} role="status" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-24" />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  )
}

export function ErrorState({
  title = 'The forest is a little quiet',
  message,
  onRetry,
  className,
}: {
  title?: string
  message?: string
  onRetry?: () => void
  className?: string
}) {
  return (
    <div className={cn('card flex flex-col items-center px-6 py-10 text-center', className)} role="alert">
      <Mascot pose="thinking" className="mb-3 h-24 w-24" />
      <h2 className="font-display text-xl font-semibold text-slate-deep">{title}</h2>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-soft">
        {message || 'We couldn’t load this just now. Check your connection, then try again.'}
      </p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary mt-5 px-5 py-2.5 text-sm">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
      )}
    </div>
  )
}

export function EmptyState({
  title,
  body,
  action,
  pose = 'idle',
  className,
}: {
  title: string
  body?: ReactNode
  action?: ReactNode
  pose?: ThrushPose
  className?: string
}) {
  return (
    <div className={cn('card flex flex-col items-center px-6 py-10 text-center', className)}>
      <Mascot pose={pose} className="mb-3 h-24 w-24" />
      <h2 className="font-display text-xl font-semibold text-slate-deep">{title}</h2>
      {body && <div className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-soft">{body}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, className }: { label: string; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cn('card flex flex-col gap-1 p-4', className)}>
      <p className="text-xs font-bold text-slate-soft">{label}</p>
      <p className="font-display text-2xl font-semibold text-slate-deep">{value}</p>
      {sub && <p className="text-xs leading-snug text-slate-soft">{sub}</p>}
    </div>
  )
}

/** Circular progress (timers, scores). `value` / `max`, drawn clockwise from the top. */
export function Ring({
  value,
  max,
  size = 44,
  stroke = 4,
  tone = 'ember',
  label,
  children,
  className,
}: {
  value: number
  max: number
  size?: number
  stroke?: number
  tone?: 'ember' | 'moss' | 'gold' | 'error'
  label?: string
  children?: ReactNode
  className?: string
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const frac = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  const color = { ember: 'var(--color-ember)', moss: 'var(--color-moss)', gold: 'var(--color-gold)', error: 'var(--color-error)' }[tone]
  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 300ms linear' }}
        />
      </svg>
      {children && <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold text-slate-deep">{children}</span>}
    </span>
  )
}

/** A single-choice row of pill chips (filters, tabs). */
export function ChipGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-wrap gap-2', className)}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors',
              active ? 'border-slate-deep bg-slate-deep text-cream' : 'border-line bg-white/80 text-slate hover:border-ember hover:text-ember-ink',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** Four-option multiple choice with instant or deferred feedback. */
export function OptionList({
  name,
  options,
  selected,
  onSelect,
  correctIndex,
  disabled,
}: {
  name: string
  options: string[]
  selected: number | null
  onSelect: (i: number) => void
  /** when set, options are coloured right/wrong */
  correctIndex?: number | null
  disabled?: boolean
}) {
  const revealed = correctIndex !== undefined && correctIndex !== null
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2">
      {options.map((o, i) => {
        const isSel = selected === i
        const isRight = revealed && i === correctIndex
        const isWrong = revealed && isSel && i !== correctIndex
        return (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={isSel}
            disabled={disabled}
            onClick={() => onSelect(i)}
            className={cn(
              'flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left text-sm transition-colors disabled:cursor-default',
              isRight
                ? 'border-moss bg-moss-soft font-semibold text-moss'
                : isWrong
                  ? 'border-error/50 bg-error-soft text-error'
                  : isSel
                    ? 'border-ember bg-ember-soft text-slate-deep'
                    : 'border-line bg-white/80 text-slate-deep hover:border-ember/60',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold',
                isSel || isRight ? 'border-current' : 'border-line text-slate-soft',
              )}
            >
              {String.fromCharCode(65 + i)}
            </span>
            <span>{o}</span>
          </button>
        )
      })}
    </div>
  )
}
