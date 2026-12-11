import { useCallback } from 'react'
import { api } from './api'
import { useApp, useAsync } from '../state/app'
import { gapbookAbi, usdcAbi } from './contracts'
import type { MarketDetail } from './types'

/** Live markets with full distribution detail. */
export function useLiveMarkets(pollMs = 15000) {
  const app = useApp()
  const book = !!app.config?.contracts.gapbook
  return useAsync<MarketDetail[]>(async () => {
    if (book) return (await api.bookMarkets()).slice().sort((a, b) => a.id - b.id)
    const list = await api.markets('trading')
    return Promise.all(list.map((m) => api.market(m.id)))
  }, [book], pollMs)
}

/** USDC balance and allowance to the peer-to-peer book. */
export function useBookUsdc() {
  const app = useApp()
  const { data, reload } = useAsync(async () => {
    const book = app.config?.contracts.gapbook
    if (!app.account || !app.publicClient || !app.config || !book) return { balance: 0n, allowance: 0n }
    const [balance, allowance] = await Promise.all([
      app.publicClient.readContract({ address: app.config.contracts.usdc, abi: usdcAbi, functionName: 'balanceOf', args: [app.account] }),
      app.publicClient.readContract({ address: app.config.contracts.usdc, abi: usdcAbi, functionName: 'allowance', args: [app.account, book] }),
    ])
    return { balance: balance as bigint, allowance: allowance as bigint }
  }, [app.account, app.publicClient, app.config, app.version], 0)
  return { balance: data?.balance ?? 0n, allowance: data?.allowance ?? 0n, reload }
}

/** YES and NO shares the wallet holds in one book market, by outcome (6dp). */
export function useBookHoldings(marketId: number) {
  const app = useApp()
  const { data, reload } = useAsync(async () => {
    const book = app.config?.contracts.gapbook
    const out = { yes: {} as Record<number, bigint>, no: {} as Record<number, bigint> }
    if (!app.account || !app.publicClient || !book) return out
    const ids = Array.from({ length: 42 }, (_, i) => (BigInt(marketId) << 8n) | BigInt(i < 21 ? i : 32 + (i - 21)))
    const res = (await app.publicClient.readContract({ address: book, abi: gapbookAbi, functionName: 'balanceOfBatch', args: [ids.map(() => app.account!), ids] })) as bigint[]
    res.forEach((v, i) => { if (v > 0n) { if (i < 21) out.yes[i] = v; else out.no[i - 21] = v } })
    return out
  }, [app.account, app.publicClient, app.config, marketId, app.version], 0)
  return { holdings: data ?? { yes: {}, no: {} }, reload: useCallback(() => reload(), [reload]) }
}
