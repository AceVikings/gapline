import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useApp, useNow, useTx } from '../state/app'
import { gaplineAbi } from '../lib/contracts'
import { fmt6, frac, pct, usd } from '../lib/format'
import { parseError } from '../lib/errors'
import { buildBars } from '../lib/dist'
import type { GuardQuote, MarketDetail } from '../lib/types'
import { ApproveButton } from './Approve'
import { GateBar, TxStatus } from './ui'

const MAG = [0.5, 1, 2, 3, 4, 5, 7, 10, 15, 20] // % of last close before vol scaling; edge idx 2..8 allowed

/** Placeholder sender for read-only dry runs when no wallet is connected (minting to the zero address would revert). */
const DEAD = '0x000000000000000000000000000000000000dEaD' as const

export function GuardPanel({ market, allowance, balance, refresh }: { market: MarketDetail; allowance: bigint; balance: bigint; refresh: () => void }) {
  const app = useApp()
  const now = useNow()
  const [notional, setNotional] = useState('5000')
  const [edge, setEdge] = useState(4)
  const [deep, setDeep] = useState(false)
  const [slip, setSlip] = useState('1')
  const [quote, setQuote] = useState<GuardQuote | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [chain, setChain] = useState<{ premium: bigint; fee: bigint } | null>(null)
  const tx = useTx(refresh)
  const n = Number(notional)
  const scale = useMemo(() => {
    const bars = buildBars(market, false)
    const c = bars.find((b) => b.side === 'center')
    return c && c.hi > 0 ? c.hi / 0.005 : 1
  }, [market])
  const ladderOpen = (market.leaves?.length ?? 0) >= 3
  const trading = market.state === 'trading' && now < market.freezeAt

  useEffect(() => {
    setQuote(null); setErr(null); setChain(null)
    if (!(n > 0)) return
    let live = true
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const q = await api.guardQuote(market.id, n, edge, deep)
        if (!live) return
        setQuote(q)
        if (app.publicClient && app.config) {
          const r = await app.publicClient.simulateContract({
            address: app.config.contracts.gapline, abi: gaplineAbi, functionName: 'quoteGuard',
            args: [BigInt(market.id), BigInt(Math.round(n * 1e6)), edge, deep], account: app.account ?? DEAD,
          })
          const [premium, fee] = r.result as [bigint, bigint]
          if (live) setChain({ premium, fee })
        }
      } catch (e) {
        if (live) setErr(parseError(e))
      } finally { if (live) setLoading(false) }
    }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [market.id, n, edge, deep, app.publicClient, app.config, app.account, app.version])

  const slipBps = Math.round(Math.max(0, Number(slip) || 0) * 100)
  const total = chain ? chain.premium + chain.fee : 0n
  const limit = (total * BigInt(10_000 + slipBps)) / 10_000n
  const needApprove = !!chain && limit > allowance
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'

  return (
    <div className="hair rounded-[40px] p-8" id="guard">
      <div className="mono muted mb-2">Gap Guard</div>
      <h3 className="display m-0 mb-6 text-4xl">Protect tonight</h3>
      <GateBar />
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div>
          <label className="mono-sm muted block" htmlFor="notional">Protected notional (USD)</label>
          <input id="notional" className="field num" inputMode="decimal" value={notional} onChange={(e) => setNotional(e.target.value)} />
        </div>
        <div>
          <label className="mono-sm muted block" htmlFor="edge">Cover below</label>
          <select id="edge" className="field" value={edge} onChange={(e) => setEdge(Number(e.target.value))}>
            {[2, 3, 4, 5, 6, 7, 8].map((k) => <option key={k} value={k}>−{(MAG[k] * scale).toFixed(MAG[k] * scale < 10 ? 1 : 0).replace(/\.0$/, '')}%</option>)}
          </select>
        </div>
      </div>
      <label className="mt-6 flex items-start gap-3">
        <input type="checkbox" className="mt-1.5" checked={deep} disabled={!ladderOpen} onChange={(e) => setDeep(e.target.checked)} />
        <span>
          Deep cover: extend the cover floor further down using the tail ladder
          <span className="mono-sm muted block">{ladderOpen ? 'Ladder is open on this market.' : 'Only offered where the tail ladder is open.'}</span>
        </span>
      </label>

      {loading && <div className="mono-sm muted mt-6">Pricing from live executable prices…</div>}
      {err && <p className="mono-sm mt-6" role="alert">{err}</p>}

      {quote && (
        <div className="mt-8">
          <div className="grid grid-cols-2 gap-y-2 text-lg num">
            <span className="muted">Premium</span><span className="text-right">{usd(quote.premiumUsd)} <span className="mono-sm muted">({pct(quote.premiumPctOfNotional, 2)} of notional)</span></span>
            <span className="muted">Fee</span><span className="text-right">{usd(quote.feeUsd)}</span>
            <span className="font-bold">You pay now</span><span className="text-right font-bold">{usd(quote.totalUsd)}</span>
            <span className="muted">Threshold</span><span className="text-right">{frac(quote.thresholdGap, 2)}</span>
            <span className="muted">Cover floor</span><span className="text-right">{frac(quote.floorGap, 0)}</span>
            <span className="muted">Max payout</span><span className="text-right">{usd(quote.maxPayoutUsd)}</span>
            <span className="muted">Worst net loss (to the floor)</span><span className="text-right">{usd(quote.worstNetUsd)}</span>
          </div>

          <div className={`mt-6 rounded-3xl p-4 ${quote.firm ? 'hair' : ''}`} style={quote.firm ? undefined : { border: '1px solid #000', background: 'repeating-linear-gradient(45deg,#fff,#fff 6px,#f0f0f0 6px,#f0f0f0 7px)' }}>
            <div className="mono">{quote.firm ? 'Firm quote' : 'Declined'}</div>
            {!quote.firm && <p className="m-0 mt-1">{quote.declineReason ?? 'This quote does not pass the firm-quote tests.'}</p>}
            <ul className="mono-sm m-0 mt-3 list-none p-0">
              <li>[{quote.tests.depth.ok ? 'pass' : 'fail'}] depth {usd(quote.tests.depth.value, 0)} ≥ {usd(quote.tests.depth.min, 0)}</li>
              <li>[{quote.tests.history.ok ? 'pass' : 'fail'}] history: fewest trades in a covered bucket {quote.tests.history.tradesMin}</li>
              <li>[{quote.tests.fallback.ok ? 'pass' : 'fail'}] within trailing-vol put model (ratio {quote.tests.fallback.ratio.toFixed(2)}, model {usd(quote.fallbackUsd)}, indicative)</li>
              <li>confidence {quote.confidence}</li>
            </ul>
          </div>

          <div className="mono-sm muted mb-2 mt-8">What you buy</div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Outcome</th><th>Payout</th><th>Price</th><th>Cost</th></tr></thead>
              <tbody>
                {quote.rows.map((r) => (
                  <tr key={r.outcome}><td>{r.label}</td><td className="num">{usd(r.payoutUsd)}</td><td className="num">{pct(r.priceUsd, 2)}</td><td className="num">{usd(r.costUsd)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mono-sm muted mb-2 mt-8">Outcome table (if the stock opens at…)</div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Gap</th><th>Token loss</th><th>Guard pays</th><th>Net</th><th></th></tr></thead>
              <tbody>
                {quote.outcomeTable.map((r, i) => (
                  <tr key={i}><td className="num">{frac(r.gap, 1)}</td><td className="num">{usd(r.tokenLossUsd)}</td><td className="num">{usd(r.payoutUsd)}</td><td className="num font-bold">{usd(r.netUsd)}</td><td className="muted">{r.note}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-8 grid grid-cols-2 items-end gap-6">
            <div>
              <label className="mono-sm muted block" htmlFor="gslip">Slippage guard %</label>
              <input id="gslip" className="field num" inputMode="decimal" value={slip} onChange={(e) => setSlip(e.target.value)} />
            </div>
            <div className="mono-sm muted text-right">{chain ? <>Onchain quote {fmt6(total)}<br />Max {fmt6(limit)}</> : '…'}</div>
          </div>
          <div className="mt-6 flex flex-col gap-3">
            {needApprove && <ApproveButton amount={limit} allowance={allowance} onDone={refresh} />}
            <button
              className="btn w-full"
              disabled={!app.ready || !trading || !quote.firm || !chain || needApprove || busy || total > balance}
              onClick={() => tx.run('Buy Gap Guard', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'buyGuard', args: [BigInt(market.id), BigInt(Math.round(n * 1e6)), edge, deep, limit] })}
            >
              Buy protection · {chain ? fmt6(total) : '–'}
            </button>
            {chain && total > balance && <div className="mono-sm">Balance is below the premium. Use the faucet on Portfolio.</div>}
            {!trading && <div className="mono-sm muted">Trading is closed for this market.</div>}
            <TxStatus state={tx.state} onClose={tx.reset} />
          </div>
        </div>
      )}
    </div>
  )
}
