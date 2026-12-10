import { useApp } from '../state/app'
import { dt, px, short } from '../lib/format'
import type { OracleRound } from '../lib/types'
import { Countdown } from './ui'

const STEPS = ['open', 'proposed', 'disputed', 'final'] as const

export function RoundCard({ r, title }: { r: OracleRound | null; title: string }) {
  const { txUrl } = useApp()
  if (!r) return <div className="hair rounded-3xl p-6"><div className="mono muted">{title}</div><p className="muted m-0 mt-2">No round yet.</p></div>
  const idx = r.status === 'void' ? -1 : STEPS.indexOf(r.status === 'disputed' ? 'disputed' : r.status)
  return (
    <div className="hair rounded-3xl p-6">
      <div className="flex items-baseline justify-between">
        <div className="mono muted">{title}</div>
        <div className="mono">{r.status}</div>
      </div>
      <div className="num mt-2 text-3xl font-bold tracking-tighter">{r.price ? px(r.price) : 'awaiting price'}</div>
      <div className="mono-sm faint mt-1">{r.ticker} · {r.kind} @ {dt(r.ts)}</div>
      <ol className="m-0 mt-5 flex list-none gap-1 p-0" aria-label="Round status">
        {STEPS.map((s, i) => (
          <li key={s} className="mono-sm flex-1 pt-2 text-center" style={{ borderTop: `1px solid #000`, opacity: i <= idx ? 1 : 0.25, fontWeight: i === idx ? 700 : 400 }}>{s}</li>
        ))}
      </ol>
      {r.status === 'void' && <div className="mono-sm mt-3">Round declared void.</div>}
      {r.windowEnds && r.status !== 'final' && r.status !== 'void' && (
        <div className="mono-sm mt-4">Dispute window ends in <Countdown to={r.windowEnds} done="closed" /></div>
      )}
      <div className="mono-sm mt-4 muted">Quorum {r.validSources}/{r.quorum} valid sources</div>
      {r.reports.length > 0 && (
        <ul className="m-0 mt-2 list-none p-0">
          {r.reports.map((x) => (
            <li key={x.txHash + x.source} className="hair-t num mt-2 flex justify-between gap-3 pt-2 text-sm">
              <span>{x.label || x.source} <span className="faint">{short(x.source)}</span></span>
              <span>
                {px(x.price)}{' '}
                {txUrl(x.txHash) && <a className="underline" href={txUrl(x.txHash)} target="_blank" rel="noreferrer" aria-label="report transaction">↗</a>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
