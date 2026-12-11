import { api } from '../lib/api'
import { useApp, useAsync, useNow } from '../state/app'
import { ago, gap, px, short, usd } from '../lib/format'
import type { BookMarketDetail } from '../lib/types'

/** The Coinbase tokenized version of this stock on Base mainnet: live NAV from its Chainlink feed, and the connected wallet's balance. */
export function TokenizedCard({ market: m, onCover }: { market: BookMarketDetail; onCover: (valueUsd: number, symbol: string) => void }) {
  const app = useApp()
  const now = useNow()
  const { data: t } = useAsync(() => api.tokenized(m.ticker, app.account ?? undefined), [m.ticker, app.account], 60000)
  if (!t) return null
  if (!t.available) {
    return (
      <section className="mt-16" aria-label="Tokenized stock">
        <div className="mono muted mb-2">Tokenized stock</div>
        <p className="muted m-0">Coinbase has not listed a tokenized {m.ticker} ({t.symbol}) on Base yet, so this market tracks the underlying stock only.</p>
      </section>
    )
  }
  const last = Number(m.lastClose) / 1e8
  const navGap = t.nav ? ((t.nav.price / last - 1) * 1e6) : null
  const holding = t.holderBalance ?? 0
  const price = t.nav?.price ?? last
  const value = holding * price
  return (
    <section className="mt-16" aria-label="Tokenized stock" id="tokenized">
      <div className="mono muted mb-4">Tokenized {m.ticker} on Base</div>
      <div className="grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
        <div><div className="mono-sm muted">Token</div><div className="num text-2xl font-bold tracking-tighter">{t.symbol}</div>
          <a className="mono-sm underline" href={t.explorer} target="_blank" rel="noreferrer">{short(t.address ?? '', 5)} on Base mainnet ↗</a></div>
        <div><div className="mono-sm muted">NAV price feed</div><div className="num text-2xl font-bold tracking-tighter">{t.nav ? px(Math.round(t.nav.price * 1e8)) : 'No feed'}</div>
          <div className="mono-sm muted">{t.nav ? `Chainlink · updated ${ago(t.nav.updatedAt, now)}` : 'no NAV feed for this token yet'}</div></div>
        <div><div className="mono-sm muted">NAV vs last close</div><div className="num text-2xl font-bold tracking-tighter">{navGap !== null ? gap(navGap) : '–'}</div>
          <div className="mono-sm muted">crowd expects {px(m.shadow.expected)} ({gap(m.shadow.expectedGap)})</div></div>
        <div><div className="mono-sm muted">Supply</div><div className="num text-2xl font-bold tracking-tighter">{(t.totalSupply ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}</div>
          <div className="mono-sm muted">{t.multiplier && t.multiplier !== 1 ? `${t.multiplier.toFixed(4)} shares per token` : '1 share per token'}</div></div>
      </div>
      {app.account && holding > 0 && (
        <div className="hair mt-8 flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
          <div className="num">You hold <b>{holding.toLocaleString('en-US', { maximumFractionDigits: 4 })} {t.symbol}</b> on Base mainnet, about <b>{usd(value, 0)}</b>.</div>
          <button className="btn sm" onClick={() => { onCover(Math.max(1, Math.round(value)), t.symbol); document.getElementById('protect')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>Cover my {t.symbol} for tonight</button>
        </div>
      )}
      <p className="muted mt-4 max-w-3xl text-sm">The token is Coinbase's onchain certificate for {m.ticker} shares. Gapline reads it, its NAV feed and your balance from Base mainnet; the market itself trades test USDC on Base Sepolia and settles on the stock's official open.</p>
    </section>
  )
}
