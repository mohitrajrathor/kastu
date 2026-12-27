import type { ThrushPose } from '../components/ThrushIllustration'
import type { VoiceState } from '../types'

export const MASCOT_POSES: ThrushPose[] = ['idle', 'listening', 'thinking', 'speaking', 'celebrate', 'wave']

export function mascotSrc(pose: ThrushPose): string {
  return `/assets/mascot/kasturi-${pose}.png`
}

export function poseForVoiceState(state: VoiceState): ThrushPose {
  switch (state) {
    case 'LISTENING':
      return 'listening'
    case 'PROCESSING':
      return 'thinking'
    case 'SPEAKING':
      return 'speaking'
    default:
      return 'idle'
  }
}
