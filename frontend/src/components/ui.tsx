import { useState, type ReactNode } from 'react'
import { useApp, useNow, type TxState } from '../state/app'
import { countdown } from '../lib/format'

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <div className="mono muted py-16" role="status">{label}…</div>
}

export function ErrorState({ title = 'Could not load data', message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <div className="hair rounded-[40px] p-10" role="alert">
      <div className="display text-4xl">{title}</div>
      <p className="muted mt-4 max-w-xl">{message}</p>
      {onRetry && <button className="btn ghost mt-6" onClick={onRetry}>Retry</button>}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="hair rounded-[40px] p-10 muted">{children}</div>
}

export function Countdown({ to, done = 'now' }: { to: number; done?: string }) {
  const now = useNow()
  return <span className="num">{to - now <= 0 ? done : countdown(to - now)}</span>
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="hair-t pt-4">
      <div className="mono-sm muted">{label}</div>
      <div className="num mt-2 text-3xl font-bold tracking-tighter">{value}</div>
      {sub && <div className="mono-sm faint mt-1">{sub}</div>}
    </div>
  )
}

export function SectionTitle({ kicker, children }: { kicker?: string; children: ReactNode }) {
  return (
    <div className="mb-10">
      {kicker && <div className="mono muted mb-3">{kicker}</div>}
      <h2 className="display m-0 text-[clamp(36px,6vw,80px)]">{children}</h2>
    </div>
  )
}

export function PageHead({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <section className="px-6 pb-12 pt-36 md:px-12">
      <div className="mono muted mb-4">{kicker}</div>
      <h1 className="display m-0 text-[clamp(48px,10vw,150px)]">{title}</h1>
      {children && <div className="mt-8 max-w-2xl text-2xl muted" style={{ lineHeight: 1.3 }}>{children}</div>}
    </section>
  )
}

export function TxStatus({ state, onClose }: { state: TxState; onClose?: () => void }) {
  const { txUrl } = useApp()
  if (state.phase === 'idle') return null
  const hash = 'hash' in state ? state.hash : undefined
  const text =
    state.phase === 'signing' ? `${state.label}: confirm in your wallet`
    : state.phase === 'pending' ? `${state.label}: pending`
    : state.phase === 'confirmed' ? `${state.label}: confirmed`
    : `${state.label}: failed`
  return (
    <div className="hair mt-4 rounded-3xl p-4" role={state.phase === 'failed' ? 'alert' : 'status'}>
      <div className="mono-sm flex flex-wrap items-center justify-between gap-2">
        <span>{state.phase === 'confirmed' ? '[ok] ' : state.phase === 'failed' ? '[x] ' : '[..] '}{text}</span>
        {onClose && state.phase !== 'signing' && state.phase !== 'pending' && <button className="underline" onClick={onClose}>dismiss</button>}
      </div>
      {state.phase === 'failed' && <p className="m-0 mt-2 text-sm">{state.error}</p>}
      {hash && txUrl(hash) && (
        <a className="mono-sm mt-2 inline-block underline" href={txUrl(hash)} target="_blank" rel="noreferrer">View on explorer ↗</a>
      )}
      {hash && !txUrl(hash) && <div className="mono-sm faint mt-2 break-all">{hash}</div>}
    </div>
  )
}

/** Shows the next requirement before writes are allowed. */
export function GateBar() {
  const app = useApp()
  const [busy, setBusy] = useState(false)
  if (app.ready) return null
  const msg: Record<string, string> = {
    connect: 'Connect a wallet to trade.',
    chain: `Switch your wallet to ${app.networkName}.`,
    geo: `Gapline is not available in your location${app.config?.geo.country ? ` (${app.config.geo.country})` : ''}. Writes are disabled.`,
    screen: app.screen === 'blocked' ? `This wallet did not pass screening${app.screenReason ? `: ${app.screenReason}` : '.'}` : app.screen === 'error' ? `Wallet screening failed: ${app.screenReason}` : 'Screening wallet…',
    attest: app.onchainBlocked ? 'This wallet is blocked onchain.' : 'Accept the terms (18+, not a US person) to enable trading. See Portfolio.',
  }
  return (
    <div className="hair mb-6 flex flex-wrap items-center justify-between gap-4 rounded-3xl p-4" role="status">
      <span className="mono-sm">{msg[app.step]}</span>
      <div className="flex gap-3">
        {app.step === 'connect' && <button className="btn sm" disabled={busy} onClick={async () => { setBusy(true); await app.connect(); setBusy(false) }}>Connect</button>}
        {app.step === 'chain' && <button className="btn sm" onClick={app.switchChain}>Switch network</button>}
        {(app.step === 'screen' && app.screen !== 'checking') && <button className="btn sm ghost" onClick={app.refreshGate}>Retry</button>}
      </div>
    </div>
  )
}

export function Arrow({ className = '' }: { className?: string }) {
  return (
    <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  )
}
