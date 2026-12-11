# Architecture

## Market lifecycle
1. **Close.** Resolvers report the official closing price of a stock at the close boundary (4pm ET on weekdays, Friday for the weekend). `GapOracle` takes the median of valid reports (quorum 2 on this deployment), a proposal opens a 20 minute dispute window, then the round is final.
2. **Market creation.** The keeper (`backend/src/book.ts`) calls `GapBook.createMarket(stock, kind, closeTime, openTime, scalePpm)` once the close round is final. `kind` is overnight, weekend, holiday, earnings or macro. The market is open for trading until 60 seconds before the open.
3. **Trading.** 21 outcome buckets of the gap (open / last close - 1), edges scaled by the stock's volatility class. Bucket `i` has two ERC-1155 tokens: `YES_i = (marketId << 8) | i` and `NO_i = (marketId << 8) | (32 + i)`.
4. **Open and settlement.** Resolvers report the official open. When the oracle round is final, anyone (the keeper) calls `settle`. The winning bucket is the one containing the open's gap; a gap exactly on an edge belongs to the less severe bucket; the two tail buckets take everything beyond the outermost edge. If no final open arrives within a day the market is voided.
5. **Claim.** After settlement, `claim` pays $1 per winning `YES_i` plus $1 per `NO_j` for every `j` other than the winner. After a void, each `YES_i` pays its last traded price and each `NO_i` the rest (a full pair always equals $1, so refunds are solvent).

## GapBook (the venue)
- **Collateral.** A `YES_i` and `NO_i` pair is minted only when $1 of USDC is locked, and a pair always pays exactly $1 in total (YES wins or NO wins). The contract can therefore always pay every claim. Test `testSolvencyEveryOutcome` and `testVoidPaysLastPriceAndStaysSolvent` check this.
- **Orders.** `post(market, outcome, isBid, price, size)`. A *bid* buys YES at `price` and escrows `price x size`. An *ask* sells YES (equivalently, buys NO) and escrows `(1 - price) x size`. Prices are in 1/10000 of $1, size in 0.01 share lots, so all arithmetic is exact. `cancel` refunds the remaining escrow.
- **Taking.** `buy` fills asks (you receive YES, the maker receives NO), `sell` fills bids (you give YES), `short` fills bids by paying the rest of the $1 (you receive NO). Each takes a list of order ids and sizes, so a **range bet across many buckets is one transaction**, with a total-cost bound and a minimum fill per bucket. `merge` burns a YES and NO pair for $1.
- **Fees.** 0.5% of notional, paid by takers only. Makers pay nothing.
- **Compliance gate.** `attest(termsHash)` is required to trade; a keeper-managed block list exists. The API screens by country and the sanctions oracle.
- **No on-chain sorted book.** The app and API sort offers and pass ids; the contract validates price, market and ownership. A stale id simply fills less, and `minEach` reverts if a range gets less than promised.

## GapBookV2 and token-backed offers
`GapBookV2` is `GapBook` plus covered offers: a maker backs the against side with a tokenized stock, the buyer still pays USDC, and a winning share redeems a USDC part plus a token part worth exactly $1 at the open. Both books run side by side (separate tables per book, one keeper and one market-maker loop for both). Maths, edge cases and tests: [COVERED.md](COVERED.md).

## GapOracle
Bonded resolvers (`postBond`, `addResolver`) each report a price per `(stock, timestamp, close|open)` round. The median of valid reports is proposed once the quorum is reached (`quorum()`, owner-settable between 2 and 7, default 3), challengeable inside a window with a bond, then finalised. Optional Pyth reports are supported where a feed exists.

## Backend
- **Keeper** (`keeper.ts`, `book.ts`): classifies sessions from the calendar, opens and settles markets, proposes oracle rounds.
- **Resolvers** (`resolver.ts`, `sources.ts`): one wallet per data source reports official prices.
- **Market maker** (`book.ts`): a team wallet posts two-sided quotes on all 21 buckets around a volatility prior, re-centres on traded prices, merges pairs it holds, and takes crossed orders so the book never stays crossed.
- **Indexer** (`indexer.ts`): reads contract events into Postgres. Each deployment uses its own schema (`gl_<address prefix>`).
- **API** (`api.ts`, `book.ts`): REST for the app; see [API.md](API.md).

## Frontend
React + wagmi/RainbowKit. The market page reads the book from the API, builds the cheapest fills client-side (`lib/book.ts`) and sends the transaction straight to `GapBook`. Everything the user signs is a plain contract call.

## Testing
`forge test` (43 tests: lifecycle, solvency, void, batch, quorum, gates, and covered offers including a fuzz test on value conservation) and a browser test in `e2e/` that runs the full flow on the live app with a throwaway wallet.
