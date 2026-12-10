import type { Bucket, Leaf, MarketDetail } from './types'

export interface Bar {
  outcome: number
  label: string
  price: number
  lo: number // fraction of last close, e.g. -0.05
  hi: number
  side: 'down' | 'center' | 'up'
  leaf: boolean
}

/** Gaps may arrive as ppm (integers) or fractions; normalise to fractions. */
function norm(v: number | null, fallback: number, ppm: boolean): number {
  if (v === null || v === undefined || !Number.isFinite(v)) return fallback
  return ppm ? v / 1e6 : v
}

export function buildBars(m: Pick<MarketDetail, 'buckets' | 'leaves'>, expandLadder = true): Bar[] {
  const bs = [...m.buckets].sort((a, b) => a.index - b.index)
  const ls = [...(m.leaves ?? [])].sort((a, b) => a.index - b.index)
  const all = [...bs, ...ls]
  const ppm = all.some((x) => Math.abs(x.loGap ?? 0) > 10 || Math.abs(x.hiGap ?? 0) > 10)
  const mk = (x: Bucket | Leaf, side: Bar['side'], leaf: boolean, dLo: number, dHi: number): Bar => ({
    outcome: x.index, label: x.label, price: x.price, side, leaf,
    lo: norm(x.loGap, dLo, ppm), hi: norm(x.hiGap, dHi, ppm),
  })
  const bar = (i: number) => bs.find((b) => b.index === i)
  const leaf = (i: number) => ls.find((l) => l.index === i)
  const out: Bar[] = []
  const hasDown = [21, 22, 23].every((i) => leaf(i))
  const hasUp = [24, 25, 26].every((i) => leaf(i))
  const b0 = bar(0)
  if (b0) {
    if (expandLadder && hasDown) for (const i of [23, 22, 21]) out.push(mk(leaf(i)!, 'down', true, i === 23 ? -1 : i === 22 ? -0.5 : -0.3, i === 23 ? -0.5 : i === 22 ? -0.3 : -0.2))
    else out.push(mk(b0, 'down', false, -1, -0.2))
  }
  for (let i = 1; i <= 19; i++) {
    const b = bar(i)
    if (b) out.push(mk(b, i < 10 ? 'down' : i === 10 ? 'center' : 'up', false, 0, 0))
  }
  const b20 = bar(20)
  if (b20) {
    if (expandLadder && hasUp) for (const i of [24, 25, 26]) out.push(mk(leaf(i)!, 'up', true, i === 24 ? 0.2 : i === 25 ? 0.3 : 0.5, i === 24 ? 0.3 : i === 25 ? 0.5 : 1))
    else out.push(mk(b20, 'up', false, 0.2, 1))
  }
  return out
}

/** x position (0..1 across the categorical axis) of a gap fraction. */
export function gapToX(bars: Bar[], g: number): number {
  const n = bars.length
  if (!n) return 0.5
  for (let i = 0; i < n; i++) {
    const b = bars[i]
    if (g >= b.lo && g <= b.hi) {
      const w = b.hi - b.lo
      const t = w > 0 ? (g - b.lo) / w : 0.5
      return (i + t) / n
    }
  }
  return g < bars[0].lo ? 0 : 1
}

export function ppmToFrac(v: number | string): number {
  return Number(v) / 1e6
}
