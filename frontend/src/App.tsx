import { useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { Cursor } from './components/Cursor'
import { Header } from './components/Header'
import { Footer } from './components/Footer'
import { ErrorState, Spinner } from './components/ui'
import { useApp } from './state/app'
import Home from './pages/Home'
import Market from './pages/Market'
import BookMarket from './pages/BookMarket'
import Portfolio from './pages/Portfolio'
import Vaults from './pages/Vaults'
import Oracle from './pages/Oracle'
import Scoreboard from './pages/Scoreboard'
import Docs from './pages/Docs'

function Blocked() {
  const { config } = useApp()
  return (
    <div className="flex min-h-[60vh] flex-col justify-center px-6 pt-32 md:px-12">
      <div className="mono muted">Unavailable in your region</div>
      <h1 className="display m-0 mt-4 text-[clamp(48px,9vw,130px)]">Not available{config?.geo.country ? ` in ${config.geo.country}` : ''}</h1>
      <p className="muted mt-6 max-w-xl text-xl">{config?.geo.reason ?? 'Gapline cannot be offered to people in the United States or in sanctioned jurisdictions.'} All trading and deposit actions are disabled. You can still read public markets, the oracle feed and the scoreboard.</p>
    </div>
  )
}

function ScrollTop() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0)
    else setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 50)
  }, [pathname, hash])
  return null
}

export default function App() {
  const { config, configError, reloadConfig } = useApp()
  return (
    <>
      <Cursor />
      <Header />
      <ScrollTop />
      <main id="main">
        {configError && !config ? (
          <div className="px-6 pb-24 pt-40 md:px-12"><ErrorState title="Gapline API unreachable" message={configError} onRetry={reloadConfig} /></div>
        ) : !config ? (
          <div className="px-6 pt-40 md:px-12"><Spinner label="Connecting to Gapline" /></div>
        ) : (
          <>
            {!config.geo.allowed && <Blocked />}
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/market/:id" element={config.contracts.gapbook ? <BookMarket /> : <Market />} />
              <Route path="/lmsr/:id" element={<Market />} />
              <Route path="/portfolio" element={<Portfolio />} />
              <Route path="/vaults" element={<Vaults />} />
              <Route path="/oracle" element={<Oracle />} />
              <Route path="/scoreboard" element={<Scoreboard />} />
              <Route path="/docs" element={<Docs />} />
              <Route path="*" element={<div className="px-6 pt-40 md:px-12"><ErrorState title="Page not found" message="That page does not exist." /></div>} />
            </Routes>
          </>
        )}
      </main>
      <Footer />
    </>
  )
}
