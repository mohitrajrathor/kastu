/*
 * Hand-rolled SVG/HTML charts for the admin dashboard (no chart library).
 *
 * Follows the dataviz method: thin marks (<=24px columns, 4px rounded data-end,
 * square at the baseline, 2px lines, r>=4 end dots with a 2px surface ring),
 * hairline recessive grid, legend for >=2 series, text in text tokens only,
 * hover/focus tooltips that never gate (each chart has a table view nearby).
 *
 * Series colours (validated with dataviz/scripts/validate_palette.js on the
 * card surface #fdfaf5, light mode): slot 1 ember #d9692b, slot 2 dusk-deep
 * #4f6fb0 — all checks PASS.
 */
import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { formatDay, niceTicks } from './format'
import { SERIES, meterLevel, type MeterLevel } from './theme'

const SURFACE = '#fdfaf5'
const GRID = 'var(--color-line)'
const INK_2 = 'var(--color-slate-soft)'

/** Container width via ResizeObserver (falls back to a sane default in jsdom). */
function useWidth<T extends HTMLElement>(fallback = 560) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.clientWidth > 0) setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w && w > 0) setWidth(Math.round(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

export interface TrendSeries {
  key: string
  label: string
  color: string
  values: number[]
}

interface TrendChartProps {
  /** accessible title, e.g. "Turns per day" */
  title: string
  dates: string[]
  series: TrendSeries[]
  kind: 'column' | 'line'
  format: (n: number) => string
  /** integer-only axis ticks (counts) */
  integer?: boolean
  height?: number
  emptyLabel?: string
}

/** Column path with a 4px rounded top, square at the baseline. */
function columnPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

export function TrendChart({
  title,
  dates,
  series,
  kind,
  format,
  integer = false,
  height = 168,
  emptyLabel = 'Nothing recorded in this range yet',
}: TrendChartProps) {
  const [wrapRef, width] = useWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const descId = useId()
  const n = dates.length
  const max = Math.max(0, ...series.flatMap((s) => s.values))
  const isEmpty = max === 0
  let ticks = niceTicks(max, 3)
  if (integer && max > 0 && max < 3) ticks = Array.from({ length: Math.ceil(max) + 1 }, (_, i) => i)
  const top = ticks[ticks.length - 1] || 1

  const tickLabelW = Math.max(18, ...ticks.map((t) => format(t).length * 6.4)) + 8
  const m = { top: 10, right: kind === 'line' ? 10 : 4, bottom: 24, left: tickLabelW }
  const innerW = Math.max(40, width - m.left - m.right)
  const innerH = height - m.top - m.bottom
  const band = n > 0 ? innerW / n : innerW
  const xCenter = (i: number) => m.left + band * i + band / 2
  const y = (v: number) => m.top + innerH - (v / top) * innerH
  const barW = Math.max(2, Math.min(24, band * 0.62, band - 2))

  // Label the most recent day and step back so labels never collide.
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(innerW / 58))))
  const labelled = (i: number) => (n - 1 - i) % every === 0

  const pick = useCallback(
    (clientX: number, rect: DOMRect) => {
      if (n === 0) return
      const x = clientX - rect.left - m.left
      setActive(Math.min(n - 1, Math.max(0, Math.floor(x / band))))
    },
    [band, m.left, n],
  )

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => pick(e.clientX, e.currentTarget.getBoundingClientRect())
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (n === 0) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const d = e.key === 'ArrowRight' ? 1 : -1
      setActive((a) => (a == null ? (d > 0 ? 0 : n - 1) : Math.min(n - 1, Math.max(0, a + d))))
    } else if (e.key === 'Home') setActive(0)
    else if (e.key === 'End') setActive(n - 1)
    else if (e.key === 'Escape') setActive(null)
  }

  const linePath = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${xCenter(i)},${y(v)}`).join('')

  const tooltipLeft = active == null ? 0 : xCenter(active)
  const flip = tooltipLeft > width * 0.6

  const summary = series
    .map((s) => `${s.label}: total ${format(s.values.reduce((a, b) => a + b, 0))}, peak ${format(Math.max(0, ...s.values))}`)
    .join('; ')

  return (
    <div ref={wrapRef} className="relative w-full min-w-0">
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-slate-soft" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={kind === 'line' ? 'h-0.5 w-3.5 rounded-full' : 'h-2.5 w-2.5 rounded-[3px]'}
                style={{ background: s.color }}
              />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <svg
        width="100%"
        height={height}
        role="img"
        aria-label={title}
        aria-describedby={descId}
        tabIndex={0}
        className="block touch-pan-y overflow-visible focus-visible:outline-offset-2"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        <desc id={descId}>{isEmpty ? `${title}: ${emptyLabel}` : `${title}. ${summary}. Use arrow keys to read each day.`}</desc>
        {/* grid + y ticks */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={width - m.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} shapeRendering="crispEdges" />
            <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK_2} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {format(t)}
            </text>
          </g>
        ))}
        {/* x labels */}
        {dates.map((d, i) =>
          labelled(i) ? (
            <text key={d} x={xCenter(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={INK_2}>
              {formatDay(d)}
            </text>
          ) : null,
        )}

        {kind === 'column' &&
          series.slice(0, 1).map((s) =>
            s.values.map((v, i) => {
              if (v <= 0) return null
              const h = Math.max(1, y(0) - y(v))
              return (
                <path
                  key={`${s.key}-${dates[i]}`}
                  d={columnPath(xCenter(i) - barW / 2, y(0) - h, barW, h)}
                  fill={s.color}
                  opacity={active == null || active === i ? 1 : 0.45}
                  style={{ transition: 'opacity 120ms' }}
                />
              )
            }),
          )}

        {kind === 'line' && !isEmpty && (
          <>
            {active != null && (
              <line x1={xCenter(active)} x2={xCenter(active)} y1={m.top} y2={y(0)} stroke={INK_2} strokeWidth={1} opacity={0.5} />
            )}
            {series.length === 1 && n > 1 && (
              <path
                d={`${linePath(series[0].values)}L${xCenter(n - 1)},${y(0)}L${xCenter(0)},${y(0)}Z`}
                fill={series[0].color}
                opacity={0.1}
              />
            )}
            {series.map((s) => (
              <path key={s.key} d={linePath(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {series.map((s) => {
              const i = active ?? n - 1
              if (i < 0 || n === 0) return null
              return <circle key={s.key} cx={xCenter(i)} cy={y(s.values[i] ?? 0)} r={4} fill={s.color} stroke={SURFACE} strokeWidth={2} />
            })}
          </>
        )}
        {/* full-height hit area so the pointer only has to find the day */}
        <rect x={m.left} y={m.top} width={innerW} height={innerH} fill="transparent" />
      </svg>

      {isEmpty && (
        <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-xs font-semibold text-slate-soft">
          <span className="rounded-full bg-cream/90 px-3 py-1">{emptyLabel}</span>
        </p>
      )}

      {active != null && dates[active] && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 min-w-32 rounded-xl border border-line bg-white px-3 py-2 text-xs shadow-soft"
          style={{
            top: series.length > 1 ? 28 : 0,
            left: flip ? undefined : tooltipLeft + 12,
            right: flip ? width - tooltipLeft + 12 : undefined,
          }}
        >
          <p className="font-semibold text-slate-soft">{formatDay(dates[active])}</p>
          {series.map((s) => (
            <p key={s.key} className="mt-1 flex items-center gap-2">
              <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ background: s.color }} />
              <span className="font-bold tabular-nums text-slate-deep">{format(s.values[active] ?? 0)}</span>
              {series.length > 1 && <span className="text-slate-soft">{s.label}</span>}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

export interface BarRow {
  key: string
  label: ReactNode
  value: number
  /** extra detail for hover/assistive tech */
  detail?: string
}

/** Ranked horizontal bars, one hue, value at the tip column. */
export function BarList({
  rows,
  format,
  color = SERIES.ember,
  label,
  emptyLabel,
}: {
  rows: BarRow[]
  format: (n: number) => string
  color?: string
  label: string
  emptyLabel: string
}) {
  const max = Math.max(0, ...rows.map((r) => r.value))
  if (rows.length === 0 || max === 0) {
    return <p className="rounded-2xl bg-sand/50 px-4 py-6 text-center text-sm text-slate-soft">{emptyLabel}</p>
  }
  return (
    <ul className="space-y-2.5" aria-label={label}>
      {rows.map((r) => {
        const pct = (r.value / max) * 100
        return (
          <li key={r.key} className="group" title={r.detail}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-semibold text-slate">{r.label}</span>
              <span className="shrink-0 font-bold tabular-nums text-slate-deep">{format(r.value)}</span>
            </div>
            <div className="mt-1 h-2.5" aria-hidden="true">
              {r.value > 0 && (
                <div
                  className="h-full rounded-r-[4px] transition-opacity group-hover:opacity-80"
                  style={{ width: `max(2px, ${pct}%)`, background: color }}
                />
              )}
            </div>
            {r.detail && <span className="sr-only">{r.detail}</span>}
          </li>
        )
      })}
    </ul>
  )
}

export interface RangeRow {
  key: string
  label: string
  p50?: number
  p95?: number
}

/** Dumbbell: p50 → p95 per stage on one shared scale. */
export function Dumbbell({ rows, format }: { rows: RangeRow[]; format: (n: number) => string }) {
  const max = Math.max(0, ...rows.map((r) => Math.max(r.p95 ?? 0, r.p50 ?? 0)))
  const ticks = niceTicks(max, 4)
  const top = ticks[ticks.length - 1] || 1
  const pos = (v: number) => `${(v / top) * 100}%`
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-slate-soft" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: SERIES.dusk }} />
          p50 (median)
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: SERIES.ember }} />
          p95 (slow turns)
        </li>
      </ul>
      <ul className="space-y-3" aria-label="Latency per stage">
        {rows.map((r) => {
          const has = r.p50 != null || r.p95 != null
          return (
            <li key={r.key} className="grid grid-cols-[7.5rem_1fr] items-center gap-3 sm:grid-cols-[9rem_1fr]">
              <div className="text-sm">
                <p className="font-semibold text-slate">{r.label}</p>
                <p className="text-xs tabular-nums text-slate-soft">
                  {has ? `${r.p50 != null ? format(r.p50) : '—'} · ${r.p95 != null ? format(r.p95) : '—'}` : 'no samples'}
                </p>
              </div>
              <div className="relative h-5" aria-hidden="true">
                <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
                {has && r.p50 != null && r.p95 != null && (
                  <div
                    className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-slate-soft/40"
                    style={{ left: pos(Math.min(r.p50, r.p95)), width: `${(Math.abs(r.p95 - r.p50) / top) * 100}%` }}
                  />
                )}
                {r.p50 != null && (
                  <span
                    className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white"
                    style={{ left: pos(r.p50), background: SERIES.dusk }}
                  />
                )}
                {r.p95 != null && (
                  <span
                    className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white"
                    style={{ left: pos(r.p95), background: SERIES.ember }}
                  />
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {max > 0 && (
        <div className="mt-2 grid grid-cols-[7.5rem_1fr] gap-3 sm:grid-cols-[9rem_1fr]" aria-hidden="true">
          <span />
          <div className="relative h-4 text-[11px] tabular-nums text-slate-soft">
            {ticks.map((t, i) => (
              <span
                key={t}
                className="absolute whitespace-nowrap"
                style={{ left: pos(t), transform: i === 0 ? 'none' : i === ticks.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)' }}
              >
                {format(t)}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const METER_STYLE: Record<MeterLevel, { fill: string; track: string }> = {
  good: { fill: 'var(--color-moss)', track: 'var(--color-moss-soft)' },
  warning: { fill: 'var(--color-gold)', track: 'var(--color-gold-soft)' },
  critical: { fill: 'var(--color-error)', track: 'var(--color-error-soft)' },
  unknown: { fill: 'var(--color-line)', track: 'var(--color-sand)' },
}

/** Remaining-quota meter: fill = headroom, colour = severity (paired with a text label by callers). */
export function Meter({ remaining, limit, label }: { remaining: number; limit: number; label: string }) {
  const level = meterLevel(remaining, limit)
  const pct = limit > 0 ? Math.max(0, Math.min(100, (remaining / limit) * 100)) : 0
  const style = METER_STYLE[level]
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={remaining}
      aria-valuetext={`${remaining} of ${limit} remaining`}
      className="h-2 w-full overflow-hidden rounded-full"
      style={{ background: style.track }}
    >
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: style.fill }} />
    </div>
  )
}
