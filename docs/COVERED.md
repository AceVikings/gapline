# Token-backed offers (covered offers)

A holder of a tokenized stock can back the "it will **not** open here" side of an offer with the token instead of USDC. Same market, same order book; one new way to post the against side. Contract: `GapBookV2` (deployed beside the first `GapBook`, which is untouched).

> **Test token.** Coinbase's tokenized stocks (TSLAc and others) live on Base mainnet; our contracts run on Base Sepolia. The v2 book therefore uses a clearly labelled **test token, "TSLAc (test)"**, 8 decimals like the real ones, with a public faucet in the app. Real tokens could be wired in by address later, after checking their transfer rules (issuer pauses and restrictions, share-multiplier changes on splits). The mainnet reads on each market page (token record, Chainlink NAV, your balance) are real.

## Who pays what
| Side | Pays |
|---|---|
| **For** (buys YES on a range) | Always USDC: price `p` per $1 of payout. Held in the pot until settlement. |
| **Against** (sells YES on a range) | The rest, `1 − p` per $1: in USDC (as before) **or in tokens**, locked when the offer is posted and paid only if the range hits. |

Buying is never paid in tokens (that would be paying in an asset that moves with the stock being bet on). Fees stay in USDC. The two open-ended tail ranges (0 and 20) take USDC only: below −30% there is no finite worst price to size a lock.

## How many tokens are locked
Notation: `C` last close, `μ` shares per token, `d` token decimals, `f` shares offered (= $ payout), `p` price, `L = (1−p)·f` the against leg, `P_low` the lowest price that lands in the range, `ε = 0.5%`.

```
Q ≥ (1+ε) · L / (μ · P_low)          tokens to lock (integer maths in GapBookV2.lockFor)
```
The against side only loses if the open lands in the range, so `O ≥ P_low` whenever it owes anything. The lock is sized at that worst price.

## Settlement
Hit (the range wins at open price `O`): the maker owes `owed = ⌈L / (μ·O)⌉` tokens, gets `Q − owed` back, and no USDC. Buyers receive their USDC part plus the tokens. Miss: the maker gets the buyer's `p·f` USDC from the pot and **all** tokens back.

Because YES shares are fungible, each range keeps three totals: `Su` (shares minted in USDC pairs), `St` (shares from covered fills), `Ut` (USDC paid by buyers of covered shares). On a hit one YES share redeems `(Su+Ut)/S` USDC plus `(St−Ut)/(S·μ·O)` tokens, which is worth exactly $1 at `O`.

| Property | Why it holds |
|---|---|
| A YES share is worth exactly $1 at the open | `(Su+Ut)/S + (St−Ut)/S = 1` |
| Never short of tokens | `owed = L/(μO) ≤ L/(μ·P_low) ≤ Q` whenever the range wins |
| Never short of USDC | the pot is `Su+Ut`; a hit pays it all to YES holders, a miss pays all of it to NO holders and covered makers |
| One price decides everything | the oracle open `O` picks the winning range and converts the debt |

Rounding: owed is rounded up (capped at the lock), YES redemptions round down; the contract keeps at most a few token units of dust. Each covered fill must lock at least 1,000 raw token units (`MIN_LOCK`) so the 0.5% margin always exceeds rounding.

## Edge cases
- **Partial fill:** tokens are locked per share offered; a fill uses its share of the lock, the rest returns on `cancel`.
- **Cancel:** returns the unfilled part of the lock at once; the filled part stays until settlement.
- **Void:** covered fills unwind at cost (buyers get their USDC back, makers every token). USDC pairs keep the last-traded-price rule.
- **Multiplier change before the open:** the market records `μ` at creation; if the token's multiplier changes (a corporate action) the keeper calls `voidCorporateAction`.
- **No early exit in v1 for covered makers:** they hold an obligation, not a NO token, so they cannot `merge`; they wait for settlement.
- **Not built:** a taker paying tokens when shorting into a bid (`shortCovered`).

## The holder's staircase (Protect, Earn, Collar)
For `N` tokens, `μ`, last close `C` and `L_i` the lowest price in range `i`:
- **Protect:** buy YES on each range below a floor, sized `N·μ·(C − L_i)`, so a fall inside the range never costs more than the cover pays at that range's worst price. Paid in USDC.
- **Earn:** sell YES on each range above a cap, token-backed, sized `N·μ·(L_j − C)`, so you never owe more than the stock just gained. One transaction (`postCoveredBatch`).
- **Collar:** both. If every step fills, overnight P&L is never worse than minus the net premium; the cost of the upside you give up is the cap.

## Test coverage
`contracts/test/GapBookV2.t.sol`: the worked formula, a hit paying USDC plus tokens, a miss paying premium and tokens back, a mixed pool of USDC and token fills (value conservation, no USDC or tokens left behind), void, partial fill then cancel, guards (tails, short lock, market without a token), batch posting, and a fuzz test over price, size, buy size and open price that checks tokens and USDC are conserved. 43 contract tests in total.
