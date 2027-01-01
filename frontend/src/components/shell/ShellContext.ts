import { createContext, useContext, useLayoutEffect } from 'react'
import type { Topic, User } from '../../types'
import type { Profile } from '../../types/learning'

export interface ShellValue {
  user: User
  /** null until loaded, or when /api/me/profile failed */
  profile: Profile | null
  profileStatus: 'loading' | 'ready' | 'error'
  refreshProfile: () => void
  setProfile: (p: Profile) => void
  /** lock the app to the viewport and hide the tab bar (live voice sessions) */
  enterImmersive: () => () => void
  /** free-talk topic chosen on /talk (or by the live demo) */
  talkTopic: Topic | null
  setTalkTopic: (t: Topic | null) => void
  signOut: () => void
}

export const ShellContext = createContext<ShellValue | null>(null)

export function useShell(): ShellValue {
  const v = useContext(ShellContext)
  if (!v) throw new Error('useShell must be used inside the app shell')
  return v
}

export function useProfile(): Profile | null {
  return useShell().profile
}

/** While `active`, the shell becomes a fixed single screen (no page scroll, no tab bar). */
export function useImmersive(active: boolean) {
  const { enterImmersive } = useShell()
  useLayoutEffect(() => {
    if (!active) return
    return enterImmersive()
  }, [active, enterImmersive])
}
