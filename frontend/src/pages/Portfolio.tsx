import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp, useAsync, useNow, useTx } from '../state/app'
import { gaplineAbi, usdcAbi } from '../lib/contracts'
import { Empty, ErrorState, GateBar, PageHead, SectionTitle, Spinner, Stat, TxStatus } from '../components/ui'
import { TermsBlock, useTerms } from '../components/Terms'
import { countdown, frac, fromUnits, usd, dt } from '../lib/format'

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

function Attest() {
  const app = useApp()
  const t = useTerms()
  const [age, setAge] = useState(false)
  const [geo, setGeo] = useState(false)
  const tx = useTx(() => app.refreshGate())
  const can = !!app.account && app.step !== 'connect' && app.step !== 'chain' && app.step !== 'geo' && app.screen === 'ok'
  return (
    <div className="hair rounded-[40px] p-8">
      <div className="mono muted mb-2">Terms attestation</div>
      {app.attested ? <p className="m-0">This wallet has attested to the current terms.</p> : (
        <>
          <TermsBlock />
          <label className="mt-6 flex items-start gap-3"><input type="checkbox" className="mt-1.5" checked={age} onChange={(e) => setAge(e.target.checked)} />I am at least 18 years old.</label>
          <label className="mt-2 flex items-start gap-3"><input type="checkbox" className="mt-1.5" checked={geo} onChange={(e) => setGeo(e.target.checked)} />I am not a US person and not in a sanctioned jurisdiction.</label>
          <button className="btn mt-6" disabled={!can || !age || !geo || !t.match || tx.state.phase === 'signing' || tx.state.phase === 'pending'} onClick={() => tx.run('Attest', { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: 'attest', args: [app.config!.termsHash] })}>
            Attest to terms
          </button>
          <TxStatus state={tx.state} onClose={tx.reset} />
        </>
      )}
    </div>
  )
}

export default function Portfolio() {
  const app = useApp()
  const acct = useAsync(async () => (app.account ? api.account(app.account) : null), [app.account, app.version], 15000)
  const tx = useTx()
  const a = acct.data
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'
  const act = (label: string, fn: string, id: number) => tx.run(label, { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName: fn, args: [BigInt(id)] })
  const wallet = !!app.account && app.step !== 'chain' && app.step !== 'connect'

  const claimable = new Map<number, number>()
  a?.positions.forEach((p) => { if (p.state === 'settled') claimable.set(p.marketId, (claimable.get(p.marketId) ?? 0) + p.claimableUsd) })
  const voids = new Set(a?.positions.filter((p) => p.state === 'void').map((p) => p.marketId))

  return (
    <>
      <PageHead kicker="Portfolio" title="Your wallet">Positions, protection, liquidity and everything needed before your first trade.</PageHead>
      <div className="grid grid-cols-1 gap-8 px-6 pb-32 md:px-12 lg:grid-cols-2">
        <div className="hair rounded-[40px] p-8">
          <div className="mono muted mb-6">Access</div>
          <GateBar />
          <Steps />
        </div>
        <Faucet />
        <div className="lg:col-span-2"><Attest /></div>

        <div className="lg:col-span-2">
          <SectionTitle kicker="Balances">Positions</SectionTitle>
          {!app.account && <Empty>Connect a wallet to see your positions.</Empty>}
          {app.account && acct.loading && !a && <Spinner />}
          {acct.error && !a && <ErrorState message={acct.error} onRetry={acct.reload} />}
          {a && (
            <>
              <div className="mb-10 grid grid-cols-2 gap-8 md:grid-cols-4">
                <Stat label="USDC balance" value={usd(fromUnits(a.usdcBalance))} />
                <Stat label="Open positions" value={a.positions.length} />
                <Stat label="Guard policies" value={a.guards.length} />
                <Stat label="LP value" value={usd(a.lp.reduce((s, l) => s + l.valueUsd, 0))} />
              </div>
              {a.positions.length === 0 ? <Empty>No positions yet. <Link className="underline" to="/">Open a market.</Link></Empty> : (
                <div className="overflow-x-auto"><table className="tbl">
                  <thead><tr><th>Market</th><th>Outcome</th><th>Shares</th><th>State</th><th>Claimable</th><th></th></tr></thead>
                  <tbody>
                    {a.positions.map((p) => (
                      <tr key={`${p.marketId}-${p.outcome}`}>
                        <td><Link className="underline" to={`/market/${p.marketId}`}>{p.ticker} #{p.marketId}</Link></td>
                        <td>{p.label}</td><td className="num">{usd(fromUnits(p.shares))}</td><td>{p.state}</td>
                        <td className="num">{p.state === 'settled' ? usd(p.claimableUsd) : '–'}</td>
                        <td>
                          {p.state === 'settled' && p.claimableUsd > 0 && <button className="btn sm" disabled={!wallet || busy} onClick={() => act('Claim', 'claim', p.marketId)}>Claim</button>}
                          {p.state === 'void' && voids.has(p.marketId) && <button className="btn sm" disabled={!wallet || busy} onClick={() => act('Refund', 'refund', p.marketId)}>Refund</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
              <TxStatus state={tx.state} onClose={tx.reset} />

              <div className="mono muted mb-4 mt-16">Gap Guard policies</div>
              {a.guards.length === 0 ? <Empty>No protection bought yet.</Empty> : (
                <div className="overflow-x-auto"><table className="tbl">
                  <thead><tr><th>#</th><th>Market</th><th>Notional</th><th>Below</th><th>Cover</th><th>Premium</th><th>State</th><th>Payout</th><th>Net</th></tr></thead>
                  <tbody>
                    {a.guards.map((g) => (
                      <tr key={g.policyId}>
                        <td>{g.policyId}</td><td><Link className="underline" to={`/market/${g.marketId}`}>{g.ticker}</Link></td>
                        <td className="num">{usd(g.notionalUsd, 0)}</td><td className="num">{frac(g.thresholdGap, 1)}</td>
                        <td>{g.deep ? 'to −50%' : 'to −20%'}</td><td className="num">{usd(g.premiumUsd)}</td><td>{g.state}</td>
                        <td className="num">{g.payoutUsd === null ? '–' : usd(g.payoutUsd)}</td><td className="num">{g.netUsd === null ? '–' : usd(g.netUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}

              <div className="mono muted mb-4 mt-16">Liquidity</div>
              {a.lp.length === 0 ? <Empty>No LP shares. See <Link className="underline" to="/vaults">Vaults</Link>.</Empty> : (
                <div className="overflow-x-auto"><table className="tbl">
                  <thead><tr><th>Vault</th><th>Shares</th><th>Value</th><th>Pending withdrawals</th></tr></thead>
                  <tbody>
                    {a.lp.map((l) => (
                      <tr key={l.vaultId}>
                        <td>{l.vaultId === 0 ? 'Utility' : 'Event'}</td><td className="num">{fromUnits(l.shares).toLocaleString('en-US', { maximumFractionDigits: 2 })}</td><td className="num">{usd(l.valueUsd)}</td>
                        <td>{l.pendingWithdrawals.length ? l.pendingWithdrawals.map((w) => `#${w.index} ${fromUnits(w.shares).toFixed(2)} sh ${w.done ? 'paid' : 'queued'} (${dt(w.requestedAt)})`).join('; ') : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}
