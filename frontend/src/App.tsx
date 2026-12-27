import { lazy, Suspense, useEffect, useState } from 'react'
import { LayoutDashboard, LogOut } from 'lucide-react'
import type { Topic, User } from './types'
import { clearToken, fetchCurrentUser, fetchTopics, getToken, loginUser, logoutUser, setToken } from './lib/api'
import { cn } from './lib/utils'
import { DEMO_EMAIL, DEMO_PASSWORD } from './lib/config'
import { navigate, usePathname } from './lib/router'
import { Dashboard } from './components/Dashboard'
import { Landing } from './components/Landing'
import { ThrushMark } from './components/ThrushMark'
import { ThrushIllustration } from './components/ThrushIllustration'
import type { AuthMode } from './components/AuthModal'

const VoiceSession = lazy(() => import('./components/VoiceSession'))
const AuthModal = lazy(() => import('./components/AuthModal'))
const AdminPage = lazy(() => import('./admin/AdminPage'))

function SoftLoader({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24" role="status">
      <ThrushIllustration pose="thinking" perch={false} className="h-20 w-20" />
      <p className="text-sm font-semibold text-slate-soft">{label}</p>
    </div>
  )
}

export function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authMode, setAuthMode] = useState<AuthMode | null>(null)
  const [selectedTopic, setSelectedTopic] = useState<Topic | null>(null)
  const [isCheckingAuth, setIsCheckingAuth] = useState(() => Boolean(getToken()))
  const [isDemoLoading, setIsDemoLoading] = useState(false)
  const [demoError, setDemoError] = useState<string | null>(null)
  const pathname = usePathname()
  const isAdminRoute = pathname === '/admin'

  // Login responses don't carry the role; read it from /api/auth/me so the
  // Admin link / admin route can decide. Failure means "not an admin".
  const signedIn = (u: User) => {
    setUser(u)
    fetchCurrentUser()
      .then((me) => setUser((cur) => (cur && cur.userId === u.userId ? { ...cur, ...me, role: me.role ?? 'user' } : cur)))
      .catch(() => setUser((cur) => (cur && cur.userId === u.userId ? { ...cur, role: cur.role ?? 'user' } : cur)))
  }

  useEffect(() => {
    if (!getToken()) return
    let cancelled = false
    fetchCurrentUser()
      .then((u) => {
        if (!cancelled) setUser({ ...u, role: u.role ?? 'user' })
      })
      .catch(() => clearToken())
      .finally(() => {
        if (!cancelled) setIsCheckingAuth(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleLogout = () => {
    void logoutUser()
    clearToken()
    setUser(null)
    setSelectedTopic(null)
  }

  // Live demo: sign in with the shared demo account and drop straight into a
  // beginner-friendly session, so a visitor is talking to kastu in one click.
  const handleDemo = async () => {
    setDemoError(null)
    setIsDemoLoading(true)
    try {
      const resp = await loginUser(DEMO_EMAIL, DEMO_PASSWORD)
      setToken(resp.token)
      const topic = await fetchTopics()
        .then((topics) => topics.find((t) => t.id === 'daily-life') ?? topics[0] ?? null)
        .catch(() => null)
      // The public demo account is never an admin.
      setUser({ userId: resp.userId, email: DEMO_EMAIL, role: 'user' })
      if (topic) setSelectedTopic(topic)
      navigate('/')
    } catch {
      setDemoError('The demo account isn’t available right now. You can create a free account instead.')
    } finally {
      setIsDemoLoading(false)
    }
  }

  const inSession = Boolean(user && selectedTopic && !isAdminRoute && !isCheckingAuth)

  return (
    // A live session is an app screen, not a page: lock it to the viewport and let
    // only the panels inside scroll. Everything else (landing, dashboard) scrolls normally.
    <div
      className={cn(
        'flex flex-col text-slate-deep',
        inSession ? 'h-dvh overflow-hidden' : 'min-h-dvh',
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:font-bold focus:shadow-lift"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 shrink-0 border-b border-line/70 bg-cream/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3 sm:px-8">
          <button
            type="button"
            onClick={() => {
              setSelectedTopic(null)
              navigate('/')
            }}
            className="flex items-center gap-2 rounded-full"
            aria-label="kastu home"
          >
            <ThrushMark className="h-8 w-8" />
            <span className="kastu-wordmark text-2xl">kastu</span>
          </button>

          {user ? (
            <div className="flex items-center gap-2 sm:gap-3">
              {user.role === 'admin' && (
                <a
                  href="/admin"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                    e.preventDefault()
                    navigate('/admin')
                  }}
                  aria-current={isAdminRoute ? 'page' : undefined}
                  className={
                    isAdminRoute
                      ? 'inline-flex items-center gap-1.5 rounded-full bg-slate-deep px-3.5 py-1.5 text-xs font-bold text-white'
                      : 'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold text-slate transition-colors hover:bg-sand hover:text-ember-ink'
                  }
                >
                  <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
                  Admin
                </a>
              )}
              <span className="hidden max-w-[16rem] truncate rounded-full bg-sand px-3 py-1.5 text-xs font-semibold text-slate sm:inline-block">
                {user.email}
              </span>
              <button type="button" onClick={handleLogout} className="btn-secondary px-3.5 py-1.5 text-xs">
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            !isCheckingAuth && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDemo}
                  disabled={isDemoLoading}
                  className="btn-primary px-4 py-2 text-sm"
                  aria-label="Start a live demo session"
                >
                  <span className="relative flex h-2 w-2" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold opacity-75 motion-reduce:animate-none" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-gold" />
                  </span>
                  <span>{isDemoLoading ? 'Starting…' : 'Live demo'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className="rounded-full px-3.5 py-2 text-sm font-bold text-slate transition-colors hover:text-ember-ink"
                >
                  Sign in
                </button>
                <button type="button" onClick={() => setAuthMode('register')} className="btn-secondary hidden px-4 py-2 text-sm sm:inline-flex">
                  Create account
                </button>
              </div>
            )
          )}
        </div>
      </header>

      <main id="main" className={cn('flex flex-1 flex-col', inSession && 'min-h-0')}>
        {isCheckingAuth ? (
          <SoftLoader label="Waking up kastu…" />
        ) : isAdminRoute ? (
          <Suspense fallback={<SoftLoader label="Opening the dashboard…" />}>
            <AdminPage user={user} onSignIn={() => setAuthMode('login')} />
          </Suspense>
        ) : user ? (
          selectedTopic ? (
            <Suspense fallback={<SoftLoader label="Preparing your session…" />}>
              <VoiceSession key={selectedTopic.id} user={user} topic={selectedTopic} onEndSession={() => setSelectedTopic(null)} />
            </Suspense>
          ) : (
            <Dashboard user={user} onSelectTopic={setSelectedTopic} />
          )
        ) : (
          <Landing
            onDemo={handleDemo}
            onSignIn={() => setAuthMode('login')}
            onRegister={() => setAuthMode('register')}
            isDemoLoading={isDemoLoading}
            demoError={demoError}
          />
        )}
      </main>

      {authMode && (
        <Suspense fallback={null}>
          <AuthModal
            key={authMode}
            initialMode={authMode}
            onClose={() => setAuthMode(null)}
            onSuccess={(u) => {
              signedIn(u)
              setSelectedTopic(null)
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

export default App
