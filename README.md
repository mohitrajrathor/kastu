# kastu

**Speak English out loud with a patient partner, and get grammar tips on screen without being interrupted.**

[![Live demo](https://img.shields.io/badge/▶_Live_demo-kastu.vercel.app-D9692B?style=for-the-badge)](https://kastu.vercel.app)
[![API health](https://img.shields.io/badge/API-Cloud_Run-3D4A5C?style=for-the-badge)](https://kastu-api-zkayds4icq-el.a.run.app/api/health)
[![CI](https://img.shields.io/github/actions/workflow/status/mohitrajrathor/kastu/ci.yml?style=for-the-badge&label=CI)](https://github.com/mohitrajrathor/kastu/actions)

Open the site and press **Live demo**. No sign-up. Then either switch on **Hands-free** and just talk, or hold Space while you speak. Use Chrome or Edge with a microphone.

[![kastu catching a tense mistake live and replying in 827 ms](screenshots/demo.gif)](screenshots/demo.mp4)

**[Watch the 44-second demo with sound](screenshots/demo.mp4).** It's three hands-free turns on the live site: two with mistakes and one without. The replies, corrections and "replied in" times are real production output, recorded in one take and cut only to remove the gaps between turns. The learner's voice is Groq's Orpheus TTS reading sentences I wrote with deliberate mistakes, fed into Chrome as a fake microphone.

---

## Why I built this

Plenty of learners in India read and write English well but freeze when they have to speak it. Practising with a person feels high-stakes, and most apps either correct you mid-sentence or make you type.

kastu talks to you like a patient teacher and keeps the detail on screen:

- **The voice** breaks the ice. It greets you first, remembers what you talked about last time, and makes things easier if you go quiet. It replies in one to three short sentences and usually asks you something back. When you make a mistake that matters, it reacts to what you said, gives one quick tip with the whole sentence said correctly ("Quick one: say 'I have been working here for five years'"), and carries on. It praises you when you fix a mistake yourself, it doesn't repeat a tip you've just had, and it teaches a word when you ask what it means.
- **The screen** shows everything you could have said better ("I am working here since five years" → "I have been working here for five years") about a second after you finish the sentence. The words you got wrong are underlined in your own message, the fix sits right under it, and a **Live feedback** panel keeps the latest corrections large with a one-line reason.

You can take turns two ways. **Hands-free**: a small voice-activity model in the browser notices when you start and stop talking. **Push-to-talk**: hold Space or the mic. The whole session fits on one screen, so the feedback never ends up below the fold.

The name comes from the *Kasturi*, the Indian thrush whose whistling song you hear in forests at dawn. The colours in the UI (burnt orange head, slate wings, cream belly) come from the bird.

![voice session](screenshots/session.jpg)

---

## Measured results

All numbers below were measured on 27 Dec 2026 against the deployed stack (Cloud Run in `asia-south1`, Groq free tier), unless noted. Sample sizes are small because the Groq free tier only allows 100 text-to-speech requests per key per day, so read them as ballpark figures rather than benchmarks.

### Latency (end of speech → first audio)

| Stage | p50 | p95 | Notes |
|---|---|---|---|
| Speech-to-text (Whisper turbo) | **202 ms** | 338 ms | whole utterance, uploaded after you release Space |
| First reply token (Qwen3 27B) | **315 ms** | 520 ms | measured from end of speech, so it includes STT |
| **First audio the user hears** | **853 ms** | 1,100 ms | server-side, n = 7 turns |
| Same, measured from a client over the internet | ~830–1,020 ms | | includes the network hop to `asia-south1` |
| Grammar check (runs in parallel) | 568 ms | 891 ms | arrives on screen while kastu is already talking |

For voice agents, what counts is how long the user hears silence after they stop speaking. People start to notice the pause at around 1 second. kastu stays under that on the median turn, using only free-tier APIs.

### What each design choice was worth

I benchmarked the pipeline with each optimisation switched off (`backend/scripts/bench.py`, real Groq calls, modes interleaved so rate limits hit all of them equally, 3 clean turns each, run from my laptop):

| Change | First audio, p50 | Without it | Saved |
|---|---|---|---|
| Grammar check runs **in parallel** with the reply instead of before it | 1,080 ms | 1,708 ms | **628 ms (−37%)** |
| Reply is **streamed and spoken sentence by sentence** instead of waiting for the full reply | 1,080 ms | 1,538 ms | **458 ms (−30%)** |

### Staying inside the free tier

| What | Result |
|---|---|
| Requests served during a simulated 429 storm on one key | **0% with 1 key → 100% with 2 keys** (100 requests) |
| Requests served at 50 req/min against a 30 req/min-per-key limit | **60% → 100%** with 2 keys |
| Same at 70 req/min | 43% → 86% |
| TTS calls per turn | **2** on average (14 calls for 7 turns). The first sentence is spoken alone so audio starts fast, then the rest is packed into ≤200-character requests instead of one call per sentence |
| Daily capacity on the free tier | TTS is the bottleneck at 100 req/day/key, so about **50 turns per key per day, ~100 with two keys** |
| Cost per turn at Groq list price | **$0.0026** (TTS is ~77% of it) |
| Actually billed | **$0.00**: Groq free tier, Cloud Run and Firestore free allowances |

The key-rotation numbers come from an offline simulation that runs the real `KeyPool` against a fake Groq with a virtual clock (`bench.py --offline-only`), so they're reproducible without spending quota.

### Grammar feedback quality

On a hand-made set of typical Indian-English slips, the grammar model caught the ones I'd want a tutor to catch and left a correct sentence alone:

| Said | Suggested |
|---|---|
| Yesterday I go to market … buy many vegetable | went · bought · many vegetables |
| He don't like to discuss about this topic | He doesn't like · discuss this topic |
| I am working here since five years | I have been working here for five years |
| On weekends I am usually going to temple | I usually go to the temple |
| I went to the office early today and finished my report | *(no corrections)* |

### Frontend weight

The landing page ships **83 kB of JS (gzip)**. The voice session (10.5 kB) and admin dashboard (13 kB) are separate chunks that only load when you open them. Fonts are self-hosted, so nothing blocks the first paint.

---

## How a turn works

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI (Cloud Run)
    participant G as Groq
    B->>A: audio chunks (webm/opus) while Space is held
    B->>A: utterance_end
    A->>G: Whisper: transcribe
    G-->>A: "I am working here since five years"
    par reply
        A->>G: Qwen3: stream reply
        G-->>A: tokens…
        A->>G: Orpheus TTS: first sentence
        A-->>B: WAV, plays immediately
        A->>G: TTS: rest of the reply, batched
        A-->>B: WAV
    and grammar
        A->>G: gpt-oss-120b: JSON corrections
        A-->>B: suggestion card
    end
    A-->>B: turn_metrics (latency per stage)
```

Some details that took more than one try:

- **Hands-free turn detection.** [Silero VAD](https://github.com/snakers4/silero-vad), a ~2 MB neural voice-activity model, runs in the browser via onnxruntime-web. It scores every 32 ms audio frame, and a turn ends after a pause you choose (0.6, 1 or 1.6 s). Learners often stop mid-sentence to find a word, so the default (1 s) is more patient than most voice agents. Coughs and clicks under 300 ms are ignored. The finished turn goes up as a 16 kHz WAV, and the server works out the format from the first bytes, so push-to-talk (webm/opus) and hands-free share one protocol. The model and WASM (~6 MB) are self-hosted and only downloaded the first time hands-free is switched on, so the landing page stays at 83 kB.
- **Not hearing itself.** On laptop speakers, kastu's own voice leaks back into the mic. By default the detector pauses while kastu is thinking or talking and reopens when the audio ends. If you wear headphones you can switch on interrupting. The detector then keeps listening while kastu talks, but needs clearer, longer speech before it cuts in.
- **Barge-in.** If you start talking while kastu is speaking, the browser stops playback and the server cancels the speech it hasn't sent yet.
- **Two models on purpose.** Replies use `qwen/qwen3.8-27b` with reasoning off (fastest first token I measured: 166 ms vs ~400 ms for `gpt-oss`). Grammar uses `openai/gpt-oss-120b`. Groq's free-tier limits are per model, so splitting them roughly doubles how many turns fit before a 429.
- **Key rotation.** `GROQ_API_KEYS` takes several keys. A 429 only cools down that key *for that model* (using Groq's `retry-after` / `x-ratelimit-reset-*` headers) and the request is retried on the next key immediately. A 401 disables the key. If a key's account can't use a model, that key is skipped for that model only.
- **Graceful degradation.** If TTS fails, the browser reads the sentence aloud with `speechSynthesis` (an Indian-English voice if one is installed). If the LLM fails, you get a short "could you say that again?" instead of silence.

## The daily practice app

Free conversation is a good warm-up, but learners kept asking what to talk *about*. So kastu now has a short daily routine built around one article, about fifteen minutes end to end.

- **Level check-in.** Ten timed vocabulary questions that get harder or easier as you answer, a short article you summarise in your own words, and a 90-second chat. It places you on a 1 to 5 scale (Starter to Advanced, roughly A2 to C2) and picks articles at that level.
- **Article feed.** Current affairs, management, tips and short case studies written for Indian learners, each tagged with a difficulty and a reading time. Every card has a **Practice** button.
- **Eight steps per article:** key words (mark the ones you're still learning), useful phrases, read, comprehension questions, a written summary with feedback, a talk with the tutor about the article, a quiz built partly from your own conversation, and a one-minute Word Sprint. Steps unlock in order, and you can skip the talk or the game.
- **The tutor in practice mode** speaks first, asks about the article one question at a time, and tries to get you to use that day's words. A timer wraps the talk up with a closing line instead of cutting you off. It gives one spoken tip when a mistake matters, the full list goes to the screen, and the newest fix stays hidden for a moment so you get a chance to correct yourself. The tutor keeps a short memory of your last few sessions.
- **Review.** Words, phrases and your own corrected sentences go into a spaced-repetition deck (SM-2). Space flips a card, 1 to 4 grades it.
- **Scenarios and lessons.** Role-plays for real moments (an interview panel, a civil services board, a stand-up, rescheduling a doctor's appointment, small talk at a wedding), plus short lessons on introductions, opinions, appointments and similar everyday situations.
- **Games and community.** Word Sprint and Phrase Match with daily, weekly and all-time leaderboards, a weekly shared challenge, and a feed of streak milestones and personal bests. Anyone can turn off "show me in the community".
- **Progress.** Streak, minutes and words spoken, mistakes per 100 words over 30 days, mistake types, vocabulary mastered, quiz accuracy, reading speed and writing scores.
- **Share with Claude or ChatGPT.** Settings gives you a private link to a small read-only MCP server (`/mcp/<token>`, Streamable HTTP). Add it as a custom connector and the assistant can read your progress, recent mistakes and vocabulary and give you advice. You can revoke the link at any time.
- **Free and Pro.** Everything above is free. Free accounts get 3 minutes a day of tutor time in practice talks and scenarios, and Pro gets full 8-minute practice talks and 5-minute scenarios. There are no payments yet: new accounts can start a 7-day trial, and an admin can set plans by hand.

**Where the content comes from.** The word list follows the topics and roots of the first chapters of a well-known vocabulary book, and the lessons follow the everyday situations in a spoken-English course book. Every definition, example, article and exercise is written from scratch. I checked all of it against both books for shared 7-word runs. The only matches were a handful of stock questions like "What are you up to these days?", which is the point of a phrase lesson. Each word, lesson and article carries a 1 to 5 difficulty tag. As people answer, kastu records accuracy and time per item, and the admin **Learning** tab suggests a new tag when real results disagree with the authored one. Applying it stores an override in Firestore; the JSON files are never rewritten.

## Admin dashboard

`/admin` (admin account only; the public demo account can never be admin) shows what a voice app actually costs and where it's fragile:

- users, active users, sessions, turns, average session length
- tokens in/out, STT audio seconds, TTS characters, per model
- cost per day and per turn at list price, next to what is actually billed
- p50/p95 latency for every stage
- remaining Groq quota per key and model, read from rate-limit headers, with reset countdowns
- 429s absorbed by key rotation, TTS fallbacks, canned replies
- popular topics and the most common grammar slips
- a **Learning** tab: the practice funnel step by step, learner search with a plan editor, and difficulty recalibration

![admin dashboard](screenshots/admin.jpg)

Usage is counted in memory and written to Firestore at most once a minute per instance, as one document per day (`Increment` / `ArrayUnion`). The Firestore free tier is 20k writes a day, so tracking costs almost nothing.

---

## Stack

| | |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind v4, Web Audio API, Silero VAD (onnxruntime-web) for hands-free mode, hand-drawn SVG mascot and charts. Hosted on **Vercel** |
| Backend | Python 3.13, FastAPI, WebSockets, httpx (HTTP/2, one shared client), Pydantic. Hosted on **Google Cloud Run** |
| AI (Groq) | `whisper-large-v3-turbo` · `qwen/qwen3.8-27b` · `openai/gpt-oss-120b` · `canopylabs/orpheus-v1-english` |
| Data | Firestore (Native), in-memory repository for tests and local dev |
| Auth | JWT (HS256) + bcrypt, run off the event loop |
| CI/CD | GitHub Actions: ruff, mypy, pytest, eslint, vitest, build, Docker smoke test on every PR. Pushes to `main` deploy to Cloud Run through **Workload Identity Federation** (no service-account keys in GitHub). Vercel deploys the frontend from git |
| Secrets | Google Secret Manager (`GROQ_API_KEYS`, `JWT_SECRET`, `ADMIN_PASSWORD`, …) |

## Things that went wrong (and what I changed)

- **The first version never transcribed anything.** The original AWS Transcribe adapter returned a placeholder, and the server ran a full LLM + TTS turn for every 250 ms audio chunk. I rewrote the protocol so the client streams chunks and sends one `utterance_end`.
- **Groq retired the Llama models mid-build.** Every reply silently fell back to the canned answer. The bench made it obvious (`llmFirstTokenMs` was empty), and since then it counts fallback turns separately instead of averaging them in as "fast".
- **TTS quota is tiny.** 100 requests a day per key. That's why the first sentence is spoken alone and the rest is batched, why there are two keys, and why the dashboard shows remaining quota.
- **One account hadn't accepted the Orpheus terms**, so every TTS call on that key failed with a 400. The pool now parks a key for a model it can't use and fails over, instead of erroring.
- **The chat used to grow off the bottom of the screen.** Every turn pushed the mic and the feedback further down. The session is now a fixed-height grid where only the conversation scrolls, older turns fade back, and the current one is highlighted. The layout script above is how I caught the cases I'd missed: a cramped 3-column layout at 1024 px, the log not re-pinning after a resize, and the controls overlapping on a 360 px phone.
- **Docker pushed three manifests per image** (provenance attestations), which made cleanup fail. Builds now run with `--provenance=false`, and Artifact Registry keeps only the 3 newest images so storage doesn't quietly cost money.

---

## Run it locally

You need Python 3.13 with [`uv`](https://github.com/astral-sh/uv), Node 20+, and (optionally) a free [Groq API key](https://console.groq.com/keys). Without a key, everything runs on mock voices, which is handy for UI work.

```bash
cp example.env .env          # add GROQ_API_KEYS=gsk_...,gsk_... if you have them

# backend  → http://localhost:8000/docs
cd backend && uv sync
uv run uvicorn app.main:app --reload --port 8000

# frontend → http://localhost:5173 (proxies /api and /ws to :8000)
cd frontend && npm install && npm run dev
```

Locally, storage defaults to in-memory. A demo account (`dev@kastu.ai` / `Password123!`) is created on startup.

### Tests

```bash
cd backend  && uv run ruff check . && uv run mypy app && uv run pytest   # 139 tests
cd frontend && npm run lint && npm run test && npm run build             # 117 tests
cd backend  && uv run python scripts/bench.py --offline-only             # key-rotation sim
```

The session is meant to fit on one screen however long the conversation gets, which unit tests can't really check. `frontend/scripts/layout_check.py` drives 20 real turns against the local mock stack, then resizes from 1920×1080 down to a 360×640 phone. At each size it fails if the page scrolls, if the newest message, the mic or the feedback panel is off-screen, if an older turn isn't dimmed, or if controls overlap. It saves a screenshot of every size so you can check them by eye:

```bash
uv run --with playwright python frontend/scripts/layout_check.py 20 ptt        # or: 8 hf (hands-free)
uv run --with playwright python frontend/scripts/layout_check.py 8 practice     # the talk step of a daily practice
```

## Deploy your own

```bash
gcloud config set project <your-project>
GROQ_API_KEYS=key1,key2 scripts/gcp-bootstrap.sh --set-gh-vars   # APIs, Artifact Registry, Firestore,
                                                                  # service accounts, WIF, secrets
URL=$(scripts/deploy-backend.sh)                                  # build, push, deploy, prune old images
scripts/deploy-frontend.sh "$URL"                                 # Vercel project + env + prod deploy
```

After that, merging to `main` redeploys the backend through GitHub Actions, and Vercel redeploys the frontend.

## What I'd do next

- A semantic end-of-turn model on top of the VAD, so "I went to the… umm…" isn't treated as finished.
- Stream audio into STT while the user is still talking, to cut another ~200 ms.
- Recalibrate difficulty automatically once enough people have answered, instead of waiting for an admin to apply it.
- The Android app, and reading text from a photo (OCR) so learners can practise on their own material.
- A paid TTS fallback with a daily budget cap, for when both free keys run out.
