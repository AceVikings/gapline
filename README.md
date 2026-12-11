# Gapline

**A market on where a stock opens.** Stocks close every evening and every weekend, but news does not. Gapline lets people trade the opening gap, priced by the people trading it. Track: **Programmable Stock Markets** (Base Stocks Maxxing).

- **Live app:** https://gapline-61vg.onrender.com (Base Sepolia, test funds only)
- **Demo video:** posted on X, tagging @buildonbase (link in the submission form)
- **API:** https://d3e0rssck84ym0.cloudfront.net/api/book/markets
- **Builder Code:** `bc_cwqeh8as` (Base Dashboard). The app appends it to every transaction it sends as an [ERC-8021](https://eips.ethereum.org/EIPS/eip-8021) data suffix (`frontend/src/lib/builder.ts`); the end-to-end test checks it on-chain.

## Screens
| Order book with depth | Range bet with its return |
|---|---|
| ![Order book](docs/screens/order-book.jpg) | ![Range bet](docs/screens/range-bet.jpg) |

| Make an offer and Protect tonight | Positions |
|---|---|
| ![Offer and protect](docs/screens/offer-and-protect.jpg) | ![Positions](docs/screens/positions.jpg) |

## The idea
Every weeknight, weekend and holiday, a stock cannot trade but its price keeps being decided. Gapline opens one market per stock for each closed stretch. The question is simple: **where will it open?** The answer space is 21 price ranges, fine near the last close and wide in the tails. You pick the range you believe in (or a run of adjacent ranges), see what it pays, and bet. When the market opens, the official opening price picks the winning range and winners claim $1 per share.

## What is new
1. **Peer-to-peer gap markets with no vault.** Every price range is a pair of shares backed by exactly $1 of USDC: one pays if the open lands there, the other pays if it does not. People post offers at prices they choose and other people take them. The book is always solvent and there is no pooled counterparty to underwrite.
2. **Returns come from the order book.** A share pays $1, so a bet's return is $1 divided by the price paid. A range bet fills the cheapest offers across the ranges you pick in one transaction, and the app shows the return before you sign.
3. **A price with its uncertainty, for closed hours.** From the book's own prices the app derives the crowd's expected open and an 80% range, a public "Shadow Price" that other contracts can read (`ShadowPrice` on the older venue; the market pages compute it from the book).
4. **A real settlement path.** Bonded resolvers report official opening and closing prices, a median is proposed, there is a 20 minute dispute window, then the market settles or, if the data never arrives, is voided and refunded.
5. **Protection without an underwriter.** "Protect tonight" buys every price range below a level you choose from other people's offers, so it pays like a put and is filled by the market.

## Try it in two minutes
1. Open the app, connect a wallet on Base Sepolia (RainbowKit; the "Get started" list walks you through it).
2. Claim test ETH (any Base Sepolia faucet) and **10,000 test USDC** (one click in the app), and accept the terms.
3. Open a market (for example AAPL), drag the two handles on the chart around a price range, and **Bet**. The app shows what you pay and what you win.
4. Try **Make an offer** (name your own price), the **order book** (click a row for depth), **Protect tonight**, and **Sell everything**.
5. After the 14:30 UTC open the oracle settles the market and the Claim button appears. The Oracle page shows each resolver's report and the dispute window.

## Contracts (Base Sepolia, chain 84532)
| Contract | Address |
|---|---|
| GapBook (peer-to-peer venue, with token-backed offers) | [`0x62bE284E5a6BDf08570C6f7A81C1Fea888598f6d`](https://sepolia.basescan.org/address/0x62bE284E5a6BDf08570C6f7A81C1Fea888598f6d) |
| TSLAc (test token for token-backed offers) | [`0x5037b0BD5d4F92Ce568aAeb60810604E06EBeBD8`](https://sepolia.basescan.org/address/0x5037b0BD5d4F92Ce568aAeb60810604E06EBeBD8) |
| GapOracle | [`0xf08d7896509D53f686158F906CAF92567Eec35b0`](https://sepolia.basescan.org/address/0xf08d7896509D53f686158F906CAF92567Eec35b0) |
| Gapline (LMSR venue, fallback) | [`0x3f54f05eE8e0700D71B2f903f35B1e5f9d5E8497`](https://sepolia.basescan.org/address/0x3f54f05eE8e0700D71B2f903f35B1e5f9d5E8497) |
| ShadowPrice | [`0xF8c5fa8fE27baD5De600Cdf1BecAfE1335EA6Ee4`](https://sepolia.basescan.org/address/0xF8c5fa8fE27baD5De600Cdf1BecAfE1335EA6Ee4) |
| Test USDC | [`0x17437d5520211f089F8a0eb5EfB175e9049Ae997`](https://sepolia.basescan.org/address/0x17437d5520211f089F8a0eb5EfB175e9049Ae997) |

Source in [`contracts/src`](contracts/src), ABIs in [`shared/abi`](shared/abi), addresses in [`shared/deployment.84532.json`](shared/deployment.84532.json).

## How it fits together
```
 resolvers (Twelve Data, Massive, Alpha Vantage) ──report──▶ GapOracle ──final open──▶ GapBook.settle
 keeper ──creates markets from final closes, settles──▶ GapBook ◀──post / take offers── people, market-maker wallet
 indexer ──events──▶ Postgres ──▶ API ──▶ React app (reads prices from the book, sends transactions straight to the contracts)
```
- `contracts/` Foundry. `GapBookV2` (the peer-to-peer venue; contract name, shown as GapBook above), `GapOracle`, `ShadowPrice`, `Gapline` (LMSR venue kept as a fallback at `/lmsr/:id`), 34 tests.
- `backend/` Node/TypeScript. Keeper, resolvers, indexer, the team market-maker, REST API.
- `frontend/` Vite, React, Tailwind, wagmi + RainbowKit.
- `e2e/` Browser test of the full flow on the live app.
- `docs/` [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md).

## Token-backed offers (hold the stock, sell the upside)
Whoever bets *against* a price range can lock **tokenized stock instead of USDC**. Buyers still pay USDC; a winning share redeems a USDC part plus a token part worth exactly $1 at the open. On a market page, **"What should I do with my TSLAc tonight?"** builds **Protect** (cover below a floor), **Earn** (sell ranges above a cap, backed by your tokens) or **Collar** (both) from your holding. Maths, edge cases and tests: [docs/COVERED.md](docs/COVERED.md). **Disclosure:** Coinbase's tokens live on Base mainnet and our contracts on Base Sepolia, so offers use a clearly labelled **test token, "TSLAc (test)"**, with a faucet in the app. Real tokens could be wired in by address later after checking their transfer rules.

## Tokenized stocks
Each market page reads the Coinbase tokenized version of its stock from **Base mainnet** where one exists: the token record (contract, supply, share multiplier) from Coinbase's public Tokenized Stocks API, the live **Chainlink NAV feed** price (which updates in pre-market, so it shows how the stock is trading while the market is closed, next to the crowd's expected open), and the connected wallet's balance. A holder can press **Cover my TSLAc for tonight** to size Protect tonight to their holding. Today only TSLAc exists among our five stocks (AAPL, MSFT, NVDA and AMZN have no tokenized version in the API yet). The market itself trades test USDC on Base Sepolia and settles on the stock's official open; Gapline does not hold or trade the tokens. See `backend/src/tokenized.ts` and `frontend/src/components/TokenizedCard.tsx`.

## How returns work
A share pays $1 if its range wins, so if you fill offers at 40¢ a win returns 2.5x; at 10¢, 10x. The return is fixed when your bet fills. Selling early fills other people's buy offers at their price. Makers set their own price, so their return is the other side of the same trade.

## Honest status (please read)
- **Testnet only.** Test USDC has no value. Not available to US persons (the app blocks US and sanctioned regions at the edge and asks users to attest).
- **Seeded activity.** The offers, volume and trades you see on the demo markets come from a **team-run market-maker wallet** and **five team trader wallets** (`backend/src/book.ts`, `backend/scripts/seed-book.ts`). They are real onchain orders and fills, but they are ours. The market maker quotes around a volatility model so there is always a counterparty; anyone else can trade against it or against each other.
- **Oracle is team-run on testnet.** The three resolvers are ours, and the deployment runs with a quorum of 2 (the contract default and the spec are 3; `GapOracle.setQuorum`). A 20 minute dispute window still applies.
- **Gap Guard** (vault-underwritten protection, implemented in `Gapline` and tested) is switched off. The older LMSR/vault contracts are deployed but the app's default venue is `GapBook`.
- **Shadow Price on the Oracle page** still reads the LMSR contract; market pages compute the expected open and range from the book.
- **Known limits:** thin tail ranges can leave small leftovers when selling everything; there is no on-chain sorted book (the app computes the best fills and the contract checks them); settlement needs the official open price from at least two resolvers.
- **Built during the Quest Period:** everything here, from the contracts and oracle to the keeper, the app and the tests, including overnight and weekend markets, batch range bets, and the peer-to-peer venue.

## Run it
```
cd contracts && forge test                       # 34 tests
cd backend  && npm ci && npm run typecheck       # needs DATABASE_URL, KEEPER_KEY, MAKER_KEY, RESOLVER_KEYS, data-source keys to run
cd frontend && npm ci && npm run build           # VITE_API_URL, VITE_CHAIN_ID=84532
cd e2e && npm i && npm test                      # browser test on the live app
```
Backend configuration is read from environment variables (SSM parameters in production); see `backend/src/config.ts`. No secrets are committed.

## License
MIT
