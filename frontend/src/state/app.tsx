import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  createPublicClient, createWalletClient, custom, defineChain, http,
  type Abi, type Chain, type Hash, type PublicClient, type WalletClient,
} from 'viem'
import { api } from '../lib/api'
import { ENV_CHAIN_ID, ENV_RPC_URL } from '../lib/env'
import { gaplineAbi } from '../lib/contracts'
import { parseError } from '../lib/errors'
import type { Address, Config } from '../lib/types'

type Eip1193 = {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>
  on?(ev: string, fn: (...a: any[]) => void): void
  removeListener?(ev: string, fn: (...a: any[]) => void): void
}
declare global { interface Window { ethereum?: Eip1193 } }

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
  const [account, setAccount] = useState<Address | null>(null)
  const [walletChainId, setWalletChainId] = useState<number | null>(null)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [screen, setScreen] = useState<ScreenState>('idle')
  const [screenReason, setScreenReason] = useState<string | null>(null)
  const [attested, setAttested] = useState(false)
  const [onchainBlocked, setBlocked] = useState(false)
  const [gateTick, setGateTick] = useState(0)
  const [version, setVersion] = useState(0)
  const provider = typeof window !== 'undefined' ? window.ethereum : undefined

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

  // wallet plumbing
  useEffect(() => {
    if (!provider) return
    const onAccounts = (a: string[]) => setAccount(a[0] ? (a[0] as Address) : null)
    const onChain = (c: string) => setWalletChainId(parseInt(c, 16))
    provider.on?.('accountsChanged', onAccounts)
    provider.on?.('chainChanged', onChain)
    if (localStorage.getItem('gl.connected') === '1') {
      provider.request({ method: 'eth_accounts' }).then((a) => onAccounts(a as string[])).catch(() => {})
      provider.request({ method: 'eth_chainId' }).then((c) => onChain(c as string)).catch(() => {})
    }
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts)
      provider.removeListener?.('chainChanged', onChain)
    }
  }, [provider])

  const connect = useCallback(async () => {
    setConnectError(null)
    if (!provider) { setConnectError('No injected wallet found. Install MetaMask or Coinbase Wallet.'); return }
    try {
      const a = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
      const c = (await provider.request({ method: 'eth_chainId' })) as string
      localStorage.setItem('gl.connected', '1')
      setAccount(a[0] ? (a[0] as Address) : null)
      setWalletChainId(parseInt(c, 16))
    } catch (e) {
      setConnectError(parseError(e))
    }
  }, [provider])

  const disconnect = useCallback(() => {
    localStorage.removeItem('gl.connected')
    setAccount(null)
  }, [])

  const switchChain = useCallback(async () => {
    if (!provider || !chain) return
    const hex = '0x' + chain.id.toString(16)
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] })
    } catch (e) {
      const code = (e as { code?: number }).code
      if (code === 4902 || code === -32603) {
        try {
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: hex, chainName: chain.name, nativeCurrency: chain.nativeCurrency,
              rpcUrls: chain.rpcUrls.default.http, blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : undefined,
            }],
          })
        } catch (e2) { setConnectError(parseError(e2)) }
      } else setConnectError(parseError(e))
    }
  }, [provider, chain])

  const walletClient = useMemo(
    () => (provider && chain && account ? (createWalletClient({ chain, account, transport: custom(provider) }) as WalletClient) : null),
    [provider, chain, account],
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
    Promise.all([
      publicClient.readContract({ address: addr, abi: gaplineAbi, functionName: 'attestedAt', args: [account] }),
      publicClient.readContract({ address: addr, abi: gaplineAbi, functionName: 'blocked', args: [account] }),
    ]).then(
      ([a, b]) => { if (live) { setAttested((a as bigint) > 0n); setBlocked(b as boolean) } },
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
    return walletClient.writeContract({ ...request, account, chain } as never)
  }, [walletClient, publicClient, account, chain])

  const explorer = config && config.chainId !== 31337 ? config.explorer?.replace(/\/$/, '') ?? '' : ''
  const value: Ctx = {
    config, configError, reloadConfig: () => setCfgTick((t) => t + 1),
    chain, publicClient, walletClient, account, walletChainId, hasProvider: !!provider,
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
