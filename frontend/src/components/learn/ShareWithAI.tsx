import { useState } from 'react'
import { AlertTriangle, Check, Copy, Link2 } from 'lucide-react'
import type { McpToken } from '../../types/learning'
import { createMcpToken, revokeMcpToken } from '../../lib/learning'
import { useShell } from '../shell/ShellContext'

/** Contract 4.4: connect your progress to Claude or ChatGPT through a private MCP link. */
export function ShareWithAI() {
  const { profile, refreshProfile } = useShell()
  const [token, setToken] = useState<McpToken | null>(null)
  const [busy, setBusy] = useState<'create' | 'revoke' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [revoked, setRevoked] = useState(false)
  const enabled = !revoked && (Boolean(token) || Boolean(profile?.mcp.enabled))

  const generate = async () => {
    setBusy('create')
    setError(null)
    setCopied(false)
    try {
      const t = await createMcpToken()
      setToken(t)
      setRevoked(false)
      refreshProfile()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t create a link.')
    } finally {
      setBusy(null)
    }
  }

  const revoke = async () => {
    setBusy('revoke')
    setError(null)
    try {
      await revokeMcpToken()
      setToken(null)
      setRevoked(true)
      refreshProfile()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t revoke the link.')
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    if (!token) return
    try {
      await navigator.clipboard.writeText(token.url)
      setCopied(true)
    } catch {
      setError('Copy didn’t work here. Select the link and copy it yourself.')
    }
  }

  return (
    <section className="card p-5 sm:p-6" aria-labelledby="share-ai-h">
      <div className="mb-3 flex items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink">
          <Link2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 id="share-ai-h" className="font-display text-xl font-semibold text-slate-deep">
            Share with Claude or ChatGPT
          </h2>
          <p className="mt-0.5 text-sm text-slate-soft">Connect your progress to Claude or ChatGPT.</p>
        </div>
      </div>

      {enabled && !token && profile?.mcp.last4 && (
        <p className="mb-3 text-sm text-slate">
          A link ending in <span className="font-bold">…{profile.mcp.last4}</span> is active.
        </p>
      )}

      {token && (
        <div className="mb-3 rounded-2xl border border-moss/30 bg-moss/[0.06] p-3">
          <label htmlFor="mcp-url" className="mb-1.5 block text-xs font-bold text-moss">
            Your private link (shown only once)
          </label>
          <div className="flex gap-2">
            <input
              id="mcp-url"
              readOnly
              value={token.url}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2 font-mono text-xs text-slate-deep"
            />
            <button type="button" onClick={copy} className="btn-secondary shrink-0 px-3 py-2 text-xs">
              {copied ? <Check className="h-3.5 w-3.5 text-moss" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-1.5 text-xs text-slate-soft">Copy it now. We won’t show it again; you can always make a new one.</p>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" onClick={generate} disabled={busy !== null} className="btn-primary px-4 py-2 text-sm">
          {busy === 'create' ? 'Creating…' : enabled ? 'Replace link' : 'Generate link'}
        </button>
        {enabled && (
          <button type="button" onClick={revoke} disabled={busy !== null} className="btn-secondary px-4 py-2 text-sm hover:border-error hover:text-error">
            {busy === 'revoke' ? 'Revoking…' : 'Revoke link'}
          </button>
        )}
      </div>
      {revoked && <p className="mb-3 text-sm font-semibold text-moss" role="status">Link revoked. Nobody can use it now.</p>}
      {error && (
        <p className="mb-3 text-sm font-semibold text-error" role="alert">
          {error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-cream p-3 text-sm">
          <p className="mb-1 font-bold text-slate-deep">Claude</p>
          <p className="text-slate-soft">Settings → Connectors → Add custom connector, then paste the URL.</p>
        </div>
        <div className="rounded-2xl bg-cream p-3 text-sm">
          <p className="mb-1 font-bold text-slate-deep">ChatGPT</p>
          <p className="text-slate-soft">Settings → Connectors (developer mode) → Create, then paste the URL.</p>
        </div>
      </div>
      <p className="mt-3 flex items-start gap-2 text-xs font-semibold text-slate">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember-ink" aria-hidden="true" />
        Anyone with this link can read your progress. Revoke it any time.
      </p>
    </section>
  )
}

export default ShareWithAI
