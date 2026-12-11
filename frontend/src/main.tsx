import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RainbowKitProvider, lightTheme } from '@rainbow-me/rainbowkit'
import '@rainbow-me/rainbowkit/styles.css'
import './index.css'
import { wagmiConfig } from './lib/wallet'
import { AppProvider } from './state/app'
import App from './App'

try { const v = new URLSearchParams(location.search).get('venue'); if (v) { if (v === 'v1' || v === 'v2') sessionStorage.setItem('venue', v); else sessionStorage.removeItem('venue') } } catch { /* storage unavailable */ }
const queryClient = new QueryClient()
const theme = lightTheme({ accentColor: '#000000', accentColorForeground: '#ffffff', borderRadius: 'large', fontStack: 'system' })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={theme} modalSize="compact" appInfo={{ appName: 'Gapline' }}>
          <BrowserRouter>
            <AppProvider>
              <App />
            </AppProvider>
          </BrowserRouter>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
)
