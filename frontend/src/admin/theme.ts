/** Chart colour roles and meter severity (kept out of component files for fast refresh). */

export const SERIES = {
  ember: 'var(--color-ember)',
  dusk: 'var(--color-dusk-deep)',
} as const

export type MeterLevel = 'good' | 'warning' | 'critical' | 'unknown'

export function meterLevel(remaining: number, limit: number): MeterLevel {
  if (!(limit > 0)) return 'unknown'
  const f = remaining / limit
  if (f <= 0.1) return 'critical'
  if (f <= 0.3) return 'warning'
  return 'good'
}

