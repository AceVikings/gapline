# Contracts

Foundry project. `forge test` runs 43 tests.

| File | Purpose |
|---|---|
| `src/GapBook.sol` | Peer-to-peer gap markets: YES/NO pairs per bucket, limit offers, batch taking, settlement, void |
| `src/GapBookV2.sol` | The same venue plus **token-backed (covered) offers**: the against side locks a tokenized stock instead of USDC and pays it in kind if the range hits. See [docs/COVERED.md](../docs/COVERED.md) |
| `src/TestStockToken.sol` | "TSLAc (test)": a labelled test stand-in for a tokenized stock (8 decimals, faucet) |
| `src/GapOracle.sol` | Bonded resolvers, median proposal, dispute window, configurable quorum |
| `src/ShadowPrice.sol` | Public expected-open and uncertainty feed (reads the LMSR venue) |
| `src/Gapline.sol`, `src/LMSR.sol` | Earlier LMSR venue with vaults and Gap Guard (kept as a fallback) |
| `src/TestUSDC.sol` | Testnet USDC with a faucet |
| `script/Deploy.s.sol` | Deploys oracle, Gapline, ShadowPrice and test USDC (`DEPLOYER_KEY`, `KEEPER`, optional `PYTH`, `QUORUM`) |

`lib/` holds the sources of solady and forge-std that the contracts import. See [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).
