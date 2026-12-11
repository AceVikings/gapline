import { API_URL } from './env'
import type {
  Account, BookMarketDetail, CoveredLock, TokenizedInfo, MyOrder, Config, Shadow, FaucetInfo, GuardQuote, MarketDetail, MarketSummary, OracleRound, Resolver, Scoreboard, Stock, VaultInfo,
} from './types'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

// `?venue=v2` on any page opens the token-backed-offers book for this browser tab (used to test it before it is the default)
const venue = () => { try { return sessionStorage.getItem('venue') } catch { return null } }
async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const v = venue()
  if (v && (path.startsWith('/api/book') || path.startsWith('/api/config'))) path += (path.includes('?') ? '&' : '?') + 'venue=' + v
  let res: Response
  try {
    res = await fetch(API_URL + path, init)
  } catch {
    throw new ApiError(`Cannot reach the Gapline API at ${API_URL}`, 0)
  }
  if (!res.ok) {
    let msg = res.statusText
    try {
      const j = await res.json()
      msg = j.error ?? j.message ?? msg
    } catch { /* ignore */ }
    throw new ApiError(`${res.status} ${msg}`, res.status)
  }
  return res.json() as Promise<T>
}

/** The API returns shadow:null when the oracle read fails; keep the UI total by marking it zero-confidence + censored. */
function fixShadow<T extends { lastClose: string | number; shadow: Shadow }>(m: T): T {
  if (m.shadow) return m
  return { ...m, shadow: { expected: m.lastClose, low80: m.lastClose, high80: m.lastClose, expectedGap: 0, vao95: 0, vao99: 0, es99: 0, confidence: 0, censored: true } }
}

const q = (o: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

export const api = {
  config: () => req<Config>('/api/config'),
  stocks: () => req<Stock[]>('/api/stocks'),
  markets: (status: 'trading' | 'settled' | 'void' | 'all' = 'trading', ticker?: string) =>
    req<MarketSummary[]>('/api/markets' + q({ status, ticker })).then((l) => l.map(fixShadow)),
  market: (id: number | string) => req<MarketDetail>(`/api/markets/${id}`).then(fixShadow),
  bookMarkets: () => req<MarketDetail[]>('/api/book/markets'),
  bookMarket: (id: number | string) => req<BookMarketDetail>(`/api/book/markets/${id}`),
  tokenized: (ticker: string, holder?: string) => req<TokenizedInfo>(`/api/tokenized/${ticker}` + q({ holder })),
  bookCovered: (maker: string) => req<CoveredLock[]>('/api/book/covered' + q({ maker })),
  bookOrders: (maker: string) => req<MyOrder[]>('/api/book/orders' + q({ maker })),
  guardQuote: (id: number | string, notional: number, edge: number, deep: boolean) =>
    req<GuardQuote>(`/api/markets/${id}/guard-quote` + q({ notional, edge, deep })),
  account: (addr: string) => req<Account>(`/api/accounts/${addr}`),
  vaults: () => req<VaultInfo[]>('/api/vaults'),
  rounds: (status?: string) => req<OracleRound[]>('/api/oracle/rounds' + q({ status })),
  resolvers: () => req<Resolver[]>('/api/resolvers'),
  scoreboard: () => req<Scoreboard>('/api/scoreboard'),
  nextMarket: () => req<{ kind: string; closeTime: number; openTime: number; marketsOpenAt: number } | null>('/api/next-market'),
  faucetInfo: () => req<FaucetInfo>('/api/faucet-info'),
  screen: (address: string) =>
    req<{ allowed: boolean; reason?: string }>('/api/screen', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address }),
    }),
}
