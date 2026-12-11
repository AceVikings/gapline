import type { BookOrder } from './types'

export const LOT = 0.01            // contract lot: 0.01 share
export const FEE = 0.005           // taker fee on notional
export const lot = (x: number) => Math.floor(x / LOT + 1e-9) * LOT
export const to6 = (x: number) => BigInt(Math.round(x * 1e6))

export interface Fill { id: string; shares: number; price: number; outcome: number }

const byIdNum = (a: BookOrder, b: BookOrder) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)
export const asksOf = (orders: BookOrder[], outcome: number) => orders.filter((o) => !o.isBid && o.outcome === outcome).sort((a, b) => a.price - b.price || byIdNum(a, b))
export const bidsOf = (orders: BookOrder[], outcome: number) => orders.filter((o) => o.isBid && o.outcome === outcome).sort((a, b) => b.price - a.price || byIdNum(a, b))

/** Take `shares` from a sorted ladder. Returns the fills and how many shares the ladder could not supply. */
function walk(ladder: BookOrder[], shares: number): { fills: Fill[]; missing: number; notional: number } {
  let need = lot(shares); const fills: Fill[] = []; let notional = 0
  for (const o of ladder) {
    if (need <= 1e-9) break
    const take = lot(Math.min(need, o.shares))
    if (take <= 0) continue
    if (o.covered && take * (1 - o.price) < 0.05) continue // the contract refuses token-backed fills that lock only dust
    fills.push({ id: o.id, shares: take, price: o.price, outcome: o.outcome }); notional += take * o.price; need -= take
  }
  return { fills, missing: Math.max(0, need), notional }
}

export interface BuyPlan { fills: Fill[]; shares: number; cost: number; fee: number; short: boolean; maxShares: number; avgPrice: number }

/** Buy `shares` of YES in every listed bucket by filling the cheapest resting asks. */
export function planBuy(orders: BookOrder[], outcomes: number[], shares: number): BuyPlan {
  let fills: Fill[] = []; let notional = 0; let short = false
  for (const o of outcomes) { const w = walk(asksOf(orders, o), shares); fills = fills.concat(w.fills); notional += w.notional; if (w.missing > 1e-9) short = true }
  return { fills, shares: lot(shares), cost: notional * (1 + FEE), fee: notional * FEE, short, maxShares: maxEqualShares(orders, outcomes), avgPrice: notional / Math.max(1e-9, lot(shares) * outcomes.length) }
}

/** The most equal shares every listed bucket can supply. */
export function maxEqualShares(orders: BookOrder[], outcomes: number[]) {
  return lot(Math.min(...outcomes.map((o) => asksOf(orders, o).reduce((a, x) => a + x.shares, 0))))
}

/** Largest equal-share bet whose all-in cost stays within `stake`. */
export function planStake(orders: BookOrder[], outcomes: number[], stake: number): BuyPlan {
  const hi0 = maxEqualShares(orders, outcomes)
  let lo = 0, hi = hi0
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (planBuy(orders, outcomes, mid).cost <= stake) lo = mid; else hi = mid }
  return planBuy(orders, outcomes, lot(lo))
}

export interface SellPlan { fills: Fill[]; shares: number; net: number; short: number }
/** Sell YES you hold into resting bids. `hold` maps outcome -> shares. */
export function planSell(orders: BookOrder[], hold: Record<number, number>): SellPlan {
  let fills: Fill[] = []; let gross = 0; let short = 0; let shares = 0
  for (const [o, n] of Object.entries(hold)) { const w = walk(bidsOf(orders, Number(o)), n); fills = fills.concat(w.fills); gross += w.notional; short += w.missing; shares += lot(n) - w.missing }
  return { fills, shares, net: gross * (1 - FEE), short }
}

export const cents = (p: number) => `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}¢`
