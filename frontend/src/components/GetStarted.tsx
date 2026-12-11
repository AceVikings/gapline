import { useState } from 'react'
import { api } from '../lib/api'
import { useApp, useAsync, useNow, useTx } from '../state/app'
import { gapbookAbi, gaplineAbi, usdcAbi } from '../lib/contracts'
import { useUsdc } from '../lib/hooks'
import { TermsBlock, useTerms } from './Terms'
import { GateBar, TxStatus } from './ui'
import { usd } from '../lib/format'

const ETH_FAUCET = 'https://www.alchemy.com/faucets/base-sepolia'

/** One guided checklist: connect, network, gas, test USDC, terms. Hides itself once the wallet can trade and holds USDC. */
export function GetStarted() {
  const app = useApp()
  const now = useNow()
  const { balance } = useUsdc()
  const t = useTerms()
  const [ok, setOk] = useState(false)
  const [terms, setTerms] = useState(false)
  const faucetTx = useTx(() => app.bump())
  const attestTx = useTx(() => app.refreshGate())
  const eth = useAsync(async () => (app.account && app.publicClient ? app.publicClient.getBalance({ address: app.account }) : null), [app.account, app.publicClient, app.version], 20000)
  const info = useAsync(() => api.faucetInfo(), [], 0)
  const last = useAsync(async () => {
    if (!app.account || !app.publicClient || !app.config) return 0
    return Number(await app.publicClient.readContract({ address: app.config.contracts.usdc, abi: usdcAbi, functionName: 'lastFaucet', args: [app.account] }))
  }, [app.account, app.publicClient, app.config, app.version], 0)

  const connected = !!app.account
  const onChain = connected && app.step !== 'chain'
  const lowGas = onChain && eth.data !== null && eth.data !== undefined && eth.data < 20_000_000_000_000n
  const hasUsdc = balance >= 1_000_000n
  const cd = info.data?.cooldownSeconds ?? 86400
  const wait = last.data ? last.data + cd - now : 0
  const attestOk = app.attested && !app.onchainBlocked
  if (app.ready && hasUsdc && !lowGas) return null
  // geo / screening problems are not something the user can fix with a click: show the plain message
  if (onChain && (app.step === 'geo' || (app.step === 'screen' && app.screen !== 'checking'))) return <GateBar />

  const busy = (s: { phase: string }) => s.phase === 'signing' || s.phase === 'pending'
  const rows = [
    {
      n: 1, title: 'Connect a wallet', done: connected, note: 'MetaMask, Coinbase Wallet or any browser wallet.',
      action: !connected && <button className="btn sm" onClick={() => app.connect()}>Connect wallet</button>,
    },
    {
      n: 2, title: `Switch to ${app.networkName}`, done: onChain, note: 'Test network, nothing here is real money.',
      action: connected && !onChain && <button className="btn sm" onClick={app.switchChain}>Switch network</button>,
    },
    {
      n: 3, title: 'Get a little test ETH for gas', done: onChain && !lowGas, note: 'Free. A few cents of test ETH covers dozens of trades.',
      action: onChain && lowGas && <a className="btn sm" href={ETH_FAUCET} target="_blank" rel="noreferrer">Open Base Sepolia faucet</a>,
    },
    {
      n: 4, title: `Get ${usd(info.data?.amount ?? 10000, 0)} of test USDC`, done: hasUsdc, note: 'One click, free, repeats daily.',
      action: onChain && !hasUsdc && (
        <button className="btn sm" disabled={!app.ready && app.step === 'geo' || busy(faucetTx.state) || wait > 0}
          onClick={() => faucetTx.run('Get test USDC', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'faucet' })}>
          {wait > 0 ? 'Already claimed today' : 'Get test USDC'}
        </button>
      ),
    },
    {
      n: 5, title: 'Accept the terms', done: attestOk, note: 'One signature: 18+, not a US person.',
      action: onChain && !attestOk && (
        <div className="flex flex-col items-end gap-3">
          <label className="flex max-w-xs items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={ok} onChange={(e) => setOk(e.target.checked)} />I am 18 or older, not a US person, and not in a sanctioned place.</label>
          <button className="btn sm" disabled={!ok || !t.match || busy(attestTx.state) || app.step === 'geo'}
            onClick={async () => {
              const c = app.config!.contracts
              const read = (address: `0x${string}`, abi: typeof gaplineAbi) => app.publicClient!.readContract({ address, abi, functionName: 'attestedAt', args: [app.account!] }) as Promise<bigint>
              const todo: [`0x${string}`, typeof gaplineAbi][] = []
              if ((await read(c.gapline, gaplineAbi)) === 0n) todo.push([c.gapline, gaplineAbi])
              if (c.gapbook && (await read(c.gapbook, gapbookAbi)) === 0n) todo.push([c.gapbook, gapbookAbi])
              for (const [address, abi] of todo) if (!(await attestTx.run('Accept terms', { address, abi, functionName: 'attest', args: [app.config!.termsHash] }))) return
            }}>
            Accept and sign
          </button>
          <button className="mono-sm muted underline" onClick={() => setTerms((v) => !v)}>{terms ? 'Hide' : 'Read'} the terms</button>
        </div>
      ),
    },
  ]
  const next = rows.find((r) => !r.done)?.n
  return (
    <div className="hair mb-8 rounded-[32px] p-6" role="status">
      <div className="mono muted mb-4">Get started · {rows.filter((r) => r.done).length} of {rows.length} done</div>
      <ol className="m-0 list-none p-0">
        {rows.map((r) => (
          <li key={r.n} className={`hair-t flex flex-wrap items-center justify-between gap-4 py-4 ${r.done || r.n === next ? '' : 'opacity-40'}`}>
            <div className="flex items-start gap-4">
              <span className={`num flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-black text-sm ${r.done ? 'bg-black text-white' : ''}`}>{r.done ? '✓' : r.n}</span>
              <div><div className="font-bold">{r.title}</div><div className="muted text-sm">{r.note}</div></div>
            </div>
            {r.n === next && r.action}
          </li>
        ))}
      </ol>
      {terms && <div className="mt-4"><TermsBlock /></div>}
      <TxStatus state={faucetTx.state} onClose={faucetTx.reset} />
      <TxStatus state={attestTx.state} onClose={attestTx.reset} />
      {app.connectError && <p className="mono-sm mt-3" role="alert">{app.connectError}</p>}
    </div>
  )
}
