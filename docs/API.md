# Gapline API (backend ↔ frontend contract)

**Peer-to-peer venue (default):**
- `GET /api/book/markets?status=trading|settled|void|all` list of markets with buckets (`price` = the crowd's normalised chance from the book).
- `GET /api/book/markets/:id` market detail: `buckets[{ index, label, loGap, hiGap, price, bestBid, bestAsk, bidShares, askShares, last }]`, open `orders[{ id, maker, outcome, isBid, price, shares }]`, recent `trades`, `volumeUsd`, `traders`, `fills`, `crowd{ expectedGap, expectedOpen, low80, high80 }`, `shadow`.
- `GET /api/book/orders?maker=0x…` open offers of one wallet (`covered`, `lockedTokens` on token-backed ones).
- `GET /api/book/covered?maker=0x…` a wallet's token-backed offers with what is locked and, once the market is over, what was paid in tokens, returned and earned.
- Markets whose offers can be backed by tokens carry `collateral{ token, symbol, muPpm, decimals, test }`.
- `GET /api/config` also returns `contracts.gapbook`.

Prices from the oracle are integer strings with 8 decimals; gaps are signed ppm of the last close; money is USDC base units (6dp) unless named `*Usd`. Trades, offers, claims and collects go **directly to the contract with viem** (`shared/abi`, `shared/deployment.<chainId>.json`); the API supplies indexed data and the region and sanctions checks.

Other endpoints: `GET /api/stocks`, `GET /api/oracle/rounds`, `GET /api/resolvers`, `GET /api/scoreboard`, `GET /api/next-market`, `GET /api/faucet-info`, `GET /api/tokenized/:ticker?holder=`, `POST /api/screen`.
