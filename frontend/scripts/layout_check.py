"""Single-screen layout check for the voice session.

Runs N push-to-talk turns against a local mock stack, then resizes through
desktop, tablet and phone viewports and asserts that:
  - the page itself never scrolls (vertically or horizontally),
  - the newest message, the talk button and the live-feedback panel are on screen,
  - finished turns are dimmed and only the current turn is at full strength,
  - nothing in the controls bar is clipped or overlapping.
A screenshot of every viewport is saved so you can eyeball the result.

  # backend in mock mode + vite
  (cd backend && GROQ_API_KEYS= DEV_USER_PASSWORD='Password123!' uv run uvicorn app.main:app --port 8000) &
  (cd frontend && npm run dev -- --port 5173) &
  uv run --with playwright python frontend/scripts/layout_check.py 20 ptt   # or: 8 hf
  uv run --with playwright python frontend/scripts/layout_check.py 8 practice   # talk step of a daily practice
"""
import os
"""Layout regression harness: N push-to-talk turns, then check at many viewports that
the page never scrolls and the newest message + mic stay on screen."""
import asyncio, sys, json, re, urllib.request
from playwright.async_api import async_playwright
TURNS = int(sys.argv[1]) if len(sys.argv) > 1 else 8
MODE = sys.argv[2] if len(sys.argv) > 2 else "ptt"
BASE_URL = os.environ.get("BASE_URL", "http://localhost:5173")
API_URL = os.environ.get("API_URL", "http://localhost:8000")
OUT = os.environ.get("OUT", "/tmp/kastu-layout")
os.makedirs(OUT, exist_ok=True)
SIZES = [(1920,1080),(1440,900),(1366,768),(1280,720),(1280,1024),(1180,820),(1024,768),(820,1180),(768,1024),(390,844),(360,640)]
CHECK = """() => {
  const vh = innerHeight, vw = innerWidth
  const de = document.documentElement
  const vis = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height)} }
  const msgs = document.querySelectorAll('[role=log] > div')
  const last = msgs[msgs.length - 1]
  const mic = document.querySelector('[data-ptt]') || document.querySelector('[data-handsfree]')
  const fb = document.querySelector('[aria-labelledby=feedback-heading]')
  const earlier = [...document.querySelectorAll('[data-earlier]')].map(e => +getComputedStyle(e).opacity)
  const current = [...msgs].filter(e => !e.hasAttribute('data-earlier')).map(e => +getComputedStyle(e).opacity)
  const bar = document.querySelector('[aria-label="Voice controls"]')
  let barOverflow = 0
  if (bar) { const br = bar.getBoundingClientRect(); for (const el of bar.querySelectorAll('button, summary')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > br.right + 1 || r.left < br.left - 1)) barOverflow++ }
    const radios = [...bar.querySelectorAll('[role=radio]')], others = [...bar.querySelectorAll('summary, [data-ptt]')]
    for (const a of radios) for (const o of others) { const x = a.getBoundingClientRect(), y = o.getBoundingClientRect(); if (x.right > y.left + 1 && x.left < y.right - 1 && x.bottom > y.top && x.top < y.bottom) barOverflow++ } }
  return { vh, vw, barOverflow, pageScroll: de.scrollHeight - vh, hScroll: de.scrollWidth - vw,
           last: vis(last), mic: vis(mic), feedback: vis(fb), msgs: msgs.length,
           earlierMaxOpacity: earlier.length ? Math.max(...earlier) : null,
           currentMinOpacity: current.length ? Math.min(...current) : null }
}"""
def api(method, path, body=None, tok=None):
    headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {tok}"} if tok else {})}
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API_URL + path, method=method, data=data, headers=headers)
    return json.loads(urllib.request.urlopen(req).read() or b"null")


def prepare_practice():
    """Log in as the demo user and finish the first five steps, so the talk step is next."""
    tok = api("POST", "/api/auth/login", {"email": "dev@kastu.ai", "password": "Password123!"})["token"]
    art = api("GET", "/api/feed?limit=1", tok=tok)[0]["id"]
    full = api("GET", f"/api/articles/{art}", tok=tok)
    pid = api("POST", "/api/practice", {"articleId": art}, tok)["id"]
    summary = "This article explains the main idea in simple words and what we can learn from it for our own work."
    for key, body in [
        ("vocab", {"learning": [], "known": [v["id"] for v in full["vocab"]]}),
        ("phrases", {}),
        ("read", {"readingMs": 60000}),
        ("comprehension", {"answers": [0] * len(full["comprehension"])}),
        ("summary", {"text": summary}),
    ]:
        api("POST", f"/api/practice/{pid}/steps/{key}", body, tok)
    return tok, pid


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME") or None, args=["--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream"])
        ctx = await b.new_context(viewport={"width":1440,"height":900})
        pg = await ctx.new_page()
        await pg.goto(BASE_URL); await pg.wait_for_timeout(800)
        await pg.evaluate("localStorage.setItem('kastu_voice_prefs', JSON.stringify({mode:'ptt',pause:'medium',allowInterrupt:false}))")
        if MODE == "practice":
            tok, pid = prepare_practice()
            await pg.evaluate(f"localStorage.setItem('kastu_token', '{tok}')")
            await pg.goto(f"{BASE_URL}/practice/{pid}"); await pg.wait_for_timeout(1500)
            await pg.get_by_role("button", name=re.compile("Start the conversation", re.I)).click(); await pg.wait_for_timeout(2500)
        else:
            await pg.get_by_role("button", name="Start a live demo session").click(); await pg.wait_for_timeout(1500)
        for i in range(TURNS):
            await pg.get_by_label("Start speaking").click(); await pg.wait_for_timeout(500)
            await pg.get_by_label("Stop speaking").click(); await pg.wait_for_timeout(900)
        await pg.wait_for_timeout(800)
        fails = []
        if MODE == "hf":
            await pg.get_by_role("radio", name="Hands-free").first.click(); await pg.wait_for_timeout(2500)
        for w, h in SIZES:
            await pg.set_viewport_size({"width": w, "height": h}); await pg.mouse.move(1, 1); await pg.wait_for_timeout(600)
            r = await pg.evaluate(CHECK)
            bad = []
            if r["barOverflow"]: bad.append(f"controls overlap/clip x{r['barOverflow']}")
            if r["pageScroll"] > 1: bad.append(f"page scrolls by {r['pageScroll']}px")
            if r["hScroll"] > 1: bad.append(f"horizontal scroll {r['hScroll']}px")
            for k in ("last", "mic", "feedback"):
                v = r[k]
                if v is None: bad.append(f"{k} missing")
                elif v["bottom"] > r["vh"] + 1 or v["top"] < 0: bad.append(f"{k} off-screen {v}")
            if r["earlierMaxOpacity"] is not None and r["earlierMaxOpacity"] > 0.7: bad.append(f"earlier not dimmed ({r['earlierMaxOpacity']})")
            if r["currentMinOpacity"] is not None and r["currentMinOpacity"] < 0.99: bad.append(f"current turn dimmed ({r['currentMinOpacity']})")
            await pg.screenshot(path=f"{OUT}/{w}x{h}-t{TURNS}-{MODE}.png")
            print(f"{w}x{h}: {'OK' if not bad else 'FAIL ' + '; '.join(bad)}  (msgs={r['msgs']})")
            if bad: fails.append((w, h))
        print("FAILURES:", len(fails))
        await b.close()
        sys.exit(1 if fails else 0)
asyncio.run(main())
