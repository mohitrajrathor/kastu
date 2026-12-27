import { cn } from '../lib/utils'

/** Tiny thrush silhouette used as the logo mark (matches public/favicon.svg). */
export function ThrushMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('h-7 w-7', className)} aria-hidden="true">
      <path d="M9 19 L2.5 24.5 L4.5 26 L12 22 Z" fill="#3D4A5C" />
      <path d="M8 18 C 8 12.5, 13 10, 18 11 C 23 12, 24.5 17, 22 21 C 19.5 24.5, 13 25, 10 22.5 C 8.6 21.3, 8 19.8, 8 18 Z" fill="#F1E8DA" />
      <path d="M8.5 17.5 C 10 13.5, 15 13, 18.5 15 C 17 19.5, 13.5 22.5, 9.5 22.5 C 8.2 21, 8 19.2, 8.5 17.5 Z" fill="#3D4A5C" />
      <circle cx="20" cy="10.5" r="5" fill="#D9692B" />
      <circle cx="21.7" cy="9.6" r="1" fill="#232B37" />
      <path d="M24.6 9.4 L28.5 10.6 L24.6 11.8 Z" fill="#232B37" />
    </svg>
  )
}
