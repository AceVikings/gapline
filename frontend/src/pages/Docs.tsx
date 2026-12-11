import { PageHead } from '../components/ui'
import { TermsBlock } from '../components/Terms'

const SECTIONS: [string, string, React.ReactNode][] = [
  ['market', 'Market design', (
    <>
      <p>For every listed stock and every weeknight, weekend, holiday or flagged-event close, Gapline runs one Gap Market on the opening gap: open price divided by last close, minus one. The gap falls into one of 21 buckets, fine near zero and wide in the tails, out to ±20%. Bucket edges are scaled by the stock's volatility class so each bucket carries real probability.</p>
      <p>Positions are ERC-1155 tokens paying 1 USDC per share if their bucket wins. Prices are set by people. Each price range is a pair: one side pays $1 if the open lands there, the other pays $1 if it does not, and every pair is backed by exactly $1 of USDC. Anyone can post an offer at a price they choose, and anyone can take an offer. There is no pooled counterparty. A price is the crowd's probability. Takers pay 0.5% on what they trade; people who post offers pay nothing.</p>
      <h3>Who is on the other side</h3>
      <p>Other people. On this testnet deployment a team-run market-maker wallet posts two-sided quotes around a volatility model so there is always someone to trade with, and team wallets also trade with each other to seed the book. Offers are real onchain orders and every fill is a real transaction.</p>
      <h3>Tail Ladder</h3>
      <p>The two tail buckets are bundles. They split 1:1 into three fully collateralised leaves (−30…−20, −50…−30, ≤ −50 on the downside, mirrored upside) and merge back. The ladder opens by rule on earnings names, or whenever a tail price reaches 1%, so the 1-in-100 loss is never censored at −20%.</p>
      <h3>Settlement</h3>
      <p>The market freezes 60 seconds before the open. The oracle's final opening price selects the winning bucket (and leaf). A print exactly on an edge belongs to the less severe bucket. If the open cannot be established, the market is voided and everyone is refunded at cost, including fees.</p>
    </>
  )],
  ['tokenized', 'Tokenized stocks', (
    <>
      <p>Where Coinbase has issued a tokenized version of a stock on Base, its market page shows the token, its Chainlink NAV price feed and your balance, all read from Base mainnet. The NAV feed updates in pre-market, so it is a live read on the stock while it is closed, shown next to the crowd's expected open. If you hold the token, Cover my holding sizes Protect tonight to it.</p>
      <p>Gapline does not hold or trade the tokens. Today only TSLAc exists among the stocks with live markets; the page says so for the others.</p>
    </>
  )],
  ['covered', 'Backing an offer with tokenized stock', (
    <>
      <p>Whoever bets <b>against</b> a price range can put up tokenized stock instead of USDC. The person betting <b>for</b> the range always pays USDC. The against side locks enough tokens to cover its part (one dollar minus the price) at the <b>lowest price inside the range</b>, plus 0.5%, and only pays that part, in tokens at the official open price, if the range hits. If it misses, the maker keeps the buyer's USDC and gets every token back.</p>
      <ul>
        <li><b>A winning share is always worth exactly $1 at the open</b>, paid as a USDC part plus a token part. The contract holds enough of both in every outcome.</li>
        <li><b>Protect, Earn and Collar</b> on a market page turn your holding into orders. Protect buys cover on every range below a floor, sized to what your tokens would lose at each range's worst price. Earn sells the ranges above a cap, backed by your tokens, sized to what they would gain. Collar does both, so your overnight result is never worse than the net premium.</li>
        <li><b>Edge cases.</b> Partial fills lock tokens in proportion; cancelling returns the unused part; a void market unwinds at cost; the two open-ended tail ranges take USDC only; a change in the token's share multiplier voids the market.</li>
        <li><b>The token is a test token.</b> Coinbase's tokenized stocks live on Base mainnet and these contracts run on Base Sepolia, so the offers use "TSLAc (test)" with a free faucet in the app. The balance, price feed and token record shown on market pages are the real mainnet ones. Real tokens could be connected later by address after checking their transfer rules (issuers can pause or restrict them).</li>
      </ul>
    </>
  )],
  ['returns', 'How returns work', (
    <>
      <p>Every share pays $1 if its price range wins and nothing otherwise, so your return is set by the price you paid. Pay 40¢ per share and a win returns $1 (a 2.5x payout, +150%); pay 10¢ and it returns 10x. The price is whatever the offers you fill ask, so the same $10 can return more or less depending on the order book at that moment.</p>
      <ul>
        <li><b>A range bet</b> buys the same number of shares in each price range you select, filling the cheapest offers first. The cost is the sum of those fills plus the 0.5% fee; the payout is the number of shares, whichever range in your selection the open lands in.</li>
        <li><b>Your return is fixed when your bet fills.</b> Later price moves change what you could sell for, not what a winning share pays.</li>
        <li><b>Selling early</b> fills other people's buy offers. You get their price, less the fee.</li>
        <li><b>Making an offer</b> sets your own price. If it fills, you are matched with the person on the other side at exactly your price; the person betting against a range wins your stake when it misses.</li>
      </ul>
    </>
  )],
  ['guard', 'Gap Guard math', (
    <>
      <p>Protect tonight, as shown on the market page, buys every price zone below a level you choose from other people's offers; it pays the chosen amount if the open lands at or below that level. The vault-underwritten Gap Guard described next is implemented in the contracts but switched off on this deployment.</p>
      <p>Gap Guard: you choose a protected notional N and a threshold T (−2% to −15%, scaled by volatility class). For every bucket below T, Gap Guard buys <code>N × (T − low_i)</code> shares, where <code>low_i</code> is the bucket's lower edge. Payouts therefore only ever over-pay inside a bucket, never under-pay.</p>
      <ul>
        <li><b>Premium</b> = Σ price × shares, at executable LMSR prices, plus the fee. The quote is an eth_call of <code>quoteGuard</code>, so what you see is what the contract charges.</li>
        <li><b>Worst case</b>: for any gap down to the floor, net loss ≤ N × |T| + premium. The floor is −20% by default and −50% with deep cover where the ladder is open. Beyond the floor you are uncovered; the quote says so.</li>
        <li><b>Firm quote tests</b>: market depth above the minimum, enough trade history, and a premium within range of a trailing-volatility put model. If a test fails the quote is declined, not hidden.</li>
      </ul>
    </>
  )],
  ['oracle', 'Oracle and Shadow Price', (
    <>
      <p>The Shadow Price contract reads live bucket prices every block and publishes the expected open, the 80% band, Value-at-Open at 95% and 99% (the 5th and 1st percentile of the gap), ES99 as a loss-severity lower bound, and a 0–100 confidence score based on depth, volume, traders and recency. <code>censored</code> is set only when P(gap ≤ −50%) ≥ 1%.</p>
      <p>Open and close prices come from the GapOracle: bonded resolvers and Pyth report, a quorum median is proposed, and anyone may dispute inside the window with a bond. Resolvers that report wrong prices are slashed.</p>
      <p>Consumers should require confidence ≥ 60, use the feed only to widen buffers, and fall back to a conservative default otherwise.</p>
    </>
  )],
  ['vaults', 'Vaults', (
    <>
      <p>The Utility Vault is a treasury-funded public good that runs ordinary overnight, weekend and holiday markets. The Event Vault is the LP product backing earnings markets; the protocol takes 20% of its fees. A first-loss tranche sits alongside LP capital and absorbs the first losses.</p>
      <p>Per-market loss is bounded by b·ln(21), and the sum over all open markets is capped at 25% of vault TVL, so the published worst weekend is −25%. Two APRs are shown: the economic APR (LPs bear modelled losses) and the cash APR (first-loss shields LPs for the first events). Withdrawals queue and pay after the next settlement.</p>
    </>
  )],
  ['risk', 'Risk', (
    <>
      <ul>
        <li>Oracle error or a trading halt at the open: quorum, dispute window, then void and refund.</li>
        <li>Informed flow on earnings: Event Vault opt-in, reduced depth, directional surcharge, freeze before the open.</li>
        <li>Thin markets: the confidence score tells integrators when not to trust the feed.</li>
        <li>Smart-contract risk: pausable by a guardian who cannot touch funds.</li>
        <li>Regulatory: US persons and sanctioned jurisdictions are blocked, users attest to being 18+, wallets are screened.</li>
      </ul>
    </>
  )],
]

export default function Docs() {
  return (
    <>
      <PageHead kicker="Docs" title="How Gapline works">The product in a few pages, and the exact terms you attest to.</PageHead>
      <div className="grid grid-cols-1 gap-12 px-6 pb-32 md:px-12 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Sections" className="lg:sticky lg:top-28 lg:self-start">
          <ul className="m-0 list-none p-0">
            {[...SECTIONS.map(([id, t]) => [id, t]), ['terms', 'Terms']].map(([id, t]) => (
              <li key={id as string} className="hair-t py-2"><a className="mono transition-opacity duration-[600ms] hover:opacity-60" href={`#${id}`}>{t as string}</a></li>
            ))}
          </ul>
        </nav>
        <div className="prose-gl text-lg">
          {SECTIONS.map(([id, title, body]) => (
            <section key={id} id={id} className="mb-24 scroll-mt-28">
              <h2 className="display m-0 mb-8 text-[clamp(36px,5vw,64px)]">{title}</h2>
              {body}
            </section>
          ))}
          <section id="terms" className="scroll-mt-28">
            <h2 className="display m-0 mb-8 text-[clamp(36px,5vw,64px)]">Terms</h2>
            <TermsBlock />
          </section>
        </div>
      </div>
    </>
  )
}
