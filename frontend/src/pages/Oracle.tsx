import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp, useAsync } from '../state/app'
import { Empty, ErrorState, PageHead, SectionTitle, Spinner } from '../components/ui'
import { RoundCard } from '../components/Round'
import { dt, gap, px, short, usd } from '../lib/format'

export default function Oracle() {
  const app = useApp()
  const feed = useAsync(() => (app.config?.contracts.gapbook ? api.bookMarkets() : api.markets('all')), [app.config?.contracts.gapbook], 20000)
  const stocks = useAsync(() => api.stocks(), [], 0)
  const resolvers = useAsync(() => api.resolvers(), [], 30000)
  const rounds = useAsync(() => api.rounds(), [], 20000)
  const disputed = rounds.data?.filter((r) => r.status === 'disputed') ?? []
  const latest = new Map<string, NonNullable<typeof feed.data>[number]>()
  feed.data?.forEach((m) => { const p = latest.get(m.ticker); if (!p || m.closeTime > p.closeTime) latest.set(m.ticker, m) })
  const sh = app.config?.contracts.shadow ?? '0x…'

  return (
    <>
      <PageHead kicker="Oracle" title="Shadow Price">A public price-with-uncertainty feed for closed hours. The table is computed from the order book's own prices: what people are offering to pay for each price range.</PageHead>
      <div className="px-6 pb-32 md:px-12">
        <SectionTitle kicker="Integrator feed">Latest per stock</SectionTitle>
        {feed.loading && !feed.data && <Spinner />}
        {feed.error && !feed.data && <ErrorState message={feed.error} onRetry={feed.reload} />}
        {feed.data && (
          <div className="overflow-x-auto"><table className="tbl">
            <thead><tr><th>Stock</th><th>Market</th><th>State</th><th>Last close</th><th>E[open]</th><th>Low 80</th><th>High 80</th><th>VaO95</th><th>VaO99</th><th>ES99</th><th>Conf.</th><th>Censored</th><th>stockId</th></tr></thead>
            <tbody>
              {[...latest.values()].map((m) => (
                <tr key={m.ticker}>
                  <td className="font-bold">{m.ticker}</td><td><Link className="underline" to={`/market/${m.id}`}>#{m.id}</Link></td><td>{m.state}</td>
                  <td className="num">{px(m.lastClose)}</td><td className="num">{px(m.shadow.expected)}</td><td className="num">{px(m.shadow.low80)}</td><td className="num">{px(m.shadow.high80)}</td>
                  <td className="num">{gap(m.shadow.vao95)}</td><td className="num">{gap(m.shadow.vao99)}</td><td className="num">{gap(-Math.abs(Number(m.shadow.es99)))}</td>
                  <td className="num">{m.shadow.confidence}</td><td>{m.shadow.censored ? 'yes' : 'no'}</td>
                  <td className="mono-sm">{short(stocks.data?.find((s) => s.ticker === m.ticker)?.stockId ?? m.stockId, 5)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {feed.data && latest.size === 0 && <Empty>No markets have been created yet.</Empty>}

        <div className="mt-24"><SectionTitle kicker="Integrate">Read VaO onchain</SectionTitle></div>
        <p className="muted mb-6 max-w-2xl">The onchain ShadowPrice contract below reads the earlier LMSR venue (see Vaults). The table above is computed from the peer-to-peer order book, which is what the market pages trade.</p>
        <pre className="code">{`// ShadowPrice at ${sh}
interface IShadowPrice {
    struct Shadow {
        uint256 marketId; uint64 lastClose; uint64 expected; uint64 low80; uint64 high80; // prices, 8 decimals
        int256 expectedGap; int256 vao95; int256 vao99;   // signed ppm of last close
        uint256 es99;                                      // ppm loss severity, a lower bound
        uint8 confidence; bool censored; bool esIsLowerBound; bool ladderMode;
        uint40 lastUpdated; uint8 state;                   // 0 trading, 1 settled, 2 void
    }
    function shadowPrice(bytes32 stockId) external view returns (Shadow memory);
}

bytes32 id = keccak256("NVDA");
IShadowPrice.Shadow memory s = IShadowPrice(${sh}).shadowPrice(id);
// widen-only rule: require(s.confidence >= 60 && !s.censored);
// weekendLtv = min(baseLtv, 0.80e18 - 2 * uint256(-s.vao99) * 1e12);`}</pre>
        <p className="muted mt-4 max-w-2xl">Use the feed only to widen your buffers. Below confidence 60 or when censored, fall back to your own conservative default.</p>

        <div className="mt-24"><SectionTitle kicker="Resolver set">Bonded resolvers</SectionTitle></div>
        {resolvers.loading && !resolvers.data && <Spinner />}
        {resolvers.error && !resolvers.data && <ErrorState message={resolvers.error} onRetry={resolvers.reload} />}
        {resolvers.data && (resolvers.data.length === 0 ? <Empty>No resolvers registered.</Empty> : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead><tr><th>Label</th><th>Source</th><th>Address</th><th>Bond</th><th>Active</th><th>Reports 24h</th><th>Slashed</th></tr></thead>
            <tbody>{resolvers.data.map((r) => (
              <tr key={r.address}><td>{r.label}</td><td>{r.source}</td><td className="mono-sm">{app.addressUrl(r.address) ? <a className="underline" href={app.addressUrl(r.address)} target="_blank" rel="noreferrer">{short(r.address)}</a> : short(r.address)}</td><td className="num">{usd(r.bondUsd, 0)}</td><td>{r.active ? 'yes' : 'no'}</td><td className="num">{r.reports24h}</td><td>{r.slashed ? 'yes' : 'no'}</td></tr>
            ))}</tbody>
          </table></div>
        ))}

        <div className="mt-24"><SectionTitle kicker="Rounds">Recent reports</SectionTitle></div>
        {rounds.loading && !rounds.data && <Spinner />}
        {rounds.error && !rounds.data && <ErrorState message={rounds.error} onRetry={rounds.reload} />}
        {rounds.data && (rounds.data.length === 0 ? <Empty>No rounds yet.</Empty> : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {rounds.data.slice(0, 8).map((r) => <RoundCard key={`${r.ticker}-${r.ts}-${r.kind}`} r={r} title={`${r.ticker} ${r.kind} · ${dt(r.ts)}`} />)}
          </div>
        ))}

        <div className="mt-24"><SectionTitle kicker="Disputes">Under dispute</SectionTitle></div>
        {rounds.data && (disputed.length === 0 ? <Empty>No round is under dispute.</Empty> : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {disputed.map((r) => <RoundCard key={`d-${r.ticker}-${r.ts}-${r.kind}`} r={r} title={`${r.ticker} ${r.kind} · ${dt(r.ts)}`} />)}
          </div>
        ))}
      </div>
    </>
  )
}
