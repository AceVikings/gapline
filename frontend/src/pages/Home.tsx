import { Explainer } from '../components/Explainer'
import { Link } from 'react-router-dom'
import { SplitChars, Reveal } from '../components/Reveal'
import { MiniFan } from '../components/Charts'
import { Arrow, Countdown, Empty, ErrorState, SectionTitle, Spinner } from '../components/ui'
import { useLiveMarkets } from '../lib/hooks'
import { frac, gap, px, dt } from '../lib/format'
import { api } from '../lib/api'
import { useAsync, useNow } from '../state/app'
import type { MarketDetail } from '../lib/types'

const RADII = ['100px 0 0 0', '0 100px 0 40px', '40px']
const PADS = ['56px 24px 24px 44px', '52px 48px 40px 36px', '36px 28px 28px 28px']
const kindLabel = (m: MarketDetail) => (m.kind === 'earnings' ? 'Earnings' : m.kind === 'macro' ? 'Macro' : m.kind === 'holiday' ? 'Holiday' : m.kind === 'overnight' ? 'Overnight' : 'Weekend')

function MarqueeCard({ m, i }: { m: MarketDetail; i: number }) {
  return (
    <Link
      to={`/market/${m.id}`}
      className="gs-host relative mx-3 flex shrink-0 flex-col justify-between overflow-hidden bg-[#f4f4f4]"
      style={{ width: 'clamp(220px, 22vw, 300px)', aspectRatio: '5 / 7', borderRadius: RADII[i % 3], padding: PADS[i % 3] }}
    >
      <div className="flex items-start justify-between">
        <span className="mono"><span className="accent">●</span> {m.kind === 'weekend' ? 'Weekend' : kindLabel(m)}</span>
        <Arrow className="opacity-60" />
      </div>
      <div className="chart flex-1 py-6">
        <MiniFan market={m} className="h-full w-full text-black" />
      </div>
      <div>
        <div className="display text-5xl">{m.ticker}</div>
        <div className="mono mt-2 flex justify-between">
          <span>E[open]</span><span className="num accent">{gap(m.shadow.expectedGap)}</span>
        </div>
      </div>
    </Link>
  )
}

function NextMarket() {
  const { data } = useAsync(() => api.nextMarket(), [], 60000)
  const now = useNow()
  if (!data) return <Empty>No market is trading right now. A new one opens a couple of minutes after each market close.</Empty>
  const when = Math.max(0, data.marketsOpenAt - now)
  return (
    <div className="hair rounded-[32px] p-8">
      <div className="mono muted mb-2">Next market</div>
      <div className="text-3xl font-bold tracking-tighter">{data.kind === 'overnight' ? 'Tonight' : data.kind === 'weekend' ? 'This weekend' : 'Holiday'}: {dt(data.closeTime)} close → {dt(data.openTime)} open</div>
      <p className="muted mt-3 max-w-xl">{when > 0 ? 'Markets for every listed stock open about two minutes after the close, once the closing price is confirmed.' : 'The close price is being confirmed. Markets appear here in a moment.'}</p>
      <div className="num mt-4 text-5xl font-bold tracking-tighter">{when > 0 ? <Countdown to={data.marketsOpenAt} done="opening…" /> : 'opening…'}</div>
    </div>
  )
}

function GridItem({ m }: { m: MarketDetail }) {
  const s = m.shadow
  return (
    <Link to={`/market/${m.id}`} className="gs-host group block">
      <div className="relative aspect-[4/3] overflow-hidden rounded-[24px] bg-[#f4f4f4] p-6">
        <div className="chart absolute inset-0 p-6 pb-24"><MiniFan market={m} className="h-full w-full text-black" /></div>
        <div className="absolute inset-0 bg-black opacity-0 transition-opacity duration-[700ms] group-hover:opacity-10" />
        <Arrow className="absolute right-6 top-6 translate-x-2 translate-y-2 opacity-0 transition-all duration-[700ms] group-hover:translate-x-0 group-hover:translate-y-0 group-hover:opacity-100" />
        <div className="mono absolute inset-x-6 bottom-6 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
          <span><span className="faint">E[open] </span><span className="num accent">{px(s.expected)}</span></span>
          <span><span className="faint">80% </span><span className="num">{px(s.low80)}–{px(s.high80)}</span></span>
          <span><span className="faint">VaO99 </span><span className="num">{gap(s.vao99)}</span></span>
          <span><span className="faint">Conf </span><span className="num">{s.confidence}</span></span>
        </div>
      </div>
      <div className="hair-t mt-4 flex items-baseline justify-between gap-4 pt-4">
        <span className="text-2xl font-bold tracking-tighter">{m.ticker} <span className="num font-normal muted">{frac(Number(s.expectedGap) / 1e6, 2)}</span></span>
        <span className="mono muted">{kindLabel(m)}</span>
        <span className="mono muted">opens in <Countdown to={m.openTime} done="open" /></span>
      </div>
    </Link>
  )
}

export default function Home() {
  const { data, error, loading, reload } = useLiveMarkets()
  const list = data ?? []
  // Repeat the live set so the loop is seamless on wide screens; duplicates are hidden from assistive tech.
  const reps = list.length ? Math.max(2, Math.ceil(8 / list.length)) : 0
  const half = Array.from({ length: reps }, () => list).flat()

  return (
    <>
      <section className="flex min-h-[80vh] flex-col items-center justify-center px-6 pb-12 pt-32 text-center">
        <h1 className="display m-0 text-[12vw]">
          <SplitChars text="Where will" delay={100} /><br />
          <SplitChars text="it open?" delay={450} />
        </h1>
        <p className="fade-in mt-8 max-w-2xl text-2xl text-[#525252]" style={{ animationDelay: '1100ms', lineHeight: 1.3 }}>
          Stocks close every evening and every weekend, but news doesn't. Gapline is a market on how far a stock will jump at its next open, with protection for holders who don't want to find out the hard way.
        </p>
        <div className="fade-in mt-10 flex gap-4" style={{ animationDelay: '1300ms' }}>
          <a className="btn" href="#markets">Live markets</a>
          <Link className="btn ghost" to="/docs">How it works</Link>
        </div>
      </section>

      <section aria-label="Live markets" className="marquee overflow-hidden py-12">
        {loading && !data && <div className="px-6 md:px-12"><Spinner label="Loading markets" /></div>}
        {error && !data && <div className="px-6 md:px-12"><ErrorState message={error} onRetry={reload} /></div>}
        {data && list.length === 0 && <div className="px-6 md:px-12"><NextMarket /></div>}
        {list.length > 0 && (
          <div className="marquee-track">
            {[0, 1].map((k) => (
              <div key={k} className="flex" aria-hidden={k === 1 || undefined}>
                {half.map((m, i) => <MarqueeCard key={`${k}-${i}-${m.id}`} m={m} i={i} />)}
              </div>
            ))}
          </div>
        )}
      </section>

      <Explainer />

      <section className="mx-auto max-w-5xl px-6 py-32 text-center md:px-12">
        <Reveal>
          <p className="m-0 text-[clamp(28px,4.2vw,56px)] font-bold" style={{ letterSpacing: '-0.04em', lineHeight: 1.1 }}>
            Gapline runs a live market on the size of every stock's opening gap, turns the crowd's forecast into a public price with its uncertainty, and lets holders buy protection against a bad open with a worst case they can read before they sign.
          </p>
        </Reveal>
        <div className="mono muted mt-12 grid gap-6 text-left sm:grid-cols-3">
          <div className="hair-t pt-4">01 Gap Markets<br /><span className="normal-case tracking-normal" style={{ fontFamily: 'var(--font-sans)', fontSize: 16 }}>Trade 21 gap buckets in USDC.</span></div>
          <div className="hair-t pt-4">02 Shadow Price<br /><span className="normal-case tracking-normal" style={{ fontFamily: 'var(--font-sans)', fontSize: 16 }}>Expected open, 80% band and Value-at-Open, readable onchain.</span></div>
          <div className="hair-t pt-4">03 Gap Guard<br /><span className="normal-case tracking-normal" style={{ fontFamily: 'var(--font-sans)', fontSize: 16 }}>Overnight protection with a provable worst case.</span></div>
        </div>
      </section>

      <section id="markets" className="px-6 pb-32 md:px-12">
        <SectionTitle kicker="Trading now">Markets</SectionTitle>
        {loading && !data && <Spinner />}
        {error && !data && <ErrorState message={error} onRetry={reload} />}
        {data && list.length === 0 && <p className="muted m-0">Markets show up here as soon as they open.</p>}
        <div className="grid grid-cols-1 gap-x-8 gap-y-16 md:grid-cols-2">
          {list.map((m) => <GridItem key={m.id} m={m} />)}
        </div>
      </section>
    </>
  )
}
