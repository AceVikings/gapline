import type { BookMarketDetail } from './types'
import { lot } from './book'

/** The test token has 8 decimals, like Coinbase's tokenized stocks. */
export const TOKEN_UNIT = 1e8
export const toRaw = (x: number) => BigInt(Math.floor(x * TOKEN_UNIT + 1e-6))
export const tokens = (raw: bigint | number) => Number(raw) / TOKEN_UNIT
export const fmtTok = (x: number, dp = 4) => x.toLocaleString('en-US', { maximumFractionDigits: dp })

const last = (m: BookMarketDetail) => Number(m.lastClose) / 1e8
/** Lowest price that still counts as inside range `i` (same rule the contract uses to size the lock). */
export const lowPrice = (m: BookMarketDetail, i: number) => { const b = m.buckets.find((x) => x.index === i)!; return last(m) * (1 + Math.max(b.loGap ?? -300000, -300000) / 1e6) }
/** Highest price inside range `i`. */
export const highPrice = (m: BookMarketDetail, i: number) => { const b = m.buckets.find((x) => x.index === i)!; return last(m) * (1 + Math.min(b.hiGap ?? 300000, 300000) / 1e6) }

export interface Step { outcome: number; shares: number; low: number }
const FLOOR_MAX = 9  // ranges 1..9 are below the last close and have a finite worst price (range 0 is the open-ended tail)

/** Protect: one step per range at or below `floorBucket`. Each pays what the position loses at that range's worst price: N·μ·(C − L_i). */
export function protectSteps(m: BookMarketDetail, tokensHeld: number, muPpm: number, floorBucket: number): Step[] {
  const C = last(m), mu = muPpm / 1e6, out: Step[] = []
  for (let i = Math.min(floorBucket, FLOOR_MAX); i >= 1; i--) { const L = lowPrice(m, i); const shares = lot(tokensHeld * mu * (C - L)); if (shares > 0) out.push({ outcome: i, shares, low: L }) }
  return out
}

/** Earn: one step per range from `capBucket` up to range 15. Each owes at most what the position gained at that range's lowest price: N·μ·(L_j − C). */
export function earnSteps(m: BookMarketDetail, tokensHeld: number, muPpm: number, capBucket: number, top = 15): Step[] {
  const C = last(m), mu = muPpm / 1e6, out: Step[] = []
  for (let j = Math.max(capBucket, 11); j <= top; j++) { const L = lowPrice(m, j); const shares = lot(tokensHeld * mu * (L - C)); if (shares > 0) out.push({ outcome: j, shares, low: L }) }
  return out
}

/** Price to post a token-backed offer at: a hair under the best sell offer, or a modest premium over the crowd's chance if the range has none. */
export function earnPrice(m: BookMarketDetail, outcome: number): number {
  const b = m.buckets.find((x) => x.index === outcome)!
  const p = b.bestAsk !== null ? b.bestAsk - 0.001 : Math.min(0.5, Math.max(0.002, b.price * 1.25))
  return Math.max(0.001, Math.round(p * 10000) / 10000)
}

/** What a winning YES holder receives from the pool, mirroring GapBookV2.claim (all values 6dp USD / raw token units). */
export function claimShare(pool: { su: bigint; st: bigint; ut: bigint }, yes6: bigint, muPpm: number, open8: bigint): { usdc6: bigint; tokenRaw: bigint } {
  const s = pool.su + pool.st
  if (s === 0n || yes6 === 0n || open8 === 0n) return { usdc6: 0n, tokenRaw: 0n }
  const usdc6 = (yes6 * (pool.su + pool.ut)) / s
  const usd6 = (yes6 * (pool.st - pool.ut)) / s
  return { usdc6, tokenRaw: (usd6 * 10n ** 8n * 10n ** 8n) / (BigInt(muPpm) * open8) }
}
