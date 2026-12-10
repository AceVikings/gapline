import { encodeAbiParameters, keccak256, type Hex } from 'viem'
export const roundKey = (stockId: Hex, ts: number, kind: 0 | 1): Hex =>
  keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint40' }, { type: 'uint8' }], [stockId, ts, kind]))
export const now = () => Math.floor(Date.now() / 1000)
export const log = (scope: string, ...a: unknown[]) => console.log(new Date().toISOString(), `[${scope}]`, ...a)
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const usd = (x: bigint | string | number) => Number(x) / 1e6
