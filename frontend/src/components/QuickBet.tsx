import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp, useNow, useTx } from '../state/app'
import { gaplineAbi, usdcAbi } from '../lib/contracts'
import { parseError } from '../lib/errors'
import { pct, usd } from '../lib/format'
import type { MarketDetail } from '../lib/types'
import { TxStatus } from './ui'

const STAKES = [5, 10, 25, 50]
const DEAD = '0x000000000000000000000000000000000000dEaD' as const

const FIRST = 5   // chart shows buckets 5..15: -3.75% to +3.75% around the last close, where nearly all the probability sits
const LAST = 15
const N = LAST - FIRST + 1
const dollars = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Pick a price range on the crowd's distribution, pick a stake, one button. The range is a run of adjacent buckets; a share of each pays $1 if the open lands in it. */
export function QuickBet({ market, balance, allowance, refresh, holdings }: {
  holdings: Record<number, bigint>; market: MarketDetail; outcome?: number; setOutcome?: (o: number) => void; balance: bigint; allowance: bigint; refresh: () => void
}) {
  const app = useApp()
  const now = useNow()
  const [stake, setStake] = useState(10)
  const [range, setRange] = useState<[number, number]>([9, 11]) // inclusive bucket indices
  const [plan, setPlan] = useState<{ shares: bigint; costs: bigint[]; total: bigint; err?: string } | null>(null)
  const [step, setStep] = useState('')
  const approveTx = useTx()
  const buyTx = useTx(refresh)
  const trading = market.state === 'trading' && now < market.freezeAt
  const chartRef = useRef<HTMLDivElement>(null)

  const bars = useMemo(() => market.buckets.filter((b) => b.index >= FIRST && b.index <= LAST).sort((a, b) => a.index - b.index), [market.buckets])
  const last = Number(market.lastClose) / 1e8
  const priceAt = (gapPpm: number | null) => last * (1 + (gapPpm ?? 0) / 1e6)
  const [lo, hi] = range
  const picked = bars.filter((b) => b.index >= lo && b.index <= hi)
  const loPrice = priceAt(bars.find((b) => b.index === lo)?.loGap ?? null)
  const hiPrice = priceAt(bars.find((b) => b.index === hi)?.hiGap ?? null)
  const chance = picked.reduce((a, b) => a + b.price, 0)
  const maxP = Math.max(0.0001, ...bars.map((b) => b.price))
  const pickedKey = picked.map((b) => b.index).join(',')

  useEffect(() => {
    setPlan(null)
    if (!app.publicClient || !app.config || !picked.length || picked.some((b) => b.price <= 0)) return
    let live = true
    const t = setTimeout(async () => {
      try {
        const stakeU = BigInt(stake) * 1_000_000n
        const addr = app.config!.contracts.gapline
        const quoteAll = async (sh: bigint) => Promise.all(picked.map(async (b) => {
          const r = await app.publicClient!.simulateContract({ address: addr, abi: gaplineAbi, functionName: 'quoteBuy', args: [BigInt(market.id), b.index, sh], account: app.account ?? DEAD })
          const [c, f] = r.result as [bigint, bigint]
          return c + f
        }))
        const sum = (a: bigint[]) => a.reduce((x, y) => x + y, 0n)
        let shares = (stakeU * 1_000_000n) / BigInt(Math.max(1, Math.round(chance * 1_000_000 * 1.006)))
        let costs = await quoteAll(shares)
        shares = (shares * stakeU * 998n) / (sum(costs) * 1000n)  // rescale once for price impact, keep just under the stake
        costs = await quoteAll(shares)
        if (live) setPlan({ shares, costs, total: sum(costs) })
      } catch (e) { if (live) setPlan({ shares: 0n, costs: [], total: 0n, err: parseError(e) }) }
    }, 300)
    return () => { live = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.publicClient, app.config, app.account, market.id, pickedKey, stake, app.version])

  // drag a handle: positions snap to bucket edges (0..N); left edge e => bucket FIRST+e, right edge e => bucket FIRST+e-1
  const edgeFromX = (clientX: number) => {
    const r = chartRef.current!.getBoundingClientRect()
    return Math.max(0, Math.min(N, Math.round(((clientX - r.left) / r.width) * N)))
  }
  const move = (which: 'lo' | 'hi', e: number) => setRange(([a, b]) => which === 'lo' ? [FIRST + Math.min(e, b - FIRST), b] : [a, FIRST + Math.max(e, a - FIRST + 1) - 1])
  const drag = (which: 'lo' | 'hi') => (ev: React.PointerEvent) => {
    if (!trading) return
    ev.preventDefault()
    const onMove = (m: PointerEvent) => move(which, edgeFromX(m.clientX))
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp)
  }
  const keys = (which: 'lo' | 'hi') => (ev: React.KeyboardEvent) => {
    const d = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0
    if (!d) return
    ev.preventDefault()
    move(which, (which === 'lo' ? lo - FIRST : hi - FIRST + 1) + d)
  }
  const widen = (d: number) => setRange(([a, b]) => [Math.max(FIRST, a - d), Math.min(LAST, b + d)])

  const place = async () => {
    if (!plan || plan.err) return
    const limits = plan.costs.map((c) => (c * 103n) / 100n)
    const need = limits.reduce((x, y) => x + y, 0n)
    if (allowance < need) {
      setStep('Approve USDC in your wallet first…')
      const ok = await approveTx.run('Approve USDC', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'approve', args: [app.config!.contracts.gapline, need * 20n] })
      if (!ok) { setStep(''); return }
    }
    for (let i = 0; i < picked.length; i++) {
      setStep(picked.length > 1 ? `Confirm bet ${i + 1} of ${picked.length} in your wallet…` : '')
      const ok = await buyTx.run(picked.length > 1 ? `Bet ${i + 1} of ${picked.length}` : 'Place bet', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'buy', args: [BigInt(market.id), picked[i].index, plan.shares, limits[i]] })
      if (!ok) { setStep(i > 0 ? `Only ${i} of ${picked.length} parts went through. What you hold is listed below.` : ''); return }
    }
    setStep('')
  }
  const busy = ['signing', 'pending'].includes(approveTx.state.phase) || ['signing', 'pending'].includes(buyTx.state.phase)
  const payout = plan && !plan.err ? Number(plan.shares) / 1e6 : null
  const short = plan && plan.total > balance
  const x = (e: number) => `${(e / N) * 100}%`

  return (
    <div className="hair mt-16 rounded-[40px] p-8" id="quickbet">
      <div className="mono muted mb-2">Place a bet</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter">Where will {market.ticker} open?</h2>
      <p className="muted mt-2 max-w-2xl">The chart is what everyone expects. Drag the two handles around the price range you believe in. Narrower range, lower chance, bigger payout.</p>
      <div className="mono-sm muted mt-6 flex justify-between"><span>Crowd expectation</span><span>Dashed line: last close {dollars(last)}</span></div>
      <div className="relative mt-3 h-56 select-none border-b border-black" ref={chartRef} style={{ touchAction: 'none' }}>
        <div className="absolute inset-0 flex items-end gap-[5px]">
          {bars.map((b) => {
            const on = b.index >= lo && b.index <= hi
            return (
              <button key={b.index} type="button" disabled={!trading} aria-label={`${b.label}, ${pct(b.price, 0)} chance`} title={`${dollars(priceAt(b.loGap))} to ${dollars(priceAt(b.hiGap))}: ${pct(b.price, 0)}`}
                onClick={() => setRange([b.index, b.index])}
                className={`flex-1 rounded-t-[3px] transition-colors ${on ? 'bg-accent' : 'bg-[#d9d9d9] hover:bg-[#bdbdbd]'}`} style={{ height: `${Math.max(2, (b.price / maxP) * 100)}%` }} />
            )
          })}
        </div>
        <div className="pointer-events-none absolute inset-y-0 border-l-2 border-dashed border-[#888]" style={{ left: x(10 - FIRST + 0.5) }} />
        {(['lo', 'hi'] as const).map((w) => {
          const e = w === 'lo' ? lo - FIRST : hi - FIRST + 1
          return (
            <div key={w} role="slider" tabIndex={trading ? 0 : -1} aria-label={w === 'lo' ? 'Lowest price you expect' : 'Highest price you expect'}
              aria-valuemin={0} aria-valuemax={N} aria-valuenow={e} aria-valuetext={dollars(w === 'lo' ? loPrice : hiPrice)}
              onPointerDown={drag(w)} onKeyDown={keys(w)} className="absolute -bottom-2 -top-2 z-10 w-6 -translate-x-1/2 cursor-ew-resize outline-none focus-visible:[&>i]:ring-4" style={{ left: x(e) }}>
              <span className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-black" />
              <i className="absolute left-1/2 top-[45%] h-[21px] w-[21px] -translate-x-1/2 rounded-full border-[3px] border-white bg-black shadow-[0_0_0_1px_#000] ring-[#ff4d00]" />
              <span className="num absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs font-semibold">{dollars(w === 'lo' ? loPrice : hiPrice)}</span>
            </div>
          )
        })}
      </div>
      <div className="mt-12 grid gap-4 sm:grid-cols-3">
        <div className="hair-t pt-3"><div className="mono-sm muted">You win if it opens</div><div className="num text-2xl font-bold tracking-tighter">{dollars(loPrice)} – {dollars(hiPrice)}</div></div>
        <div className="hair-t pt-3"><div className="mono-sm muted">Crowd chance</div><div className="num text-2xl font-bold tracking-tighter">{pct(chance, 0)}</div></div>
        <div className="hair-t pt-3"><div className="mono-sm muted">${stake} wins</div><div className="num text-2xl font-bold tracking-tighter">{payout !== null ? usd(payout, 0) : '…'}</div></div>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <span className="mono-sm muted">Stake</span>
        {STAKES.map((s) => <button key={s} className={`chip mono-sm ${stake === s ? 'on' : ''}`} onClick={() => setStake(s)}>${s}</button>)}
        <span className="mono-sm muted ml-4">Range</span>
        <button className="chip mono-sm" disabled={!trading || lo === hi} onClick={() => widen(-1)} aria-label="Narrower range">Narrower</button>
        <button className="chip mono-sm" disabled={!trading || (lo === FIRST && hi === LAST)} onClick={() => widen(1)} aria-label="Wider range">Wider</button>
      </div>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div className="num text-lg">
          {payout !== null ? <>Pay <b>{usd(Number(plan!.total) / 1e6)}</b> to win <b>{usd(payout)}</b> if {market.ticker} opens {dollars(loPrice)}–{dollars(hiPrice)}.</> : plan?.err ? <span role="alert">{plan.err}</span> : 'Getting a price…'}
          {payout !== null && <div className="muted text-sm">Includes the 0.5% fee. {picked.length > 1 ? `Placed as ${picked.length} small bets, one confirmation each. ` : ''}You can sell early any time before the freeze.</div>}
        </div>
        {app.ready ? (
          <button className="btn" disabled={!trading || busy || !plan || !!plan.err || !!short} onClick={place}>
            {busy ? 'Confirm in wallet…' : trading ? `Bet ${usd(stake, 0)} on ${dollars(loPrice)}–${dollars(hiPrice)}` : 'Trading is closed'}
          </button>
        ) : <a className="btn" href="#trade">Finish setup first ↓</a>}
      </div>
      {short && <p className="mono-sm mt-3">Your USDC balance is below this stake. Use the Get started list to claim test USDC.</p>}
      {step && <p className="mono-sm mt-3" role="status">{step}</p>}
      <Positions market={market} holdings={holdings} refresh={refresh} trading={trading} />
      <TxStatus state={approveTx.state.phase === 'failed' ? approveTx.state : buyTx.state} onClose={() => { approveTx.reset(); buyTx.reset() }} />
    </div>
  )
}

function Positions({ market, holdings, refresh, trading }: { market: MarketDetail; holdings: Record<number, bigint>; refresh: () => void; trading: boolean }) {
  const app = useApp()
  const tx = useTx(refresh)
  const rows = Object.entries(holdings).map(([o, v]) => ({ o: Number(o), v }))
  if (!rows.length) return null
  const label = (o: number) => (o > 20 ? `${market.leaves.find((l) => l.index === o)?.label ?? 'tail'} (ladder)` : market.buckets.find((b) => b.index === o)?.label ?? String(o))
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'
  const sellAll = async (o: number, v: bigint): Promise<boolean> => {
    try {
      const r = await app.publicClient!.simulateContract({ address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'sell', args: [BigInt(market.id), o, v, 0n], account: app.account! })
      const [proceeds, fee] = r.result as [bigint, bigint]
      const minOut = ((proceeds - fee) * 99n) / 100n
      return await tx.run('Sell position', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'sell', args: [BigInt(market.id), o, v, minOut] })
    } catch (e) { void e; return false }
  }
  const sellEverything = async () => { for (const { o, v } of rows) if (!(await sellAll(o, v))) return }
  return (
    <div className="hair-t mt-8 pt-6">
      <div className="mb-3 flex items-center justify-between"><div className="mono muted">Your bets in this market</div>
        {trading && rows.length > 1 && <button className="btn sm ghost" disabled={busy} onClick={sellEverything}>{busy ? 'Selling…' : `Sell everything (${rows.length})`}</button>}</div>
      {rows.map(({ o, v }) => (
        <div key={o} className="flex flex-wrap items-center justify-between gap-3 py-2">
          <div className="num">You hold <b>{(Number(v) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}</b> shares of <b>{label(o)}</b>. Pays <b>{usd(Number(v) / 1e6)}</b> if it opens there.</div>
          {trading && <button className="btn sm ghost" disabled={busy} onClick={() => sellAll(o, v)}>{busy ? 'Selling…' : 'Sell all'}</button>}
        </div>
      ))}
    </div>
  )
}
