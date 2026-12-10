import { useCallback } from 'react'
import { api } from './api'
import { useApp, useAsync } from '../state/app'
import { gaplineAbi, usdcAbi } from './contracts'
import type { MarketDetail } from './types'

/** Live markets with full distribution detail. */
export function useLiveMarkets(pollMs = 15000) {
  return useAsync<MarketDetail[]>(async () => {
    const list = await api.markets('trading')
    return Promise.all(list.map((m) => api.market(m.id)))
  }, [], pollMs)
}

/** USDC balance + allowance to the Gapline contract for the connected wallet. */
export function useUsdc() {
  const app = useApp()
  const { data, reload } = useAsync(async () => {
    if (!app.account || !app.publicClient || !app.config) return { balance: 0n, allowance: 0n }
    const c = app.config.contracts
    const [balance, allowance] = await Promise.all([
      app.publicClient.readContract({ address: c.usdc, abi: usdcAbi, functionName: 'balanceOf', args: [app.account] }),
      app.publicClient.readContract({ address: c.usdc, abi: usdcAbi, functionName: 'allowance', args: [app.account, c.gapline] }),
    ])
    return { balance: balance as bigint, allowance: allowance as bigint }
  }, [app.account, app.publicClient, app.config, app.version], 0)
  return { balance: data?.balance ?? 0n, allowance: data?.allowance ?? 0n, reload }
}

/** Token balances for the wallet across all 27 outcomes of one market. */
export function useHoldings(marketId: number) {
  const app = useApp()
  const { data, reload } = useAsync(async () => {
    if (!app.account || !app.publicClient || !app.config) return {} as Record<number, bigint>
    const ids = Array.from({ length: 27 }, (_, o) => (BigInt(marketId) << 8n) | BigInt(o))
    const res = (await app.publicClient.readContract({
      address: app.config.contracts.gapline, abi: gaplineAbi, functionName: 'balanceOfBatch',
      args: [ids.map(() => app.account!), ids],
    })) as bigint[]
    const out: Record<number, bigint> = {}
    res.forEach((v, o) => { if (v > 0n) out[o] = v })
    return out
  }, [app.account, app.publicClient, app.config, marketId, app.version], 0)
  return { holdings: data ?? {}, reload: useCallback(() => reload(), [reload]) }
}
