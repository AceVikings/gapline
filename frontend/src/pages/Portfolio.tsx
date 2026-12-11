import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp, useAsync, useNow, useTx } from '../state/app'
import { gapbookAbi, usdcAbi } from '../lib/contracts'
import { useStockToken } from '../lib/stock'
import { fmtTok, tokens } from '../lib/covered'
import { Empty, GateBar, PageHead, SectionTitle, Spinner, TxStatus } from '../components/ui'
import { countdown, usd } from '../lib/format'
import { rangeLabel } from '../components/Book'
import type { BookMarketDetail } from '../lib/types'

function Steps() {
  const app = useApp()
  const order = ['connect', 'chain', 'geo', 'screen', 'attest', 'ready'] as const
  const at = order.indexOf(app.step)
  const names = ['Wallet connected', `Network is ${app.networkName}`, 'Location allowed', 'Wallet screened', 'Terms attested']
  return (
    <ol className="m-0 list-none p-0">
      {names.map((n, i) => (
        <li key={n} className="hair-t num flex justify-between py-3">
          <span>{n}</span><span className="mono">{i < at ? 'done' : i === at ? 'next' : 'waiting'}</span>
        </li>
      ))}
    </ol>
  )
}

function Faucet() {
  const app = useApp()
  const now = useNow()
  const info = useAsync(() => api.faucetInfo(), [], 0)
  const last = useAsync(async () => {
    if (!app.account || !app.publicClient || !app.config) return 0
    return Number(await app.publicClient.readContract({ address: app.config.contracts.usdc, abi: usdcAbi, functionName: 'lastFaucet', args: [app.account] }))
  }, [app.account, app.publicClient, app.config, app.version], 0)
  const tx = useTx()
  const cd = info.data?.cooldownSeconds ?? 86400
  const next = (last.data ?? 0) + cd
  const wait = last.data ? next - now : 0
  const ok = !!app.account && app.step !== 'connect' && app.step !== 'chain' && wait <= 0
  return (
    <div className="hair rounded-[40px] p-8">
      <div className="mono muted mb-2">Faucet</div>
      <p className="m-0 max-w-md">{info.data ? `Claim ${usd(info.data.amount, 0)} of test USDC once every ${Math.round(cd / 3600)} hours.` : 'Claim test USDC.'}</p>
      <button className="btn mt-6" disabled={!ok || tx.state.phase === 'signing' || tx.state.phase === 'pending'} onClick={() => tx.run('Faucet', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'faucet' })}>
        {wait > 0 ? `Available in ${countdown(wait)}` : 'Claim test USDC'}
      </button>
      <TxStatus state={tx.state} onClose={tx.reset} />
    </div>
  )
}

interface Row { m: BookMarketDetail; yes: Record<number, bigint>; no: Record<number, bigint> }

export default function Portfolio() {
  const app = useApp()
  const st = useStockToken()
  const tx = useTx(() => app.bump())
  const book = app.config?.contracts.gapbook
  const pos = useAsync<Row[]>(async () => {
    if (!app.account || !app.publicClient || !book) return []
    const ms = await api.bookMarkets('all')
    const rows = await Promise.all(ms.map(async (m) => {
      const ids = Array.from({ length: 42 }, (_, i) => (BigInt(m.id) << 8n) | BigInt(i < 21 ? i : 32 + (i - 21)))
      const res = (await app.publicClient!.readContract({ address: book, abi: gapbookAbi, functionName: 'balanceOfBatch', args: [ids.map(() => app.account!), ids] })) as bigint[]
      const row: Row = { m: m as unknown as BookMarketDetail, yes: {}, no: {} }
      res.forEach((v, i) => { if (v > 0n) { if (i < 21) row.yes[i] = v; else row.no[i - 21] = v } })
      return row
    }))
    return rows.filter((r) => Object.keys(r.yes).length || Object.keys(r.no).length)
  }, [app.account, app.publicClient, book, app.version], 15000)
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'
  const wallet = !!app.account && app.step !== 'chain' && app.step !== 'connect'
  const claim = (id: number) => tx.run('Claim', { address: book!, abi: gapbookAbi, functionName: 'claim', args: [BigInt(id)] })

  return (
    <>
      <PageHead kicker="Portfolio" title="Your wallet">Your bets, test balances and everything needed before your first trade.</PageHead>
      <div className="grid grid-cols-1 gap-8 px-6 pb-32 md:px-12 lg:grid-cols-2">
        <div className="hair rounded-[40px] p-8">
          <div className="mono muted mb-6">Access</div>
          <GateBar />
          <Steps />
        </div>
        <Faucet />
        <div className="lg:col-span-2">
          <SectionTitle kicker="Balances">Positions</SectionTitle>
          {!app.account && <Empty>Connect a wallet to see your positions.</Empty>}
          {app.account && pos.loading && !pos.data && <Spinner />}
          {app.account && st.cov && <div className="num mb-8">Test {st.cov.symbol} in your wallet: <b>{fmtTok(tokens(st.balance))}</b></div>}
          {pos.data && (pos.data.length === 0 ? <Empty>No positions yet. <Link className="underline" to="/">Open a market.</Link></Empty> : (
            <div className="overflow-x-auto"><table className="tbl">
              <thead><tr><th>Market</th><th>Your bets</th><th>State</th><th></th></tr></thead>
              <tbody>
                {pos.data.map(({ m, yes, no }) => (
                  <tr key={m.id}>
                    <td><Link className="underline" to={`/market/${m.id}`}>{m.ticker} #{m.id}</Link></td>
                    <td>{Object.entries(yes).map(([o, v]) => <div key={'y' + o} className="num">{(Number(v) / 1e6).toFixed(2)} sh on {rangeLabel(m as unknown as BookMarketDetail, Number(o))}</div>)}
                      {Object.entries(no).map(([o, v]) => <div key={'n' + o} className="num">{(Number(v) / 1e6).toFixed(2)} sh against {rangeLabel(m as unknown as BookMarketDetail, Number(o))}</div>)}</td>
                    <td>{m.state}</td>
                    <td>{m.state !== 'trading' && <button className="btn sm" disabled={!wallet || busy} onClick={() => claim(m.id)}>{m.state === 'void' ? 'Claim refund' : 'Claim'}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          ))}
          <TxStatus state={tx.state} onClose={tx.reset} />
          <p className="mono-sm muted mt-4">The exact USDC and token amounts of a settled bet are shown on its market page.</p>
        </div>
      </div>
    </>
  )
}
