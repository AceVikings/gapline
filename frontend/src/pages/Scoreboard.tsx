import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useAsync } from '../state/app'
import { ErrorState, PageHead, SectionTitle, Spinner, Stat } from '../components/ui'
import { dt, frac, pct } from '../lib/format'

const PHASE: Record<string, string> = {
  shadow: 'Shadow mode: public markets, no protection, no LP money.',
  'guard-live': 'Guard live: the pre-registered tests passed and Gap Guard is switched on.',
  'oracle-only': 'Oracle only: protection stays off; the feed continues.',
}

export default function Scoreboard() {
  const { data: s, error, loading, reload } = useAsync(() => api.scoreboard(), [], 30000)
  return (
    <>
      <PageHead kicker="Scoreboard" title="Are we calibrated?">Three pre-registered tests decide whether protection goes live. These numbers are computed from every settled market.</PageHead>
      <div className="px-6 pb-32 md:px-12">
        {loading && !s && <Spinner />}
        {error && !s && <ErrorState message={error} onRetry={reload} />}
        {s && (
          <>
            <div className="hair rounded-[40px] p-8">
              <div className="mono muted">Evidence plan phase</div>
              <div className="display mt-2 text-6xl">{s.phase}</div>
              <p className="muted m-0 mt-3">{PHASE[s.phase]}</p>
            </div>
            <div className="mt-12 grid grid-cols-2 gap-x-8 gap-y-10 md:grid-cols-4">
              <Stat label="Settled markets" value={s.settledMarkets} />
              <Stat label="Void rate" value={pct(s.voidRate, 1)} />
              <Stat label="80% band coverage" value={pct(s.coverage80.pct > 1 ? s.coverage80.pct / 100 : s.coverage80.pct, 1)} sub={`${s.coverage80.hit}/${s.coverage80.total} · target ${pct(s.coverage80.target[0], 0)}–${pct(s.coverage80.target[1], 0)}`} />
              <Stat label="Crowd beats benchmark" value={s.rps.winRate === null ? 'n/a' : pct(s.rps.winRate, 0)} sub={`needs ≥ 60% · n=${s.rps.n}`} />
            </div>
            <div className="mt-16 grid grid-cols-1 gap-8 md:grid-cols-2">
              <div className="hair rounded-3xl p-6">
                <div className="mono muted">Proper score (RPS, lower is better)</div>
                <dl className="num m-0 mt-4 grid grid-cols-2 gap-y-2 text-xl">
                  <dt className="muted">Crowd</dt><dd className="m-0 text-right">{s.rps.crowd === null ? 'n/a' : s.rps.crowd.toFixed(4)}</dd>
                  <dt className="muted">Trailing-vol benchmark</dt><dd className="m-0 text-right">{s.rps.benchmark === null ? 'n/a' : s.rps.benchmark.toFixed(4)}</dd>
                </dl>
                <div className="mt-4 flex gap-2" aria-hidden="true">
                  {(s.rps.crowd !== null && s.rps.benchmark !== null ? [['Crowd', s.rps.crowd], ['Benchmark', s.rps.benchmark]] : []).map(([n, v]) => (
                    <div key={n as string} className="flex-1"><div className="mono-sm">{n as string}</div><div style={{ height: 10, border: '1px solid #000' }}><div style={{ height: '100%', background: '#000', width: `${Math.min(100, ((v as number) / Math.max(s.rps.crowd!, s.rps.benchmark!, 1e-9)) * 100)}%` }} /></div></div>
                  ))}
                </div>
              </div>
              <div className="hair rounded-3xl p-6">
                <div className="mono muted">Tail honesty</div>
                <div className="display mt-2 text-5xl">{s.tailHonesty.status}</div>
                <p className="num m-0 mt-3">{s.tailHonesty.tailHits} tail hits in {s.tailHonesty.events} events; {s.tailHonesty.expected.toFixed(2)} expected; 95% binomial range {s.tailHonesty.binomial95[0]}–{s.tailHonesty.binomial95[1]}.</p>
              </div>
            </div>
            <div className="mt-24"><SectionTitle kicker="Per market">Every settled market</SectionTitle></div>
            {s.perMarket.length === 0 ? <p className="muted">No market has settled yet.</p> : (
              <div className="overflow-x-auto"><table className="tbl">
                <thead><tr><th>Market</th><th>Closed</th><th>Actual gap</th><th>Bucket</th><th>In 80% band</th><th>RPS crowd</th><th>RPS benchmark</th></tr></thead>
                <tbody>{s.perMarket.map((m) => (
                  <tr key={m.id}><td><Link className="underline" to={`/market/${m.id}`}>{m.ticker} #{m.id}</Link></td><td>{dt(m.closeTime)}</td><td className="num">{frac(m.gap, 2)}</td><td>{m.bucket}</td><td>{m.inBand80 ? 'yes' : 'no'}</td><td className="num">{m.rpsCrowd.toFixed(4)}</td><td className="num">{m.rpsBench.toFixed(4)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </>
        )}
      </div>
    </>
  )
}
