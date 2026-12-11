import { useEffect, useMemo, useState } from 'react'
import { useApp, useNow, useTx } from '../state/app'
import { gaplineAbi, usdcAbi } from '../lib/contracts'
import { parseError } from '../lib/errors'
import { pct, usd } from '../lib/format'
import type { MarketDetail } from '../lib/types'
import { TxStatus } from './ui'

const DEAD = '0x000000000000000000000000000000000000dEaD' as const
const DROPS = [0.0075, 0.015, 0.03]   // protect against an open at least this far below the last close
const AMOUNTS = [100, 500, 1000]

/** Protect tonight: buy every bucket below a chosen price. It pays $1 per share if the stock opens below it, like a put, filled in one transaction. */
export function ProtectCard({ market, balance, allowance, refresh }: { market: MarketDetail; balance: bigint; allowance: bigint; refresh: () => void }) {
  const app = useApp()
  const now = useNow()
  const [drop, setDrop] = useState(DROPS[1])
  const [amount, setAmount] = useState(AMOUNTS[1])
  const [quote, setQuote] = useState<{ total: bigint; limit: bigint; err?: string } | null>(null)
  const approveTx = useTx()
  const buyTx = useTx(refresh)
  const trading = market.state === 'trading' && now < market.freezeAt
  const last = Number(market.lastClose) / 1e8
  const covered = useMemo(() => market.buckets.filter((b) => b.hiGap !== null && b.hiGap / 1e6 <= -drop + 1e-9), [market.buckets, drop])
  const below = last * (1 - drop)
  const chance = covered.reduce((a, b) => a + b.price, 0)
  const key = covered.map((b) => b.index).join(',')

  useEffect(() => {
    setQuote(null)
    if (!app.publicClient || !app.config || !covered.length) return
    let live = true
    const t = setTimeout(async () => {
      try {
        const r = await app.publicClient!.simulateContract({ address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'quoteBuyBatch', args: [BigInt(market.id), covered.map((b) => b.index), BigInt(amount) * 1_000_000n], account: app.account ?? DEAD })
        const total = r.result as bigint
        if (live) setQuote({ total, limit: (total * 10_200n) / 10_000n })
      } catch (e) { if (live) setQuote({ total: 0n, limit: 0n, err: parseError(e) }) }
    }, 300)
    return () => { live = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.publicClient, app.config, app.account, market.id, key, amount, app.version])

  const place = async () => {
    if (!quote || quote.err) return
    if (allowance < quote.limit) {
      const ok = await approveTx.run('Approve USDC', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'approve', args: [app.config!.contracts.gapline, quote.limit * 20n] })
      if (!ok) return
    }
    await buyTx.run('Protect', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'buyBatch', args: [BigInt(market.id), covered.map((b) => b.index), BigInt(amount) * 1_000_000n, quote.limit] })
  }
  const busy = ['signing', 'pending'].includes(approveTx.state.phase) || ['signing', 'pending'].includes(buyTx.state.phase)
  const cost = quote && !quote.err ? Number(quote.total) / 1e6 : null
  const short = quote && quote.total > balance

  return (
    <div className="hair rounded-[40px] p-8" id="protect">
      <div className="mono muted mb-2">Protect tonight</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter">Cover a gap down</h2>
      <p className="muted mt-3 max-w-md">Own {market.ticker} and worried about the open? This buys every price zone below a level you pick. If {market.ticker} opens there or lower, it pays out. If not, you lose only the small premium.</p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <span className="mono-sm muted">If it opens below</span>
        {DROPS.map((d) => <button key={d} className={`chip mono-sm ${drop === d ? 'on' : ''}`} onClick={() => setDrop(d)}>${(last * (1 - d)).toFixed(2)}</button>)}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span className="mono-sm muted">Payout if it does</span>
        {AMOUNTS.map((a) => <button key={a} className={`chip mono-sm ${amount === a ? 'on' : ''}`} onClick={() => setAmount(a)}>${a}</button>)}
      </div>
      <div className="num mt-6 text-lg">
        {cost !== null ? <>Pay <b>{usd(cost)}</b> to get <b>{usd(amount, 0)}</b> if {market.ticker} opens below <b>${below.toFixed(2)}</b>.</> : quote?.err ? <span role="alert">{quote.err}</span> : 'Getting a price…'}
        <div className="muted text-sm">Crowd chance of that drop: {pct(chance, 1)}. One transaction, sell back any time before the freeze.</div>
      </div>
      {app.ready
        ? <button className="btn mt-5" disabled={!trading || busy || !quote || !!quote.err || !!short} onClick={place}>{busy ? 'Confirm in wallet…' : trading ? `Protect for ${cost !== null ? usd(cost) : '…'}` : 'Trading is closed'}</button>
        : <a className="btn mt-5 inline-block" href="#trade">Finish setup first ↓</a>}
      {short && <p className="mono-sm mt-3">Your USDC balance is below this cost. Use the Get started list to claim test USDC.</p>}
      <TxStatus state={approveTx.state.phase === 'failed' ? approveTx.state : buyTx.state} onClose={() => { approveTx.reset(); buyTx.reset() }} />
    </div>
  )
}
