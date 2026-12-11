import { Link } from 'react-router-dom'
import { useApp } from '../state/app'
import { short } from '../lib/format'

export function Footer() {
  const { config, addressUrl, networkName } = useApp()
  const c = config?.contracts
  const items: [string, string | undefined][] = [
    ['Gapline', c?.gapline], ['Shadow Price', c?.shadow], ['GapOracle', c?.oracle], ['USDC', c?.usdc],
  ]
  return (
    <footer className="on-dark bg-foot px-6 pt-24 text-white md:px-12">
      <div className="grid grid-cols-1 gap-16 md:grid-cols-4">
        <div className="md:col-span-2">
          <div className="display text-[clamp(56px,9vw,140px)]">Gapline</div>
          <p className="mt-8 max-w-md text-[#a3a3a3]">
            The market for the hours the stock market is closed. Trade the opening gap, read the crowd's price and uncertainty onchain, and protect a position overnight.
          </p>
        </div>
        <div>
          <div className="mono mb-6 text-[#737373]">Onchain</div>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {items.map(([n, a]) => (
              <li key={n}>
                {a && addressUrl(a) ? (
                  <a className="opacity-80 transition-opacity duration-[600ms] hover:opacity-100" href={addressUrl(a)} target="_blank" rel="noreferrer">
                    {n} <span className="mono-sm text-[#737373]">{short(a)}</span>
                  </a>
                ) : (
                  <span className="opacity-60">{n} {a && <span className="mono-sm text-[#737373]">{short(a)}</span>}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mono mb-6 text-[#737373]">Product</div>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {[['/docs', 'Docs and terms'], ['/scoreboard', 'Scoreboard'], ['/oracle', 'Oracle feed'], ['/vaults', 'Legacy vaults']].map(([to, l]) => (
              <li key={to}><Link className="opacity-80 transition-opacity duration-[600ms] hover:opacity-100" to={to}>{l}</Link></li>
            ))}
          </ul>
        </div>
      </div>
      <div className="mt-24 flex flex-col justify-between gap-2 py-6 text-sm text-[#a3a3a3] md:flex-row" style={{ borderTop: '1px solid rgba(255,255,255,0.1)' }}>
        <span>© {new Date().getFullYear()} Gapline. Not available to US persons or sanctioned jurisdictions. Testnet funds only.</span>
        <span>Prices and settlement come from the Gapline contracts on {networkName}.</span>
      </div>
    </footer>
  )
}
