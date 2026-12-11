import { useState } from 'react'
import { api } from '../lib/api'
import { useApp, useAsync, useTx } from '../state/app'
import { useUsdc } from '../lib/hooks'
import { gaplineAbi } from '../lib/contracts'
import { ApproveButton } from '../components/Approve'
import { ErrorState, GateBar, PageHead, Spinner, Stat, TxStatus } from '../components/ui'
import { ago, fmt6, parseUnits6, pct, usd } from '../lib/format'
import type { VaultInfo } from '../lib/types'

const BLURB: Record<number, string> = {
  0: 'Treasury-funded public good. It runs the ordinary overnight, weekend and holiday markets so the Shadow Price is live whenever stocks are closed. Deposits are open only when the vault is switched to accept LPs.',
  1: 'The LP product. Opt-in capital that backs earnings markets and earns trading fees for underwriting gap risk, with a first-loss tranche that absorbs the first losses.',
}

function Vault({ v, allowance, balance, refresh }: { v: VaultInfo; allowance: bigint; balance: bigint; refresh: () => void }) {
  const app = useApp()
  const [dep, setDep] = useState('100')
  const [wd, setWd] = useState('')
  const tx = useTx(refresh)
  const state = useAsync(async () => {
    if (!app.publicClient || !app.config) return null
    const a = app.config.contracts.gapline
    const row = (await app.publicClient.readContract({ address: a, abi: gaplineAbi, functionName: 'vaults', args: [v.id] })) as readonly unknown[]
    const mine = app.account ? ((await app.publicClient.readContract({ address: a, abi: gaplineAbi, functionName: 'lpShares', args: [app.account, v.id] })) as bigint) : 0n
    return { lpOpen: Boolean(row[5]), mine }
  }, [app.publicClient, app.config, app.account, v.id, app.version], 0)
  const amt = parseUnits6(dep)
  const wdShares = parseUnits6(wd)
  const mine = state.data?.mine ?? 0n
  const busy = tx.state.phase === 'signing' || tx.state.phase === 'pending'
  const call = (label: string, functionName: string, args: unknown[]) => tx.run(label, { address: app.config!.contracts.gapline, abi: gaplineAbi, functionName, args })
  const capUsed = v.utilization

  return (
    <article className="hair rounded-[40px] p-8 md:p-10">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="display m-0 text-6xl">{v.name}</h2>
        <span className="mono muted">{state.data ? (state.data.lpOpen ? 'LP deposits open' : 'LP deposits closed') : '…'}</span>
      </div>
      <p className="muted mt-4 max-w-xl">{BLURB[v.id]}</p>
      <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
        <Stat label="TVL" value={usd(v.tvlUsd, 0)} sub={`LP ${usd(v.lpUsd, 0)}`} />
        <Stat label="First-loss" value={usd(v.firstLossUsd, 0)} />
        <Stat label="Locked" value={usd(v.lockedUsd, 0)} />
        <Stat label="Cap usage" value={pct(capUsed, 1)} sub="of 25% aggregate cap" />
        <Stat label="Share value" value={`$${v.shareValue.toFixed(4)}`} />
        <Stat label="APR economic" value={v.aprEconomic === null ? 'n/a' : pct(v.aprEconomic, 1)} sub="LPs bear modelled losses" />
        <Stat label="APR cash" value={v.aprCash === null ? 'n/a' : pct(v.aprCash, 1)} sub="first-loss shields LPs" />
        <Stat label="Worst weekend" value={`−${Math.abs(v.worstWeekendPct)}%`} sub={v.expectedPct === null ? 'no LP product' : `expected ${v.expectedPct >= 0 ? '+' : '−'}${Math.abs(v.expectedPct)}%`} />
      </div>
      <div className="mono-sm muted mt-6">{v.aprBasis}<br />Last settled {v.lastSettled ? ago(v.lastSettled) : 'never'} · {v.queueLength} in withdrawal queue</div>
      <div className="mt-6" aria-hidden="true" style={{ height: 8, border: '1px solid #000' }}><div style={{ width: `${Math.min(100, capUsed * 100)}%`, height: '100%', background: '#000', transition: 'width 800ms cubic-bezier(0.16,1,0.3,1)' }} /></div>

      <div className="mt-12 grid grid-cols-1 gap-10 md:grid-cols-2">
        <div>
          <div className="mono muted mb-4">Deposit</div>
          <GateBar />
          <label className="mono-sm muted block" htmlFor={`d${v.id}`}>Amount (USDC)</label>
          <input id={`d${v.id}`} className="field num" inputMode="decimal" value={dep} onChange={(e) => setDep(e.target.value)} />
          <div className="mt-6 flex flex-col gap-3">
            <ApproveButton amount={amt} allowance={allowance} onDone={refresh} />
            <button className="btn" disabled={!app.ready || !state.data?.lpOpen || amt === 0n || amt > allowance || amt > balance || busy} onClick={() => call('Deposit', 'depositLP', [v.id, amt])}>Deposit</button>
            <div className="mono-sm muted">Wallet {fmt6(balance)}</div>
          </div>
        </div>
        <div>
          <div className="mono muted mb-4">Withdraw</div>
          <div className="mono-sm muted mb-2">Your shares {fmt6(mine).replace('$', '')}</div>
          <label className="mono-sm muted block" htmlFor={`w${v.id}`}>Shares to withdraw</label>
          <input id={`w${v.id}`} className="field num" inputMode="decimal" placeholder="0" value={wd} onChange={(e) => setWd(e.target.value)} />
          <div className="mt-6 flex flex-wrap gap-3">
            <button className="btn" disabled={!app.ready || wdShares === 0n || wdShares > mine || busy} onClick={() => call('Request withdrawal', 'requestWithdraw', [v.id, wdShares])}>Request withdrawal</button>
            <button className="btn ghost" disabled={!app.account || app.step === 'chain' || v.queueLength === 0 || busy} onClick={() => call('Process queue', 'processWithdrawals', [v.id, 10n])}>Process queue</button>
          </div>
          <p className="mono-sm muted mt-3">Withdrawals are queued and paid after the next settlement once free capital covers them. Anyone can process the queue.</p>
        </div>
      </div>
      <TxStatus state={tx.state} onClose={tx.reset} />
    </article>
  )
}

export default function Vaults() {
  const vs = useAsync(() => api.vaults(), [], 20000)
  const u = useUsdc()
  const app = useApp()
  return (
    <>
      <PageHead kicker="Legacy venue" title="Who carries the risk">These vaults back the earlier LMSR venue, where a pool was the other side of every bet. The markets you trade on Gapline now are peer to peer: each bet is matched against another person's offer, so no vault is involved. The vault contracts are still deployed and shown here for reference.</PageHead>
      <div className="flex flex-col gap-8 px-6 pb-32 md:px-12">
        {vs.loading && !vs.data && <Spinner />}
        {vs.error && !vs.data && <ErrorState message={vs.error} onRetry={vs.reload} />}
        {vs.data?.map((v) => <Vault key={v.id} v={v} allowance={u.allowance} balance={u.balance} refresh={() => { vs.reload(); u.reload(); app.bump() }} />)}
      </div>
    </>
  )
}
