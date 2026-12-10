import { useId, useMemo, useState } from 'react'
import { buildBars, gapToX, ppmToFrac } from '../lib/dist'
import type { MarketDetail } from '../lib/types'
import { frac, pct } from '../lib/format'

/** Hatch pattern for downside bars; solid for upside; outline for centre. No colour. */
function Patterns({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={`${id}-h`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill="#fff" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="#000" strokeWidth="2" />
      </pattern>
      <pattern id={`${id}-b`} width="8" height="8" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="0.7" fill="#737373" />
      </pattern>
    </defs>
  )
}

export function FanChart({
  market, selected, onSelect,
}: { market: MarketDetail; selected?: number; onSelect?: (outcome: number) => void }) {
  const id = useId().replace(/:/g, '')
  const bars = useMemo(() => buildBars(market), [market])
  const [hover, setHover] = useState<number | null>(null)
  const W = 1000, H = 360, PL = 8, PR = 8, PT = 30, PB = 70
  const n = bars.length
  const bw = (W - PL - PR) / Math.max(n, 1)
  const maxP = Math.max(0.05, ...bars.map((b) => b.price))
  const y = (p: number) => PT + (H - PT - PB) * (1 - p / maxP)
  const sh = market.shadow
  const eg = ppmToFrac(sh.expectedGap)
  const lc = Number(market.lastClose) / 1e8
  const lowG = lc ? Number(sh.low80) / 1e8 / lc - 1 : eg
  const highG = lc ? Number(sh.high80) / 1e8 / lc - 1 : eg
  const x = (g: number) => PL + gapToX(bars, g) * (W - PL - PR)
  const x0 = x(0), xe = x(eg), xl = x(lowG), xh = x(highG)
  const hb = hover !== null ? bars[hover] : null
  const total = bars.reduce((s, b) => s + b.price, 0)

  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Implied distribution of the next open for ${market.ticker}`}>
        <Patterns id={id} />
        {/* 80% band */}
        <rect x={Math.min(xl, xh)} y={PT - 14} width={Math.abs(xh - xl)} height={H - PT - PB + 14} fill={`url(#${id}-b)`} />
        <line x1={PL} x2={W - PR} y1={H - PB} y2={H - PB} stroke="#000" strokeWidth="1" />
        {bars.map((b, i) => {
          const bx = PL + i * bw
          const top = y(b.price)
          const sel = selected === b.outcome
          const fill = b.side === 'down' ? `url(#${id}-h)` : b.side === 'up' ? '#000' : '#fff'
          return (
            <g key={b.outcome}>
              <rect
                x={bx + 2} y={top} width={Math.max(bw - 4, 1)} height={Math.max(H - PB - top, 1)}
                fill={fill} stroke="#000" strokeWidth="1"
                opacity={hover !== null && hover !== i ? 0.35 : 1}
                style={{ transition: 'opacity 600ms cubic-bezier(0.16,1,0.3,1)' }}
              />
              {sel && <rect x={bx} y={PT - 14} width={bw} height={H - PT - PB + 14 + 50} fill="none" stroke="#000" strokeWidth="1" strokeDasharray="3 3" />}
              <rect
                x={bx} y={PT - 14} width={bw} height={H - PT + 14 - PB + 50} fill="transparent"
                tabIndex={onSelect ? 0 : -1} role={onSelect ? 'button' : undefined} aria-label={`${b.label}: ${pct(b.price)}`}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                onClick={() => onSelect?.(b.outcome)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(b.outcome) } }}
                style={{ cursor: onSelect ? 'none' : undefined, outline: 'none' }}
                data-hover
              />
            </g>
          )
        })}
        {/* last close */}
        <line x1={x0} x2={x0} y1={PT - 14} y2={H - PB + 20} stroke="#000" strokeWidth="1" strokeDasharray="2 4" />
        <text x={x0} y={H - PB + 34} textAnchor="middle" fontSize="12" fontFamily="ui-monospace,monospace" letterSpacing="1">LAST CLOSE</text>
        {/* E[open] */}
        <line x1={xe} x2={xe} y1={PT - 14} y2={H - PB + 6} stroke="#FF4D00" strokeWidth="2" />
        <path d={`M${xe - 6} ${PT - 14} L${xe + 6} ${PT - 14} L${xe} ${PT - 4} Z`} fill="#FF4D00" />
        <text x={xe + (xe > x0 ? 10 : -10)} y={PT - 18} textAnchor={xe > x0 ? 'start' : 'end'} fontSize="12" fontFamily="ui-monospace,monospace" letterSpacing="1">E[OPEN] {frac(eg, 2)}</text>
        {/* axis labels */}
        <text x={PL} y={H - 10} fontSize="12" fontFamily="ui-monospace,monospace" fill="#525252">{bars[0]?.label}</text>
        <text x={W - PR} y={H - 10} textAnchor="end" fontSize="12" fontFamily="ui-monospace,monospace" fill="#525252">{bars[n - 1]?.label}</text>
        {hb && (
          <g>
            <rect x={Math.min(Math.max(PL + hover! * bw - 60, 4), W - 190)} y={H - PB - 150 < PT ? PT : H - PB - 150} width="180" height="44" fill="#000" />
            <text x={Math.min(Math.max(PL + hover! * bw - 60, 4), W - 190) + 10} y={(H - PB - 150 < PT ? PT : H - PB - 150) + 19} fill="#fff" fontSize="13" fontFamily="ui-monospace,monospace">{hb.label}</text>
            <text x={Math.min(Math.max(PL + hover! * bw - 60, 4), W - 190) + 10} y={(H - PB - 150 < PT ? PT : H - PB - 150) + 36} fill="#fff" fontSize="13" fontFamily="ui-monospace,monospace">{pct(hb.price, 2)} implied</text>
          </g>
        )}
      </svg>
      <figcaption className="mono-sm muted mt-3 flex flex-wrap gap-x-6 gap-y-1">
        <span>Hatched = gap down</span><span>Solid = gap up</span><span>Dotted fill = 80% band ({frac(lowG, 2)} to {frac(highG, 2)})</span>
        <span>Σ {pct(total, 1)}</span>
      </figcaption>
    </figure>
  )
}

/** Small grayscale distribution for marquee cards and project grid. */
export function MiniFan({ market, className = '' }: { market: Pick<MarketDetail, 'buckets' | 'leaves' | 'shadow' | 'lastClose'>; className?: string }) {
  const bars = useMemo(() => buildBars(market, false), [market])
  const W = 200, H = 120
  const n = bars.length
  const bw = W / Math.max(n, 1)
  const maxP = Math.max(0.05, ...bars.map((b) => b.price))
  const eg = ppmToFrac(market.shadow.expectedGap)
  const xe = gapToX(bars, eg) * W
  const x0 = gapToX(bars, 0) * W
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} preserveAspectRatio="none" aria-hidden="true">
      {bars.map((b, i) => {
        const h = (b.price / maxP) * (H - 20)
        return <rect key={b.outcome} x={i * bw + 0.6} y={H - h} width={Math.max(bw - 1.2, 0.5)} height={Math.max(h, 0.5)} fill="currentColor" opacity={b.side === 'center' ? 1 : b.side === 'down' ? 0.45 : 0.75} />
      })}
      <line x1={x0} x2={x0} y1="0" y2={H} stroke="currentColor" strokeWidth="0.6" strokeDasharray="1.5 2.5" vectorEffect="non-scaling-stroke" />
      <line x1={xe} x2={xe} y1="0" y2={H} stroke="#FF4D00" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Sparkline of E[open] gap / VaO99 history. */
export function HistoryLine({ points }: { points: { ts: number; expectedGap: number | string; vao99: number | string }[] }) {
  if (points.length < 2) return <div className="mono-sm faint">Not enough history yet.</div>
  const W = 600, H = 140
  const t0 = points[0].ts, t1 = points[points.length - 1].ts
  const vals = points.flatMap((p) => [Number(p.expectedGap), Number(p.vao99)])
  const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0)
  const X = (t: number) => ((t - t0) / Math.max(t1 - t0, 1)) * W
  const Y = (v: number) => 10 + (1 - (v - lo) / Math.max(hi - lo, 1)) * (H - 20)
  const line = (k: 'expectedGap' | 'vao99') => points.map((p, i) => `${i ? 'L' : 'M'}${X(p.ts).toFixed(1)} ${Y(Number(p[k])).toFixed(1)}`).join(' ')
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="History of expected gap and VaO99">
        <line x1="0" x2={W} y1={Y(0)} y2={Y(0)} stroke="#000" strokeOpacity=".3" strokeDasharray="2 4" />
        <path d={line('expectedGap')} fill="none" stroke="#FF4D00" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <path d={line('vao99')} fill="none" stroke="#000" strokeWidth="1.5" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="mono-sm muted mt-2 flex gap-6"><span>── E[open] gap</span><span>╌╌ VaO99</span></figcaption>
    </figure>
  )
}
