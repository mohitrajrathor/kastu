/** Number formatting for the admin dashboard. All functions tolerate null/NaN. */

function finite(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/** 1,284 in full under 10k; 12.9k / 4.2M above. */
export function formatCount(value: number | null | undefined): string {
  const n = finite(value)
  const abs = Math.abs(n)
  if (abs < 10_000) return intFmt.format(n)
  if (abs < 1_000_000) return `${trimZero((n / 1_000).toFixed(abs < 100_000 ? 1 : 0))}k`
  if (abs < 1_000_000_000) return `${trimZero((n / 1_000_000).toFixed(abs < 10_000_000 ? 2 : 1))}M`
  return `${trimZero((n / 1_000_000_000).toFixed(2))}B`
}

/** Tokens/characters: compact from 1,000 up (1.2k, 3.4M). */
export function formatCompact(value: number | null | undefined): string {
  const n = finite(value)
  const abs = Math.abs(n)
  if (abs < 1_000) return intFmt.format(n)
  if (abs < 1_000_000) return `${trimZero((n / 1_000).toFixed(abs < 10_000 ? 2 : abs < 100_000 ? 1 : 0))}k`
  if (abs < 1_000_000_000) return `${trimZero((n / 1_000_000).toFixed(abs < 10_000_000 ? 2 : 1))}M`
  return `${trimZero((n / 1_000_000_000).toFixed(2))}B`
}

function trimZero(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}

/**
 * USD with enough precision for tiny per-call costs:
 * $0 · $0.0004 · $0.0123 · $1.24 · $1,240
 */
export function formatUsd(value: number | null | undefined): string {
  const n = finite(value)
  const abs = Math.abs(n)
  if (n === 0) return '$0.00'
  const sign = n < 0 ? '-' : ''
  if (abs < 0.000001) return `${sign}<$0.000001`
  if (abs >= 1000) return `${sign}$${intFmt.format(abs)}`
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`
  // Below a dollar keep two significant digits, e.g. 0.00042 → $0.00042
  const digits = Math.min(6, Math.max(2, 1 - Math.floor(Math.log10(abs))))
  return `${sign}$${trimZeroKeep2(abs.toFixed(digits))}`
}

function trimZeroKeep2(s: string): string {
  // keep at least two decimals ($0.10 not $0.1)
  const [int, dec = ''] = s.split('.')
  const trimmed = dec.replace(/0+$/, '')
  return `${int}.${trimmed.padEnd(2, '0')}`
}

/** Seconds → "38s", "4m 12s", "1h 03m". */
export function formatDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(finite(seconds)))
  if (s < 60) return `${s}s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h === 0) return sec ? `${m}m ${sec}s` : `${m}m`
  return `${h}h ${String(m).padStart(2, '0')}m`
}

/** Milliseconds → "420 ms" / "1.24 s". */
export function formatMs(ms: number | null | undefined): string {
  const n = finite(ms)
  if (n < 1000) return `${Math.round(n)} ms`
  return `${trimZero((n / 1000).toFixed(n < 10_000 ? 2 : 1))} s`
}

export function formatRatio(value: number | null | undefined, digits = 2): string {
  return trimZero(finite(value).toFixed(digits))
}

/** Countdown until an ISO instant: "3h 12m", "4m 05s", "42s", "now". */
export function formatCountdown(targetIso: string | null | undefined, now: number): string | null {
  if (!targetIso) return null
  const t = Date.parse(targetIso)
  if (Number.isNaN(t)) return null
  const s = Math.round((t - now) / 1000)
  if (s <= 0) return 'now'
  if (s < 60) return `${s}s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m ${String(s % 60).padStart(2, '0')}s`
}

/** "12s ago", "5 min ago", "3 h ago", "2 days ago". */
export function formatAgo(iso: string | number | null | undefined, now: number): string {
  if (iso == null) return '—'
  const t = typeof iso === 'number' ? iso : Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.floor(h / 24)} days ago`
}

const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dateTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

/** "2026-12-14" → "Dec 14" (dates are UTC day keys). */
export function formatDay(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`)
  return Number.isNaN(t) ? day : monthDay.format(t)
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : dateTime.format(t)
}

/** Clean axis ticks: 0 and up to `count` round steps covering max. */
export function niceTicks(max: number, count = 3): number[] {
  if (!(max > 0)) return [0]
  const raw = max / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const norm = raw / mag
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  const ticks: number[] = []
  for (let v = 0; v < max + step * 0.999; v += step) ticks.push(Number(v.toPrecision(12)))
  return ticks
}
