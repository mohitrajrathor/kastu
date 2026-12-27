import { useEffect } from 'react'
import { SafeImg } from './SafeImg'
import { ThrushIllustration, type ThrushPose } from './ThrushIllustration'
import { cn } from '../lib/utils'
import { MASCOT_POSES, mascotSrc } from '../lib/mascot'

interface MascotProps {
  pose: ThrushPose
  className?: string
  alt?: string
  /** warm the browser cache for every pose (voice session) */
  preloadAll?: boolean
  priority?: boolean
}

export function Mascot({ pose, className, alt = '', preloadAll = false, priority = false }: MascotProps) {
  useEffect(() => {
    if (!preloadAll) return
    for (const p of MASCOT_POSES) {
      const img = new Image()
      img.decoding = 'async'
      img.src = mascotSrc(p)
    }
  }, [preloadAll])

  return (
    <div className={cn('relative', className)}>
      <SafeImg
        key={pose}
        src={mascotSrc(pose)}
        alt={alt}
        width={512}
        height={512}
        decoding="async"
        fetchPriority={priority ? 'high' : 'auto'}
        className="h-full w-full object-contain animate-fade-in drop-shadow-[0_18px_24px_rgb(35_43_55/0.18)]"
        fallback={<ThrushIllustration pose={pose} className="h-full w-full" title={alt || undefined} />}
      />
    </div>
  )
}
