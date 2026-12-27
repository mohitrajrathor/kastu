import { useId } from 'react'
import { cn } from '../lib/utils'

export type ThrushPose = 'idle' | 'listening' | 'thinking' | 'speaking' | 'celebrate' | 'wave'

interface ThrushIllustrationProps {
  pose?: ThrushPose
  className?: string
  /** draw the branch the bird perches on */
  perch?: boolean
  title?: string
}

/**
 * Hand-drawn stylised Kasturi (orange-headed thrush): ember head and breast,
 * slate wings with a cream wing-bar, cream belly. Used whenever the mascot
 * PNGs are missing.
 */
export function ThrushIllustration({ pose = 'idle', className, perch = true, title }: ThrushIllustrationProps) {
  const uid = useId().replace(/:/g, '')
  const g = (name: string) => `${name}-${uid}`
  const beakOpen = pose === 'speaking' || pose === 'celebrate'

  return (
    <svg
      viewBox="0 0 200 200"
      className={cn('overflow-visible', className)}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={g('breast')} x1="0.95" y1="0.05" x2="0.25" y2="1">
          <stop offset="0" stopColor="#E0773A" />
          <stop offset="0.42" stopColor="#EFA36B" />
          <stop offset="0.72" stopColor="#FBF6EE" />
          <stop offset="1" stopColor="#F1E8DA" />
        </linearGradient>
        <radialGradient id={g('head')} cx="0.38" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#EC8A4B" />
          <stop offset="0.6" stopColor="#D9692B" />
          <stop offset="1" stopColor="#B5531F" />
        </radialGradient>
        <linearGradient id={g('wing')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4A586C" />
          <stop offset="0.55" stopColor="#3D4A5C" />
          <stop offset="1" stopColor="#232B37" />
        </linearGradient>
      </defs>

      {perch && (
        <g>
          <path d="M6 172 C 56 160, 118 176, 196 160" fill="none" stroke="#3D4A5C" strokeWidth="6" strokeLinecap="round" />
          <path d="M150 166 C 160 150, 178 146, 190 150 C 180 160, 166 166, 150 166 Z" fill="#2F5D50" />
          <path d="M30 168 C 22 152, 8 150, 0 154 C 8 164, 18 168, 30 168 Z" fill="#2F5D50" opacity="0.85" />
          <path d="M120 170 C 126 182, 140 186, 150 184 C 144 176, 132 170, 120 170 Z" fill="#2F5D50" opacity="0.7" />
        </g>
      )}

      <g
        className={cn(
          'origin-bottom [transform-box:fill-box]',
          pose === 'idle' && 'animate-breathe',
          pose === 'listening' && 'animate-bob',
          pose === 'celebrate' && 'animate-bob',
        )}
      >
        {/* legs */}
        <path d="M94 148 L90 168 M106 150 L106 168" stroke="#5A6577" strokeWidth="3.2" strokeLinecap="round" />
        {/* tail */}
        <path d="M66 128 L18 158 C 22 166, 28 168, 34 166 L78 142 Z" fill={`url(#${g('wing')})`} />
        {/* body */}
        <path
          d="M58 118 C 58 88, 92 72, 120 80 C 148 88, 154 120, 140 140 C 126 158, 86 162, 68 148 C 58 140, 56 130, 58 118 Z"
          fill={`url(#${g('breast')})`}
        />
        {/* wing */}
        <g className={cn(pose === 'wave' && 'origin-top-right animate-tilt [transform-box:fill-box]')}>
          <path
            d="M58 112 C 68 90, 100 86, 122 100 C 114 126, 92 146, 62 148 C 52 138, 52 124, 58 112 Z"
            fill={`url(#${g('wing')})`}
          />
          <path d="M68 116 C 82 106, 100 104, 114 107" fill="none" stroke="#FBF6EE" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M66 128 C 80 122, 94 120, 106 122" fill="none" stroke="#6B7FA3" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
          <path d="M66 138 C 76 134, 86 133, 96 134" fill="none" stroke="#6B7FA3" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
        </g>
        {/* head */}
        <g className={cn('origin-bottom-left [transform-box:fill-box]', pose === 'thinking' && 'animate-tilt')}>
          <circle cx="128" cy="70" r="25" fill={`url(#${g('head')})`} />
          <path d="M122 80 Q 125 89 120 96" fill="none" stroke="#8A3A14" strokeWidth="2.4" strokeLinecap="round" opacity="0.55" />
          <path d="M136 82 Q 140 90 137 97" fill="none" stroke="#8A3A14" strokeWidth="2" strokeLinecap="round" opacity="0.4" />
          <circle cx="137" cy="66" r="5.6" fill="#FBF6EE" opacity="0.6" />
          <circle cx="137" cy="66" r="4.2" fill="#232B37" />
          <circle cx="138.6" cy="64.4" r="1.4" fill="#FFFFFF" />
          {beakOpen ? (
            <>
              <path d="M151 64 L170 66 L151 71 Z" fill="#232B37" />
              <path d="M151 74 L165 81 L150 77 Z" fill="#3D4A5C" />
            </>
          ) : (
            <path d="M151 66 L169 71 L151 76 Z" fill="#232B37" />
          )}
        </g>
      </g>

      {/* song notes */}
      {(pose === 'speaking' || pose === 'celebrate') && (
        <g className="motion-decor" fill="#E9B44C">
          <g className="animate-float-note" style={{ animationDelay: '0s' }}>
            <circle cx="178" cy="54" r="4" />
            <path d="M181.5 54 V 38 L 190 35" stroke="#E9B44C" strokeWidth="2" fill="none" strokeLinecap="round" />
          </g>
          <g className="animate-float-note" style={{ animationDelay: '1.1s' }}>
            <circle cx="186" cy="74" r="3.4" fill="#D9692B" />
            <path d="M189 74 V 60" stroke="#D9692B" strokeWidth="2" fill="none" strokeLinecap="round" />
          </g>
          <g className="animate-float-note" style={{ animationDelay: '2.1s' }}>
            <circle cx="172" cy="40" r="3" fill="#6B7FA3" />
            <path d="M174.6 40 V 28" stroke="#6B7FA3" strokeWidth="1.8" fill="none" strokeLinecap="round" />
          </g>
        </g>
      )}
      {pose === 'listening' && (
        <g className="motion-decor" fill="none" stroke="#6B7FA3" strokeWidth="2.4" strokeLinecap="round">
          <path d="M100 54 C 104 46, 104 38, 100 30" className="animate-pulse" />
          <path d="M92 58 C 98 46, 98 34, 92 22" className="animate-pulse" opacity="0.6" />
        </g>
      )}
      {pose === 'thinking' && (
        <g className="motion-decor" fill="#6B7FA3">
          <circle cx="160" cy="36" r="3.2" className="animate-dot" />
          <circle cx="171" cy="30" r="3.2" className="animate-dot" style={{ animationDelay: '0.15s' }} />
          <circle cx="182" cy="24" r="3.2" className="animate-dot" style={{ animationDelay: '0.3s' }} />
        </g>
      )}
    </svg>
  )
}
