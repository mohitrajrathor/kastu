# Kastu backend

FastAPI service for the Kastu spoken-English voice agent. Groq powers STT, reply, grammar and TTS.
Storage is Firestore, with an in-memory fallback. The service is deployed as a backend-only
container on Cloud Run. The protocol and env contract live in `../.scratch/CONTRACT.md`, and every
variable is listed in `../example.env`.

## Run locally

```bash
cd backend
uv sync
cp ../example.env ../.env        # then fill in values; with no GROQ keys the AI services are mocked
uv run uvicorn app.main:app --reload --port 8000
```

The frontend dev server proxies `/api` and `/ws` to `localhost:8000`.

## Checks

```bash
uv run ruff check .
uv run mypy app
uv run pytest
```

## Benchmark

```bash
uv run python scripts/bench.py --offline-only   # key-rotation simulation (no network)
GROQ_API_KEYS=k1,k2 uv run python scripts/bench.py --turns 5
```

The script prints a markdown report and writes `scripts/bench_results.json`.

## Layout

| path | purpose |
|---|---|
| `app/services/groq_pool.py` | `KeyPool` (round-robin, per-(key, model) 429 cooldown, 401 disable) and `GroqClient` (shared httpx client, immediate failover, SSE) |
| `app/services/turn.py` | One turn: STT, then the streamed reply and the grammar check in parallel, then per-sentence TTS. Emits the protocol events |
| `app/services/chunker.py` | Turns streamed LLM text into sentences of at most 200 chars, the Orpheus input limit |
| `app/services/{stt,llm,tts}.py` | Groq adapters plus mocks |
| `app/services/storage.py` | `Repository` interface with `MemoryRepository` and `FirestoreRepository` |
| `app/services/metrics.py` | Rolling window of the last 500 turns, served by `/api/metrics` |
| `app/api/ws.py` | WebSocket protocol: buffers audio until `utterance_end`; handles interrupt, ping, and size and duration caps |

## Groq models (defaults, all env-configurable)

- STT: `whisper-large-v3-turbo` (`language=en`, with an Indian-English prompt hint)
- Reply: `qwen/qwen3.8-27b` (streamed, reasoning off)
- Grammar: `openai/gpt-oss-120b` (JSON mode, low reasoning)
- TTS: `canopylabs/orpheus-v1-english`, voice `hannah`, WAV output. Input is limited to 200 chars and the model is a preview model.
