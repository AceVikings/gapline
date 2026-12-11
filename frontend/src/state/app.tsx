import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  createPublicClient, defineChain, http,
  type Abi, type Chain, type Hash, type PublicClient, type WalletClient,
} from 'viem'
import { useAccount, useSwitchChain, useWalletClient } from 'wagmi'
import { useAccountModal, useConnectModal } from '@rainbow-me/rainbowkit'
import { api } from '../lib/api'
import { ENV_CHAIN_ID, ENV_RPC_URL } from '../lib/env'
import { gapbookAbi, gaplineAbi } from '../lib/contracts'
import { parseError } from '../lib/errors'
import { DATA_SUFFIX } from '../lib/builder'
import type { Address, Config } from '../lib/types'


export type ScreenState = 'idle' | 'checking' | 'ok' | 'blocked' | 'error'
export type GateStep = 'connect' | 'chain' | 'geo' | 'screen' | 'attest' | 'ready'

interface Ctx {
  config: Config | null
  configError: string | null
  reloadConfig: () => void
  chain: Chain | null
  publicClient: PublicClient | null
  walletClient: WalletClient | null
  account: Address | null
  walletChainId: number | null
  hasProvider: boolean
  connect: () => Promise<void>
  disconnect: () => void
  switchChain: () => Promise<void>
  connectError: string | null
  screen: ScreenState
  screenReason: string | null
  attested: boolean
  onchainBlocked: boolean
  refreshGate: () => void
  step: GateStep
  ready: boolean
  write: (p: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] }) => Promise<Hash>
  networkName: string
  addressUrl: (a: string) => string
  txUrl: (h: string) => string
  version: number
  bump: () => void
}

const AppCtx = createContext<Ctx | null>(null)
export const useApp = () => {
  const c = useContext(AppCtx)
  if (!c) throw new Error('AppProvider missing')
  return c
}

const chainName = (id: number) => (id === 84532 ? 'Base Sepolia' : id === 31337 ? 'Local anvil' : `Chain ${id}`)

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config | null>(null)
  const [configError, setConfigError] = useState<string | null>(null)
  const [cfgTick, setCfgTick] = useState(0)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [screen, setScreen] = useState<ScreenState>('idle')
  const [screenReason, setScreenReason] = useState<string | null>(null)
  const [attested, setAttested] = useState(false)
  const [onchainBlocked, setBlocked] = useState(false)
  const [gateTick, setGateTick] = useState(0)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let live = true
    api.config().then(
      (c) => { if (live) { setConfig(c); setConfigError(null) } },
      (e) => { if (live) setConfigError(e instanceof Error ? e.message : String(e)) },
    )
    return () => { live = false }
  }, [cfgTick])

  const chain = useMemo<Chain | null>(() => {
    if (!config) return null
    const rpc = ENV_RPC_URL ?? config.rpcUrl
    return defineChain({
      id: config.chainId,
      name: chainName(config.chainId),
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
      blockExplorers: config.explorer ? { default: { name: 'Explorer', url: config.explorer } } : undefined,
    })
  }, [config])

  const publicClient = useMemo(
    () => (chain ? (createPublicClient({ chain, transport: http(chain.rpcUrls.default.http[0]) }) as PublicClient) : null),
    [chain],
  )

  // wallet plumbing: RainbowKit/wagmi own the connection; the context API below is unchanged for the rest of the app
  const { address, chainId: wagmiChainId, isConnected } = useAccount()
  const { data: wagmiWallet } = useWalletClient()
  const { openConnectModal, connectModalOpen } = useConnectModal()
  const { openAccountModal } = useAccountModal()
  const { switchChainAsync } = useSwitchChain()
  const account = isConnected && address ? (address as Address) : null
  const walletChainId = isConnected ? (wagmiChainId ?? null) : null

  const connect = useCallback(async () => {
    setConnectError(null)
    if (openConnectModal) openConnectModal()
  }, [openConnectModal])
  void connectModalOpen

  const disconnect = useCallback(() => { setConnectError(null); openAccountModal?.() }, [openAccountModal])

  const switchChain = useCallback(async () => {
    if (!chain) return
    try { await switchChainAsync({ chainId: chain.id }) } catch (e) { setConnectError(parseError(e)) }
  }, [chain, switchChainAsync])

  const walletClient = useMemo(
    () => (wagmiWallet && chain && account ? (wagmiWallet as unknown as WalletClient) : null),
    [wagmiWallet, chain, account],
  )

  useEffect(() => {
    if (!publicClient) return
    let live = true
    const sync = () => publicClient.getBlock().then((b) => {
      const d = Number(b.timestamp) - Math.floor(Date.now() / 1000)
      if (live) clockSkew = Math.abs(d) > 120 ? d : 0
    }, () => {})
    sync()
    const t = setInterval(sync, 30000)
    return () => { live = false; clearInterval(t) }
  }, [publicClient])

  const refreshGate = useCallback(() => setGateTick((t) => t + 1), [])
  const bump = useCallback(() => setVersion((v) => v + 1), [])

  // screening
  useEffect(() => {
    if (!account || !config?.geo.allowed) { setScreen('idle'); return }
    let live = true
    setScreen('checking')
    api.screen(account).then(
      (r) => { if (live) { setScreen(r.allowed ? 'ok' : 'blocked'); setScreenReason(r.reason ?? null) } },
      (e) => { if (live) { setScreen('error'); setScreenReason(e instanceof Error ? e.message : String(e)) } },
    )
    return () => { live = false }
  }, [account, config?.geo.allowed, gateTick])

  // attestation
  useEffect(() => {
    if (!account || !publicClient || !config) { setAttested(false); setBlocked(false); return }
    let live = true
    const addr = config.contracts.gapline
    const book = config.contracts.gapbook
    Promise.all([
      publicClient.readContract({ address: addr, abi: gaplineAbi, functionName: 'attestedAt', args: [account] }),
      publicClient.readContract({ address: addr, abi: gaplineAbi, functionName: 'blocked', args: [account] }),
      book ? publicClient.readContract({ address: book, abi: gapbookAbi, functionName: 'attestedAt', args: [account] }) : Promise.resolve(1n),
    ]).then(
      ([a, b, k]) => { if (live) { setAttested((a as bigint) > 0n && (k as bigint) > 0n); setBlocked(b as boolean) } },
      () => { if (live) { setAttested(false) } },
    )
    return () => { live = false }
  }, [account, publicClient, config, gateTick, version])

  const step: GateStep = !account
    ? 'connect'
    : walletChainId !== config?.chainId
      ? 'chain'
      : !config?.geo.allowed
        ? 'geo'
        : screen !== 'ok'
          ? 'screen'
          : !attested || onchainBlocked
            ? 'attest'
            : 'ready'

  const write = useCallback<Ctx['write']>(async ({ address, abi, functionName, args }) => {
    if (!walletClient || !publicClient || !account || !chain) throw new Error('Wallet not connected')
    const { request } = await publicClient.simulateContract({ address, abi, functionName, args: args as unknown[], account })
    return walletClient.writeContract({ ...request, account, chain, dataSuffix: DATA_SUFFIX } as never)
  }, [walletClient, publicClient, account, chain])

  const explorer = config && config.chainId !== 31337 ? config.explorer?.replace(/\/$/, '') ?? '' : ''
  const value: Ctx = {
    config, configError, reloadConfig: () => setCfgTick((t) => t + 1),
    chain, publicClient, walletClient, account, walletChainId, hasProvider: true,
    connect, disconnect, switchChain, connectError,
    screen, screenReason, attested, onchainBlocked, refreshGate,
    step, ready: step === 'ready', write,
    networkName: chainName(config?.chainId ?? ENV_CHAIN_ID),
    addressUrl: (a) => (explorer ? `${explorer}/address/${a}` : ''),
    txUrl: (h) => (explorer ? `${explorer}/tx/${h}` : ''),
    version, bump,
  }
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>
}

// ---- time ----
// Contract logic uses block.timestamp; on a dev chain that can differ from the wall clock, so we track the skew.
let clockSkew = 0
const chainNow = () => Math.floor(Date.now() / 1000) + clockSkew
export function useNow(intervalMs = 1000): number {
  const [n, setN] = useState(chainNow)
  useEffect(() => {
    const t = setInterval(() => setN(chainNow()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return n
}

// ---- data polling ----
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], pollMs = 0): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    let live = true
    const run = () =>
      fnRef.current().then(
        (d) => { if (live) { setData(d); setError(null); setLoading(false) } },
        (e) => { if (live) { setError(e instanceof Error ? e.message : String(e)); setLoading(false) } },
      )
    setLoading(true)
    run()
    const t = pollMs ? setInterval(run, pollMs) : undefined
    return () => { live = false; if (t) clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, pollMs])
  return { data, error, loading, reload: () => setTick((t) => t + 1) }
}

// ---- tx runner ----
export type TxState =
  | { phase: 'idle' }
  | { phase: 'signing'; label: string }
  | { phase: 'pending'; label: string; hash: Hash }
  | { phase: 'confirmed'; label: string; hash: Hash }
  | { phase: 'failed'; label: string; error: string; hash?: Hash }

export function useTx(onConfirmed?: () => void) {
  const app = useApp()
  const [state, setState] = useState<TxState>({ phase: 'idle' })
  const cb = useRef(onConfirmed)
  cb.current = onConfirmed
  const run = useCallback(async (label: string, p: Parameters<Ctx['write']>[0]) => {
    setState({ phase: 'signing', label })
    let hash: Hash | undefined
    try {
      hash = await app.write(p)
      setState({ phase: 'pending', label, hash })
      const r = await app.publicClient!.waitForTransactionReceipt({ hash })
      if (r.status !== 'success') { setState({ phase: 'failed', label, hash, error: 'Transaction reverted onchain.' }); return false }
      setState({ phase: 'confirmed', label, hash })
      app.bump()
      cb.current?.()
      return true
    } catch (e) {
      setState({ phase: 'failed', label, hash, error: parseError(e) })
      return false
    }
  }, [app])
  const reset = useCallback(() => setState({ phase: 'idle' }), [])
  return { state, run, reset }
}
