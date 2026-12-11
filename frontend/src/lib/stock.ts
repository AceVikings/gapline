import { useEffect, useState } from 'react'
import { useApp, useAsync, useTx } from '../state/app'
import { gapbookAbi, stockAbi } from './contracts'

/** The test stock token (TSLAc on Base Sepolia): balance, allowance to the book, faucet and approval helpers. */
export function useStockToken() {
  const app = useApp()
  const cov = app.config?.contracts.covered ?? null
  const book = app.config?.contracts.gapbook
  const { data, reload } = useAsync(async () => {
    if (!cov || !book || !app.account || !app.publicClient) return { balance: 0n, allowance: 0n }
    const [balance, allowance] = await Promise.all([
      app.publicClient.readContract({ address: cov.token, abi: stockAbi, functionName: 'balanceOf', args: [app.account] }),
      app.publicClient.readContract({ address: cov.token, abi: stockAbi, functionName: 'allowance', args: [app.account, book] }),
    ])
    return { balance: balance as bigint, allowance: allowance as bigint }
  }, [cov?.token, book, app.account, app.publicClient, app.version], 0)
  const faucet = useTx(reload)
  const approve = useTx(reload)
  const getTokens = () => faucet.run(`Get test ${cov?.symbol ?? 'stock token'}`, { address: cov!.token, abi: stockAbi, functionName: 'faucet' })
  /** resolves true when the book may pull `need` raw units */
  const ensureAllowance = async (need: bigint) => {
    if ((data?.allowance ?? 0n) >= need) return true
    return approve.run(`Approve ${cov?.symbol}`, { address: cov!.token, abi: stockAbi, functionName: 'approve', args: [book!, need * 50n] })
  }
  return { cov, balance: data?.balance ?? 0n, allowance: data?.allowance ?? 0n, reload, faucet, approve, getTokens, ensureAllowance }
}

/** Tokens the book requires locked for an offer (reads GapBookV2.lockFor, so the UI never disagrees with the contract). */
export function useLockFor(mid: number, outcome: number, price1e4: number, size6: bigint, enabled: boolean): bigint | null {
  const app = useApp()
  const book = app.config?.contracts.gapbook
  const [v, setV] = useState<bigint | null>(null)
  useEffect(() => {
    setV(null)
    if (!enabled || !book || !app.publicClient || size6 <= 0n || price1e4 < 1 || price1e4 > 9999) return
    let live = true
    app.publicClient.readContract({ address: book, abi: gapbookAbi, functionName: 'lockFor', args: [BigInt(mid), outcome, price1e4, size6] }).then((r) => { if (live) setV(r as bigint) }, () => { if (live) setV(null) })
    return () => { live = false }
  }, [book, app.publicClient, mid, outcome, price1e4, size6.toString(), enabled])
  return v
}

/** Locks for several steps in one multicall. */
export function useLocksFor(mid: number, steps: { outcome: number; price1e4: number; size6: bigint }[], enabled: boolean): bigint[] | null {
  const app = useApp()
  const book = app.config?.contracts.gapbook
  const key = steps.map((s) => `${s.outcome}:${s.price1e4}:${s.size6}`).join(',')
  const [v, setV] = useState<bigint[] | null>(null)
  useEffect(() => {
    setV(null)
    if (!enabled || !book || !app.publicClient || !steps.length) return
    let live = true
    app.publicClient.multicall({ allowFailure: false, contracts: steps.map((s) => ({ address: book, abi: gapbookAbi, functionName: 'lockFor', args: [BigInt(mid), s.outcome, s.price1e4, s.size6] })) as never })
      .then((r) => { if (live) setV(r as unknown as bigint[]) }, () => { if (live) setV(null) })
    return () => { live = false }
  }, [book, app.publicClient, mid, key, enabled])
  return v
}
