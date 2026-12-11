# End-to-end test

Opens the app in Chromium with an injected throwaway wallet (a generated key, stored in `.wallet.json`, gitignored) and runs the whole user flow on Base Sepolia: connect, faucet, accept terms, range bet, positions, make and cancel an offer, protect, sell. Every step is a real transaction.

```
npm install && npx playwright-core install chromium
FUNDER_KEY=0x... npm test        # FUNDER_KEY tops up the throwaway wallet with test ETH on first run
```

Env: `APP_URL` (default the live app), `API_URL`, `RPC_URL`, `CHROME_PATH`. If the app is served from another origin than the API allows, the test adds CORS headers to API responses in the browser only.
