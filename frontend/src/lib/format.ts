export const USDC = 1_000_000

export function usd(n: number | string | bigint | null | undefined, dp = 2): string {
  if (n === null || n === undefined || n === '') return '–'
  const v = typeof n === 'bigint' ? Number(n) : Number(n)
  if (!Number.isFinite(v)) return '–'
  return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
}
/** base units (6dp integer, string/number/bigint) to number of USD */
export function fromUnits(n: number | string | bigint | null | undefined): number {
  if (n === null || n === undefined) return 0
  return Number(n) / USDC
}
export function px(n: number | string | bigint | null | undefined): string {
  if (n === null || n === undefined || n === '') return '–'
  const v = Number(n) / 1e8
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
export function pxNum(n: number | string | bigint | null | undefined): number {
  return Number(n ?? 0) / 1e8
}
/** signed ppm gap to "+1.23%" */
export function gap(ppm: number | string | null | undefined, dp = 2): string {
  if (ppm === null || ppm === undefined) return '–'
  const v = Number(ppm) / 10_000
  const s = Math.abs(v).toFixed(dp)
  return (v < 0 ? '−' : v > 0 ? '+' : '') + s + '%'
}
/** fraction (e.g. -0.2) to signed percent */
export function frac(f: number | null | undefined, dp = 1): string {
  if (f === null || f === undefined || !Number.isFinite(f)) return '–'
  const v = f * 100
  return (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v).toFixed(dp) + '%'
}
export function pct(f: number | null | undefined, dp = 1): string {
  if (f === null || f === undefined || !Number.isFinite(f)) return '–'
  return (f * 100).toFixed(dp) + '%'
}
export function short(a: string, n = 4): string {
  return a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a
}
export function dt(ts: number | null | undefined): string {
  if (!ts) return '–'
  return new Date(ts * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC'
}
export function ago(ts: number | null | undefined, now = Date.now() / 1000): string {
  if (!ts) return '–'
  const d = Math.max(0, now - ts)
  if (d < 60) return `${Math.floor(d)}s ago`
  if (d < 3600) return `${Math.floor(d / 60)}m ago`
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`
  return `${Math.floor(d / 86400)}d ago`
}
export function countdown(sec: number): string {
  if (sec <= 0) return '00:00:00'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  const p = (x: number) => String(x).padStart(2, '0')
  return (d > 0 ? `${d}d ` : '') + `${p(h)}:${p(m)}:${p(s)}`
}
export function parseUnits6(s: string): bigint {
  const t = s.trim()
  if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return 0n
  const [i, f = ''] = t.split('.')
  return BigInt(i || '0') * 1_000_000n + BigInt((f + '000000').slice(0, 6))
}
export function fmt6(n: bigint, dp = 2): string {
  return usd(Number(n) / 1e6, dp)
}
export function outcomeLabel(o: number): string {
  const names: Record<number, string> = { 21: '−30…−20% leaf', 22: '−50…−30% leaf', 23: '≤ −50% leaf', 24: '+20…+30% leaf', 25: '+30…+50% leaf', 26: '≥ +50% leaf' }
  return names[o] ?? `bucket ${o}`
}
