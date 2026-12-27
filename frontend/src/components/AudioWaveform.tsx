import { useEffect, useRef } from 'react'
import { cn } from '../lib/utils'

export type WaveMode = 'idle' | 'listening' | 'thinking' | 'speaking'

interface AudioWaveformProps {
  mode: WaveMode
  /** mic analyser while listening, agent-output analyser while speaking */
  analyser: AnalyserNode | null
  className?: string
}

const COLORS: Record<WaveMode, [string, string]> = {
  idle: ['#CDBFA9', '#E4D8C6'],
  listening: ['#3D4A5C', '#6B7FA3'],
  thinking: ['#6B7FA3', '#A9B5CC'],
  speaking: ['#D9692B', '#E9B44C'],
}

/**
 * A "birdsong" visualiser: three soft, overlapping sine phrases whose
 * amplitude follows the live audio level.
 */
export function AudioWaveform({ mode, analyser, className }: AudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null
    const [c1, c2] = COLORS[mode]
    let raf = 0
    let t = 0
    let level = mode === 'idle' ? 0.05 : 0.15

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    ro?.observe(canvas)

    const draw = () => {
      const w = canvas.clientWidth || 320
      const h = canvas.clientHeight || 72

      let target = 0.05
      if (analyser && data && (mode === 'listening' || mode === 'speaking')) {
        analyser.getByteFrequencyData(data)
        const n = Math.max(1, Math.floor(data.length * 0.6))
        let sum = 0
        for (let i = 0; i < n; i++) sum += data[i]
        target = Math.min(1, (sum / n / 255) * 2.4)
      }
      // speech-synthesis fallback isn't routed through Web Audio: keep the song moving
      if (mode === 'speaking' && target < 0.04) target = 0.38 + 0.22 * Math.sin(t * 2.3)
      if (mode === 'listening' && target < 0.06) target = 0.06
      if (mode === 'thinking') target = 0.14 + 0.06 * Math.sin(t * 3)
      level += (target - level) * 0.16

      ctx.clearRect(0, 0, w, h)
      const gradient = ctx.createLinearGradient(0, 0, w, 0)
      gradient.addColorStop(0, c2)
      gradient.addColorStop(0.5, c1)
      gradient.addColorStop(1, c2)

      for (let layer = 0; layer < 3; layer++) {
        ctx.beginPath()
        const freq = 1.6 + layer * 0.85
        const speed = 1.4 + layer * 0.55
        const amp = level * (h / 2 - 4) * (1 - layer * 0.28)
        for (let x = 0; x <= w; x += 2) {
          const nx = x / w
          const envelope = Math.pow(Math.sin(Math.PI * nx), 1.6)
          const y = h / 2 + Math.sin(nx * freq * Math.PI * 2 + t * speed + layer * 1.3) * envelope * amp
          if (x === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.strokeStyle = gradient
        ctx.globalAlpha = 1 - layer * 0.3
        ctx.lineWidth = 2.6 - layer * 0.6
        ctx.lineCap = 'round'
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      t += mode === 'idle' ? 0.012 : 0.03
      if (!reduceMotion) raf = requestAnimationFrame(draw)
    }
    draw()

    return () => {
      cancelAnimationFrame(raf)
      ro?.disconnect()
    }
  }, [mode, analyser])

  return (
    <canvas
      ref={canvasRef}
      className={cn('h-[72px] w-full max-w-sm', className)}
      aria-hidden="true"
    />
  )
}
