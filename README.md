# Gapline

Markets on where a stock opens after the close. Built for the Base Stocks Maxxing quest (Programmable Stock Markets track). Live on Base Sepolia, testnet only.

- App: https://gapline-61vg.onrender.com
- API: https://d3e0rssck84ym0.cloudfront.net
- Contracts: addresses in `shared/deployment.84532.json` (Gapline, GapOracle, ShadowPrice, GapBook, test USDC)

## What is in this repo
- `contracts/` Foundry. `Gapline` (LMSR gap markets with batch buy/sell), `GapOracle` (bonded resolvers, median, dispute window), `ShadowPrice` (public expected open and uncertainty feed), `GapBook` (peer-to-peer maker/taker venue), tests.
- `backend/` Fastify, keeper, resolvers, indexer, Postgres. Opens overnight and weekend markets from oracle closes and settles them.
- `frontend/` Vite, React, Tailwind, RainbowKit/wagmi.
- `shared/` deployment addresses and ABIs.

## How returns work
Every share pays $1 if its price range wins, so a bet's return is set by the order book. Fill offers at 40¢ and a win pays $1 per 40¢ (2.5x); fill 10¢ offers and it pays 10x. A range bet buys equal shares across the selected ranges from the cheapest offers up, so the cost and the payout both come from the book at that moment; the payout is locked when the bet fills. Selling early fills other people's buy offers at their price. Makers set their own price, so their return is the other side of the same trade. The app shows the return on every bet before you sign.

## Status and disclosures (read this before judging)
- **Testnet only.** Test USDC from the in-app faucet has no value. Not available to US persons.
- **Seeded activity.** The volume, order flow and positions you see on the demo markets come from five team-operated testnet wallets run by `backend/scripts/seed-testnet.ts`. They are real onchain transactions, but they are ours, not independent users.
- **Oracle.** Prices come from bonded resolvers (Twelve Data, Massive, Alpha Vantage), all run by the team. The testnet deployment runs with a quorum of 2 instead of the spec's 3 (`GapOracle.setQuorum`, default 3), so one failing data source does not block a market. A 20 minute dispute window still applies.
- **Gap Guard** (vault-underwritten protection) is implemented in `Gapline` and tested, but switched off on the demo deployment. The site's "Protect tonight" card is separate: it buys the downside price zones through the normal batch buy, filled by the market, no vault underwriting.
- **Vaults.** The LMSR-era vaults are funded with test USDC by the team and LP deposits are closed; the peer-to-peer venue does not use them.
- **Peer-to-peer venue.** The app trades on `GapBook`: people post offers at prices they choose and other people take them. There is no pooled counterparty and prices are set by the offers (dynamic pricing). A team-run market-maker wallet (`backend/src/book.ts`, key in SSM) posts two-sided quotes around a volatility model so every market always has a counterparty, and the five team trader wallets post and take offers too (`backend/scripts/seed-book.ts`). Everything is an onchain order or fill. The older LMSR/vault contracts (`Gapline`) are still deployed and reachable at `/lmsr/:id`.
- **Shadow Price** on the oracle page still reads the LMSR contract; the market pages compute the crowd's expected open and 80% range from the book's own prices.
- **What was built during the Quest Period:** the whole project, from the contracts to the app and keeper, plus overnight markets, batch range bets, the Shadow Price oracle, and GapBook.

## Run it
```
cd contracts && forge test
cd backend && npm ci && npm run build
cd frontend && npm ci && npm run build
```
Frontend env: `VITE_API_URL`, `VITE_CHAIN_ID=84532`. Backend env is read from SSM in production (`/gapline/*`).
