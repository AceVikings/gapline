import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useApp } from '../state/app'
import { short } from '../lib/format'

export const NAV = [
  { to: '/', label: 'Home' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/vaults', label: 'Legacy vaults' },
  { to: '/oracle', label: 'Oracle' },
  { to: '/scoreboard', label: 'Scoreboard' },
  { to: '/docs', label: 'Docs' },
]

export function WalletControls({ dark = false }: { dark?: boolean }) {
  const app = useApp()
  const wrong = app.account && app.step === 'chain'
  return (
    <div className="flex flex-wrap items-center gap-3">
      {app.config && (
        <span className="mono-sm chip" style={dark ? { borderColor: '#fff' } : undefined} title="Network">
          {app.networkName}
        </span>
      )}
      {!app.account ? (
        <button className="btn" onClick={app.connect}>Connect wallet</button>
      ) : wrong ? (
        <button className="btn" onClick={app.switchChain}>Switch to {app.networkName}</button>
      ) : (
        <button className="btn ghost" onClick={app.disconnect} title="Account and disconnect">{short(app.account)}</button>
      )}
      {app.connectError && <span className="mono-sm" role="alert">{app.connectError}</span>}
    </div>
  )
}

export function Header() {
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  useEffect(() => setOpen(false), [loc.pathname])
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-[60] p-6 text-white" style={{ mixBlendMode: 'difference' }}>
        <div className="flex items-center justify-between">
          <Link to="/" className="text-2xl font-bold tracking-tighter" aria-label="Gapline home">gl</Link>
          <button
            className="flex items-center gap-3 mono"
            aria-expanded={open}
            aria-controls="menu"
            onClick={() => setOpen((o) => !o)}
          >
            <span>{open ? 'Close' : 'Menu'}</span>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1" style={{ transform: open ? 'rotate(45deg)' : 'none', transition: 'transform 700ms cubic-bezier(0.16,1,0.3,1)' }} aria-hidden="true">
              <path d="M10 0v20M0 10h20" />
            </svg>
          </button>
        </div>
      </header>
      <div
        id="menu"
        className="menu-open fixed inset-0 z-50 flex flex-col justify-between bg-black p-6 pt-24 text-white md:p-12 md:pt-28"
        style={{ clipPath: open ? 'inset(0 0 0 0)' : 'inset(0 0 100% 0)', transition: 'clip-path 900ms cubic-bezier(0.16,1,0.3,1)', visibility: open ? 'visible' : 'hidden' }}
        aria-hidden={!open}
        inert={!open}
      >
        <nav aria-label="Primary">
          <ul className="m-0 list-none p-0">
            {NAV.map((n, i) => (
              <li key={n.to} className="overflow-hidden">
                <NavLink
                  to={n.to}
                  end={n.to === '/'}
                  className="display block text-[clamp(44px,9vw,120px)] opacity-60 transition-opacity duration-[600ms] hover:opacity-100 aria-[current=page]:opacity-100"
                  style={{ transform: open ? 'none' : 'translateY(100%)', transition: `transform 1000ms cubic-bezier(0.16,1,0.3,1) ${open ? 150 + i * 60 : 0}ms, opacity 600ms cubic-bezier(0.16,1,0.3,1)` }}
                >
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="on-dark"><WalletControls dark /></div>
      </div>
    </>
  )
}
