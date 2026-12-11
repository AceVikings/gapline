# Gapline API (backend ↔ frontend contract)

**Peer-to-peer venue (default):**
- `GET /api/book/markets?status=trading|settled|void|all` list of markets with buckets (`price` = the crowd's normalised chance from the book).
- `GET /api/book/markets/:id` market detail: `buckets[{ index, label, loGap, hiGap, price, bestBid, bestAsk, bidShares, askShares, last }]`, open `orders[{ id, maker, outcome, isBid, price, shares }]`, recent `trades`, `volumeUsd`, `traders`, `fills`, `crowd{ expectedGap, expectedOpen, low80, high80 }`, `shadow`.
- `GET /api/book/orders?maker=0x…` open offers of one wallet (`covered`, `lockedTokens` on token-backed ones).
- `GET /api/book/covered?maker=0x…` a wallet's token-backed offers with what is locked and, once the market is over, what was paid in tokens, returned and earned.
- Markets whose offers can be backed by tokens carry `collateral{ token, symbol, muPpm, decimals, test }`.
- `?venue=v1|v2` on any `/api/book/*` or `/api/config` call picks the book contract (v1: USDC offers, v2: adds token-backed offers). The default is what `bookVersion` in `shared/deployment.84532.json` says.
- `GET /api/config` also returns `contracts.gapbook`.

The sections below describe the earlier LMSR venue's endpoints, which are still served for the fallback pages (`/lmsr/:id`).

Base URL: `VITE_API_URL` (default `http://localhost:8787`). All responses JSON. Money = integer strings in USDC base units (6dp) unless named `*Usd` (number). Prices from oracle = integer strings with 8 decimals. Gaps are signed ppm of last close (1_000_000 = +100%). Timestamps = unix seconds.

Chain reads/writes (trade, guard, claim, deposit…) go **directly to the contracts with viem** using `shared/abi/*.json` and `shared/deployment.<chainId>.json`. The API supplies indexed/enriched data and the checks the contracts cannot do.

## GET /api/config
```
{ chainId, rpcUrl, explorer, contracts:{usdc,oracle,gapline,shadow,pyth},
  termsHash, termsVersion, deployBlock,
  geo:{ allowed:boolean, country:string|null, reason?:string },
  minGuardDepthUsd:3000, feeBps:50 }
```
`geo.allowed=false` for US / sanctioned jurisdictions (by edge country header); the app must show a blocked screen and disable all write actions.

## GET /api/stocks
`[{ ticker, name, stockId (0x keccak256(ticker)), volClass:"low"|"mid"|"high", scalePpm, pythFeedId }]`

## GET /api/markets?status=trading|settled|void|all&ticker=
Array of MarketSummary:
```
{ id, ticker, stockId, vaultId:0|1, vaultName:"Utility"|"Event", kind:"weekend"|"holiday"|"earnings"|"macro",
  surcharge:boolean, state:"trading"|"settled"|"void", closeTime, openTime, tradingOpensAt, freezeAt,
  lastClose (8dp), openPrice|null, winnerBucket|null, winnerLeaf|null,
  bUsd, lockUsd, volumeUsd, traders, lastTradeAt|null,
  shadow:{ expected, low80, high80, expectedGap, vao95, vao99, es99, confidence, censored } }
```
## GET /api/markets/:id
MarketSummary plus:
```
{ buckets:[{ index:0..20, label:"−5…−4%", loGap, hiGap, price (0..1), kind:"tail"|"bucket"|"center" }],
  leaves:[{ index:21..26, side:"down"|"up", label, loGap, hiGap, price, conditional }],
  trades:[{ txHash, user, outcome, shares, cashUsd, feeUsd, ts }] (latest 50),
  oracle:{ closeRound, openRound } ,  // see /api/oracle/round
  vaultStats:{...}, history:[{ts, expectedGap, vao99}] }
```
## GET /api/markets/:id/guard-quote?notional=<usd>&edge=<2..8>&deep=<bool>
```
{ premiumUsd, feeUsd, totalUsd, premiumPctOfNotional, thresholdGap, floorGap (-0.20|-0.50),
  rows:[{ outcome, label, payoutUsd, priceUsd, costUsd }],
  outcomeTable:[{ gap, tokenLossUsd, payoutUsd, netUsd, note }],
  worstNetUsd (= notional*|T| + premium), maxPayoutUsd,
  fallbackUsd (trailing-vol put model, indicative only), 
  tests:{ depth:{ok,value,min}, history:{ok,tradesMin}, fallback:{ok,ratio} }, firm:boolean, declineReason|null,
  confidence }
```
Quote is computed by an eth_call of `Gapline.quoteGuard` (executable LMSR prices).
## GET /api/shadow/:ticker → Shadow struct of latest market (+ history array)
## GET /api/accounts/:address
```
{ address, attested:boolean, blocked:boolean, usdcBalance,
  positions:[{ marketId, ticker, outcome, label, shares, state, claimableUsd }],
  guards:[{ policyId, marketId, ticker, notionalUsd, thresholdGap, deep, premiumUsd, state, payoutUsd|null, netUsd|null }],
  lp:[{ vaultId, shares, valueUsd, pendingWithdrawals:[{index,shares,requestedAt,done}] }] }
```
## GET /api/vaults
`[{ id, name, tvlUsd, lpUsd, firstLossUsd, lockedUsd, utilization, shareValue, aprEconomic, aprCash, worstWeekendPct:-25, expectedPct, lastSettled, queueLength }]`
## GET /api/oracle/rounds?status= / GET /api/oracle/round?ticker=&ts=&kind=close|open
`{ ticker, ts, kind, status:"open"|"proposed"|"disputed"|"final"|"void", price|null, windowEnds|null, reports:[{source:"pyth"|resolver address, label, price, txHash}], validSources, quorum:3 }`
## GET /api/resolvers
`[{ address, label, source, bondUsd, active, reports24h, slashed }]`
## GET /api/scoreboard
```
{ settledMarkets, voidRate, coverage80:{hit,total,pct,target:[0.7,0.9]},
  rps:{ crowd, benchmark, winRate (needs >=0.6), n },
  tailHonesty:{ events, tailHits, expected, binomial95:[lo,hi], status:"insufficient"|"pass"|"fail" },
  phase:"shadow"|"guard-live"|"oracle-only", 
  perMarket:[{ id, ticker, closeTime, gap, bucket, inBand80, rpsCrowd, rpsBench }] }
```
## POST /api/screen {address} → { allowed:boolean, reason? }  (wallet screening; call before `attest`)
## GET /api/faucet-info → { usdc, amount:10000, cooldownSeconds:86400 }  (faucet is on-chain `TestUSDC.faucet()`)
