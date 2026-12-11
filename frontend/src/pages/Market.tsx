import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp, useAsync, useNow, useTx } from '../state/app'
import { useHoldings, useUsdc } from '../lib/hooks'
import { gaplineAbi } from '../lib/contracts'
import { FanChart, HistoryLine } from '../components/Charts'
import { OrderBook } from '../components/OrderBook'
import { TradeTicket } from '../components/TradeTicket'
import { QuickBet } from '../components/QuickBet'
import { GetStarted } from '../components/GetStarted'
import { GuardPanel } from '../components/GuardPanel'
import { RoundCard } from '../components/Round'
import { Countdown, ErrorState, Spinner, Stat, TxStatus } from '../components/ui'
import { ago, dt, fmt6, gap, outcomeLabel, px, short, usd } from '../lib/format'
import type { MarketDetail } from '../lib/types'

function Settlement({ m, holdings, refresh }: { m: MarketDetail; holdings: Record<number, bigint>; refresh: () => void }) {
  const app = useApp()
  const now = useNow()
  const tx = useTx(refresh)
  const open = m.oracle?.openRound
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'
  const run = (label: string, fn: string) =>
    tx.run(label, { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: fn, args: [BigInt(m.id)] })
  const canSettle = m.state === 'trading' && open?.status === 'final'
  const canVoid = m.state === 'trading' && (open?.status === 'void' || (open?.status !== 'final' && now > m.openTime + 86400))
  const winnings = m.state === 'settled'
    ? (holdings[m.winnerBucket ?? -1] ?? 0n) + (m.winnerLeaf !== null && m.winnerLeaf !== undefined && m.winnerLeaf !== 255 ? holdings[m.winnerLeaf] ?? 0n : 0n)
    : 0n
  const wallet = !!app.account && app.step !== 'chain'
  if (!canSettle && !canVoid && m.state === 'trading') return null
  return (
    <div className="hair rounded-3xl p-6">
      <div className="mono muted mb-3">Settlement</div>
      {m.state === 'settled' && <p className="m-0">Settled at open {px(m.openPrice)}. Winning bucket {m.winnerBucket}{m.winnerLeaf !== null && m.winnerLeaf !== 255 ? `, ladder leaf ${m.winnerLeaf}` : ''}.</p>}
      {m.state === 'void' && <p className="m-0">This market was voided. Cost and fees are refundable.</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        {canSettle && <button className="btn" disabled={!wallet || busy} onClick={() => run('Settle', 'settle')}>Settle market</button>}
        {canVoid && <button className="btn ghost" disabled={!wallet || busy} onClick={() => run('Void market', 'voidMarket')}>Void market</button>}
        {m.state === 'settled' && <button className="btn" disabled={!wallet || busy || winnings === 0n} onClick={() => run('Claim', 'claim')}>Claim {winnings > 0n ? fmt6(winnings) : ''}</button>}
        {m.state === 'void' && <button className="btn" disabled={!wallet || busy} onClick={() => run('Refund', 'refund')}>Refund</button>}
      </div>
      {!wallet && <div className="mono-sm muted mt-3">Connect your wallet on {app.networkName}.</div>}
      <TxStatus state={tx.state} onClose={tx.reset} />
    </div>
  )
}

export default function Market() {
  const { id } = useParams()
  const app = useApp()
  const { data: m, error, loading, reload } = useAsync<MarketDetail>(() => api.market(id!), [id, app.version], 8000)
  const { holdings, reload: reloadH } = useHoldings(Number(id))
  const { balance, allowance, reload: reloadU } = useUsdc()
  const [outcome, setOutcome] = useState(10)
  const now = useNow()
  useEffect(() => { setOutcome(10) }, [id])
  const refresh = () => { reload(); reloadH(); reloadU() }

  if (loading && !m) return <div className="px-6 pt-40 md:px-12"><Spinner label="Loading market" /></div>
  if (error && !m) return <div className="px-6 pt-40 md:px-12"><ErrorState message={error} onRetry={reload} /></div>
  if (!m) return null
  const s = m.shadow
  const target = m.state !== 'trading' ? null : now < m.tradingOpensAt ? m.tradingOpensAt : m.openTime
  const held = Object.entries(holdings)

  return (
    <div className="px-6 pb-32 pt-32 md:px-12">
      <Link to="/" className="mono muted">← Markets</Link>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="display m-0 text-[clamp(64px,12vw,180px)]">{m.ticker}</h1>
          <div className="mono muted mt-4 flex flex-wrap gap-x-6 gap-y-1">
            <span>{m.kind}{m.surcharge ? ' · surcharge on' : ''}</span><span>{m.vaultName} vault</span><span>Market #{m.id}</span><span>{m.state}</span>
          </div>
        </div>
        <div className="text-right">
          <div className="mono muted">{m.state !== 'trading' ? 'Closed' : now < m.tradingOpensAt ? 'Trading opens in' : now < m.freezeAt ? 'Freeze in' : 'Opens in'}</div>
          <div className="num text-5xl font-bold tracking-tighter">
            {target ? <Countdown to={now < m.tradingOpensAt ? m.tradingOpensAt : now < m.freezeAt ? m.freezeAt : m.openTime} done="open" /> : dt(m.openTime)}
          </div>
        </div>
      </div>

      <div className="mt-12"><GetStarted /></div>
      <QuickBet market={m} balance={balance} allowance={allowance} refresh={refresh} holdings={holdings} />

      <section className="mt-16" aria-label="Shadow Price">
        <div className="mono muted mb-4">What the crowd expects</div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
          <Stat label="Last close" value={px(m.lastClose)} sub={dt(m.closeTime)} />
          <Stat label="Expected open" value={px(s.expected)} sub={gap(s.expectedGap)} />
          <Stat label="Likely range (80%)" value={<span className="text-2xl">{px(s.low80)} – {px(s.high80)}</span>} />
          <Stat label="Money in the market" value={<span className="text-2xl">{usd(m.volumeUsd, 0)}</span>} sub={`${m.traders} traders${m.lastTradeAt ? ' · last ' + ago(m.lastTradeAt, now) : ''}`} />
        </div>
        <details className="mt-8">
          <summary className="mono muted cursor-pointer">Advanced risk numbers</summary>
          <div className="mt-6 grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
            <Stat label="VaO95" value={gap(s.vao95)} sub="95% of the time the gap is no worse than this" />
            <Stat label="VaO99" value={gap(s.vao99)} sub="99% of the time" />
            <Stat label="ES99 (lower bound)" value={`${gap(-Math.abs(Number(s.es99)))}`} sub="average loss in the worst 1%" />
            <Stat label="Model confidence" value={`${s.confidence}`} sub={s.censored ? 'censored: P(gap ≤ −50%) ≥ 1%' : 'of 100'} />
            <Stat label="Market depth" value={<span className="text-2xl">{usd(m.bUsd, 0)}</span>} sub="bigger means prices move less per trade" />
          </div>
        </details>
      </section>

      <section className="mt-16" aria-label="Implied distribution">
        <div className="mono muted mb-4">Implied distribution of the open (click a bar to trade it)</div>
        <FanChart market={m} selected={outcome} onSelect={(o) => { setOutcome(o); document.getElementById('trade')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} />
        {m.state === 'settled' && <div className="mono mt-4">Result: opened {px(m.openPrice)} (winning bucket {m.winnerBucket})</div>}
      </section>

      <OrderBook market={m} outcome={outcome} onSelect={setOutcome} />

      <section className="mt-16 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <TradeTicket market={m} outcome={outcome} setOutcome={setOutcome} holdings={holdings} allowance={allowance} balance={balance} refresh={refresh} />
        {app.config?.phase === 'guard-live' ? (
          <GuardPanel market={m} allowance={allowance} balance={balance} refresh={refresh} />
        ) : (
          <div className="hair rounded-[40px] p-8">
            <div className="mono muted mb-2">Gap Guard</div>
            <h2 className="m-0 text-3xl font-bold tracking-tighter">Protection comes next</h2>
            <p className="muted mt-3 max-w-md">Gapline is in shadow mode: public markets, no protection and no LP money. Gap Guard switches on once the scoreboard shows the crowd's price is calibrated.</p>
            <Link className="btn sm ghost mt-4 inline-block" to="/scoreboard">See the scoreboard</Link>
          </div>
        )}
      </section>

      {held.length > 0 && (
        <section className="mt-16">
          <div className="mono muted mb-4">Your positions in this market</div>
          <table className="tbl"><thead><tr><th>Outcome</th><th>Shares</th></tr></thead>
            <tbody>{held.map(([o, v]) => <tr key={o}><td>{Number(o) > 20 ? outcomeLabel(Number(o)) : m.buckets.find((b) => b.index === Number(o))?.label ?? o}</td><td className="num">{fmt6(v as bigint)}</td></tr>)}</tbody>
          </table>
        </section>
      )}

      <section className="mt-16 grid grid-cols-1 gap-8 lg:grid-cols-2" aria-label="Oracle rounds">
        <RoundCard r={m.oracle?.closeRound ?? null} title="Close report" />
        <RoundCard r={m.oracle?.openRound ?? null} title="Open report" />
      </section>

      <section className="mt-8"><Settlement m={m} holdings={holdings} refresh={refresh} /></section>

      <section className="mt-16 grid grid-cols-1 gap-12 lg:grid-cols-2">
        <div>
          <div className="mono muted mb-4">Shadow history</div>
          <HistoryLine points={m.history ?? []} />
        </div>
        <div>
          <div className="mono muted mb-4">Recent trades</div>
          {m.trades?.length ? (
            <div className="max-h-[420px] overflow-auto">
              <table className="tbl">
                <thead><tr><th>When</th><th>Trader</th><th>Outcome</th><th>Shares</th><th>Cash</th></tr></thead>
                <tbody>
                  {m.trades.map((t) => (
                    <tr key={t.txHash + t.outcome}>
                      <td className="whitespace-nowrap">{ago(t.ts, now)}</td>
                      <td>{app.txUrl(t.txHash) ? <a className="underline" href={app.txUrl(t.txHash)} target="_blank" rel="noreferrer">{short(t.user)}</a> : short(t.user)}</td>
                      <td>{t.outcome > 20 ? outcomeLabel(t.outcome) : m.buckets.find((b) => b.index === t.outcome)?.label ?? t.outcome}</td>
                      <td className="num">{usd(Number(t.shares) / 1e6)}</td>
                      <td className="num">{t.cashUsd < 0 ? '−' : ''}{usd(Math.abs(t.cashUsd))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">No trades yet.</p>}
        </div>
      </section>
    </div>
  )
}
