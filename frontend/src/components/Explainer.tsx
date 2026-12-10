import { Link } from 'react-router-dom'
import { Reveal } from './Reveal'

const sans = { fontFamily: 'var(--font-sans)' } as const

/** Friday close → weekend → Monday open, drawn as a price path with a jump. */
function GapDiagram() {
  return (
    <svg viewBox="0 0 640 220" role="img" aria-label="A stock price stops at Friday's close, news arrives over the weekend, and Monday opens at a different price" className="w-full">
      <rect x="250" y="16" width="170" height="168" fill="#f2f2f2" />
      <text x="335" y="38" textAnchor="middle" fontSize="16" fill="#737373" style={{ letterSpacing: '0.08em' }}>MARKET CLOSED</text>
      <polyline points="20,100 50,84 80,108 110,78 140,96 170,72 200,90 250,86" fill="none" stroke="#000" strokeWidth="2.5" />
      <line x1="250" y1="86" x2="420" y2="86" stroke="#737373" strokeDasharray="4 6" />
      <polyline points="420,150 450,138 480,160 510,142 540,156 570,146 620,152" fill="none" stroke="#000" strokeWidth="2.5" />
      <line x1="420" y1="86" x2="420" y2="150" stroke="var(--color-accent)" strokeWidth="4" />
      <circle cx="420" cy="86" r="5" fill="var(--color-accent)" /><circle cx="420" cy="150" r="5" fill="var(--color-accent)" />
      <text x="258" y="80" fontSize="17" fill="#525252">Friday close</text>
      <text x="430" y="172" fontSize="17" fill="#525252">Monday open</text>
      <text x="432" y="122" fontSize="18" fontWeight="700" fill="var(--color-accent)">the gap</text>
      <text x="20" y="206" fontSize="17" fill="#737373">Fri</text><text x="560" y="206" fontSize="17" fill="#737373">Mon</text>
    </svg>
  )
}

/** 21 buckets, narrow in the middle and wide in the tails, with one winning bucket. */
function BucketDiagram() {
  const w = [58, 50, 44, 38, 34, 30, 26, 22, 20, 18, 18, 18, 20, 22, 26, 30, 34, 38, 44, 50, 58]
  const total = w.reduce((a, b) => a + b, 0)
  const sc = 600 / total
  let x = 20
  const win = 13
  return (
    <svg viewBox="0 0 640 150" role="img" aria-label="The possible opening gaps are split into 21 buckets, wide in the tails and narrow near zero" className="w-full">
      {w.map((bw, i) => {
        const ww = bw * sc, cx = x
        x += ww
        const tail = i < 3 || i > 17
        return <rect key={i} x={cx + 1} y={30} width={ww - 2} height={70} fill={i === win ? 'var(--color-accent)' : tail ? '#000' : '#d4d4d4'} />
      })}
      <text x="20" y="124" fontSize="17" fill="#525252">big drop</text>
      <text x="320" y="124" textAnchor="middle" fontSize="17" fill="#525252">no change</text>
      <text x="620" y="124" textAnchor="end" fontSize="17" fill="#525252">big jump</text>
      <text x="320" y="18" textAnchor="middle" fontSize="17" fill="#737373">you pick a bucket · it pays 1 USDC if the open lands there</text>
    </svg>
  )
}

/** Holding with and without a floor. */
function GuardDiagram() {
  return (
    <svg viewBox="0 0 640 170" role="img" aria-label="Without Guard the loss keeps growing as the gap falls; with Guard it stops at the floor" className="w-full">
      <line x1="20" y1="130" x2="620" y2="130" stroke="#d4d4d4" />
      <line x1="320" y1="20" x2="320" y2="140" stroke="#d4d4d4" />
      <polyline points="20,150 320,90 620,30" fill="none" stroke="#a3a3a3" strokeWidth="2" strokeDasharray="5 5" />
      <polyline points="20,110 150,110 320,90 620,30" fill="none" stroke="var(--color-accent)" strokeWidth="3.5" />
      <line x1="150" y1="30" x2="150" y2="130" stroke="var(--color-accent)" strokeDasharray="3 4" />
      <text x="150" y="24" textAnchor="middle" fontSize="17" fill="#000">your floor</text>
      <text x="40" y="100" fontSize="17" fill="var(--color-accent)">loss stops here</text>
      <text x="470" y="78" fontSize="17" fill="#737373">stock alone</text>
      <text x="470" y="52" fontSize="17" fill="var(--color-accent)">stock + Guard</text>
    </svg>
  )
}

const steps = [
  { n: '01', t: 'The market closes', d: 'At 4pm Eastern the last official price is locked in. Overnight, or all weekend, the stock cannot trade, but news keeps arriving.' },
  { n: '02', t: 'A gap market opens', d: 'We open one market for that closed stretch, with 21 possible sizes for the jump at the next open. Prices start from a volatility model and move as people trade.' },
  { n: '03', t: 'You trade or protect', d: 'Buy the bucket you think will win, or buy Guard on a stock you hold. Everything is in USDC from your own wallet, and you can sell back before trading freezes.' },
  { n: '04', t: 'Open price is reported', d: 'Three independent data sources report Monday\'s official open. A 20-minute window lets anyone challenge it, then the market settles.' },
  { n: '05', t: 'Winners claim', d: 'Each winning share redeems for 1 USDC. If the data never arrives, the market is voided and every trade is refunded.' },
]

export function Explainer() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-6 py-24 md:px-12" aria-labelledby="gap-title">
        <Reveal>
          <div className="mono muted">The idea</div>
          <h2 id="gap-title" className="display m-0 mt-4 text-[clamp(40px,7vw,96px)]">Markets close.<br />News doesn't.</h2>
        </Reveal>
        <div className="mt-12 grid items-center gap-12 md:grid-cols-2">
          <Reveal><GapDiagram /></Reveal>
          <Reveal delay={150}>
            <p className="m-0 text-2xl" style={{ ...sans, lineHeight: 1.3, letterSpacing: '-0.02em' }}>
              A stock stops trading at the close and starts again at the next open. Whatever happened in between shows up as a single jump, called the <b>gap</b>.
            </p>
            <p className="muted mt-6 text-xl" style={{ ...sans, lineHeight: 1.4 }}>
              Gapline is a market on how big that jump will be. It lets you take a view on it, protect a position against it, and read the crowd's forecast as a public price.
            </p>
          </Reveal>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-24 md:px-12" aria-labelledby="how-title">
        <div className="mono muted">How it works</div>
        <h2 id="how-title" className="display m-0 mt-4 text-[clamp(40px,6vw,80px)]">Five steps, one night.</h2>
        <ol className="m-0 mt-12 list-none p-0">
          {steps.map((s, i) => (
            <Reveal as="li" key={s.n} delay={i * 60}>
              <div className="hair-t py-8" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 32px' }}>
                <span className="mono muted" style={{ flex: '0 0 72px' }}>{s.n}</span>
                <span className="text-3xl font-bold" style={{ letterSpacing: '-0.04em', flex: '1 1 260px' }}>{s.t}</span>
                <span className="muted text-xl" style={{ ...sans, lineHeight: 1.4, flex: '2 1 320px' }}>{s.d}</span>
              </div>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-24 md:px-12" aria-labelledby="use-title">
        <div className="mono muted">What you can do</div>
        <h2 id="use-title" className="display m-0 mt-4 text-[clamp(40px,6vw,80px)]">Three ways in.</h2>
        <div className="mt-12 grid gap-16 md:grid-cols-3">
          <Reveal>
            <BucketDiagram />
            <h3 className="m-0 mt-6 text-2xl font-bold" style={{ letterSpacing: '-0.04em' }}>Trade the gap</h3>
            <p className="muted mt-3 text-lg" style={{ ...sans, lineHeight: 1.4 }}>Pick the size of the jump. Prices are probabilities, so a 10 cent bucket is a 10% bet. Sell any time before the freeze.</p>
          </Reveal>
          <Reveal delay={100}>
            <GuardDiagram />
            <h3 className="m-0 mt-6 text-2xl font-bold" style={{ letterSpacing: '-0.04em' }}>Protect a position</h3>
            <p className="muted mt-3 text-lg" style={{ ...sans, lineHeight: 1.4 }}><b>Gap Guard</b> pays out if the open falls below your floor. The premium and the worst case are shown before you sign.</p>
          </Reveal>
          <Reveal delay={200}>
            <svg viewBox="0 0 640 150" role="img" aria-label="Vault capital backs every market and earns fees" className="w-full">
              <rect x="20" y="30" width="170" height="80" fill="none" stroke="#000" strokeWidth="2" />
              <text x="105" y="76" textAnchor="middle" fontSize="20" fontWeight="700">Vault</text>
              <text x="105" y="96" textAnchor="middle" fontSize="17" fill="#737373">LP capital</text>
              <line x1="190" y1="70" x2="430" y2="70" stroke="var(--color-accent)" strokeWidth="3" strokeDasharray="6 6" />
              <rect x="430" y="30" width="190" height="80" fill="#000" />
              <text x="525" y="76" textAnchor="middle" fontSize="20" fontWeight="700" fill="#fff">Markets</text>
              <text x="525" y="96" textAnchor="middle" fontSize="17" fill="#a3a3a3">always able to pay</text>
              <text x="310" y="60" textAnchor="middle" fontSize="17" fill="#525252">backs worst case</text>
              <text x="310" y="94" textAnchor="middle" fontSize="17" fill="var(--color-accent)">earns fees</text>
            </svg>
            <h3 className="m-0 mt-6 text-2xl font-bold" style={{ letterSpacing: '-0.04em' }}>Back the market</h3>
            <p className="muted mt-3 text-lg" style={{ ...sans, lineHeight: 1.4 }}>Vaults lock capital so every market can always pay out its worst case, and earn the trading fees. Exposure is capped and withdrawals are queued.</p>
          </Reveal>
        </div>
        <div className="mt-16 flex flex-wrap gap-4">
          <a className="btn" href="#markets">See live markets</a>
          <Link className="btn ghost" to="/oracle">Watch the oracle</Link>
          <Link className="btn ghost" to="/docs">Read the details</Link>
        </div>
        <p className="mono muted mt-8 max-w-3xl">Test network only. Uses test USDC from the in-app faucet, no real funds. Not available to people in the United States or in sanctioned jurisdictions.</p>
      </section>
    </>
  )
}
