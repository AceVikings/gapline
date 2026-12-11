# Contracts

Foundry project. `forge test` runs 23 tests.

| File | Purpose |
|---|---|
| `src/GapBook.sol` | Peer-to-peer gap markets: YES/NO pairs per bucket, limit offers, batch taking, settlement, void |
| `src/GapOracle.sol` | Bonded resolvers, median proposal, dispute window, configurable quorum |
| `src/ShadowPrice.sol` | Public expected-open and uncertainty feed (reads the LMSR venue) |
| `src/Gapline.sol`, `src/LMSR.sol` | Earlier LMSR venue with vaults and Gap Guard (kept as a fallback) |
| `src/TestUSDC.sol` | Testnet USDC with a faucet |
| `script/Deploy.s.sol` | Deploys oracle, Gapline, ShadowPrice and test USDC (`DEPLOYER_KEY`, `KEEPER`, optional `PYTH`, `QUORUM`) |

`lib/` holds the sources of solady and forge-std that the contracts import. See [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).
