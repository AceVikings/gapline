import type { Abi } from 'viem'
import gapline from '@shared/abi/Gapline.json'
import oracle from '@shared/abi/GapOracle.json'
import shadow from '@shared/abi/ShadowPrice.json'
import usdc from '@shared/abi/TestUSDC.json'
import gapbook from '@shared/abi/GapBook.json'

export const gaplineAbi = gapline as unknown as Abi
export const oracleAbi = oracle as unknown as Abi
export const shadowAbi = shadow as unknown as Abi
export const usdcAbi = usdc as unknown as Abi
export const gapbookAbi = gapbook as unknown as Abi

/** ERC-1155 id = (marketId << 8) | outcome */
export const tokenId = (marketId: number | bigint, outcome: number) => (BigInt(marketId) << 8n) | BigInt(outcome)
