import { useEffect, useRef } from 'react'

/**
 * Writes the page scroll offset into a `--py` CSS variable on the element,
 * so children can translate by `calc(var(--py) * 0.2px)`. Disabled when the
 * user prefers reduced motion.
 */
export function useParallax<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0

    const update = () => {
      raf = 0
      el.style.setProperty('--py', String(Math.min(window.scrollY, 1200)))
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    const attach = () => {
      if (media.matches) {
        window.removeEventListener('scroll', onScroll)
        el.style.setProperty('--py', '0')
      } else {
        window.addEventListener('scroll', onScroll, { passive: true })
        update()
      }
    }
    attach()
    media.addEventListener?.('change', attach)
    return () => {
      window.removeEventListener('scroll', onScroll)
      media.removeEventListener?.('change', attach)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  return ref
}
