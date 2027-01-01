import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type LazyExoticComponent } from 'react'
import {
  BookOpen,
  ChartLine,
  ChevronDown,
  Crown,
  Drama,
  Ellipsis,
  Flame,
  Gamepad2,
  LayoutDashboard,
  Layers,
  LogOut,
  MessagesSquare,
  Mic,
  Settings,
  Sun,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { Topic, User } from '../../types'
import type { Profile } from '../../types/learning'
import { getProfile } from '../../lib/learning'
import { matchRoutes, usePathname, type RouteParams } from '../../lib/router'
import { cn } from '../../lib/utils'
import { ThrushMark } from '../ThrushMark'
import { ThrushIllustration } from '../ThrushIllustration'
import { Link } from '../learn/ui'
import { ShellContext, type ShellValue } from './ShellContext'

export interface PageProps {
  params: RouteParams
}

type PageComponent = LazyExoticComponent<ComponentType<PageProps>>

const page = (load: () => Promise<{ default: ComponentType<PageProps> }>): PageComponent => lazy(load)

const AdminPage = lazy(() => import('../../admin/AdminPage'))

const ROUTES: { path: string; component: PageComponent; label: string }[] = [
  { path: '/', component: page(() => import('../../pages/TodayPage')), label: 'Opening today…' },
  { path: '/onboarding', component: page(() => import('../../pages/OnboardingPage')), label: 'Preparing your check-in…' },
  { path: '/feed', component: page(() => import('../../pages/FeedPage')), label: 'Finding articles…' },
  { path: '/practice/:id', component: page(() => import('../../pages/PracticePage')), label: 'Opening your practice…' },
  { path: '/review', component: page(() => import('../../pages/ReviewPage')), label: 'Shuffling your cards…' },
  { path: '/games', component: page(() => import('../../pages/GamesPage')), label: 'Opening the games…' },
  { path: '/games/word-sprint', component: page(() => import('../../pages/WordSprintPage')), label: 'Getting the words ready…' },
  { path: '/games/phrase-match', component: page(() => import('../../pages/PhraseMatchPage')), label: 'Getting the phrases ready…' },
  { path: '/leaderboard', component: page(() => import('../../pages/LeaderboardPage')), label: 'Loading the leaderboard…' },
  { path: '/community', component: page(() => import('../../pages/CommunityPage')), label: 'Opening the community…' },
  { path: '/progress', component: page(() => import('../../pages/ProgressPage')), label: 'Adding up your progress…' },
  { path: '/scenarios', component: page(() => import('../../pages/ScenariosPage')), label: 'Loading scenarios…' },
  { path: '/scenarios/:id', component: page(() => import('../../pages/ScenarioPage')), label: 'Setting the scene…' },
  { path: '/lessons', component: page(() => import('../../pages/LessonsPage')), label: 'Loading lessons…' },
  { path: '/lessons/:id', component: page(() => import('../../pages/LessonPage')), label: 'Opening the lesson…' },
  { path: '/talk', component: page(() => import('../../pages/TalkPage')), label: 'Preparing free talk…' },
  { path: '/pro', component: page(() => import('../../pages/ProPage')), label: 'Loading plans…' },
  { path: '/settings', component: page(() => import('../../pages/SettingsPage')), label: 'Opening settings…' },
]

const NotFoundPage = page(() => import('../../pages/NotFoundPage'))

interface NavItem {
  href: string
  label: string
  icon: LucideIcon
  /** other path prefixes that light this item up */
  also?: string[]
}

const PRIMARY: NavItem[] = [
  { href: '/', label: 'Today', icon: Sun },
  { href: '/feed', label: 'Practice', icon: BookOpen, also: ['/practice'] },
  { href: '/review', label: 'Review', icon: Layers },
  { href: '/games', label: 'Games', icon: Gamepad2, also: ['/leaderboard'] },
  { href: '/progress', label: 'Progress', icon: ChartLine },
]

const MORE: NavItem[] = [
  { href: '/scenarios', label: 'Scenarios', icon: Drama },
  { href: '/lessons', label: 'Lessons', icon: MessagesSquare },
  { href: '/talk', label: 'Free talk', icon: Mic },
  { href: '/community', label: 'Community', icon: Users },
  { href: '/settings', label: 'Settings', icon: Settings },
]

function isActive(item: NavItem, path: string): boolean {
  const prefixes = [item.href, ...(item.also ?? [])]
  return prefixes.some((p) => (p === '/' ? path === '/' : path === p || path.startsWith(`${p}/`)))
}

export function SoftLoader({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24" role="status">
      <ThrushIllustration pose="thinking" perch={false} className="h-20 w-20" />
      <p className="text-sm font-semibold text-slate-soft">{label}</p>
    </div>
  )
}

function MoreMenu({ items, path }: { items: NavItem[]; path: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const active = items.some((i) => isActive(i, path))

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-bold transition-colors',
          active ? 'bg-sand text-slate-deep' : 'text-slate hover:bg-sand hover:text-ember-ink',
        )}
      >
        More
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <ul className="absolute right-0 top-full z-50 mt-2 w-52 rounded-2xl border border-line bg-white p-1.5 shadow-lift animate-fade-in">
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => setOpen(false)}
                aria-current={isActive(item, path) ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold transition-colors',
                  isActive(item, path) ? 'bg-ember-soft text-ember-ink' : 'text-slate hover:bg-sand',
                )}
              >
                <item.icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function MobileSheet({ items, path, onClose }: { items: NavItem[]; path: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="More pages">
      <button type="button" aria-label="Close menu" className="absolute inset-0 bg-slate-deep/40 backdrop-blur-sm" onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 rounded-t-[2rem] border-t border-line bg-cream p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lift animate-fade-up">
        <div className="mb-3 flex items-center justify-between px-1">
          <p className="font-display text-lg font-semibold text-slate-deep">More</p>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-slate hover:bg-sand" aria-label="Close menu">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <ul className="grid grid-cols-3 gap-2">
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onClose}
                aria-current={isActive(item, path) ? 'page' : undefined}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-xs font-bold',
                  isActive(item, path) ? 'border-ember/40 bg-ember-soft text-ember-ink' : 'border-line bg-white/80 text-slate',
                )}
              >
                <item.icon className="h-5 w-5" aria-hidden="true" />
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

interface AppShellProps {
  user: User
  onSignOut: () => void
  talkTopic: Topic | null
  setTalkTopic: (t: Topic | null) => void
  onSignIn: () => void
}

export function AppShell({ user, onSignOut, talkTopic, setTalkTopic, onSignIn }: AppShellProps) {
  const path = usePathname()
  const [profile, setProfileState] = useState<Profile | null>(null)
  const [profileStatus, setProfileStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [profileEpoch, setProfileEpoch] = useState(0)
  const [immersiveCount, setImmersiveCount] = useState(0)
  const [sheetOpen, setSheetOpen] = useState(false)
  const immersive = immersiveCount > 0

  useEffect(() => {
    let cancelled = false
    getProfile()
      .then((p) => {
        if (cancelled) return
        setProfileState(p)
        setProfileStatus('ready')
      })
      .catch(() => {
        if (!cancelled) setProfileStatus((s) => (s === 'ready' ? s : 'error'))
      })
    return () => {
      cancelled = true
    }
  }, [user.userId, profileEpoch])

  const refreshProfile = useCallback(() => setProfileEpoch((n) => n + 1), [])
  const setProfile = useCallback((p: Profile) => {
    setProfileState(p)
    setProfileStatus('ready')
  }, [])
  const enterImmersive = useCallback(() => {
    setImmersiveCount((n) => n + 1)
    return () => setImmersiveCount((n) => Math.max(0, n - 1))
  }, [])
  const closeSheet = useCallback(() => setSheetOpen(false), [])

  const value = useMemo<ShellValue>(
    () => ({
      user,
      profile,
      profileStatus,
      refreshProfile,
      setProfile,
      enterImmersive,
      talkTopic,
      setTalkTopic,
      signOut: onSignOut,
    }),
    [user, profile, profileStatus, refreshProfile, setProfile, enterImmersive, talkTopic, setTalkTopic, onSignOut],
  )

  const isAdmin = user.role === 'admin'
  const more = isAdmin ? [...MORE, { href: '/admin', label: 'Admin dashboard', icon: LayoutDashboard }] : MORE
  const mobileMore = [PRIMARY[4], ...more]
  const isAdminRoute = path === '/admin'
  const match = isAdminRoute ? null : matchRoutes(ROUTES, path)
  const Current = match?.route.component ?? NotFoundPage
  const streak = profile?.streak.current ?? 0

  return (
    <ShellContext.Provider value={value}>
      <div className={cn('flex flex-col text-slate-deep', immersive ? 'h-dvh overflow-hidden' : 'min-h-dvh')}>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:font-bold focus:shadow-lift"
        >
          Skip to content
        </a>

        <header className="sticky top-0 z-40 shrink-0 border-b border-line/70 bg-cream/80 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-3 sm:px-8">
            <div className="flex min-w-0 items-center gap-5">
              <Link href="/" className="flex shrink-0 items-center gap-2 rounded-full" aria-label="kastu home">
                <ThrushMark className="h-8 w-8" />
                <span className="kastu-wordmark text-2xl">kastu</span>
              </Link>
              <nav aria-label="Main" className="hidden items-center gap-0.5 lg:flex">
                {PRIMARY.map((item) => {
                  const on = isActive(item, path)
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={on ? 'page' : undefined}
                      className={cn(
                        'rounded-full px-3 py-1.5 text-sm font-bold transition-colors',
                        on ? 'bg-slate-deep text-cream' : 'text-slate hover:bg-sand hover:text-ember-ink',
                      )}
                    >
                      {item.label}
                    </Link>
                  )
                })}
                <MoreMenu items={more} path={path} />
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {profile && (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-ember-soft px-2.5 py-1.5 text-xs font-bold text-ember-ink"
                  title={`${streak}-day streak`}
                >
                  <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                  {streak}
                  <span className="sr-only">-day streak</span>
                </span>
              )}
              {profile && !profile.isPro && (
                <Link
                  href="/pro"
                  className="hidden items-center gap-1 rounded-full border border-gold/60 bg-gold-soft px-3 py-1.5 text-xs font-bold text-slate-deep transition-colors hover:border-ember sm:inline-flex"
                >
                  <Crown className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
                  Go Pro
                </Link>
              )}
              {isAdmin && (
                <Link
                  href="/admin"
                  aria-current={isAdminRoute ? 'page' : undefined}
                  className={
                    isAdminRoute
                      ? 'hidden items-center gap-1.5 rounded-full bg-slate-deep px-3.5 py-1.5 text-xs font-bold text-white sm:inline-flex'
                      : 'hidden items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold text-slate transition-colors hover:bg-sand hover:text-ember-ink sm:inline-flex'
                  }
                >
                  <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
                  Admin
                </Link>
              )}
              <span className="hidden max-w-[12rem] truncate rounded-full bg-sand px-3 py-1.5 text-xs font-semibold text-slate xl:inline-block">
                {user.email}
              </span>
              <button type="button" onClick={onSignOut} className="btn-secondary px-3.5 py-1.5 text-xs">
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="max-[359px]:sr-only">Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        <main
          id="main"
          className={cn('flex flex-1 flex-col', immersive ? 'min-h-0' : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0')}
        >
          {isAdminRoute ? (
            <Suspense fallback={<SoftLoader label="Opening the dashboard…" />}>
              <AdminPage user={user} onSignIn={onSignIn} />
            </Suspense>
          ) : (
            <Suspense fallback={<SoftLoader label={match?.route.label ?? 'Loading…'} />}>
              <Current key={match?.route.path ?? 'not-found'} params={match?.params ?? {}} />
            </Suspense>
          )}
        </main>

        {!immersive && (
          <nav
            aria-label="Tabs"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-cream/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
          >
            <ul className="mx-auto grid max-w-lg grid-cols-5">
              {PRIMARY.slice(0, 4).map((item) => {
                const on = isActive(item, path)
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={on ? 'page' : undefined}
                      className={cn(
                        'flex flex-col items-center gap-0.5 py-2 text-[11px] font-bold transition-colors',
                        on ? 'text-ember-ink' : 'text-slate-soft hover:text-slate-deep',
                      )}
                    >
                      <item.icon className={cn('h-5 w-5', on && 'stroke-[2.4]')} aria-hidden="true" />
                      {item.label}
                    </Link>
                  </li>
                )
              })}
              <li>
                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  aria-expanded={sheetOpen}
                  className={cn(
                    'flex w-full flex-col items-center gap-0.5 py-2 text-[11px] font-bold transition-colors',
                    mobileMore.some((i) => isActive(i, path)) ? 'text-ember-ink' : 'text-slate-soft hover:text-slate-deep',
                  )}
                >
                  <Ellipsis className="h-5 w-5" aria-hidden="true" />
                  More
                </button>
              </li>
            </ul>
          </nav>
        )}
        {sheetOpen && <MobileSheet items={mobileMore} path={path} onClose={closeSheet} />}
      </div>
    </ShellContext.Provider>
  )
}

export default AppShell
