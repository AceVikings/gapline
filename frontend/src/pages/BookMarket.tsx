import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp, useAsync, useNow } from '../state/app'
import { useBookHoldings, useBookUsdc } from '../lib/hooks'
import { BookPositions, BookProtect, BookRangeBet, BookTable, BookTrades, MakeOffer, MyOffers } from '../components/Book'
import { GetStarted } from '../components/GetStarted'
import { TokenizedCard } from '../components/TokenizedCard'
import { CoveredLocks, HoldingPlans } from '../components/Covered'
import { Countdown, ErrorState, Spinner, Stat } from '../components/ui'
import { ago, dt, gap, px, usd } from '../lib/format'
import type { BookMarketDetail } from '../lib/types'

/** A market priced by the people trading it: every price is someone's offer. */
export default function BookMarket() {
  const { id } = useParams()
  const app = useApp()
  const now = useNow()
  const { data: m, error, loading, reload } = useAsync<BookMarketDetail>(() => api.bookMarket(id!), [id, app.version], 6000)
  const { holdings, reload: reloadH } = useBookHoldings(Number(id))
  const { balance, allowance, reload: reloadU } = useBookUsdc()
  const [focus, setFocus] = useState(10)
  const [cover, setCover] = useState<{ value: number; symbol: string } | null>(null)
  const refresh = () => { reload(); reloadH(); reloadU() }
  if (loading && !m) return <div className="px-6 pt-40 md:px-12"><Spinner label="Loading market" /></div>
  if (error && !m) return <div className="px-6 pt-40 md:px-12"><ErrorState message={error} onRetry={reload} /></div>
  if (!m) return null
  const s = m.shadow
  const target = m.state !== 'trading' ? null : now < m.tradingOpensAt ? m.tradingOpensAt : now < m.freezeAt ? m.freezeAt : m.openTime
  return (
    <div className="px-6 pb-32 pt-32 md:px-12">
      <Link to="/" className="mono muted">← Markets</Link>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="display m-0 text-[clamp(64px,12vw,180px)]">{m.ticker}</h1>
          <div className="mono muted mt-4 flex flex-wrap gap-x-6 gap-y-1"><span>{m.kind}</span><span>Peer to peer</span><span>Market #{m.id}</span><span>{m.state}</span></div>
        </div>
        <div className="text-right">
          <div className="mono muted">{m.state !== 'trading' ? 'Closed' : now < m.tradingOpensAt ? 'Trading opens in' : now < m.freezeAt ? 'Freeze in' : 'Opens in'}</div>
          <div className="num text-5xl font-bold tracking-tighter">{target ? <Countdown to={target} done="open" /> : dt(m.openTime)}</div>
        </div>
      </div>

      <div className="mt-12"><GetStarted /></div>
      <BookRangeBet market={m} balance={balance} allowance={allowance} refresh={refresh} />
      <BookPositions market={m} holdings={holdings} orders={m.orders} refresh={refresh} />

      <section className="mt-16" aria-label="Crowd expectation">
        <div className="mono muted mb-4">What the crowd expects</div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
          <Stat label="Last close" value={px(m.lastClose)} sub={dt(m.closeTime)} />
          <Stat label="Expected open" value={px(s.expected)} sub={gap(s.expectedGap)} />
          <Stat label="Likely range (80%)" value={<span className="text-2xl">{px(s.low80)} – {px(s.high80)}</span>} />
          <Stat label="Money in the market" value={<span className="text-2xl">{usd(m.volumeUsd, 0)}</span>} sub={`${m.traders} takers · ${m.fills} fills${m.lastTradeAt ? ' · last ' + ago(m.lastTradeAt, now) : ''}`} />
        </div>
        {m.state === 'settled' && <div className="mono mt-6">Result: opened {px(m.openPrice)}</div>}
      </section>

      <HoldingPlans market={m} allowance={allowance} refresh={refresh} />
      <TokenizedCard market={m} onCover={(value, symbol) => setCover({ value, symbol })} />

      <BookTable market={m} focus={focus} setFocus={setFocus} />

      <section className="mt-16 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div><MakeOffer market={m} balance={balance} allowance={allowance} refresh={refresh} focus={focus} onFocus={setFocus} /><MyOffers market={m} refresh={refresh} /><CoveredLocks market={m} refresh={refresh} /></div>
        <BookProtect market={m} balance={balance} allowance={allowance} refresh={refresh} cover={cover} />
      </section>

      <section className="mt-16" aria-label="Recent trades"><div className="mono muted mb-4">Recent trades</div><BookTrades market={m} /></section>
    </div>
  )
}
