import { createWalletClient, http, parseAbi } from 'viem'
import { baseSepolia } from 'viem/chains'
import fs from 'node:fs'
import { newWallet, API, RPC, pub } from './lib.mjs'
process.env.WALLET_FILE = new URL('./.walletA.json', import.meta.url).pathname; const A = await newWallet(false)
process.env.WALLET_FILE = new URL('./.walletB.json', import.meta.url).pathname; const B = await newWallet(false)
const cfg = await (await fetch(`${API}/api/config?venue=v2`)).json()
const book = cfg.contracts.gapbook, token = cfg.contracts.covered.token
const MID = 4n
const abi = parseAbi(['function lockFor(uint256,uint8,uint16,uint256) view returns (uint256)', 'function postCoveredBatch(uint256,uint8[],uint16[],uint256[],uint256[]) returns (uint256[])', 'function buy(uint256,uint256[],uint256[],uint256,uint256) returns (uint256)', 'function nextOrder() view returns (uint256)'])
const wa = createWalletClient({ account: A.account, chain: baseSepolia, transport: http(RPC) })
const wb = createWalletClient({ account: B.account, chain: baseSepolia, transport: http(RPC) })
const outs = [6, 7, 8, 9], price = 600, size = 200n * 1_000_000n
const locks = []; for (const o of outs) locks.push(await pub.readContract({ address: book, abi, functionName: 'lockFor', args: [MID, o, price, size] }))
const first = await pub.readContract({ address: book, abi, functionName: 'nextOrder' })
const h = await wa.writeContract({ address: book, abi, functionName: 'postCoveredBatch', args: [MID, outs, outs.map(() => price), outs.map(() => size), locks] })
console.log('posted', (await pub.waitForTransactionReceipt({ hash: h })).status, 'locks', locks.map((x) => Number(x) / 1e8))
const ids = outs.map((_, i) => first + BigInt(i))
const h2 = await wb.writeContract({ address: book, abi, functionName: 'buy', args: [MID, ids, outs.map(() => size), 100000n * 1_000_000n, 0n] })
console.log('taker bought', (await pub.waitForTransactionReceipt({ hash: h2 })).status)
