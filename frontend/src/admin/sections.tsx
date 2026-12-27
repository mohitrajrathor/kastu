import type { ReactNode } from 'react'
import { AlertTriangle, Ban, CheckCircle2, CircleDashed, KeyRound, Snowflake } from 'lucide-react'
import type { AdminKey, AdminModelUsage, AdminOverview, QuotaSnapshot } from '../types/admin'
import { cn } from '../lib/utils'
import { BarList, Dumbbell, Meter, TrendChart } from './charts'
import { SERIES, meterLevel, type MeterLevel } from './theme'
import { useNow } from './clock'
import {
  formatCompact,
  formatCount,
  formatCountdown,
  formatDay,
  formatDuration,
  formatMs,
  formatRatio,
  formatUsd,
} from './format'

export function Card({
  title,
  subtitle,
  children,
  className,
  action,
}: {
  title: string
  subtitle?: ReactNode
  children: ReactNode
  className?: string
  action?: ReactNode
}) {
  return (
    <section className={cn('card min-w-0 p-5 sm:p-6', className)} aria-label={title}>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-semibold text-slate-deep">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-slate-soft">{subtitle}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

/* ------------------------------------------------------------------ KPIs */

function Tile({ label, value, sub, testId }: { label: string; value: string; sub?: ReactNode; testId?: string }) {
  return (
    <div className="card flex flex-col justify-between gap-1 p-4 sm:p-5" data-testid={testId}>
      <p className="text-xs font-bold text-slate-soft">{label}</p>
      <p className="font-sans text-2xl font-bold tracking-tight text-slate-deep sm:text-[1.75rem]">{value}</p>
      {sub && <p className="text-xs leading-snug text-slate-soft">{sub}</p>}
    </div>
  )
}

export function KpiRow({ data }: { data: AdminOverview }) {
  const k = data.kpis
  const days = data.range.days
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-label="Key figures">
      <Tile testId="kpi-users" label="Users" value={formatCount(k.totalUsers)} sub={`+${formatCount(k.newUsers)} new in ${days} days`} />
      <Tile
        testId="kpi-active"
        label="Active today"
        value={formatCount(k.activeUsersToday)}
        sub={`${formatCount(k.activeUsersRange)} active in ${days} days`}
      />
      <Tile
        testId="kpi-sessions"
        label="Sessions"
        value={formatCount(k.sessions)}
        sub={k.sessions ? `avg ${formatDuration(k.avgSessionSeconds)} each` : 'none yet'}
      />
      <Tile
        testId="kpi-turns"
        label="Turns"
        value={formatCount(k.turns)}
        sub={k.sessions ? `${formatRatio(k.avgTurnsPerSession, 1)} per session · ${formatCount(k.corrections)} corrections` : 'none yet'}
      />
      <Tile testId="kpi-avg-session" label="Avg session length" value={k.sessions ? formatDuration(k.avgSessionSeconds) : '—'} sub="time spent talking per session" />
      <Tile
        testId="kpi-cost"
        label="Cost · list price"
        value={formatUsd(k.costUsd)}
        sub={
          <>
            Billed <strong className="font-bold text-slate-deep">{formatUsd(k.billedUsd)}</strong>
            {data.pricing.freeTier ? ' · free tier, not charged' : ''}
          </>
        }
      />
      <Tile
        testId="kpi-cost-turn"
        label="Cost per turn · list price"
        value={k.turns ? formatUsd(k.costPerTurnUsd) : '—'}
        sub="STT + reply + grammar + TTS"
      />
      <Tile
        testId="kpi-429"
        label="429s absorbed"
        value={formatCount(k.rateLimited429)}
        sub={`${formatCount(k.failovers)} key failovers · ${formatCount(k.groqRequests)} Groq calls`}
      />
    </div>
  )
}

/* ---------------------------------------------------------------- Trends */

export function Trends({ data }: { data: AdminOverview }) {
  const dates = data.daily.map((d) => d.date)
  const col = (key: 'activeUsers' | 'turns' | 'costUsd') => data.daily.map((d) => d[key] ?? 0)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Active users" subtitle="Distinct users who practised each day">
          <TrendChart
            title="Active users per day"
            kind="column"
            integer
            dates={dates}
            series={[{ key: 'activeUsers', label: 'Active users', color: SERIES.ember, values: col('activeUsers') }]}
            format={formatCount}
            emptyLabel="No one has practised in this range yet"
          />
        </Card>
        <Card title="Turns" subtitle="Spoken exchanges with Kasturi per day">
          <TrendChart
            title="Turns per day"
            kind="column"
            integer
            dates={dates}
            series={[{ key: 'turns', label: 'Turns', color: SERIES.ember, values: col('turns') }]}
            format={formatCount}
            emptyLabel="No turns in this range yet"
          />
        </Card>
        <Card title="LLM tokens" subtitle="Reply + grammar models, input vs output per day">
          <TrendChart
            title="LLM tokens per day, input and output"
            kind="line"
            dates={dates}
            series={[
              { key: 'in', label: 'Input tokens', color: SERIES.dusk, values: data.daily.map((d) => d.inputTokens ?? 0) },
              { key: 'out', label: 'Output tokens', color: SERIES.ember, values: data.daily.map((d) => d.outputTokens ?? 0) },
            ]}
            format={formatCompact}
            emptyLabel="No tokens used in this range yet"
          />
        </Card>
        <Card title="Cost per day · list price" subtitle={data.pricing.freeTier ? 'What this usage would cost on paid tiers. Billed: $0.' : 'At current list prices'}>
          <TrendChart
            title="List-price cost per day in US dollars"
            kind="column"
            dates={dates}
            series={[{ key: 'cost', label: 'List-price cost', color: SERIES.ember, values: col('costUsd') }]}
            format={formatUsd}
            emptyLabel="No spend in this range yet"
          />
        </Card>
      </div>
      <details className="card group px-5 py-3 text-sm sm:px-6">
        <summary className="cursor-pointer font-bold text-slate marker:text-slate-soft">View daily numbers as a table</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs tabular-nums">
            <thead className="text-slate-soft">
              <tr className="border-b border-line">
                {['Day', 'Active', 'New', 'Sessions', 'Turns', 'Tokens in', 'Tokens out', 'STT audio', 'TTS chars', 'Groq calls', '429s', 'List cost'].map((h) => (
                  <th key={h} scope="col" className="py-2 pr-3 font-bold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="text-slate-deep">
              {[...data.daily].reverse().map((d) => (
                <tr key={d.date} className="border-b border-line/60 last:border-0">
                  <th scope="row" className="py-1.5 pr-3 font-semibold">{formatDay(d.date)}</th>
                  <td className="pr-3">{formatCount(d.activeUsers)}</td>
                  <td className="pr-3">{formatCount(d.newUsers)}</td>
                  <td className="pr-3">{formatCount(d.sessions)}</td>
                  <td className="pr-3">{formatCount(d.turns)}</td>
                  <td className="pr-3">{formatCompact(d.inputTokens)}</td>
                  <td className="pr-3">{formatCompact(d.outputTokens)}</td>
                  <td className="pr-3">{formatDuration(d.sttAudioSeconds)}</td>
                  <td className="pr-3">{formatCompact(d.ttsChars)}</td>
                  <td className="pr-3">{formatCount(d.groqRequests)}</td>
                  <td className="pr-3">{formatCount(d.rateLimited429)}</td>
                  <td className="pr-3">{formatUsd(d.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

/* ------------------------------------------------------------------ Cost */

const CATEGORY_LABEL: Record<string, string> = {
  llm: 'LLM',
  stt: 'Speech-to-text',
  tts: 'Text-to-speech',
  database: 'Database',
  compute: 'Compute',
}

export function CostSection({ data }: { data: AdminOverview }) {
  const { kpis, pricing, storage } = data
  const rows = [...data.costBreakdown].sort((a, b) => b.costUsd - a.costUsd)
  return (
    <Card
      title="Where the money would go"
      subtitle={
        <>
          Prices from {pricing.source || 'the pricing table'}
          {pricing.checkedAt ? `, checked ${pricing.checkedAt}` : ''}.
        </>
      }
    >
      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-sand/60 p-4">
          <p className="text-xs font-bold text-slate-soft">List-price equivalent</p>
          <p className="mt-1 text-2xl font-bold text-slate-deep" data-testid="cost-list">{formatUsd(kpis.costUsd)}</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-soft">
            What this usage would cost at published pay-as-you-go prices. Useful for planning, not a bill.
          </p>
        </div>
        <div className="rounded-2xl bg-moss-soft/70 p-4">
          <p className="text-xs font-bold text-moss">Actually billed</p>
          <p className="mt-1 text-2xl font-bold text-slate-deep" data-testid="cost-billed">{formatUsd(kpis.billedUsd)}</p>
          <p className="mt-1 text-xs leading-relaxed text-slate">
            {pricing.freeTier
              ? 'Groq free tier and the GCP free allowances are not charged, so this stays $0 until usage leaves the free tier.'
              : 'After free allowances are applied.'}
          </p>
        </div>
      </div>

      <BarList
        label="List-price cost by item"
        format={formatUsd}
        emptyLabel="Nothing has cost anything yet. Costs appear after the first conversation."
        rows={rows.map((r) => ({
          key: r.item,
          label: r.item,
          value: r.costUsd,
          detail: `${CATEGORY_LABEL[r.category] ?? r.category} · list ${formatUsd(r.costUsd)} · billed ${formatUsd(r.billedUsd)}${r.note ? ` · ${r.note}` : ''}`,
        }))}
      />

      {rows.length > 0 && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead className="text-slate-soft">
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-3 font-bold">Item</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">List price</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">Billed</th>
                <th scope="col" className="py-2 font-bold">Note</th>
              </tr>
            </thead>
            <tbody className="text-slate-deep">
              {rows.map((r) => (
                <tr key={r.item} className="border-b border-line/60 last:border-0">
                  <th scope="row" className="py-1.5 pr-3 font-semibold">
                    {r.item}
                    <span className="ml-1.5 rounded-full bg-sand px-1.5 py-0.5 text-[10px] font-bold text-slate-soft">
                      {CATEGORY_LABEL[r.category] ?? r.category}
                    </span>
                  </th>
                  <td className="pr-3 text-right tabular-nums">{formatUsd(r.costUsd)}</td>
                  <td className="pr-3 text-right tabular-nums">{formatUsd(r.billedUsd)}</td>
                  <td className="text-slate-soft">{r.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-xs text-slate-soft">
        Storage: <span className="font-semibold text-slate">{storage.backend}</span> · {formatCount(storage.reads)} reads ·{' '}
        {formatCount(storage.writes)} writes in range.
      </p>
    </Card>
  )
}

/* ---------------------------------------------------------------- Models */

const KIND_LABEL: Record<string, string> = {
  stt: 'Speech-to-text',
  chat: 'Reply',
  grammar: 'Grammar',
  tts: 'Text-to-speech',
}

function usageText(m: AdminModelUsage): string {
  if (m.kind === 'stt') return `${formatDuration(m.audioSeconds)} audio`
  if (m.kind === 'tts') return `${formatCompact(m.chars)} chars`
  return `${formatCompact(m.inputTokens)} in · ${formatCompact(m.outputTokens)} out`
}

export function ModelsTable({ data }: { data: AdminOverview }) {
  const rows = data.byModel
  return (
    <Card title="Usage by model" subtitle="Every Groq call in range, grouped by model">
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-sand/50 px-4 py-6 text-center text-sm text-slate-soft">
          No Groq calls yet. Each model appears here after its first request.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead className="text-xs text-slate-soft">
              <tr className="border-b border-line">
                <th scope="col" className="py-2 pr-3 font-bold">Model</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">Requests</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">Errors · 429s</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">Usage</th>
                <th scope="col" className="py-2 pr-3 text-right font-bold">Avg latency</th>
                <th scope="col" className="py-2 text-right font-bold">List cost</th>
              </tr>
            </thead>
            <tbody className="tabular-nums text-slate-deep">
              {rows.map((m) => (
                <tr key={`${m.kind}-${m.model}`} className="border-b border-line/60 last:border-0">
                  <th scope="row" className="py-2 pr-3 text-left font-semibold">
                    <span className="block break-all">{m.model}</span>
                    <span className="text-xs font-semibold text-slate-soft">{KIND_LABEL[m.kind] ?? m.kind}</span>
                  </th>
                  <td className="pr-3 text-right">{formatCount(m.requests)}</td>
                  <td className="pr-3 text-right">
                    <span className={cn(m.errors > 0 && 'font-bold text-error')}>{formatCount(m.errors)}</span>
                    <span className="text-slate-soft"> · </span>
                    {formatCount(m.rateLimited429)}
                  </td>
                  <td className="pr-3 text-right">{usageText(m)}</td>
                  <td className="pr-3 text-right">{m.requests ? formatMs(m.avgLatencyMs) : '—'}</td>
                  <td className="text-right">{formatUsd(m.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

/* --------------------------------------------------------------- Latency */

const STAGES: Array<{ key: keyof Omit<AdminOverview['latency'], 'count'>; label: string }> = [
  { key: 'sttMs', label: 'Speech-to-text' },
  { key: 'llmFirstTokenMs', label: 'First reply token' },
  { key: 'firstAudioMs', label: 'First audio' },
  { key: 'grammarMs', label: 'Grammar check' },
  { key: 'totalMs', label: 'Whole turn' },
]

export function LatencyCard({ data }: { data: AdminOverview }) {
  const lat = data.latency
  return (
    <Card title="Turn latency" subtitle={<>p50 and p95 per stage, measured from end of speech · {formatCount(lat.count)} turns since start</>}>
      {lat.count === 0 ? (
        <p className="rounded-2xl bg-sand/50 px-4 py-6 text-center text-sm text-slate-soft">
          No turns since the server started. Latency appears after the first spoken turn.
        </p>
      ) : (
        <Dumbbell
          format={formatMs}
          rows={STAGES.map((s) => ({ key: s.key, label: s.label, p50: lat[s.key]?.p50, p95: lat[s.key]?.p95 }))}
        />
      )}
    </Card>
  )
}

/* --------------------------------------------------------------- Reliability */

export function ReliabilityCard({ data }: { data: AdminOverview }) {
  const k = data.kpis
  const items: Array<{ label: string; value: number; hint: string }> = [
    { label: 'Groq calls', value: k.groqRequests, hint: 'all kinds' },
    { label: '429 rate limits', value: k.rateLimited429, hint: 'absorbed by key rotation' },
    { label: 'Key failovers', value: k.failovers, hint: 'retried on another key' },
    { label: 'TTS fallbacks', value: k.ttsFallbacks, hint: 'spoken by the browser instead' },
    { label: 'Canned replies', value: k.replyFallbacks, hint: 'LLM unavailable' },
  ]
  return (
    <Card title="Reliability" subtitle={`Degradations users may have noticed, last ${data.range.days} days`}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {items.map((it) => (
          <div key={it.label}>
            <dt className="text-xs font-bold text-slate-soft">{it.label}</dt>
            <dd className="text-xl font-bold text-slate-deep">{formatCount(it.value)}</dd>
            <dd className="text-[11px] text-slate-soft">{it.hint}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

/* ------------------------------------------------------------------ Keys */

const LEVEL_TEXT: Record<MeterLevel, { label: string; icon: typeof CheckCircle2; cls: string }> = {
  good: { label: 'Plenty left', icon: CheckCircle2, cls: 'text-moss' },
  warning: { label: 'Running low', icon: AlertTriangle, cls: 'text-ember-ink' },
  critical: { label: 'Nearly out', icon: AlertTriangle, cls: 'text-error' },
  unknown: { label: 'No limit reported', icon: CircleDashed, cls: 'text-slate-soft' },
}

function QuotaLine({ kind, remaining, limit, model }: { kind: 'requests' | 'tokens'; remaining: number; limit: number; model: string }) {
  const level = meterLevel(remaining, limit)
  const meta = LEVEL_TEXT[level]
  const Icon = meta.icon
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
      <Meter remaining={remaining} limit={limit} label={`${model} ${kind} remaining`} />
      <span className="text-xs font-bold tabular-nums text-slate-deep">
        {formatCompact(remaining)} / {formatCompact(limit)} {kind}
      </span>
      <span className={cn('col-span-2 flex items-center gap-1 text-[11px] font-semibold', meta.cls)}>
        <Icon className="h-3 w-3" aria-hidden="true" />
        {meta.label}
      </span>
    </div>
  )
}

function Countdown({ iso }: { iso?: string | null }) {
  const now = useNow()
  const text = formatCountdown(iso, now)
  if (!text) return null
  return <span className="tabular-nums">{text === 'now' ? 'resetting now' : `resets in ${text}`}</span>
}

function QuotaRow({ model, q, coolingSec }: { model: string; q: QuotaSnapshot; coolingSec?: number }) {
  const hasReq = q.limitRequests != null && q.remainingRequests != null
  const hasTok = q.limitTokens != null && q.remainingTokens != null
  return (
    <li className="rounded-2xl border border-line/70 bg-white/60 p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="break-all text-sm font-bold text-slate">{model}</span>
        <span className="flex items-center gap-2 text-[11px] font-semibold text-slate-soft">
          {coolingSec != null && coolingSec > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-gold-soft px-2 py-0.5 text-slate">
              <Snowflake className="h-3 w-3" aria-hidden="true" />
              cooling {formatDuration(coolingSec)}
            </span>
          )}
          <Countdown iso={q.resetAt} />
        </span>
      </div>
      <div className="space-y-2">
        {hasReq && <QuotaLine kind="requests" model={model} remaining={q.remainingRequests!} limit={q.limitRequests!} />}
        {hasTok && <QuotaLine kind="tokens" model={model} remaining={q.remainingTokens!} limit={q.limitTokens!} />}
        {!hasReq && !hasTok && <p className="text-xs text-slate-soft">No limits reported for this model.</p>}
      </div>
    </li>
  )
}

function KeyStatus({ k }: { k: AdminKey }) {
  const cooling = Object.values(k.coolingModels ?? {}).some((s) => s > 0)
  if (k.disabled)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-error-soft px-2.5 py-1 text-xs font-bold text-error">
        <Ban className="h-3.5 w-3.5" aria-hidden="true" /> Disabled
      </span>
    )
  if (cooling)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-gold-soft px-2.5 py-1 text-xs font-bold text-slate">
        <Snowflake className="h-3.5 w-3.5" aria-hidden="true" /> Cooling down
      </span>
    )
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-moss-soft px-2.5 py-1 text-xs font-bold text-moss">
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Healthy
    </span>
  )
}

export function KeysSection({ data }: { data: AdminOverview }) {
  const keys = data.keys
  return (
    <Card title="Groq keys & quota" subtitle={"Remaining quota from the latest rate-limit headers Groq sent, per key and model"}>
      {keys.length === 0 ? (
        <p className="rounded-2xl bg-sand/50 px-4 py-6 text-center text-sm text-slate-soft">
          No Groq keys configured, so kastu is running on mock voices. Add keys via GROQ_API_KEYS.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {keys.map((k) => {
            const quota = Object.entries(k.quota ?? {})
            const coolingOnly = Object.keys(k.coolingModels ?? {}).filter((m) => !(k.quota ?? {})[m])
            return (
              <article key={k.id} className="min-w-0 rounded-3xl border border-line bg-cream/60 p-4" aria-label={`Key ${k.id}`}>
                <header className="mb-3 flex items-center justify-between gap-2">
                  <h4 className="flex items-center gap-2 font-bold text-slate-deep">
                    <KeyRound className="h-4 w-4 text-slate-soft" aria-hidden="true" />
                    {k.id}
                  </h4>
                  <KeyStatus k={k} />
                </header>
                <dl className="mb-3 grid grid-cols-4 gap-2 text-center">
                  {[
                    ['Requests', k.requests],
                    ['429s', k.rateLimited429],
                    ['Failovers', k.failovers],
                    ['Errors', k.errors],
                  ].map(([label, v]) => (
                    <div key={label} className="rounded-xl bg-white/70 px-1 py-1.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wide text-slate-soft">{label}</dt>
                      <dd className="text-sm font-bold tabular-nums text-slate-deep">{formatCount(v as number)}</dd>
                    </div>
                  ))}
                </dl>
                {quota.length === 0 && coolingOnly.length === 0 ? (
                  <p className="text-xs text-slate-soft">No rate-limit headers seen on this key yet. They appear after its first call.</p>
                ) : (
                  <ul className="space-y-2">
                    {quota.map(([model, q]) => (
                      <QuotaRow key={model} model={model} q={q} coolingSec={k.coolingModels?.[model]} />
                    ))}
                    {coolingOnly.map((model) => (
                      <QuotaRow key={model} model={model} q={{}} coolingSec={k.coolingModels?.[model]} />
                    ))}
                  </ul>
                )}
              </article>
            )
          })}
        </div>
      )}
    </Card>
  )
}

/* ------------------------------------------------------- Topics & grammar */

export function TopicsCard({ data }: { data: AdminOverview }) {
  const rows = [...data.topics].sort((a, b) => b.sessions - a.sessions)
  return (
    <Card title="Topic popularity" subtitle="Sessions started per topic">
      <BarList
        label="Sessions per topic"
        format={formatCount}
        emptyLabel="No sessions yet. The favourite topic will show up here."
        rows={rows.map((t) => ({
          key: t.topic,
          label: t.title || t.topic,
          value: t.sessions,
          detail: `${formatCount(t.sessions)} sessions, ${formatCount(t.turns)} turns`,
        }))}
      />
    </Card>
  )
}

export function ErrorTypesCard({ data }: { data: AdminOverview }) {
  const rows = [...data.errorTypes].sort((a, b) => b.count - a.count).slice(0, 8)
  return (
    <Card title="Top grammar slips" subtitle={`${formatCount(data.kpis.corrections)} corrections · ${formatRatio(data.kpis.correctionsPerTurn)} per turn`}>
      <BarList
        label="Corrections per error type"
        format={formatCount}
        color={SERIES.dusk}
        emptyLabel="No corrections yet. Common mistakes will be ranked here."
        rows={rows.map((e) => ({ key: e.errorType, label: humanize(e.errorType), value: e.count }))}
      />
    </Card>
  )
}

function humanize(s: string): string {
  const t = s.replace(/[_-]+/g, ' ').trim()
  return t ? t[0].toUpperCase() + t.slice(1) : s
}
