export interface Segment {
  text: string
  /** index into the phrases list when this segment is a flagged phrase */
  hit: number | null
}

/**
 * Split `text` into plain and flagged segments so the learner's own sentence can
 * show exactly which words a correction refers to. Case-insensitive, longest
 * phrase wins, no overlaps. Phrases the model paraphrased (not found verbatim)
 * are simply not highlighted.
 */
export function splitByPhrases(text: string, phrases: string[]): Segment[] {
  const lower = text.toLowerCase()
  const order = phrases
    .map((p, i) => ({ p: p.trim().replace(/[.!?]+$/, ''), i }))
    .filter(({ p }) => p.length > 1)
    .sort((a, b) => b.p.length - a.p.length)
  const taken: { start: number; end: number; i: number }[] = []
  for (const { p, i } of order) {
    let from = 0
    const needle = p.toLowerCase()
    while (from <= lower.length) {
      const at = lower.indexOf(needle, from)
      if (at < 0) break
      const end = at + needle.length
      if (!taken.some((t) => at < t.end && end > t.start)) {
        taken.push({ start: at, end, i })
        break
      }
      from = at + 1
    }
  }
  taken.sort((a, b) => a.start - b.start)
  const out: Segment[] = []
  let pos = 0
  for (const t of taken) {
    if (t.start > pos) out.push({ text: text.slice(pos, t.start), hit: null })
    out.push({ text: text.slice(t.start, t.end), hit: t.i })
    pos = t.end
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: null })
  return out
}
