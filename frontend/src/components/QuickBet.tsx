import { useEffect, useMemo, useState } from 'react'
import { useApp, useNow, useTx } from '../state/app'
import { gaplineAbi, usdcAbi } from '../lib/contracts'
import { parseError } from '../lib/errors'
import { pct, usd } from '../lib/format'
import type { MarketDetail } from '../lib/types'
import { TxStatus } from './ui'

const STAKES = [5, 10, 25, 50]
const DEAD = '0x000000000000000000000000000000000000dEaD' as const

/** The shortest path to a bet: pick where you think the stock opens, pick a stake, one button. */
export function QuickBet({ market, outcome, setOutcome, balance, allowance, refresh }: {
  market: MarketDetail; outcome: number; setOutcome: (o: number) => void; balance: bigint; allowance: bigint; refresh: () => void
}) {
  const app = useApp()
  const now = useNow()
  const [stake, setStake] = useState(10)
  const [plan, setPlan] = useState<{ shares: bigint; cost: bigint; limit: bigint; err?: string } | null>(null)
  const [step, setStep] = useState('')
  const approveTx = useTx()
  const buyTx = useTx(refresh)
  const trading = market.state === 'trading' && now < market.freezeAt

  // a stable row, left to right: big drop, the nine buckets around zero, big jump (prices move, the cards do not)
  const options = useMemo(
    () => market.buckets.filter((b) => b.index === 0 || b.index === 20 || (b.index >= 6 && b.index <= 14)).sort((a, b) => a.index - b.index),
    [market.buckets],
  )
  const cur = market.buckets.find((b) => b.index === outcome)

  useEffect(() => {
    setPlan(null)
    if (!app.publicClient || !app.config || !cur || cur.price <= 0) return
    let live = true
    const t = setTimeout(async () => {
      try {
        const stakeU = BigInt(stake) * 1_000_000n
        const addr = app.config!.contracts.gapline
        const quote = async (s: bigint) => {
          const r = await app.publicClient!.simulateContract({ address: addr, abi: gaplineAbi, functionName: 'quoteBuy', args: [BigInt(market.id), outcome, s], account: app.account ?? DEAD })
          const [c, f] = r.result as [bigint, bigint]
          return c + f
        }
        let shares = (stakeU * 1_000_000n) / BigInt(Math.max(1, Math.round(cur.price * 1_000_000 * 1.006)))
        let total = await quote(shares)
        shares = (shares * stakeU * 998n) / (total * 1000n)  // rescale once for price impact, keep just under the stake
        total = await quote(shares)
        if (live) setPlan({ shares, cost: total, limit: (total * 10_100n) / 10_000n })
      } catch (e) { if (live) setPlan({ shares: 0n, cost: 0n, limit: 0n, err: parseError(e) }) }
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [app.publicClient, app.config, app.account, market.id, outcome, stake, app.version, cur?.price])

  const place = async () => {
    if (!plan || plan.err) return
    if (allowance < plan.limit) {
      setStep('Approve USDC in your wallet, then confirm the bet…')
      const ok = await approveTx.run('Approve USDC', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'approve', args: [app.config!.contracts.gapline, plan.limit * 20n] })
      if (!ok) { setStep(''); return }
    }
    setStep('')
    await buyTx.run('Place bet', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'buy', args: [BigInt(market.id), outcome, plan.shares, plan.limit] })
  }
  const busy = ['signing', 'pending'].includes(approveTx.state.phase) || ['signing', 'pending'].includes(buyTx.state.phase)
  const payout = plan && !plan.err ? Number(plan.shares) / 1e6 : null
  const short = plan && plan.cost > balance

  return (
    <div className="hair mt-16 rounded-[40px] p-8" id="quickbet">
      <div className="mono muted mb-2">Place a bet</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter">Where will {market.ticker} open?</h2>
      <p className="muted mt-2 max-w-2xl">Pick the range you think it lands in. If it opens there you are paid $1 per share, otherwise nothing. The price shown is the crowd's chance.</p>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" role="radiogroup" aria-label="Opening range">
        {options.map((b) => (
          <button key={b.index} role="radio" aria-checked={outcome === b.index} onClick={() => setOutcome(b.index)}
            className={`rounded-3xl border border-black p-4 text-left transition-colors ${outcome === b.index ? 'bg-black text-white' : 'hover:bg-[#f4f4f4]'}`}>
            <div className="text-lg font-bold tracking-tighter">{b.label}</div>
            <div className="num text-sm opacity-70">{pct(b.price, 0)} chance</div>
          </button>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <span className="mono-sm muted">Stake</span>
        {STAKES.map((s) => <button key={s} className={`chip mono-sm ${stake === s ? 'on' : ''}`} onClick={() => setStake(s)}>${s}</button>)}
      </div>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div className="num text-lg">
          {payout !== null ? <>Pay <b>{usd(Number(plan!.cost) / 1e6)}</b> to win <b>{usd(payout)}</b> if it opens {cur?.label}.</> : plan?.err ? <span role="alert">{plan.err}</span> : 'Getting a price…'}
          {payout !== null && <div className="muted text-sm">Includes the 0.5% fee. You can sell early any time before the freeze.</div>}
        </div>
        {app.ready ? (
          <button className="btn" disabled={!trading || busy || !plan || !!plan.err || !!short} onClick={place}>
            {busy ? 'Confirm in wallet…' : trading ? `Bet ${usd(stake, 0)} on ${cur?.label ?? ''}` : 'Trading is closed'}
          </button>
        ) : <a className="btn" href="#trade">Finish setup first ↓</a>}
      </div>
      {short && <p className="mono-sm mt-3">Your USDC balance is below this stake. Use the Get started list to claim test USDC.</p>}
      {step && <p className="mono-sm mt-3">{step}</p>}
      <TxStatus state={approveTx.state.phase === 'failed' ? approveTx.state : buyTx.state} onClose={() => { approveTx.reset(); buyTx.reset() }} />
    </div>
  )
}
