import { createPublicClient, createWalletClient, http, keccak256, toBytes, type Hex, defineChain, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { config, deployment, abi, TERMS_TEXT } from './config.js'

export const dep = deployment()
export const chain = defineChain({
  id: config.chainId,
  name: config.chainId === 84532 ? 'Base Sepolia' : `chain-${config.chainId}`,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [config.rpcUrl] } },
})
export const pub = createPublicClient({ chain, transport: http(config.rpcUrl), batch: { multicall: true } })
export const ABI = { gapline: abi('Gapline'), oracle: abi('GapOracle'), shadow: abi('ShadowPrice'), usdc: abi('TestUSDC') }
export const termsHash = keccak256(toBytes(TERMS_TEXT))
export const stockIdOf = (ticker: string): Hex => keccak256(toBytes(ticker))

export function walletFor(pk: Hex) {
  const account = privateKeyToAccount(pk)
  return { account, client: createWalletClient({ account, chain, transport: http(config.rpcUrl) }) }
}

export const gl = { address: dep.gapline, abi: ABI.gapline } as const
export const orc = { address: dep.oracle, abi: ABI.oracle } as const
export const shd = { address: dep.shadow, abi: ABI.shadow } as const
export const erc = { address: dep.usdc, abi: ABI.usdc } as const

export const sanctionsAbi = parseAbi(['function isSanctioned(address) view returns (bool)'])
