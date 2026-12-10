// Seeded priors: trailing-volatility Student-t (nu = 4) centred on zero over the market's own buckets (spec §6.5b benchmark).
const MAG = [50, 100, 200, 300, 400, 500, 700, 1000, 1500, 2000] // bps edges
const LADDER = [3000, 5000]

function tCdf4(t: number): number {
  if (t === Infinity) return 1
  if (t === -Infinity) return 0
  const s = Math.sqrt(1 + (t * t) / 4)
  const x = t / s
  return 0.5 + (3 / 8) * x * (1 - (t * t) / (12 * (1 + (t * t) / 4)))
}
const cdf = (gap: number, sigma: number) => tCdf4(gap / (sigma * Math.sqrt(0.5))) // nu=4 var = 2 -> scale so std = sigma

export interface Prior { benchmark: number[]; prior: number[]; ladderDown: number[]; ladderUp: number[]; sigma: number }

/** gap sigma for a closed session */
export function gapSigma(annVol: number, kind: 'weekend' | 'holiday' | 'overnight', calendarDays: number, earnings: boolean) {
  const daily = annVol / Math.sqrt(252)
  const nights = kind === 'overnight' ? 1 : kind === 'weekend' ? 1.6 : 1 + 0.45 * calendarDays
  // the open-to-close share of daily variance is ~35%; the close-to-open gap carries the rest of the closed-session news
  let s = daily * Math.sqrt(0.35 * nights)
  if (earnings) s = Math.sqrt(s * s + (daily * 2.2) ** 2)
  return s
}

export function buildPrior(sigma: number, scalePpm: number): Prior {
  const sc = scalePpm / 1e6
  const edges = MAG.map((m) => (m / 1e4) * sc)
  const bounds = [-Infinity, ...edges.slice().reverse().map((e) => -e), ...edges.map((e) => e), Infinity]
  // negative edges ascending: -e9..-e0 then +e0..+e9 -> bucket i between bounds[i], bounds[i+1]
  const b: number[] = []
  for (let i = 0; i < 21; i++) b.push(cdf(bounds[i + 1], sigma) - cdf(bounds[i], sigma))
  const bench = normalise(b)
  // mix with a small uniform component so each bucket is priced above 0.2%, tails above 1.2% (ladder is always open)
  const floor = bench.map((p, i) => Math.max(p, i === 0 || i === 20 ? 0.012 : 0.003))
  const prior = normalise(floor)
  const cond = (side: 'down' | 'up') => {
    const e = [20, 30, 50].map((m) => (m / 100) * sc)
    const c = (x: number) => cdf(x, sigma)
    const mass = [c(-e[0]) - c(-e[1]), c(-e[1]) - c(-e[2]), c(-e[2])]
    const norm = normalise(mass.map((m, i) => Math.max(m, [0.5, 0.2, 0.08][i] * 0.2)))
    void side
    return norm
  }
  return { benchmark: bench, prior, ladderDown: cond('down'), ladderUp: cond('up'), sigma }
}
function normalise(a: number[]) { const s = a.reduce((x, y) => x + y, 0); return a.map((x) => x / s) }

/** fixed-point 1e18 vector that sums exactly to 1e18 */
export function toWad(p: number[]): bigint[] {
  const w = p.map((x) => BigInt(Math.round(x * 1e15)) * 1000n)
  const sum = w.reduce((a, b) => a + b, 0n)
  w[Math.floor(w.length / 2)] += 10n ** 18n - sum
  return w
}

export const BUCKET_LABELS = ['≤ −20%', '−20…−15%', '−15…−10%', '−10…−7%', '−7…−5%', '−5…−4%', '−4…−3%', '−3…−2%', '−2…−1%', '−1…−0.5%', '−0.5…+0.5%', '+0.5…+1%', '+1…+2%', '+2…+3%', '+3…+4%', '+4…+5%', '+5…+7%', '+7…+10%', '+10…+15%', '+15…+20%', '≥ +20%']
export const LEAF_LABELS = ['−30…−20%', '−50…−30%', '≤ −50%', '+20…+30%', '+30…+50%', '≥ +50%']
