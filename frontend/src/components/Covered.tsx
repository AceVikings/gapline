import { useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useApp, useAsync, useNow, useTx } from '../state/app'
import { gapbookAbi } from '../lib/contracts'
import { planBuy, to6 } from '../lib/book'
import { earnPrice, earnSteps, fmtTok, highPrice, protectSteps, toRaw, tokens } from '../lib/covered'
import { useLocksFor, useStockToken } from '../lib/stock'
import { usd } from '../lib/format'
import type { BookMarketDetail } from '../lib/types'
import { TxStatus } from './ui'
import { dollars, rangeLabel, useBookWrite } from './Book'

const busyOf = (...s: { phase: string }[]) => s.some((x) => x.phase === 'signing' || x.phase === 'pending')

/** "What should I do with my TSLAc tonight?" Builds Protect, Earn or both (Collar) from the tokens you hold, using the same worst-price rule the contract uses to size collateral. */
export function HoldingPlans({ market: m, allowance, refresh }: { market: BookMarketDetail; allowance: bigint; refresh: () => void }) {
  const app = useApp()
  const now = useNow()
  const st = useStockToken()
  const coll = m.collateral
  const w = useBookWrite(m, allowance, refresh)
  const tx = useTx(() => { refresh(); st.reload() })
  const held = tokens(st.balance)
  const [amount, setAmount] = useState('')
  const n = amount === '' ? held : Math.max(0, Number(amount) || 0)
  const [floor, setFloor] = useState(7)
  const [cap, setCap] = useState(12)
  const trading = m.state === 'trading' && now < m.freezeAt
  const mu = (coll?.muPpm ?? 1_000_000)

  const prot = useMemo(() => coll ? protectSteps(m, n, mu, floor) : [], [m, n, mu, floor, coll])
  const protQuote = useMemo(() => {
    let fills: { id: string; shares: number }[] = []; let cost = 0, got = 0, want = 0
    for (const s of prot) { const q = planBuy(m.orders, [s.outcome], s.shares); fills = fills.concat(q.fills.map((f) => ({ id: f.id, shares: f.shares }))); cost += q.cost; got += q.fills.reduce((a, f) => a + f.shares, 0); want += s.shares }
    return { fills, cost, got, want }
  }, [prot, m.orders])
  const earn = useMemo(() => coll ? earnSteps(m, n, mu, cap) : [], [m, n, mu, cap, coll])
  const earnPlan = useMemo(() => earn.map((s) => ({ ...s, price: earnPrice(m, s.outcome) })), [earn, m])
  const locks = useLocksFor(m.id, earnPlan.map((s) => ({ outcome: s.outcome, price1e4: Math.round(s.price * 10000), size6: to6(s.shares) })), !!coll && earnPlan.length > 0)
  const lockTotal = locks ? locks.reduce((a, b) => a + b, 0n) : null
  const premium = earnPlan.reduce((a, s) => a + s.price * s.shares, 0)
  const enough = lockTotal !== null && st.balance >= lockTotal

  if (!coll) return null
  const busy = busyOf(tx.state, st.approve.state, st.faucet.state) || w.busy

  const doProtect = async () => {
    if (!protQuote.fills.length) return false
    const need = to6(protQuote.cost * 1.01)
    if (!(await w.ensureAllowance(need))) return false
    return tx.run('Buy cover', { address: app.config!.contracts.gapbook!, abi: gapbookAbi, functionName: 'buy', args: [BigInt(m.id), protQuote.fills.map((f) => BigInt(f.id)), protQuote.fills.map((f) => to6(f.shares)), need, 0n] })
  }
  const doEarn = async () => {
    if (!locks || !lockTotal || !earnPlan.length) return false
    if (!(await st.ensureAllowance(lockTotal))) return false
    return tx.run('Lock tokens and sell upside', { address: app.config!.contracts.gapbook!, abi: gapbookAbi, functionName: 'postCoveredBatch', args: [BigInt(m.id), earnPlan.map((s) => s.outcome), earnPlan.map((s) => Math.round(s.price * 10000)), earnPlan.map((s) => to6(s.shares)), locks] })
  }
  const doCollar = async () => { if (await doProtect()) await doEarn() }

  const maxPay = prot.reduce((a, s) => a + s.shares, 0)
  const downOpts = [9, 8, 7, 6, 5, 4], upOpts = [11, 12, 13, 14, 15]
  const lowLabel = (i: number) => dollars(highPrice(m, i))
  const ready = app.ready && trading && n > 0

  return (
    <section className="mt-16" aria-label="Your tokenized stock" id="holdings">
      <div className="mono muted mb-2">For holders of {coll.symbol}</div>
      <h2 className="m-0 text-3xl font-bold tracking-tighter md:text-5xl">What should I do with my {coll.symbol} tonight?</h2>
      <p className="muted mt-3 max-w-3xl">Wall Street is closed, so your tokens can gap at the open. Buy cover below a floor, sell the ranges above a cap, or do both, sized so your overnight result is never worse than the premium you pay. Your tokens back the offers you sell, so you never need cash for that side.</p>

      <div className="hair mt-8 flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
        <div className="num">You hold <b>{fmtTok(held)} {coll.symbol}</b> <span className="muted">(test token on Base Sepolia, about {usd(held * Number(m.lastClose) / 1e8 * mu / 1e6, 0)} at the last close)</span></div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="mono-sm muted flex items-center gap-2">Plan for <input className="num w-24 border-b border-black bg-transparent py-1 text-lg" inputMode="decimal" placeholder={fmtTok(held, 4)} value={amount} onChange={(e) => setAmount(e.target.value)} /> {coll.symbol}</label>
          {app.ready && <button className="btn sm ghost" disabled={busy} onClick={st.getTokens}>Get test {coll.symbol}</button>}
        </div>
      </div>
      <TxStatus state={st.faucet.state} onClose={st.faucet.reset} />

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <div className="hair rounded-[32px] p-6">
          <div className="mono-sm muted">Protect</div>
          <h3 className="m-0 mt-1 text-2xl font-bold tracking-tighter">Buy cover</h3>
          <label className="mono-sm muted mt-4 flex items-center gap-2">Cover opens below <select className="border-b border-black bg-transparent py-1 text-base" value={floor} onChange={(e) => setFloor(Number(e.target.value))}>{downOpts.map((i) => <option key={i} value={i}>{lowLabel(i)}</option>)}</select></label>
          <p className="num mt-4 text-sm">{prot.length} steps, each paying what your tokens lose at that range's lowest price. Biggest payout {usd(Math.max(0, ...prot.map((p) => p.shares)), 0)}, up to <b>{usd(maxPay, 0)}</b> in total.</p>
          <div className="num mt-3 text-3xl font-bold tracking-tighter">{protQuote.fills.length ? usd(protQuote.cost) : '–'}</div>
          <div className="mono-sm muted">{protQuote.fills.length ? `${Math.round((protQuote.got / Math.max(1e-9, protQuote.want)) * 100)}% of the staircase is on offer now · you pay USDC` : 'no offers in these ranges yet'}</div>
          <button className="btn mt-4" disabled={!ready || busy || !protQuote.fills.length} onClick={doProtect}>{busy ? 'Working…' : 'Buy this cover'}</button>
        </div>

        <div className="hair rounded-[32px] p-6">
          <div className="mono-sm muted">Earn</div>
          <h3 className="m-0 mt-1 text-2xl font-bold tracking-tighter">Sell the upside</h3>
          <label className="mono-sm muted mt-4 flex items-center gap-2">Sell ranges from <select className="border-b border-black bg-transparent py-1 text-base" value={cap} onChange={(e) => setCap(Number(e.target.value))}>{upOpts.map((i) => <option key={i} value={i}>{dollars(highPrice(m, i - 1))}</option>)}</select> up to {lowLabel(15)}</label>
          <p className="num mt-4 text-sm">{earnPlan.length} offers, each owing at most what your tokens gain at that range's lowest price, paid in {coll.symbol}. Locks <b>{lockTotal === null ? '…' : fmtTok(tokens(lockTotal))} {coll.symbol}</b>{lockTotal !== null && !enough ? <span className="text-[#ff4d00]"> (you hold {fmtTok(held)})</span> : null}.</p>
          <div className="num mt-3 text-3xl font-bold tracking-tighter">{earnPlan.length ? usd(premium) : '–'}</div>
          <div className="mono-sm muted">premium if every offer is taken and none of those ranges hits · held until the open, tokens come back</div>
          <button className="btn mt-4" disabled={!ready || busy || !earnPlan.length || !enough} onClick={doEarn}>{busy ? 'Working…' : 'Lock tokens and sell'}</button>
        </div>

        <div className="hair rounded-[32px] p-6">
          <div className="mono-sm muted">Collar</div>
          <h3 className="m-0 mt-1 text-2xl font-bold tracking-tighter">Both, in one go</h3>
          <p className="num mt-4 text-sm">Cover below {lowLabel(floor)}, sell above {dollars(highPrice(m, cap - 1))}. The premium you collect pays for part of the cover.</p>
          <div className="num mt-3 text-3xl font-bold tracking-tighter">{protQuote.fills.length ? usd(protQuote.cost - premium) : '–'}</div>
          <div className="mono-sm muted">net cost if both fill · you give up gains above the cap</div>
          <button className="btn mt-4" disabled={!ready || busy || !protQuote.fills.length || !earnPlan.length || !enough} onClick={doCollar}>{busy ? 'Working…' : 'Build the collar'}</button>
        </div>
      </div>
      {!app.ready && <p className="mono-sm muted mt-4">Finish the setup above to act on a plan.</p>}
      {w.status}
      <TxStatus state={st.approve.state} onClose={st.approve.reset} />
      <TxStatus state={tx.state} onClose={tx.reset} />
      <details className="mt-6 max-w-3xl text-sm"><summary className="mono-sm cursor-pointer">How the sizes are worked out</summary>
        <p className="muted mt-2">Cover on a range pays N × (last close − the range's lowest price) in dollars, so a fall inside the range never costs more than the cover pays. A sold range owes at most N × (the range's lowest price − last close), in tokens at the official open. Collateral for a sold range is the amount owed at the lowest price in that range plus 0.5%, so the contract is never short. Ranges ending the staircase: {rangeLabel(m, floor)} down, {rangeLabel(m, cap)} up.</p></details>
    </section>
  )
}

/** Tokens locked behind your offers in this market, and what each paid out once the market ended. */
export function CoveredLocks({ market: m, refresh }: { market: BookMarketDetail; refresh: () => void }) {
  const app = useApp()
  const tx = useTx(refresh)
  const sym = m.collateral?.symbol ?? ''
  const { data, reload } = useAsync(async () => (app.account && m.collateral ? api.bookCovered(app.account) : []), [app.account, app.version, m.orders.length, m.state, m.collateral?.token], 4000)
  const mine = (data ?? []).filter((o) => o.marketId === m.id && (o.filledShares > 0 || !o.settled))
  if (!m.collateral || !mine.length) return null
  const locked = mine.filter((o) => !o.settled).reduce((a, o) => a + o.lockedTokens, 0)
  const over = m.state !== 'trading'
  return (
    <div className="hair-t mt-8 pt-6" id="locked">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="mono muted">Your token-backed offers</div>{locked > 0 && <div className="num">Locked now <b>{fmtTok(locked)} {sym}</b></div>}</div>
      {mine.map((o) => (
        <div key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
          <div className="num">
            <b>{usd(o.filledShares, 0)}</b> sold on <b>{rangeLabel(m, o.outcome)}</b> at {(o.price * 100).toFixed(o.price < 0.1 ? 1 : 0)}¢ · {o.settled
              ? <>paid <b>{fmtTok(o.owedTokens ?? 0)} {sym}</b>, got back <b>{fmtTok(o.backTokens ?? 0)} {sym}</b>{(o.premiumUsd ?? 0) > 0 ? <> and <b>{usd(o.premiumUsd)}</b></> : null}</>
              : <>locks <b>{fmtTok(o.lockedTokens)} {sym}</b>{over ? ' · ready to collect' : ''}</>}
          </div>
          {!o.settled && over && <button className="btn sm" disabled={busyOf(tx.state)} onClick={async () => { await tx.run('Collect', { address: app.config!.contracts.gapbook!, abi: gapbookAbi, functionName: 'settleCovered', args: [BigInt(o.id)] }); reload() }}>Collect</button>}
        </div>))}
      <TxStatus state={tx.state} onClose={tx.reset} />
      <p className="mono-sm muted mt-2">If the open lands outside a range you sold, you keep the buyer's USDC and every token comes back. If it lands inside, you pay that leg in {sym} at the official open price.</p>
    </div>
  )
}
void toRaw
