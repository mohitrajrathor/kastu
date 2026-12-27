import { Mic, Square } from 'lucide-react'
import { cn } from '../lib/utils'

interface MicButtonProps {
  isRecording: boolean
  disabled?: boolean
  onClick: () => void
  compact?: boolean
}

export function MicButton({ isRecording, disabled = false, onClick, compact = false }: MicButtonProps) {
  return (
    <div className="relative inline-flex items-center justify-center">
      {isRecording && (
        <>
          <span aria-hidden="true" className="motion-decor absolute inset-0 rounded-full bg-ember/40 animate-ripple" />
          <span
            aria-hidden="true"
            className="motion-decor absolute inset-0 rounded-full bg-ember/30 animate-ripple"
            style={{ animationDelay: '0.6s' }}
          />
        </>
      )}
      <button
        type="button"
        data-ptt=""
        disabled={disabled}
        onClick={onClick}
        aria-pressed={isRecording}
        aria-label={isRecording ? 'Stop speaking' : 'Start speaking'}
        className={cn(
          'relative z-10 flex items-center justify-center rounded-full text-white transition-all duration-200',
          compact ? 'h-14 w-14' : 'h-20 w-20',
          'focus-visible:outline-offset-4',
          isRecording
            ? 'bg-slate-deep shadow-[0_0_0_6px_rgb(217_105_43/0.25)] hover:bg-slate'
            : 'bg-ember-deep shadow-glow hover:-translate-y-0.5 hover:bg-ember-deeper active:translate-y-0',
          disabled && 'cursor-not-allowed opacity-50 shadow-none hover:translate-y-0',
        )}
      >
        {isRecording ? (
          <Square className={cn(compact ? 'h-5 w-5' : 'h-7 w-7', 'fill-current')} strokeWidth={2.2} aria-hidden="true" />
        ) : (
          <Mic className={compact ? 'h-6 w-6' : 'h-8 w-8'} strokeWidth={2.2} aria-hidden="true" />
        )}
      </button>
    </div>
  )
}
