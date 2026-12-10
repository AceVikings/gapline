import { connectorsForWallets } from '@rainbow-me/rainbowkit'
import { coinbaseWallet, injectedWallet, metaMaskWallet, rainbowWallet, walletConnectWallet } from '@rainbow-me/rainbowkit/wallets'
import { createConfig, http } from 'wagmi'
import { base, baseSepolia, foundry } from 'wagmi/chains'
import { ENV_CHAIN_ID, ENV_RPC_URL } from './env'

const chain = ENV_CHAIN_ID === 31337 ? foundry : ENV_CHAIN_ID === 8453 ? base : baseSepolia
// Wallets that need no WalletConnect project id are always offered; the rest appear when one is configured.
const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined
const wallets = [injectedWallet, metaMaskWallet, coinbaseWallet, ...(projectId ? [rainbowWallet, walletConnectWallet] : [])]

const connectors = connectorsForWallets([{ groupName: 'Wallets', wallets }], { appName: 'Gapline', projectId: projectId ?? 'gapline' })

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors,
  transports: { [chain.id]: http(ENV_RPC_URL) } as never,
})
export const walletChain = chain
