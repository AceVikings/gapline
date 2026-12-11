// Coinbase tokenized stocks on Base mainnet: token records from the public Tokenized Stocks API, live NAV from the Chainlink feeds,
// and a holder's balance. Read-only. Gapline itself settles on Base Sepolia; this ties each market to its tokenized stock where one exists.
import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { base } from 'viem/chains'
import { log } from './util.js'
import { dep } from './chain.js'

const API = 'https://api.coinbase.com/v1/tokenized-stocks'
const mainnet = createPublicClient({ chain: base, transport: http(process.env.MAINNET_RPC_URL || 'https://mainnet.base.org', { retryCount: 2 }) })
const feedAbi = parseAbi(['function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)', 'function decimals() view returns (uint8)', 'function description() view returns (string)'])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

interface Token { symbol: string; name: string; address: Address; decimals: number; supply: number; multiplier: number; isin?: string; navFeed?: Address }
let cache: { at: number; bySymbol: Map<string, Token> } | null = null
async function tokens() {
  if (cache && Date.now() - cache.at < 30 * 60_000) return cache.bySymbol
  const [t, f] = await Promise.all([fetch(API).then((r) => r.json()), fetch(API + '/nav-feeds').then((r) => r.json())]) as any[]
  const feeds = new Map<string, Address>((f.nav_feeds ?? []).map((x: any) => [x.contract_address.toLowerCase(), x.nav_feed_address as Address]))
  const bySymbol = new Map<string, Token>()
  for (const x of t.tokens ?? []) bySymbol.set(x.symbol, { symbol: x.symbol, name: x.name, address: x.contract_address, decimals: Number(x.decimals), supply: Number(x.total_supply), multiplier: Number(x.multiplier), isin: x.isin, navFeed: feeds.get(String(x.contract_address).toLowerCase()) })
  cache = { at: Date.now(), bySymbol }
  return bySymbol
}

const navCache = new Map<string, { at: number; nav: number; updatedAt: number }>()
async function nav(feed: Address) {
  const c = navCache.get(feed)
  if (c && Date.now() - c.at < 60_000) return c
  const [round, dec] = await Promise.all([mainnet.readContract({ address: feed, abi: feedAbi, functionName: 'latestRoundData' }), mainnet.readContract({ address: feed, abi: feedAbi, functionName: 'decimals' })]) as [readonly [bigint, bigint, bigint, bigint, bigint], number]
  const v = { at: Date.now(), nav: Number(round[1]) / 10 ** Number(dec), updatedAt: Number(round[3]) }
  navCache.set(feed, v)
  return v
}

export async function tokenizedFor(ticker: string, holder?: string) {
  try {
    const t = (await tokens()).get(ticker + 'c')
    if (!t) return { ticker, symbol: ticker + 'c', available: false }
    const [n, bal] = await Promise.all([
      t.navFeed ? nav(t.navFeed).catch(() => null) : Promise.resolve(null),
      holder && /^0x[0-9a-fA-F]{40}$/.test(holder) ? (mainnet.readContract({ address: t.address, abi: erc20, functionName: 'balanceOf', args: [holder as Address] }) as Promise<bigint>).catch(() => null) : Promise.resolve(null),
    ])
    return {
      ticker, symbol: t.symbol, available: true, name: t.name, address: t.address, decimals: t.decimals, totalSupply: t.supply, multiplier: t.multiplier, isin: t.isin ?? null,
      chain: 'Base mainnet', explorer: `https://basescan.org/token/${t.address}`,
      nav: n ? { price: n.nav, updatedAt: n.updatedAt, feed: t.navFeed } : null,
      holderBalance: bal === null ? null : Number(bal) / 10 ** t.decimals,
    }
  } catch (e) { log('tokenized', ticker, (e as Error).message.slice(0, 120)); return { ticker, symbol: ticker + 'c', available: false, error: true } }
}

/** The test token behind token-backed offers on Base Sepolia, with the share multiplier read from the live Coinbase token record (default 1). */
export async function tokenCfg(ticker: string): Promise<{ address: Address; muPpm: number } | null> {
  if (!dep.tslaTest || ticker !== 'TSLA') return null
  let mu = 1
  try { const t = (await tokens()).get(ticker + 'c'); if (t && t.multiplier > 0) mu = t.multiplier } catch { /* keep the default */ }
  return { address: dep.tslaTest, muPpm: Math.round(mu * 1e6) }
}
