export type Address = `0x${string}`

export interface Config {
  chainId: number
  rpcUrl: string
  explorer: string
  contracts: { usdc: Address; oracle: Address; gapline: Address; shadow: Address; pyth: Address; gapbook?: Address | null; covered?: { token: Address; symbol: string; ticker: string; decimals: number; test: boolean } | null }
  termsHash: `0x${string}`
  termsVersion: string | number
  deployBlock: number
  geo: { allowed: boolean; country: string | null; reason?: string }
  minGuardDepthUsd: number
  feeBps: number
  phase?: 'shadow' | 'guard-live' | 'oracle-only'
}

export interface Stock {
  ticker: string
  name: string
  stockId: `0x${string}`
  volClass: 'low' | 'mid' | 'high'
  scalePpm: number
  pythFeedId: string
}

export interface Shadow {
  expected: string | number
  low80: string | number
  high80: string | number
  expectedGap: string | number
  vao95: string | number
  vao99: string | number
  es99: string | number
  confidence: number
  censored: boolean
}

export type MarketState = 'trading' | 'settled' | 'void'

export interface MarketSummary {
  id: number
  ticker: string
  stockId: string
  vaultId: 0 | 1
  vaultName: 'Utility' | 'Event'
  kind: 'weekend' | 'holiday' | 'earnings' | 'macro' | 'overnight'
  surcharge: boolean
  state: MarketState
  closeTime: number
  openTime: number
  tradingOpensAt: number
  freezeAt: number
  lastClose: string | number
  openPrice: string | number | null
  winnerBucket: number | null
  winnerLeaf: number | null
  bUsd: number
  lockUsd: number
  volumeUsd: number
  traders: number
  lastTradeAt: number | null
  shadow: Shadow
}

export interface Bucket {
  index: number
  label: string
  loGap: number | null
  hiGap: number | null
  price: number
  kind: 'tail' | 'bucket' | 'center'
}
export interface Leaf {
  index: number
  side: 'down' | 'up'
  label: string
  loGap: number | null
  hiGap: number | null
  price: number
  conditional: number | boolean
}
export interface Trade {
  txHash: string
  user: string
  outcome: number
  shares: string | number
  cashUsd: number
  feeUsd: number
  ts: number
}
export interface OracleReport {
  source: string
  label: string
  price: string | number
  txHash: string
}
export interface OracleRound {
  ticker: string
  ts: number
  kind: 'close' | 'open'
  status: 'open' | 'proposed' | 'disputed' | 'final' | 'void'
  price: string | number | null
  windowEnds: number | null
  reports: OracleReport[]
  validSources: number
  quorum: number
}
export interface MarketDetail extends MarketSummary {
  buckets: Bucket[]
  leaves: Leaf[]
  trades: Trade[]
  oracle: { closeRound: OracleRound | null; openRound: OracleRound | null }
  vaultStats: Record<string, unknown> | null
  history: { ts: number; expectedGap: number | string; vao99: number | string }[]
}

export interface GuardQuote {
  premiumUsd: number
  feeUsd: number
  totalUsd: number
  premiumPctOfNotional: number
  thresholdGap: number
  floorGap: number
  rows: { outcome: number; label: string; payoutUsd: number; priceUsd: number; costUsd: number }[]
  outcomeTable: { gap: number; tokenLossUsd: number; payoutUsd: number; netUsd: number; note: string }[]
  worstNetUsd: number
  maxPayoutUsd: number
  fallbackUsd: number
  tests: {
    depth: { ok: boolean; value: number; min: number }
    history: { ok: boolean; tradesMin: number }
    fallback: { ok: boolean; ratio: number }
  }
  firm: boolean
  declineReason: string | null
  confidence: number
}

export interface Account {
  address: string
  attested: boolean
  blocked: boolean
  usdcBalance: string | number
  positions: { marketId: number; ticker: string; outcome: number; label: string; shares: string | number; state: MarketState; claimableUsd: number }[]
  guards: { policyId: number; marketId: number; ticker: string; notionalUsd: number; thresholdGap: number; deep: boolean; premiumUsd: number; state: string; payoutUsd: number | null; netUsd: number | null }[]
  lp: { vaultId: number; shares: string | number; valueUsd: number; pendingWithdrawals: { index: number; shares: string | number; requestedAt: number; done: boolean }[] }[]
}

export interface VaultInfo {
  id: number
  name: string
  tvlUsd: number
  lpUsd: number
  firstLossUsd: number
  lockedUsd: number
  utilization: number
  shareValue: number
  aprEconomic: number | null
  aprCash: number | null
  aprBasis?: string
  lpOpen?: boolean
  worstWeekendPct: number
  expectedPct: number | null
  lastSettled: number | null
  queueLength: number
}

export interface Resolver {
  address: string
  label: string
  source: string
  bondUsd: number
  active: boolean
  reports24h: number
  slashed: boolean
}

export interface Scoreboard {
  settledMarkets: number
  voidRate: number
  coverage80: { hit: number; total: number; pct: number; target: [number, number] }
  rps: { crowd: number | null; benchmark: number | null; winRate: number | null; n: number }
  tailHonesty: { events: number; tailHits: number; expected: number; binomial95: [number, number]; status: 'insufficient' | 'pass' | 'fail' }
  phase: 'shadow' | 'guard-live' | 'oracle-only'
  perMarket: { id: number; ticker: string; closeTime: number; gap: number; bucket: number; inBand80: boolean; rpsCrowd: number; rpsBench: number }[]
}

export interface FaucetInfo { usdc: Address; amount: number; cooldownSeconds: number; stock?: { address: Address; symbol: string; amount: number; decimals: number; test: boolean } | null }

export interface BookOrder { id: string; maker: string; outcome: number; isBid: boolean; price: number; shares: number; covered?: boolean }
export interface BookTrade { txHash: string; taker: string; maker: string; outcome: number; takerBuysYes: boolean; price: number; shares: number; feeUsd: number; ts: number }
export interface BookBucket extends Bucket { bestBid: number | null; bestAsk: number | null; bidShares: number; askShares: number; last: number | null }
export type BookMarketDetail = Omit<MarketDetail, 'buckets' | 'trades'> & {
  buckets: BookBucket[]
  orders: BookOrder[]
  trades: BookTrade[]
  fills: number
  crowd: { expectedGap: number; expectedOpen: number; low80: number | null; high80: number | null }
  collateral?: { token: Address; symbol: string; muPpm: number; decimals: number; test: boolean } | null
}
export interface MyOrder { id: string; marketId: number; ticker: string; outcome: number; isBid: boolean; price: number; shares: number; covered?: boolean; lockedTokens?: number }
export interface CoveredLock {
  id: string; marketId: number; ticker: string; outcome: number; price: number; filledShares: number; lockedTokens: number
  marketState: 'trading' | 'settled' | 'void'; winner: number | null; settled: boolean; owedTokens: number | null; backTokens: number | null; premiumUsd: number | null
}

export interface TokenizedInfo {
  ticker: string; symbol: string; available: boolean; name?: string; address?: Address; decimals?: number; totalSupply?: number; multiplier?: number
  isin?: string | null; chain?: string; explorer?: string; nav?: { price: number; updatedAt: number; feed: Address } | null; holderBalance?: number | null
}
