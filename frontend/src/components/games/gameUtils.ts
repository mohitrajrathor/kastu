/** Typing in a field must never trigger game or review shortcuts. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return Boolean(target.closest('input, textarea, select'))
}

/** Space belongs to the focused control (buttons, links) when there is one. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return isTypingTarget(target) || Boolean(target.closest('button, a[href], [role="button"], [role="radio"], [role="tab"]'))
}

export function clock(totalSec: number): string {
  const s = Math.max(0, Math.ceil(totalSec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const GAME_META = {
  'word-sprint': {
    title: 'Word Sprint',
    href: '/games/word-sprint',
    blurb: '60 seconds, 20 words. Pick the right meaning as fast as you can.',
  },
  'phrase-match': {
    title: 'Phrase Match',
    href: '/games/phrase-match',
    blurb: 'Six situations, six phrases. Pair each moment with what you would say.',
  },
} as const
