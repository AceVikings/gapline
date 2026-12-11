import { createPublicClient, createWalletClient, fallback, http, keccak256, toBytes, type Hex, defineChain, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { config, deployment, abi, TERMS_TEXT } from './config.js'

export const dep = deployment()
// RPC_URL may hold several comma-separated endpoints; calls fail over between them and retry on rate limits.
const rpcs = config.rpcUrl.split(',').map((u) => u.trim()).filter(Boolean)
const transport = () => rpcs.length > 1 ? fallback(rpcs.map((u) => http(u, { retryCount: 3, retryDelay: 400 })), { retryCount: 2 }) : http(rpcs[0], { retryCount: 4, retryDelay: 500 })
export const chain = defineChain({
  id: config.chainId,
  name: config.chainId === 84532 ? 'Base Sepolia' : `chain-${config.chainId}`,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [rpcs[0]] } },
})
export const pub = createPublicClient({ chain, transport: transport(), batch: { multicall: true } })
export const ABI = { gapline: abi('Gapline'), oracle: abi('GapOracle'), shadow: abi('ShadowPrice'), usdc: abi('TestUSDC'), gapbook: abi('GapBook'), gapbookV2: abi('GapBookV2'), stock: abi('TestStockToken') }
export const termsHash = keccak256(toBytes(TERMS_TEXT))
export const stockIdOf = (ticker: string): Hex => keccak256(toBytes(ticker))

export function walletFor(pk: Hex) {
  const account = privateKeyToAccount(pk)
  return { account, client: createWalletClient({ account, chain, transport: transport() }) }
}

export const gl = { address: dep.gapline, abi: ABI.gapline } as const
export const orc = { address: dep.oracle, abi: ABI.oracle } as const
export const shd = { address: dep.shadow, abi: ABI.shadow } as const
export const erc = { address: dep.usdc, abi: ABI.usdc } as const

export const sanctionsAbi = parseAbi(['function isSanctioned(address) view returns (bool)'])

export const bk = { address: (dep.gapbook ?? '0x0000000000000000000000000000000000000000') as `0x${string}`, abi: ABI.gapbook } as const
export const bk2 = { address: (dep.gapbookV2 ?? '0x0000000000000000000000000000000000000000') as `0x${string}`, abi: ABI.gapbookV2 } as const
