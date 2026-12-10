import { BUCKET_LABELS } from './prior.js'
const MAG = [50, 100, 200, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 5000]
export const edgePpm = (k: number, scalePpm: number) => Math.round((MAG[k] * 100 * scalePpm) / 1e6)
const pct = (ppm: number) => { const v = ppm / 10000; return Number.isInteger(v) ? String(v) : String(+v.toFixed(2)) }

export function bucketBounds(scalePpm: number) {
  const out: { index: number; loGap: number; hiGap: number; label: string; kind: 'tail' | 'bucket' | 'center' }[] = []
  const e = (k: number) => edgePpm(k, scalePpm)
  for (let i = 0; i < 21; i++) {
    let lo: number, hi: number
    if (i === 0) { lo = -1_000_000; hi = -e(9) } else if (i < 10) { lo = -e(10 - i); hi = -e(9 - i) } else if (i === 10) { lo = -e(0); hi = e(0) } else if (i < 20) { lo = e(i - 11); hi = e(i - 10) } else { lo = e(9); hi = 1_000_000 }
    const label = i === 0 ? `≤ −${pct(e(9))}%` : i === 20 ? `≥ +${pct(e(9))}%` : i === 10 ? `−${pct(e(0))}…+${pct(e(0))}%` : lo < 0 ? `−${pct(-lo)}…−${pct(-hi)}%` : `+${pct(lo)}…+${pct(hi)}%`
    out.push({ index: i, loGap: lo, hiGap: hi, label, kind: i === 0 || i === 20 ? 'tail' : i === 10 ? 'center' : 'bucket' })
  }
  return out
}
export function leafBounds(scalePpm: number) {
  const e = (k: number) => edgePpm(k, scalePpm)
  return [
    { index: 21, side: 'down', loGap: -e(10), hiGap: -e(9), label: `−${pct(e(10))}…−${pct(e(9))}%` },
    { index: 22, side: 'down', loGap: -e(11), hiGap: -e(10), label: `−${pct(e(11))}…−${pct(e(10))}%` },
    { index: 23, side: 'down', loGap: -1_000_000, hiGap: -e(11), label: `≤ −${pct(e(11))}%` },
    { index: 24, side: 'up', loGap: e(9), hiGap: e(10), label: `+${pct(e(9))}…+${pct(e(10))}%` },
    { index: 25, side: 'up', loGap: e(10), hiGap: e(11), label: `+${pct(e(10))}…+${pct(e(11))}%` },
    { index: 26, side: 'up', loGap: e(11), hiGap: 1_000_000, label: `≥ +${pct(e(11))}%` },
  ] as const
}
/** bucket for a gap in ppm using the contract's boundary convention (edge belongs to the less severe bucket) */
export function bucketOfGap(gapPpm: number, scalePpm: number): { bucket: number; leaf: number | null } {
  const mag = Math.abs(gapPpm), down = gapPpm < 0
  let k = 0
  for (; k <= 9; k++) if (mag <= edgePpm(k, scalePpm)) break
  if (k === 0) return { bucket: 10, leaf: null }
  if (k <= 9) return { bucket: down ? 10 - k : 10 + k, leaf: null }
  const j = mag <= edgePpm(10, scalePpm) ? 0 : mag <= edgePpm(11, scalePpm) ? 1 : 2
  return { bucket: down ? 0 : 20, leaf: (down ? 21 : 24) + j }
}
void BUCKET_LABELS
