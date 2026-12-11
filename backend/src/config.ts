import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const root = resolve(here, '../..')
const env = (k: string, d?: string) => process.env[k] ?? d

export const config = {
  port: Number(env('PORT', '8787')),
  chainId: Number(env('CHAIN_ID', '84532')),
  rpcUrl: env('RPC_URL', 'https://sepolia.base.org')!,
  explorer: env('EXPLORER', 'https://sepolia.basescan.org')!,
  databaseUrl: env('DATABASE_URL', 'postgres://localhost:5432/gapline')!,
  dbSsl: env('DATABASE_SSL', 'false') === 'true',
  keeperKey: env('KEEPER_KEY') as `0x${string}` | undefined,
  makerKey: env('MAKER_KEY') as `0x${string}` | undefined, // team market-maker wallet for the peer-to-peer book
  resolverKeys: (env('RESOLVER_KEYS', '') || '').split(',').map((s) => s.trim()).filter(Boolean) as `0x${string}`[],
  resolverSources: (env('RESOLVER_SOURCES', 'finnhub,alpaca,twelvedata') || '').split(',').map((s) => s.trim()).filter(Boolean),
  finnhubKey: env('FINNHUB_API_KEY'),
  alpacaKey: env('ALPACA_KEY'),
  alpacaSecret: env('ALPACA_SECRET'),
  twelveKey: env('TWELVEDATA_API_KEY'),
  massiveKey: env('MASSIVE_API_KEY'),
  alphaVantageKey: env('ALPHAVANTAGE_API_KEY'),
  hermesUrl: env('HERMES_URL', 'https://hermes.pyth.network')!,
  hermesHeader: env('HERMES_AUTH_HEADER'), // e.g. "x-api-key: ..."
  sanctionsRpc: env('SANCTIONS_RPC'), // Base mainnet RPC for the Chainalysis sanctions oracle
  blocklist: new Set((env('WALLET_BLOCKLIST', '') || '').toLowerCase().split(',').filter(Boolean)),
  geoAllowUnknown: env('GEO_ALLOW_UNKNOWN', 'true') === 'true',
  phase: env('PHASE', 'shadow') as 'shadow' | 'guard-live' | 'oracle-only',
  runKeeper: env('RUN_KEEPER', 'true') === 'true',
  runIndexer: env('RUN_INDEXER', 'true') === 'true',
  baseDepthUsd: Number(env('BASE_DEPTH_USD', '5000')),
  corsOrigin: env('CORS_ORIGIN', '*')!,
}

export const blockedCountries = new Set(['US', 'CU', 'IR', 'KP', 'SY', 'RU', 'BY', 'VE', 'MM'])

export function deployment(chainId = config.chainId) {
  const p = resolve(root, `shared/deployment.${chainId}.json`)
  if (!existsSync(p)) throw new Error(`missing ${p}; deploy contracts first`)
  return JSON.parse(readFileSync(p, 'utf8')) as {
    usdc: `0x${string}`; oracle: `0x${string}`; gapline: `0x${string}`; shadow: `0x${string}`; pyth: `0x${string}`; keeper: `0x${string}`; deployBlock: number; chainId: number; gapbook?: `0x${string}`; gapbookBlock?: number; gapbookV2?: `0x${string}`; gapbookV2Block?: number; tslaTest?: `0x${string}`; bookVersion?: number
  }
}

export function abi(name: string) {
  return JSON.parse(readFileSync(resolve(root, `shared/abi/${name}.json`), 'utf8'))
}

export const TERMS_TEXT = `Gapline Terms of Use (v1)
1. You confirm you are at least 18 years old.
2. You are not located in, or a resident of, the United States or any sanctioned jurisdiction, and you are not on a sanctions list.
3. Gap Markets and Gap Guard are risk products; positions can lose their full cost. Shadow Price is an input, not a guarantee.
4. You will not trade on material non-public information.
5. This software runs on a test network; tokens have no monetary value.`
