import { useId, useState, type FormEvent } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { AlertCircle, Loader2, Lock, Mail, X } from 'lucide-react'
import { loginUser, registerUser, setToken } from '../lib/api'
import { DEMO_EMAIL, DEMO_PASSWORD } from '../lib/config'
import type { User } from '../types'
import { Mascot } from './Mascot'

export type AuthMode = 'login' | 'register'

interface AuthModalProps {
  initialMode?: AuthMode
  onClose: () => void
  onSuccess: (user: User) => void
}

export function AuthModal({ initialMode = 'login', onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const emailId = useId()
  const passwordId = useId()
  const errorId = useId()
  const isLogin = mode === 'login'

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      const resp = isLogin ? await loginUser(email, password) : await registerUser(email, password)
      setToken(resp.token)
      onSuccess({ userId: resp.userId, email })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error')
    } finally {
      setIsLoading(false)
    }
  }

  const inputClass =
    'w-full rounded-2xl border border-line bg-white py-3 pl-11 pr-4 text-sm text-slate-deep placeholder:text-slate-soft/70 transition-colors focus:border-ember focus:outline-none focus-visible:outline-2 focus-visible:outline-ember/40'

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-deep/45 backdrop-blur-sm animate-fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[92dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[2rem] border border-line bg-cream p-6 shadow-lift animate-fade-up focus:outline-none sm:p-8">
          <Dialog.Close
            className="absolute right-4 top-4 rounded-full p-2 text-slate-soft transition-colors hover:bg-sand hover:text-slate-deep"
            aria-label="Close"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </Dialog.Close>

          <div className="mb-6 text-center">
            <Mascot pose="wave" className="mx-auto mb-1 h-20 w-20" />
            <Dialog.Title className="font-display text-2xl font-semibold text-slate-deep">
              {isLogin ? 'Welcome back' : 'Start your journey'}
            </Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-slate-soft">
              {isLogin ? 'Sign in to continue your voice practice.' : 'Create a free account to start speaking.'}
            </Dialog.Description>
          </div>

          {error && (
            <div
              id={errorId}
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-2xl border border-error/25 bg-error-soft p-3 text-sm text-error"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" aria-describedby={error ? errorId : undefined}>
            <div>
              <label htmlFor={emailId} className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate">
                Email
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-soft" aria-hidden="true" />
                <input
                  id={emailId}
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor={passwordId} className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-soft" aria-hidden="true" />
                <input
                  id={passwordId}
                  type="password"
                  required
                  minLength={8}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className={inputClass}
                />
              </div>
            </div>

            <button type="submit" disabled={isLoading} className="btn-primary mt-2 w-full py-3.5 text-base">
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{isLogin ? 'Signing in…' : 'Creating account…'}</span>
                </>
              ) : (
                <span>{isLogin ? 'Sign In' : 'Create Account'}</span>
              )}
            </button>
          </form>

          {isLogin && (
            <button
              type="button"
              onClick={() => {
                setEmail(DEMO_EMAIL)
                setPassword(DEMO_PASSWORD)
              }}
              className="mt-3 w-full rounded-full py-2 text-xs font-semibold text-slate-soft transition-colors hover:text-ember-ink"
            >
              Fill in the demo account
            </button>
          )}

          <p className="mt-4 text-center text-sm text-slate-soft">
            {isLogin ? 'New to kastu? ' : 'Already have an account? '}
            <button
              type="button"
              onClick={() => {
                setMode(isLogin ? 'register' : 'login')
                setError(null)
              }}
              className="font-bold text-ember-ink underline-offset-4 hover:underline"
            >
              {isLogin ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default AuthModal
