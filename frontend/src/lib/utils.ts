import { clsx, type ClassValue } from 'clsx'

/**
 * Join class names. (tailwind-merge was dropped: ~8 kB gzip in the entry
 * chunk for conflict resolution we don't need — callers avoid conflicting utilities.)
 */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}
