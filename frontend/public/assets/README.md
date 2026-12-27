# kastu image assets

The UI references the files below. **All of them are optional** — every
reference degrades gracefully (inline SVG thrush, CSS dawn gradient, SVG paper
noise, or a lucide icon) when a file is missing, so the app works before the
art is generated. Generation prompts live in `.scratch/prompt.md`.

| Path | Used by | Suggested size / format | Fallback when missing |
| --- | --- | --- | --- |
| `mascot/kasturi-idle.png` | Landing hero, voice session (idle) | 1024×1024, transparent PNG | Inline SVG thrush (`ThrushIllustration`) |
| `mascot/kasturi-listening.png` | Voice session while recording | 1024×1024, transparent PNG | Inline SVG, "listening" pose |
| `mascot/kasturi-thinking.png` | Voice session while processing, empty states | 1024×1024, transparent PNG | Inline SVG, head tilt + dots |
| `mascot/kasturi-speaking.png` | Voice session while kastu speaks | 1024×1024, transparent PNG | Inline SVG, open beak + song notes |
| `mascot/kasturi-celebrate.png` | Session summary modal | 1024×1024, transparent PNG | Inline SVG, celebrate pose |
| `mascot/kasturi-wave.png` | Dashboard greeting, auth modal | 1024×1024, transparent PNG | Inline SVG, wing-wave pose |
| `hero/dawn-forest.webp` | Landing hero background | 2400×1350, WebP (< 250 kB) | CSS dawn-sky gradient + SVG forest layers |
| `emoji/great.png` | Summary stats | 96×96, transparent PNG | lucide `Sparkles` |
| `emoji/oops.png` | (reserved for error tips) | 96×96, transparent PNG | lucide icon |
| `emoji/tip.png` | Grammar cards | 96×96, transparent PNG | lucide `Lightbulb` |
| `emoji/streak.png` | Summary stats (turns) | 96×96, transparent PNG | lucide `MessageCircle` |
| `emoji/star.png` | Summary stats (duration) | 96×96, transparent PNG | lucide `Clock` |
| `emoji/mic.png` | Empty conversation state | 96×96, transparent PNG | Thrush logo mark |
| `texture/paper-grain.png` | Full-page paper texture overlay (multiply, 35%) | 512×512 seamless tile, greyscale PNG | Inline SVG turbulence noise |
| `og/og-image.png` | Open Graph / Twitter card (`index.html`) | 1200×630 PNG | none (social previews show text only) |

`/favicon.svg` (thrush silhouette) lives at the root of `public/`.
