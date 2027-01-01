/**
 * Small inline-SVG charts for /progress (no chart library). Conventions follow
 * src/admin/charts.tsx: 2px lines, r>=4 end dots with a surface ring, hairline
 * recessive grid, text in text tokens, and a table alternative for screen readers.
 */
import { useId } from 'react'

const SURFACE = '#fdfaf5'

function niceMax(v: number): number {
  if (v <= 0) return 1
  const pow = 10 ** Math.floor(Math.log10(v))
  const n = v / pow
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
  return step * pow
}

function shortDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function TrendLine({
  title,
  points,
  format = (n) => String(Math.round(n * 10) / 10),
  height = 180,
}: {
  title: string
  points: { date: string; value: number }[]
  format?: (n: number) => string
  height?: number
}) {
  const id = useId()
  const W = 560
  const pad = { l: 34, r: 12, t: 12, b: 26 }
  if (points.length === 0) {
    return <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-slate-soft">No speaking yet in this period.</p>
  }
  const max = niceMax(Math.max(...points.map((p) => p.value)))
  const iw = W - pad.l - pad.r
  const ih = height - pad.t - pad.b
  const x = (i: number) => pad.l + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw)
  const y = (v: number) => pad.t + ih - (v / max) * ih
  const ticks = [0, max / 2, max]
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const labelIdx = points.length <= 2 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1]
  const last = points[points.length - 1]
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full" role="img" aria-labelledby={`${id}-t`}>
        <title id={`${id}-t`}>{`${title}. Latest ${format(last.value)} on ${shortDay(last.date)}.`}</title>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth="1" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--color-slate-soft)">
              {format(t)}
            </text>
          </g>
        ))}
        {labelIdx.map((i) => (
          <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize="11" fill="var(--color-slate-soft)">
            {shortDay(points[i].date)}
          </text>
        ))}
        <path d={d} fill="none" stroke="var(--color-ember)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle
            key={p.date}
            cx={x(i)}
            cy={y(p.value)}
            r={i === points.length - 1 ? 4.5 : 3}
            fill="var(--color-ember)"
            stroke={SURFACE}
            strokeWidth="2"
          />
        ))}
      </svg>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.date}>
              <td>{p.date}</td>
              <td>{format(p.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const W = 120
  const H = 32
  if (values.length < 2) return null
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min || 1
  const x = (i: number) => 2 + (i / (values.length - 1)) * (W - 4)
  const y = (v: number) => H - 4 - ((v - min) / span) * (H - 8)
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
      <path d={d} fill="none" stroke="var(--color-dusk-deep)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="3.5" fill="var(--color-dusk-deep)" stroke={SURFACE} strokeWidth="2" />
    </svg>
  )
}

export function HBars({ rows, empty }: { rows: { label: string; value: number }[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-slate-soft">{empty}</p>
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-semibold capitalize text-slate-deep">{r.label}</span>
            <span className="font-bold tabular-nums text-slate">{r.value}</span>
          </div>
          <div className="h-2 rounded-full bg-sand" aria-hidden="true">
            <div className="h-2 rounded-full bg-ember" style={{ width: `${Math.max(4, (r.value / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function StackedBar({ parts, label }: { parts: { label: string; value: number; className: string }[]; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0)
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-sand" role="img" aria-label={`${label}: ${parts.map((p) => `${p.value} ${p.label}`).join(', ')}`}>
        {total > 0 &&
          parts.map((p) =>
            p.value > 0 ? <div key={p.label} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} /> : null,
          )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-full ${p.className}`} aria-hidden="true" />
            <span className="font-bold tabular-nums">{p.value}</span> {p.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
