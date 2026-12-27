import type { CSSProperties } from 'react'
import {
  AlertCircle,
  AudioLines,
  Compass,
  Hand,
  Keyboard,
  Lightbulb,
  Loader2,
  Mic,
  ScrollText,
  Sparkles,
  Volume2,
} from 'lucide-react'
import { useParallax } from '../hooks/useParallax'
import { Mascot } from './Mascot'
import { SafeImg } from './SafeImg'

interface LandingProps {
  onDemo: () => void
  onSignIn: () => void
  onRegister: () => void
  isDemoLoading: boolean
  demoError: string | null
}

const parallax = (factor: number): CSSProperties => ({
  transform: `translate3d(0, calc(var(--py, 0) * ${factor}px), 0)`,
})

const STEPS = [
  {
    icon: Compass,
    title: 'Pick a topic',
    body: 'Daily life, travel, technology or the workplace — from beginner to advanced.',
  },
  {
    icon: Mic,
    title: 'Hold to speak',
    body: 'Hold the Space bar (or tap the mic) and talk. kastu listens, then answers out loud in a sentence or three.',
  },
  {
    icon: Lightbulb,
    title: 'Collect gentle tips',
    body: 'Grammar suggestions slide in beside the chat after you speak, so the conversation keeps flowing.',
  },
]

const FEATURES = [
  {
    icon: Volume2,
    title: 'Spoken replies',
    body: 'Your speech is transcribed and kastu replies with a synthesized voice, sentence by sentence.',
  },
  {
    icon: Sparkles,
    title: 'Corrections that don’t interrupt',
    body: 'Each tip shows what you said, a more natural version, and a one-line reason.',
  },
  {
    icon: Hand,
    title: 'Talk over it, anytime',
    body: 'Start speaking while kastu is talking and it stops to listen — just like a real conversation.',
  },
  {
    icon: ScrollText,
    title: 'A short recap',
    body: 'At the end you see how long you spoke, how many turns you took and the phrases worth keeping.',
  },
  {
    icon: Keyboard,
    title: 'Keyboard friendly',
    body: 'Push-to-talk on Space, visible focus states, and screen-reader announcements for every state change.',
  },
  {
    icon: AudioLines,
    title: 'Nothing to install',
    body: 'It runs in a modern browser. All you need is a microphone and a few quiet minutes.',
  },
]

/** Layered forest understorey silhouettes for the hero. */
function ForestLayers() {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-10" aria-hidden="true">
      <svg viewBox="0 0 1440 260" preserveAspectRatio="none" className="absolute bottom-0 h-52 w-full sm:h-64" style={parallax(-0.06)}>
        <path
          d="M0 150 C 120 110, 220 140, 330 112 C 450 80, 560 128, 690 104 C 820 80, 930 120, 1060 96 C 1190 72, 1320 112, 1440 92 L1440 260 L0 260 Z"
          fill="#6B7FA3"
          opacity="0.18"
        />
      </svg>
      <svg viewBox="0 0 1440 260" preserveAspectRatio="none" className="absolute bottom-0 h-40 w-full sm:h-52" style={parallax(-0.12)}>
        <path
          d="M0 170 C 90 140, 170 168, 260 146 C 360 122, 440 164, 560 150 C 690 134, 760 170, 880 152 C 1010 132, 1100 168, 1220 148 C 1320 132, 1390 150, 1440 144 L1440 260 L0 260 Z"
          fill="#2F5D50"
          opacity="0.28"
        />
      </svg>
      <svg viewBox="0 0 1440 200" preserveAspectRatio="none" className="absolute bottom-0 h-24 w-full sm:h-32">
        <path
          d="M0 120 C 60 96, 110 118, 160 104 C 220 86, 260 120, 320 112 C 400 100, 450 128, 520 116 C 600 102, 660 130, 740 118 C 820 106, 880 132, 960 120 C 1040 108, 1100 134, 1180 120 C 1260 106, 1330 128, 1440 112 L1440 200 L0 200 Z"
          fill="#2F5D50"
          opacity="0.55"
        />
        <path d="M0 200 L0 160 C 200 150, 420 170, 720 158 C 1000 148, 1240 168, 1440 156 L1440 200 Z" fill="#FBF6EE" />
      </svg>
    </div>
  )
}

/** Concentric "song" arcs radiating from the mascot's beak. */
function SongFlourish() {
  return (
    <svg
      viewBox="0 0 200 200"
      className="motion-decor pointer-events-none absolute -right-14 top-[6%] h-36 w-36 sm:-right-24 sm:h-48 sm:w-48"
      aria-hidden="true"
      fill="none"
      strokeLinecap="round"
    >
      <path d="M40 110 C 60 90, 60 70, 40 50" stroke="#E9B44C" strokeWidth="3" className="animate-pulse" />
      <path d="M62 126 C 92 96, 92 64, 62 34" stroke="#D9692B" strokeWidth="2.5" opacity="0.7" className="animate-pulse [animation-delay:400ms]" />
      <path d="M84 142 C 124 102, 124 58, 84 18" stroke="#6B7FA3" strokeWidth="2" opacity="0.5" className="animate-pulse [animation-delay:800ms]" />
      <g fill="#E9B44C">
        <g className="animate-float-note">
          <circle cx="140" cy="96" r="5" />
          <path d="M144.5 96 V 74 L 156 70" stroke="#E9B44C" strokeWidth="2.4" />
        </g>
        <g className="animate-float-note [animation-delay:1.4s]">
          <circle cx="160" cy="130" r="4" fill="#D9692B" />
          <path d="M163.6 130 V 112" stroke="#D9692B" strokeWidth="2.2" />
        </g>
      </g>
    </svg>
  )
}

export function Landing({ onDemo, onSignIn, onRegister, isDemoLoading, demoError }: LandingProps) {
  const heroRef = useParallax<HTMLElement>()

  return (
    <div className="flex flex-col">
      {/* Hero */}
      <section ref={heroRef} className="relative isolate overflow-hidden" aria-labelledby="hero-title">
        <div className="dawn-sky absolute inset-0 -z-30" aria-hidden="true" />
        <SafeImg
          src="/assets/hero/dawn-forest.webp"
          alt=""
          aria-hidden="true"
          fetchPriority="high"
          decoding="async"
          className="absolute inset-0 -z-30 h-[115%] w-full object-cover object-center"
          style={parallax(0.25)}
          fallback={null}
        />
        {/* scrim keeps text AA-readable over any photo */}
        <div
          className="absolute inset-0 -z-20 bg-linear-to-b from-cream/80 via-cream/70 to-cream/40 lg:bg-linear-to-r lg:from-cream/95 lg:via-cream/75 lg:to-cream/5"
          aria-hidden="true"
        />
        <ForestLayers />

        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 pt-12 pb-36 sm:px-8 sm:pt-16 lg:grid-cols-[1.1fr_0.9fr] lg:pt-20 lg:pb-44">
          <div className="animate-fade-up">
            <p className="eyebrow mb-4">Spoken-English practice, out loud</p>
            <h1 id="hero-title" className="font-display text-[2.6rem] leading-[1.05] font-semibold tracking-tight text-slate-deep sm:text-6xl">
              Speak English with <em className="font-medium text-ember-ink">confidence</em>.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate">
              kastu is a patient voice partner. Talk about everyday topics, hear a natural spoken reply, and
              pick up gentle grammar tips — without the conversation ever stopping.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={onDemo}
                disabled={isDemoLoading}
                className="btn-primary px-7 py-3.5 text-base"
              >
                {isDemoLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                ) : (
                  <Mic className="h-5 w-5" aria-hidden="true" />
                )}
                <span>{isDemoLoading ? 'Starting the live demo…' : 'Start live demo'}</span>
              </button>
              <button type="button" onClick={onRegister} className="btn-secondary px-7 py-3.5 text-base">
                Create account
              </button>
            </div>
            <p className="mt-4 text-sm text-slate-soft">
              Already practising?{' '}
              <button
                type="button"
                onClick={onSignIn}
                className="font-bold text-ember-ink underline decoration-ember/40 underline-offset-4 hover:decoration-ember"
              >
                Sign in
              </button>
              <span aria-hidden="true"> · </span>
              <span>The live demo opens a voice session on a shared account. No sign-up needed.</span>
            </p>
            {demoError && (
              <p role="alert" className="mt-4 flex max-w-lg items-start gap-2 rounded-2xl border border-error/25 bg-error-soft p-3 text-sm text-error">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{demoError}</span>
              </p>
            )}
          </div>

          <div className="relative mx-auto w-full max-w-sm lg:max-w-md" style={parallax(-0.08)}>
            <div
              className="absolute inset-[8%] -z-10 rounded-full bg-[radial-gradient(circle,rgb(233_180_76/0.55)_0%,rgb(251_233_220/0.4)_45%,transparent_70%)] blur-md"
              aria-hidden="true"
            />
            <SongFlourish />
            <Mascot pose="idle" priority alt="Kasturi, kastu’s thrush mascot, perched on a branch" className="aspect-square w-full" />
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-20" aria-labelledby="how-title">
        <p className="eyebrow mb-3">How it works</p>
        <h2 id="how-title" className="font-display text-3xl font-semibold text-slate-deep sm:text-4xl">
          Three steps, one conversation.
        </h2>
        <ol className="mt-10 grid gap-5 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="card relative p-6">
              <span className="absolute right-5 top-4 font-display text-5xl font-semibold text-ember/15" aria-hidden="true">
                {i + 1}
              </span>
              <span className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink">
                <step.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="text-lg font-bold text-slate-deep">
                <span className="sr-only">Step {i + 1}: </span>
                {step.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-soft">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Features */}
      <section className="border-y border-line bg-sand/60" aria-labelledby="features-title">
        <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
          <p className="eyebrow mb-3">What you get</p>
          <h2 id="features-title" className="max-w-2xl font-display text-3xl font-semibold text-slate-deep sm:text-4xl">
            Built for the moment you hesitate before speaking.
          </h2>
          <ul className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex gap-4">
                <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-white text-moss">
                  <f.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-deep">{f.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-soft">{f.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="mx-auto w-full max-w-3xl px-5 py-16 text-center sm:px-8 sm:py-20">
        <h2 className="font-display text-3xl font-semibold text-slate-deep sm:text-4xl">Ready for your first few sentences?</h2>
        <p className="mx-auto mt-3 max-w-lg text-slate-soft">A five-minute chat is a good start. kastu will be here at dawn, and at midnight.</p>
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <button type="button" onClick={onDemo} disabled={isDemoLoading} className="btn-primary px-7 py-3.5 text-base">
            <Mic className="h-5 w-5" aria-hidden="true" />
            <span>Start live demo</span>
          </button>
          <button type="button" onClick={onRegister} className="btn-secondary px-7 py-3.5 text-base">
            Create account
          </button>
        </div>
      </section>

      <footer className="border-t border-line px-5 py-8 text-center text-sm text-slate-soft sm:px-8">
        <p>
          kastu is named after the <span className="font-semibold text-slate">Kasturi</span> — the thrush whose whistling
          song fills Indian forests at dawn.
        </p>
      </footer>
    </div>
  )
}
