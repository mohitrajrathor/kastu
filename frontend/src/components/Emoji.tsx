import type { ComponentType } from 'react'
import { SafeImg } from './SafeImg'
import { cn } from '../lib/utils'

export type EmojiName = 'great' | 'oops' | 'tip' | 'streak' | 'star' | 'mic'

interface EmojiProps {
  name: EmojiName
  /** icon (e.g. lucide) shown when the PNG is missing */
  icon: ComponentType<{ className?: string; strokeWidth?: number }>
  className?: string
  iconClassName?: string
}

/** Decorative brand emoji (PNG) with an icon fallback. */
export function Emoji({ name, icon: Icon, className = 'h-6 w-6', iconClassName }: EmojiProps) {
  return (
    <SafeImg
      src={`/assets/emoji/${name}.png`}
      alt=""
      aria-hidden="true"
      width={48}
      height={48}
      loading="lazy"
      decoding="async"
      className={cn('object-contain', className)}
      fallback={
        <span aria-hidden="true" className={cn('inline-flex items-center justify-center', className)}>
          <Icon className={cn('h-full w-full p-0.5', iconClassName)} strokeWidth={2.2} />
        </span>
      }
    />
  )
}
