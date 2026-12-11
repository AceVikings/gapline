import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useApp, useAsync, useNow, useTx } from '../state/app'
import { gapbookAbi, usdcAbi } from '../lib/contracts'
import { LOT, bidsOf, asksOf, cents, lot, planBuy, planSell, planStake, to6 } from '../lib/book'
import { pct, short, usd } from '../lib/format'
import type { BookMarketDetail } from '../lib/types'
import { TxStatus } from './ui'
import { useLockFor, useStockToken } from '../lib/stock'
import { claimShare, fmtTok, tokens } from '../lib/covered'

type Hold = { yes: Record<number, bigint>; no: Record<number, bigint> }
const STAKES = [5, 10, 25, 50]
const FIRST = 5, LAST = 15 // chart shows buckets 5..15 (-3.75% to +3.75% around the last close)
const N = LAST - FIRST + 1
export const dollars = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const busyOf = (...s: { phase: string }[]) => s.some((x) => x.phase === 'signing' || x.phase === 'pending')

export function useBookWrite(m: BookMarketDetail, allowance: bigint, refresh: () => void) {
  const app = useApp()
  const approveTx = useTx()
  const tx = useTx(refresh)
  const book = app.config!.contracts.gapbook!
  const ensureAllowance = async (need: bigint) => {
    if (allowance >= need) return true
    return approveTx.run('Approve USDC', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'approve', args: [book, need * 50n] })
  }
  const send = (label: string, functionName: string, args: readonly unknown[]) => tx.run(label, { address: book, abi: gapbookAbi, functionName, args })
  const busy = busyOf(approveTx.state, tx.state)
  const status = <TxStatus state={approveTx.state.phase === 'failed' ? approveTx.state : tx.state} onClose={() => { approveTx.reset(); tx.reset() }} />
  return { ensureAllowance, send, busy, status, mid: BigInt(m.id) }
}

const priceAt = (m: BookMarketDetail, gapPpm: number | null) => (Number(m.lastClose) / 1e8) * (1 + (gapPpm ?? 0) / 1e6)
export const rangeLabel = (m: BookMarketDetail, o: number) => { const b = m.buckets.find((x) => x.index === o)!; return `${dollars(priceAt(m, Math.max(b.loGap ?? -300000, -300000)))}–${dollars(priceAt(m, Math.min(b.hiGap ?? 300000, 300000)))}` }

/** Pick a price range on the crowd's chart; the bet fills other people's resting offers across those buckets in one transaction. */
export function BookRangeBet({ market: m, balance, allowance, refresh }: { market: BookMarketDetail; balance: bigint; allowance: bigint; refresh: () => void }) {
  const app = useApp()
  const now = useNow()
  const [stake, setStake] = useState(10)
  const [range, setRange] = useState<[number, number]>([9, 11])
  const w = useBookWrite(m, allowance, refresh)
  const chartRef = useRef<HTMLDivElement>(null)
  const trading = m.state === 'trading' && now < m.freezeAt
  const bars = useMemo(() => m.buckets.filter((b) => b.index >= FIRST && b.index <= LAST), [m.buckets])
  const [lo, hi] = range
  const picked = bars.filter((b) => b.index >= lo && b.index <= hi).map((b) => b.index)
  const plan = useMemo(() => planStake(m.orders, picked, stake), [m.orders, picked.join(','), stake])
  const chance = bars.filter((b) => picked.includes(b.index)).reduce((a, b) => a + b.price, 0)
  const maxP = Math.max(0.0001, ...bars.map((b) => b.price))
  const loBucket = bars.find((b) => b.index === lo)!, hiBucket = bars.find((b) => b.index === hi)!
  const loPrice = priceAt(m, loBucket.loGap), hiPrice = priceAt(m, hiBucket.hiGap)
  const last = Number(m.lastClose) / 1e8
  const x = (e: number) => `${(e / N) * 100}%`
  const edgeFromX = (cx: number) => { const r = chartRef.current!.getBoundingClientRect(); return Math.max(0, Math.min(N, Math.round(((cx - r.left) / r.width) * N))) }
  const move = (which: 'lo' | 'hi', e: number) => setRange(([a, b]) => which === 'lo' ? [FIRST + Math.min(e, b - FIRST), b] : [a, FIRST + Math.max(e, a - FIRST + 1) - 1])
  const drag = (which: 'lo' | 'hi') => (ev: React.PointerEvent) => {
    if (!trading) return
    ev.preventDefault()
    const onMove = (p: PointerEvent) => move(which, edgeFromX(p.clientX))
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp)
  }
  const keys = (which: 'lo' | 'hi') => (ev: React.KeyboardEvent) => {
    const d = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0
    if (!d) return
    ev.preventDefault(); move(which, (which === 'lo' ? lo - FIRST : hi - FIRST + 1) + d)
  }
  const widen = (d: number) => setRange(([a, b]) => [Math.max(FIRST, a - d), Math.min(LAST, b + d)])
  const place = async () => {
    if (plan.shares <= 0) return
    const maxCost = to6(plan.cost * 1.01 + 0.02)
    if (!(await w.ensureAllowance(maxCost))) return
    await w.send('Place bet', 'buy', [w.mid, plan.fills.map((f) => BigInt(f.id)), plan.fills.map((f) => to6(f.shares)), maxCost, to6(lot(plan.shares * 0.98))])
  }
  const short_ = plan.cost > Number(balance) / 1e6
  return (
    <div className="hair mt-16 rounded-[40px] p-8" id="quickbet">
      <div className="mono muted mb-2">Place a bet</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter">Where will {m.ticker} open?</h2>
      <p className="muted mt-2 max-w-2xl">Prices come from other people's offers, so they move with the crowd. Drag the handles around the range you believe in. Narrower range, lower chance, bigger payout.</p>
      <div className="mono-sm muted mt-6 flex justify-between"><span>Crowd expectation</span><span>Dashed line: last close {dollars(last)}</span></div>
      <div className="relative mt-3 h-56 select-none border-b border-black" ref={chartRef} style={{ touchAction: 'none' }}>
        <div className="absolute inset-0 flex items-end gap-[5px]">
          {bars.map((b) => (
            <button key={b.index} type="button" disabled={!trading} aria-label={`${rangeLabel(m, b.index)}, ${pct(b.price, 0)} chance`} title={`${rangeLabel(m, b.index)}: ${pct(b.price, 0)}`} onClick={() => setRange([b.index, b.index])}
              className={`flex-1 rounded-t-[3px] transition-colors ${b.index >= lo && b.index <= hi ? 'bg-accent' : 'bg-[#d9d9d9] hover:bg-[#bdbdbd]'}`} style={{ height: `${Math.max(2, (b.price / maxP) * 100)}%` }} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 border-l-2 border-dashed border-[#888]" style={{ left: x(10 - FIRST + 0.5) }} />
        {(['lo', 'hi'] as const).map((k) => {
          const e = k === 'lo' ? lo - FIRST : hi - FIRST + 1
          return (
            <div key={k} role="slider" tabIndex={trading ? 0 : -1} aria-label={k === 'lo' ? 'Lowest price you expect' : 'Highest price you expect'} aria-valuemin={0} aria-valuemax={N} aria-valuenow={e} aria-valuetext={dollars(k === 'lo' ? loPrice : hiPrice)}
              onPointerDown={drag(k)} onKeyDown={keys(k)} className="absolute -bottom-2 -top-2 z-10 w-6 -translate-x-1/2 cursor-ew-resize outline-none" style={{ left: x(e) }}>
              <span className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-black" />
              <i className="absolute left-1/2 top-[45%] h-[21px] w-[21px] -translate-x-1/2 rounded-full border-[3px] border-white bg-black shadow-[0_0_0_1px_#000]" />
              <span className="num absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs font-semibold">{dollars(k === 'lo' ? loPrice : hiPrice)}</span>
            </div>
          )
        })}
      </div>
      <div className="mt-12 grid gap-4 sm:grid-cols-3">
        <div className="hair-t pt-3"><div className="mono-sm muted">You win if it opens</div><div className="num text-2xl font-bold tracking-tighter">{dollars(loPrice)} – {dollars(hiPrice)}</div></div>
        <div className="hair-t pt-3"><div className="mono-sm muted">Crowd chance</div><div className="num text-2xl font-bold tracking-tighter">{pct(chance, 0)}</div></div>
        <div className="hair-t pt-3"><div className="mono-sm muted">${stake} returns</div><div className="num text-2xl font-bold tracking-tighter">{plan.shares > 0 ? <>{usd(plan.shares, 0)} <span className="text-base font-normal muted">+{Math.round((plan.shares / plan.cost - 1) * 100)}%</span></> : '…'}</div></div>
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
          {plan.shares > 0 ? <>Pay <b>{usd(plan.cost)}</b> to win <b>{usd(plan.shares)}</b> (<b>+{Math.round((plan.shares / plan.cost - 1) * 100)}%</b>) if {m.ticker} opens {dollars(loPrice)}–{dollars(hiPrice)}.</> : <span role="status">Nobody is offering this range right now. Try a wider range, or make your own offer below.</span>}
          {plan.shares > 0 && <div className="muted text-sm">Your return comes from the offers you fill: you pay {cents(plan.avgPrice)} per $1 on average, so the payout is $1 divided by that price. It changes as the book moves, and it is locked in once your bet fills. Includes the 0.5% fee. {picked.length > 1 ? `${picked.length} ranges in one transaction. ` : ''}You can sell early any time before the freeze.</div>}
        </div>
        {app.ready ? (
          <button className="btn" disabled={!trading || w.busy || plan.shares <= 0 || short_} onClick={place}>
            {w.busy ? 'Confirm in wallet…' : trading ? `Bet ${usd(stake, 0)} on ${dollars(loPrice)}–${dollars(hiPrice)}` : 'Trading is closed'}
          </button>
        ) : <a className="btn" href="#trade">Finish setup first ↓</a>}
      </div>
      {short_ && <p className="mono-sm mt-3">Your USDC balance is below this stake. Use the Get started list to claim test USDC.</p>}
      {w.status}
    </div>
  )
}

/** Cover a gap down: buys every bucket below a chosen price from whoever is offering it. */
export function BookProtect({ market: m, balance, allowance, refresh, cover }: { market: BookMarketDetail; balance: bigint; allowance: bigint; refresh: () => void; cover?: { value: number; symbol: string } | null }) {
  const app = useApp()
  const now = useNow()
  const DROPS = [0.0075, 0.015, 0.03], AMOUNTS = [100, 500, 1000]
  const [drop, setDrop] = useState(DROPS[1]); const [amount, setAmount] = useState(AMOUNTS[1])
  const w = useBookWrite(m, allowance, refresh)
  useEffect(() => { if (cover) setAmount(cover.value) }, [cover?.value])
  const trading = m.state === 'trading' && now < m.freezeAt
  const last = Number(m.lastClose) / 1e8
  const outs = m.buckets.filter((b) => b.hiGap !== null && b.hiGap / 1e6 <= -drop + 1e-9).map((b) => b.index)
  const plan = useMemo(() => { const cap = planBuy(m.orders, outs, amount).maxShares; return planBuy(m.orders, outs, Math.min(amount, cap)) }, [m.orders, outs.join(','), amount])
  const chance = m.buckets.filter((b) => outs.includes(b.index)).reduce((a, b) => a + b.price, 0)
  const place = async () => {
    const maxCost = to6(plan.cost * 1.01 + 0.02)
    if (!(await w.ensureAllowance(maxCost))) return
    await w.send('Protect', 'buy', [w.mid, plan.fills.map((f) => BigInt(f.id)), plan.fills.map((f) => to6(f.shares)), maxCost, to6(lot(plan.shares * 0.98))])
  }
  return (
    <div className="hair rounded-[40px] p-8" id="protect">
      <div className="mono muted mb-2">Protect tonight</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter">Cover a gap down</h2>
      <p className="muted mt-3 max-w-md">Own {m.ticker} and worried about the open? This buys every price zone below a level you pick from other people. If {m.ticker} opens there or lower it pays out. If not, you lose only the small premium.</p>
      <div className="mt-6 flex flex-wrap items-center gap-3"><span className="mono-sm muted">If it opens below</span>
        {DROPS.map((d) => <button key={d} className={`chip mono-sm ${drop === d ? 'on' : ''}`} onClick={() => setDrop(d)}>${(last * (1 - d)).toFixed(2)}</button>)}</div>
      <div className="mt-3 flex flex-wrap items-center gap-3"><span className="mono-sm muted">Payout if it does</span>
        {AMOUNTS.map((a) => <button key={a} className={`chip mono-sm ${amount === a ? 'on' : ''}`} onClick={() => setAmount(a)}>${a}</button>)}
        {cover && <button className={`chip mono-sm ${amount === cover.value ? 'on' : ''}`} onClick={() => setAmount(cover.value)}>My {cover.symbol} ${cover.value.toLocaleString('en-US')}</button>}</div>
      <div className="num mt-6 text-lg">
        {plan.shares > 0 ? <>Pay <b>{usd(plan.cost)}</b> to get <b>{usd(plan.shares, 0)}</b> ({(plan.shares / plan.cost).toFixed(0)}x) if {m.ticker} opens below <b>${(last * (1 - drop)).toFixed(2)}</b>.</> : 'Nobody is offering this cover right now.'}
        <div className="muted text-sm">Crowd chance of that drop: {pct(chance, 1)}.{plan.shares < amount && plan.shares > 0 ? ` Only ${usd(plan.shares, 0)} of cover is on offer at the moment.` : ''} One transaction, sell back any time before the freeze.</div>
      </div>
      {app.ready ? <button className="btn mt-5" disabled={!trading || w.busy || plan.shares <= 0 || plan.cost > Number(balance) / 1e6} onClick={place}>{w.busy ? 'Confirm in wallet…' : trading ? `Protect for ${usd(plan.cost)}` : 'Trading is closed'}</button>
        : <a className="btn mt-5 inline-block" href="#trade">Finish setup first ↓</a>}
      {w.status}
    </div>
  )
}

/** Post your own offer. Back a range at a price you set, or offer the other side to whoever wants it. */
export function MakeOffer({ market: m, balance, allowance, refresh, focus, onFocus }: { market: BookMarketDetail; balance: bigint; allowance: bigint; refresh: () => void; focus: number; onFocus: (o: number) => void }) {
  const app = useApp()
  const now = useNow()
  const outcome = focus, setOutcome = onFocus   // the offer follows the range picked in the order book
  const [isBid, setIsBid] = useState(true)
  const [cts, setCts] = useState('35')
  const [size, setSize] = useState('50')
  const w = useBookWrite(m, allowance, refresh)
  const st = useStockToken()
  const [backWith, setBackWith] = useState<'usdc' | 'token'>('usdc')
  const canToken = !!m.collateral && !isBid && outcome >= 1 && outcome <= 19   // the two open-ended tail ranges take USDC only
  const useTok = canToken && backWith === 'token'
  const trading = m.state === 'trading' && now < m.freezeAt
  const b = m.buckets.find((x) => x.index === outcome)!
  const price = Math.round(Number(cts) * 100) / 10000   // cents -> $ per share, grid 0.01 cent
  const shares = lot(Number(size))
  const valid = price >= 0.0001 && price <= 0.9999 && shares >= LOT
  const escrow = useTok ? 0 : isBid ? price * shares : (1 - price) * shares
  const lock = useLockFor(m.id, outcome, Math.round(price * 10000), to6(shares), useTok && valid)
  const place = async () => {
    if (useTok) {
      if (lock === null) return
      if (!(await st.ensureAllowance(lock))) return
      await w.send('Post token-backed offer', 'postCovered', [w.mid, outcome, Math.round(price * 10000), to6(shares), lock])
      st.reload()
      return
    }
    const need = to6(escrow)
    if (!(await w.ensureAllowance(need))) return
    await w.send('Post offer', 'post', [w.mid, outcome, isBid, Math.round(price * 10000), to6(shares)])
  }
  return (
    <div className="hair rounded-[40px] p-8" id="offer">
      <div className="mono muted mb-2">Make an offer</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter">Name your own price</h2>
      <p className="muted mt-3 max-w-md">Post a price and wait for someone to take the other side. You can cancel any time before it is filled.</p>
      <div className="mt-6 grid gap-4">
        <label className="grid gap-1"><span className="mono-sm muted">Price range</span>
          <select className="border-b border-black bg-transparent py-2 text-lg" value={outcome} onChange={(e) => setOutcome(Number(e.target.value))}>
            {m.buckets.map((x) => <option key={x.index} value={x.index}>{rangeLabel(m, x.index)} · {pct(x.price, 1)}</option>)}
          </select></label>
        <div className="flex gap-3">
          <button className={`chip mono-sm ${isBid ? 'on' : ''}`} onClick={() => setIsBid(true)}>It will open there</button>
          <button className={`chip mono-sm ${!isBid ? 'on' : ''}`} onClick={() => setIsBid(false)}>It will not</button>
        </div>
        {canToken && (
          <div className="grid gap-2"><span className="mono-sm muted">Back it with</span>
            <div className="flex flex-wrap items-center gap-3">
              <button className={`chip mono-sm ${backWith === 'usdc' ? 'on' : ''}`} onClick={() => setBackWith('usdc')}>USDC</button>
              <button className={`chip mono-sm ${backWith === 'token' ? 'on' : ''}`} onClick={() => setBackWith('token')}>My {m.collateral!.symbol} · {fmtTok(tokens(st.balance), 2)}</button>
              <span className="mono-sm muted">test token on Base Sepolia</span>
            </div></div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <label className="grid gap-1"><span className="mono-sm muted">{isBid ? 'You pay per $1 payout (cents)' : 'They pay per $1 payout (cents)'}</span>
            <input className="border-b border-black bg-transparent py-2 text-lg" inputMode="decimal" value={cts} onChange={(e) => setCts(e.target.value)} /></label>
          <label className="grid gap-1"><span className="mono-sm muted">Size (payout in $)</span>
            <input className="border-b border-black bg-transparent py-2 text-lg" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} /></label>
        </div>
      </div>
      <div className="num mt-6 text-base">
        {valid && useTok ? <>
          You lock <b>{lock === null ? '…' : fmtTok(tokens(lock))} {m.collateral!.symbol}</b> instead of USDC. A buyer pays you {cents(price)} per $1 (<b>{usd(price * shares)}</b>), held until the open. If {m.ticker} does <b>not</b> open {rangeLabel(m, outcome)} you keep it and get every token back. If it does, you pay <b>{usd((1 - price) * shares)}</b> worth of {m.collateral!.symbol} at the official open price and the buyer gets their {usd(price * shares)} back with it.
        </> : valid ? (isBid
          ? <>You put up <b>{usd(escrow)}</b> and win <b>{usd(shares)}</b> (<b>+{Math.round((shares / escrow - 1) * 100)}%</b>) if {m.ticker} opens {rangeLabel(m, outcome)}. The person who takes your offer wins your {usd(escrow)} if it does not.</>
          : <>You put up <b>{usd(escrow)}</b> and win <b>{usd(price * shares)}</b> (<b>+{Math.round((price / (1 - price)) * 100)}%</b>) if {m.ticker} does <b>not</b> open {rangeLabel(m, outcome)}. A buyer pays you {cents(price)} per $1 and wins {usd(shares)} if it does.</>) : 'Enter a price between 0.01¢ and 99.99¢ and a size of at least $0.01.'}
        <div className="muted text-sm">Best offers now: buy {b.bestBid !== null ? cents(b.bestBid) : 'none'} · sell {b.bestAsk !== null ? cents(b.bestAsk) : 'none'}.</div>
      </div>
      {useTok && lock !== null && st.balance < lock && <div className="mt-3 flex flex-wrap items-center gap-3"><span className="mono-sm">You need {fmtTok(tokens(lock))} {m.collateral!.symbol} and hold {fmtTok(tokens(st.balance))}.</span><button className="btn sm ghost" disabled={st.faucet.state.phase === 'signing' || st.faucet.state.phase === 'pending'} onClick={st.getTokens}>Get test {m.collateral!.symbol}</button></div>}
      {useTok && <TxStatus state={st.faucet.state} onClose={st.faucet.reset} />}
      {app.ready ? <button className="btn mt-5" disabled={!trading || w.busy || !valid || escrow > Number(balance) / 1e6 || (useTok && (lock === null || st.balance < lock))} onClick={place}>{w.busy ? 'Confirm in wallet…' : useTok ? 'Lock tokens and post offer' : 'Post offer'}</button>
        : <a className="btn mt-5 inline-block" href="#trade">Finish setup first ↓</a>}
      {w.status}
      {useTok && <TxStatus state={st.approve.state} onClose={st.approve.reset} />}
    </div>
  )
}

/** Prices by range: best offers on each side, the crowd's chance and the last price paid. Click a row to see its depth. */
export function BookTable({ market: m, focus, setFocus }: { market: BookMarketDetail; focus: number; setFocus: (o: number) => void }) {
  const bids = bidsOf(m.orders, focus), asks = asksOf(m.orders, focus)
  const cum = (rows: { shares: number; price: number }[]) => { let c = 0; return rows.reduce<{ price: number; shares: number; total: number }[]>((a, r) => { c += r.shares; a.push({ price: r.price, shares: r.shares, total: c }); return a }, []) }
  const group = (os: typeof bids) => { const mp = new Map<number, number>(); os.forEach((o) => mp.set(o.price, (mp.get(o.price) ?? 0) + o.shares)); return [...mp.entries()].map(([price, shares]) => ({ price, shares })) }
  const bl = cum(group(bids)).slice(0, 6), al = cum(group(asks)).slice(0, 6)
  const maxT = Math.max(1, ...bl.map((r) => r.total), ...al.map((r) => r.total))
  return (
    <section className="mt-16" aria-label="Order book" id="book">
      <div className="mono muted mb-4">Order book · offers from other people, live</div>
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="mono-sm muted"><th className="py-2">Range</th><th>Chance</th><th>Buy at</th><th>Sell at</th><th>Last</th></tr></thead>
            <tbody>{m.buckets.filter((b) => b.index >= 3 && b.index <= 17).map((b) => (
              <tr key={b.index} onClick={() => setFocus(b.index)} className={`hair-b cursor-pointer ${focus === b.index ? 'bg-[#fff3ec]' : 'hover:bg-[#f7f7f7]'}`}>
                <td className="num py-2">{rangeLabel(m, b.index)}</td><td className="num">{pct(b.price, 1)}</td>
                <td className="num">{b.bestBid !== null ? cents(b.bestBid) : '–'}</td><td className="num">{b.bestAsk !== null ? cents(b.bestAsk) : '–'}</td><td className="num">{b.last !== null ? cents(b.last) : '–'}</td>
              </tr>))}</tbody>
          </table>
        </div>
        <div>
          <div className="mono-sm muted mb-2">Depth for {rangeLabel(m, focus)} · price per $1 payout, payout available</div>
          <div className="grid grid-cols-2 gap-6">
            <div><div className="mono-sm mb-2">Offers to sell (you buy)</div>
              {al.length ? al.map((r, i) => <div key={i} className="relative flex justify-between py-1 text-sm"><span className="absolute inset-y-0 right-0 bg-[#ffe3d5]" style={{ width: `${(r.total / maxT) * 100}%` }} /><span className="num relative">{cents(r.price)}</span><span className="num relative">{usd(r.shares, 0)}</span></div>) : <div className="muted text-sm">No offers</div>}</div>
            <div><div className="mono-sm mb-2">Offers to buy (you sell)</div>
              {bl.length ? bl.map((r, i) => <div key={i} className="relative flex justify-between py-1 text-sm"><span className="absolute inset-y-0 right-0 bg-[#e6e6e6]" style={{ width: `${(r.total / maxT) * 100}%` }} /><span className="num relative">{cents(r.price)}</span><span className="num relative">{usd(r.shares, 0)}</span></div>) : <div className="muted text-sm">No offers</div>}</div>
          </div>
        </div>
      </div>
    </section>
  )
}

/** Your bets in this market, with sell, merge and claim. */
export function BookPositions({ market: m, holdings, orders, refresh }: { market: BookMarketDetail; holdings: Hold; orders: BookMarketDetail['orders']; refresh: () => void }) {
  const app = useApp()
  const now = useNow()
  const tx = useTx(refresh)
  const book = app.config!.contracts.gapbook!
  const trading = m.state === 'trading' && now < m.freezeAt
  const yes = Object.entries(holdings.yes).map(([o, v]) => ({ o: Number(o), v: Number(v) / 1e6 }))
  const no = Object.entries(holdings.no).map(([o, v]) => ({ o: Number(o), v: Number(v) / 1e6 }))
  const busy = busyOf(tx.state)
  const sellAll = (only?: number) => {
    const hold: Record<number, number> = {}; for (const y of yes) if (only === undefined || y.o === only) hold[y.o] = y.v
    const p = planSell(orders, hold)
    if (!p.fills.length) return
    return tx.run('Sell', { address: book, abi: gapbookAbi, functionName: 'sell', args: [BigInt(m.id), p.fills.map((f) => BigInt(f.id)), p.fills.map((f) => to6(f.shares)), to6(p.net * 0.99)] })
  }
  const merge = (o: number, n: number) => tx.run('Merge', { address: book, abi: gapbookAbi, functionName: 'merge', args: [BigInt(m.id), o, to6(lot(n))] })
  const claim = () => tx.run('Claim', { address: book, abi: gapbookAbi, functionName: 'claim', args: [BigInt(m.id)] })
  const winner = m.winnerBucket
  // a winning share may be paid partly in the offer-maker's tokens: read the pool for that range and mirror the contract's split
  const { data: pool } = useAsync(async () => {
    if (!m.collateral || m.state !== 'settled' || winner === null || winner === undefined || !app.publicClient) return null
    const r = (await app.publicClient.readContract({ address: book, abi: gapbookAbi, functionName: 'pool', args: [BigInt(m.id), winner] })) as readonly [bigint, bigint, bigint]
    return { su: r[0], st: r[1], ut: r[2] }
  }, [m.id, m.state, winner, app.version], 0)
  const share = pool && winner !== null && winner !== undefined && m.collateral && m.openPrice ? claimShare(pool, holdings.yes[winner] ?? 0n, m.collateral.muPpm, BigInt(m.openPrice)) : null
  const payout = m.state === 'settled' && winner !== null && winner !== undefined
    ? (share ? Number(share.usdc6) / 1e6 : holdings.yes[winner] ? Number(holdings.yes[winner]) / 1e6 : 0) + no.filter((n) => n.o !== winner).reduce((a, n) => a + n.v, 0) : 0
  const payTokens = share ? tokens(share.tokenRaw) : 0
  if (!yes.length && !no.length) return null
  const all = planSell(orders, Object.fromEntries(yes.map((y) => [y.o, y.v])))
  return (
    <div className="hair-t mt-8 pt-6" id="positions">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="mono muted">Your bets in this market</div>
        <div className="flex gap-3">
          {trading && yes.length > 0 && <button className="btn sm ghost" disabled={busy || all.fills.length === 0} onClick={() => sellAll()}>{busy ? 'Working…' : `Sell everything (${yes.length})`}</button>}
          {m.state === 'settled' && <button className="btn sm" disabled={busy || (payout <= 0 && payTokens <= 0)} onClick={claim}>{payout > 0 || payTokens > 0 ? `Claim ${payout > 0 ? usd(payout) : ''}${payout > 0 && payTokens > 0 ? ' + ' : ''}${payTokens > 0 ? `${fmtTok(payTokens)} ${m.collateral!.symbol}` : ''}` : 'Nothing to claim'}</button>}
          {m.state === 'void' && <button className="btn sm" disabled={busy} onClick={claim}>Claim refund</button>}
        </div></div>
      {yes.map(({ o, v }) => <div key={'y' + o} className="flex flex-wrap items-center justify-between gap-3 py-2">
        <div className="num">You hold <b>{v.toLocaleString('en-US', { maximumFractionDigits: 2 })}</b> shares on <b>{rangeLabel(m, o)}</b>. Pays <b>{usd(v)}</b> if it opens there.</div>
        {trading && <button className="btn sm ghost" disabled={busy || planSell(orders, { [o]: v }).fills.length === 0} onClick={() => sellAll(o)}>Sell all</button>}</div>)}
      {no.map(({ o, v }) => <div key={'n' + o} className="flex flex-wrap items-center justify-between gap-3 py-2">
        <div className="num">You are against <b>{rangeLabel(m, o)}</b> with <b>{v.toLocaleString('en-US', { maximumFractionDigits: 2 })}</b> shares. Pays <b>{usd(v)}</b> if it does not open there.</div>
        {holdings.yes[o] ? <button className="btn sm ghost" disabled={busy} onClick={() => merge(o, Math.min(v, Number(holdings.yes[o]) / 1e6))}>Merge pair for cash</button> : null}</div>)}
      <TxStatus state={tx.state} onClose={tx.reset} />
    </div>
  )
}

/** Offers you have posted, with cancel. */
export function MyOffers({ market: m, refresh }: { market: BookMarketDetail; refresh: () => void }) {
  const app = useApp()
  const tx = useTx(refresh)
  const { data, reload } = useAsync(async () => (app.account ? api.bookOrders(app.account) : []), [app.account, app.version, m.orders.length], 0)
  // the indexer trails the chain by a few seconds: re-check shortly after anything you just did
  useEffect(() => { const ids = [1200, 2400, 3800, 5500, 8000].map((ms) => setTimeout(reload, ms)); return () => ids.forEach(clearTimeout) }, [app.version])
  const mine = (data ?? []).filter((o) => o.marketId === m.id)
  if (!mine.length) return null
  return (
    <div className="hair-t mt-8 pt-6">
      <div className="mono muted mb-3">Your open offers</div>
      {mine.map((o) => <div key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
        <div className="num">{o.isBid ? 'Buying' : 'Selling'} <b>{usd(o.shares)}</b> payout on <b>{rangeLabel(m, o.outcome)}</b> at <b>{cents(o.price)}</b>{o.covered && m.collateral ? <span className="muted"> · backed by {fmtTok(o.lockedTokens ?? 0)} {m.collateral.symbol}</span> : null}</div>
        <button className="btn sm ghost" disabled={tx.state.phase === 'signing' || tx.state.phase === 'pending'} onClick={() => tx.run('Cancel offer', { address: app.config!.contracts.gapbook!, abi: gapbookAbi, functionName: 'cancel', args: [BigInt(o.id)] })}>Cancel</button></div>)}
      <TxStatus state={tx.state} onClose={tx.reset} />
    </div>
  )
}

export function BookTrades({ market: m }: { market: BookMarketDetail }) {
  const now = useNow()
  if (!m.trades.length) return <div className="muted">No trades yet. Be the first.</div>
  return (
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr className="mono-sm muted"><th className="py-2">When</th><th>Who</th><th>What</th><th>Range</th><th>Price</th><th>Payout</th></tr></thead>
      <tbody>{m.trades.slice(0, 15).map((t) => (
        <tr key={t.txHash + t.outcome + t.price + t.shares} className="hair-b">
          <td className="num py-2">{Math.max(0, now - t.ts) < 60 ? `${now - t.ts}s ago` : `${Math.floor((now - t.ts) / 60)}m ago`}</td>
          <td className="num">{short(t.taker)}</td><td>{t.takerBuysYes ? 'backed' : 'bet against'}</td><td className="num">{rangeLabel(m, t.outcome)}</td><td className="num">{cents(t.price)}</td><td className="num">{usd(t.shares, 0)}</td></tr>))}</tbody>
    </table></div>
  )
}
