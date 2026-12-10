import { useMemo } from 'react'
import type { MarketDetail } from '../lib/types'
import { usd } from '../lib/format'

// The market maker is an LMSR, so the "book" is its price curve read as a ladder: how many shares can be bought
// (or sold) before the price reaches each level, and what that costs. All figures are exact closed forms of the
// on-chain cost function: with parent depth b and price p, moving price to p' needs b·ln(p'(1−p)/(p(1−p'))) shares
// at a cost of b·ln((1−p)/(1−p')).
const FEE = 0.005
const PARENT = 0.85
const STEPS = [0.005, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2]
const clamp = (x: number) => x > 0.0015 && x < 0.995

const buyTo = (p: number, q: number, b: number) => ({ shares: b * Math.log((q * (1 - p)) / (p * (1 - q))), cost: b * Math.log((1 - p) / (1 - q)) })
const sellTo = (p: number, q: number, b: number) => ({ shares: b * Math.log((p * (1 - q)) / (q * (1 - p))), cost: b * Math.log((1 - q) / (1 - p)) })

const n0 = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 0 })
const pct = (x: number) => (x * 100).toFixed(1) + '%'

interface Level { price: number; size: number; cumShares: number; cumCost: number }

function ladder(p: number, b: number, dir: 1 | -1): Level[] {
  const out: Level[] = []
  let prevShares = 0
  for (const s of STEPS) {
    const q = p + dir * s
    if (!clamp(q)) continue
    const t = dir === 1 ? buyTo(p, q, b) : sellTo(p, q, b)
    const cost = dir === 1 ? t.cost * (1 + FEE) : t.cost * (1 - FEE)
    out.push({ price: q, size: t.shares - prevShares, cumShares: t.shares, cumCost: cost })
    prevShares = t.shares
  }
  return out
}

function avg(p: number, b: number, shares: number, dir: 1 | -1) {
  const e = Math.exp((dir * shares) / b)
  const cost = dir === 1 ? b * Math.log(1 + p * (e - 1)) : -b * Math.log(1 - p * (1 - Math.exp(-shares / b)))
  const gross = Math.abs(cost) / shares
  return dir === 1 ? gross * (1 + FEE) : gross * (1 - FEE)
}

export function OrderBook({ market, outcome, onSelect }: { market: MarketDetail; outcome: number; onSelect: (o: number) => void }) {
  const b = Number(market.bUsd) * PARENT
  const sel = market.buckets.find((x) => x.index === outcome)
  const p = sel?.price ?? 0
  const asks = useMemo(() => (sel ? ladder(p, b, 1) : []), [p, b, sel])
  const bids = useMemo(() => (sel ? ladder(p, b, -1) : []), [p, b, sel])
  const maxShares = Math.max(1, ...asks.map((l) => l.cumShares), ...bids.map((l) => l.cumShares))
  const bestAsk = sel ? avg(p, b, 100, 1) : 0
  const bestBid = sel ? avg(p, b, 100, -1) : 0

  const row = (l: Level, side: 'ask' | 'bid') => (
    <tr key={side + l.price} className="relative">
      <td className="num" style={{ color: side === 'ask' ? 'var(--color-accent)' : '#000' }}>{pct(l.price)}</td>
      <td className="num">{n0(l.size)}</td>
      <td className="num">{n0(l.cumShares)}</td>
      <td className="num" style={{ position: 'relative' }}>
        <span aria-hidden style={{ position: 'absolute', inset: '4px 0 4px auto', width: `${(l.cumShares / maxShares) * 100}%`, background: side === 'ask' ? 'rgba(255,77,0,0.14)' : 'rgba(0,0,0,0.08)' }} />
        <span style={{ position: 'relative' }}>{usd(l.cumCost, 0)}</span>
      </td>
    </tr>
  )

  return (
    <section className="mt-16" aria-label="Order book">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div className="mono muted">Order book · {sel ? sel.label : 'select a bucket'} · pays $1 per share</div>
        {sel && <div className="mono">mid {pct(p)} · buy {bestAsk.toFixed(3)} · sell {bestBid.toFixed(3)} · spread {(bestAsk - bestBid).toFixed(3)}</div>}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-12 lg:grid-cols-2">
        <div>
          {sel ? (
            <table className="tbl" aria-label="Price ladder">
              <thead><tr><th>Price</th><th>Size (shares)</th><th>Cum. shares</th><th>Cum. cost (USDC)</th></tr></thead>
              <tbody>
                {[...asks].reverse().map((l) => row(l, 'ask'))}
                <tr><td colSpan={4} className="mono muted" style={{ textAlign: 'center', padding: '10px 0' }}>── mid {pct(p)} ──</td></tr>
                {bids.map((l) => row(l, 'bid'))}
              </tbody>
            </table>
          ) : <div className="muted">Select a bucket to see its ladder. Tail leaves are quoted in the ticket.</div>}
          <p className="muted mt-3 text-sm">Asks (orange) are what it costs to push the price up by buying; bids are what selling pushes it down to. Costs include the 0.5% fee. The curve is a market maker, so size is always available, at a rising price.</p>
        </div>
        <div>
          <table className="tbl" aria-label="All buckets">
            <thead><tr><th>Bucket</th><th>Prob.</th><th>Buy 100</th><th>Sell 100</th><th>Spread</th></tr></thead>
            <tbody>
              {market.buckets.map((x) => {
                const a = avg(x.price, b, 100, 1), d = avg(x.price, b, 100, -1)
                return (
                  <tr key={x.index} onClick={() => onSelect(x.index)} style={{ cursor: 'pointer', background: x.index === outcome ? 'rgba(255,77,0,0.08)' : undefined }}>
                    <td>{x.label}</td>
                    <td className="num">{pct(x.price)}</td>
                    <td className="num">{a.toFixed(3)}</td>
                    <td className="num">{d.toFixed(3)}</td>
                    <td className="num">{(a - d).toFixed(3)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
