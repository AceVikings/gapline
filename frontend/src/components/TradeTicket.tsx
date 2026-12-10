import { useEffect, useMemo, useState } from 'react'
import { useApp, useNow, useTx } from '../state/app'
import { gaplineAbi } from '../lib/contracts'
import { fmt6, parseUnits6, pct, usd } from '../lib/format'
import { parseError } from '../lib/errors'
import type { MarketDetail } from '../lib/types'
import { ApproveButton } from './Approve'
import { GateBar, TxStatus } from './ui'

interface Quote { amount: bigint; fee: bigint; err?: string }

/** Placeholder sender for read-only dry runs when no wallet is connected (minting to the zero address would revert). */
const DEAD = '0x000000000000000000000000000000000000dEaD' as const

export function TradeTicket({
  market, outcome, setOutcome, holdings, allowance, balance, refresh,
}: {
  market: MarketDetail
  outcome: number
  setOutcome: (o: number) => void
  holdings: Record<number, bigint>
  allowance: bigint
  balance: bigint
  refresh: () => void
}) {
  const app = useApp()
  const now = useNow()
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [amt, setAmt] = useState('10')
  const [slip, setSlip] = useState('1')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoting, setQuoting] = useState(false)
  const tx = useTx(refresh)
  const splitTx = useTx(refresh)
  const [splitAmt, setSplitAmt] = useState('1')

  const all = useMemo(() => {
    const leaves = (market.leaves ?? []).map((l) => ({ outcome: l.index, label: `${l.label} (ladder)`, price: l.price }))
    return [...market.buckets.map((b) => ({ outcome: b.index, label: b.label, price: b.price })), ...leaves].sort((a, b) => a.outcome - b.outcome)
  }, [market])
  const cur = all.find((o) => o.outcome === outcome)
  const shares = parseUnits6(amt)
  const slipBps = Math.round(Math.max(0, Number(slip) || 0) * 100)
  const trading = market.state === 'trading' && now < market.freezeAt
  const held = holdings[outcome] ?? 0n

  useEffect(() => {
    setQuote(null)
    if (!app.publicClient || !app.config || shares === 0n) return
    let live = true
    setQuoting(true)
    const t = setTimeout(async () => {
      try {
        const addr = app.config!.contracts.gapline
        if (side === 'buy') {
          const r = await app.publicClient!.simulateContract({ address: addr, abi: gaplineAbi, functionName: 'quoteBuy', args: [BigInt(market.id), outcome, shares], account: app.account ?? DEAD })
          const [cost, fee] = r.result as [bigint, bigint]
          if (live) setQuote({ amount: cost, fee })
        } else {
          if (!app.account) throw new Error('Connect a wallet to quote a sale.')
          const r = await app.publicClient!.simulateContract({ address: addr, abi: gaplineAbi, functionName: 'sell', args: [BigInt(market.id), outcome, shares, 0n], account: app.account })
          const [proceeds, fee] = r.result as [bigint, bigint]
          if (live) setQuote({ amount: proceeds, fee })
        }
      } catch (e) {
        if (live) setQuote({ amount: 0n, fee: 0n, err: parseError(e) })
      } finally { if (live) setQuoting(false) }
    }, 350)
    return () => { live = false; clearTimeout(t) }
  }, [app.publicClient, app.config, app.account, market.id, outcome, shares, side, app.version])

  const total = quote && !quote.err ? (side === 'buy' ? quote.amount + quote.fee : quote.amount - quote.fee) : 0n
  const limit = side === 'buy' ? (total * BigInt(10_000 + slipBps)) / 10_000n : (total * BigInt(10_000 - Math.min(slipBps, 10_000))) / 10_000n
  const avg = shares > 0n && quote && !quote.err ? Number(side === 'buy' ? quote.amount : quote.amount) / Number(shares) : null
  const impact = avg !== null && cur && cur.price > 0 ? avg / cur.price - 1 : null
  const needApprove = side === 'buy' && quote && !quote.err && limit > allowance
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'

  const tailSide = outcome === 0 ? 0 : outcome === 20 ? 1 : null
  const lAmt = parseUnits6(splitAmt)

  return (
    <div className="hair rounded-[40px] p-8" id="trade">
      <div className="mono muted mb-6">Trade ticket</div>
      <GateBar />
      <div className="mb-6 flex gap-2" role="tablist">
        {(['buy', 'sell'] as const).map((s) => (
          <button key={s} role="tab" aria-selected={side === s} className={`chip mono-sm ${side === s ? 'on' : ''}`} onClick={() => setSide(s)}>{s}</button>
        ))}
      </div>
      <label className="mono-sm muted block">Outcome</label>
      <select className="field" value={outcome} onChange={(e) => setOutcome(Number(e.target.value))}>
        {all.map((o) => <option key={o.outcome} value={o.outcome}>{o.label} · {pct(o.price, 2)}</option>)}
      </select>
      <div className="mt-6 grid grid-cols-2 gap-6">
        <div>
          <label className="mono-sm muted block" htmlFor="shares">Shares (payout in USDC)</label>
          <input id="shares" className="field num" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
        </div>
        <div>
          <label className="mono-sm muted block" htmlFor="slip">Slippage guard %</label>
          <input id="slip" className="field num" inputMode="decimal" value={slip} onChange={(e) => setSlip(e.target.value)} />
        </div>
      </div>
      {side === 'sell' && (
        <div className="mono-sm muted mt-3">You hold {fmt6(held)} of this outcome. <button className="underline" onClick={() => setAmt((Number(held) / 1e6).toString())}>Max</button></div>
      )}
      <dl className="num m-0 mt-8 grid grid-cols-2 gap-y-2 text-lg">
        <dt className="muted">Spot price</dt><dd className="m-0 text-right">{cur ? pct(cur.price, 2) : '–'}</dd>
        <dt className="muted">{side === 'buy' ? 'Cost' : 'Proceeds'}</dt><dd className="m-0 text-right">{quote && !quote.err ? fmt6(quote.amount) : quoting ? '…' : '–'}</dd>
        <dt className="muted">Fee ({(app.config?.feeBps ?? 50) / 100}% base{market.surcharge ? ' + event surcharge' : ''})</dt><dd className="m-0 text-right">{quote && !quote.err ? fmt6(quote.fee) : '–'}</dd>
        <dt className="font-bold">{side === 'buy' ? 'You pay' : 'You receive'}</dt><dd className="m-0 text-right font-bold">{quote && !quote.err ? fmt6(total) : '–'}</dd>
        <dt className="muted">Average price</dt><dd className="m-0 text-right">{avg !== null ? pct(avg, 2) : '–'}</dd>
        <dt className="muted">Price impact</dt><dd className="m-0 text-right">{impact !== null ? `${impact >= 0 ? '+' : '−'}${Math.abs(impact * 100).toFixed(2)}%` : '–'}</dd>
        <dt className="muted">{side === 'buy' ? 'Max you will pay' : 'Min you will receive'}</dt><dd className="m-0 text-right">{quote && !quote.err ? fmt6(limit) : '–'}</dd>
      </dl>
      {quote?.err && <p className="mono-sm mt-4" role="alert">{quote.err}</p>}
      <div className="mt-8 flex flex-col gap-3">
        {needApprove && <ApproveButton amount={limit} allowance={allowance} onDone={refresh} />}
        <button
          className="btn w-full"
          disabled={!app.ready || !trading || busy || !quote || !!quote.err || shares === 0n || (side === 'buy' && (needApprove || total > balance))}
          onClick={() => tx.run(side === 'buy' ? 'Buy' : 'Sell', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: side, args: [BigInt(market.id), outcome, shares, limit] })}
        >
          {side === 'buy' ? 'Buy' : 'Sell'} {cur?.label}
        </button>
        {!trading && <div className="mono-sm muted">Trading is closed for this market.</div>}
        {side === 'buy' && quote && !quote.err && total > balance && <div className="mono-sm">Balance {usd(Number(balance) / 1e6)} is below the cost. Use the faucet on Portfolio.</div>}
        <TxStatus state={tx.state} onClose={tx.reset} />
      </div>

      {tailSide !== null && (
        <div className="hair-t mt-10 pt-6">
          <div className="mono muted mb-2">Tail ladder: split / merge</div>
          <p className="muted m-0 text-sm">Split a {tailSide === 0 ? '≤ −20%' : '≥ +20%'} token 1:1 into its three leaves, or merge the three leaves back. Fully collateralised, no cost besides gas.</p>
          <div className="mt-4 flex items-end gap-4">
            <div className="flex-1">
              <label className="mono-sm muted block" htmlFor="split">Shares</label>
              <input id="split" className="field num" inputMode="decimal" value={splitAmt} onChange={(e) => setSplitAmt(e.target.value)} />
            </div>
            <button className="btn sm ghost" disabled={!app.ready || !trading || lAmt === 0n || splitTx.state.phase === 'signing' || splitTx.state.phase === 'pending'} onClick={() => splitTx.run('Split', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'split', args: [BigInt(market.id), tailSide, lAmt] })}>Split</button>
            <button className="btn sm ghost" disabled={!app.ready || !trading || lAmt === 0n || splitTx.state.phase === 'signing' || splitTx.state.phase === 'pending'} onClick={() => splitTx.run('Merge', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'merge', args: [BigInt(market.id), tailSide, lAmt] })}>Merge</button>
          </div>
          <TxStatus state={splitTx.state} onClose={splitTx.reset} />
        </div>
      )}
    </div>
  )
}
