// Integration test against a local anvil deployment: full lifecycle through the real contracts, indexer and API.
// Not product code: it plays the three resolver roles with keys it generates, using fixed prices.
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { parseEventLogs } from 'viem'
import { pub, walletFor, gl, orc, erc, dep } from '../src/chain.js'
import { stocks } from '../src/stocks.js'
import { buildPrior, gapSigma, toWad } from '../src/prior.js'
import { roundKey } from '../src/util.js'
import { termsHash } from '../src/chain.js'

const rpc = (m: string, p: any[]) => fetch(process.env.RPC_URL!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: p }) }).then((r) => r.json())
const dk = process.env.DEPLOYER_KEY as `0x${string}`
const owner = walletFor(dk)
const send = async (w: any, req: any) => { const h = await w.client.writeContract(req); const rc = await pub.waitForTransactionReceipt({ hash: h }); if (rc.status !== 'success') throw new Error('revert ' + h); return rc }
const A = stocks[0]
const block = await pub.getBlock()
const closeTime = Number(block.timestamp) - 3600
const openTime = closeTime + 64 * 3600

// resolvers
const rks = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()]
const bond = (await pub.readContract({ ...orc, functionName: 'resolverBond' })) as bigint
const rs = rks.map(walletFor)
for (const r of rs) {
  await owner.client.sendTransaction({ to: r.account.address, value: 10n ** 17n }).then((h) => pub.waitForTransactionReceipt({ hash: h }))
  await send(owner, { ...erc, functionName: 'mint', args: [r.account.address, bond] })
  await send(r, { ...erc, functionName: 'approve', args: [dep.oracle, bond] })
  await send(r, { ...orc, functionName: 'postBond', args: [bond] })
  await send(owner, { ...orc, functionName: 'addResolver', args: [r.account.address] })
}
const report = async (ts: number, kind: 0 | 1, px: bigint) => {
  for (const [i, r] of rs.entries()) await send(r, { ...orc, functionName: 'report', args: [A.stockId, ts, kind, px + BigInt(i) * 1_000_000n] })
  await send(owner, { ...orc, functionName: 'propose', args: [A.stockId, ts, kind] })
}
await report(closeTime, 0, 20_000_000_000n)
console.log('close print final')

const pr = buildPrior(gapSigma(A.annVol, 'weekend', 3, false), A.scalePpm)
const rc = await send(owner, { ...gl, functionName: 'createMarket', args: [{ stock: A.stockId, vaultId: 0, kind: 0, surcharge: false, closeTime, openTime, scalePpm: A.scalePpm, b6: 5_000_000_000n, prior: toWad(pr.prior), priorDown: toWad(pr.ladderDown), priorUp: toWad(pr.ladderUp) }] })
const ev: any = parseEventLogs({ abi: gl.abi, logs: rc.logs, eventName: 'MarketCreated' })[0]
const id = ev.args.id as bigint
console.log('market', id, 'b6', ev.args.b6, 'lock', ev.args.lock)
const { q } = await import('../src/db.js')
await q(`insert into markets(id,ticker,stock_id,vault_id,kind,surcharge,close_time,open_time,last_close,b6,lock6,created_ts,benchmark,prior,sigma) values($1,$2,$3,0,0,false,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict(id) do update set benchmark=excluded.benchmark, prior=excluded.prior, sigma=excluded.sigma`,
  [Number(id), A.ticker, A.stockId, closeTime, openTime, ev.args.lastClose.toString(), ev.args.b6.toString(), ev.args.lock.toString(), Number(block.timestamp), JSON.stringify(pr.benchmark), JSON.stringify(pr.prior), 0.02])

console.log('db row ok')
// traders
const users = [generatePrivateKey(), generatePrivateKey()].map(walletFor)
for (const u of users) {
  await owner.client.sendTransaction({ to: u.account.address, value: 10n ** 17n }).then((h) => pub.waitForTransactionReceipt({ hash: h }))
  await send(u, { ...erc, functionName: 'faucet' })
  await send(u, { ...erc, functionName: 'approve', args: [dep.gapline, 2n ** 255n] })
  await send(u, { ...gl, functionName: 'attest', args: [termsHash] })
}
console.log('users ready')
await send(users[0], { ...gl, functionName: 'buy', args: [id, 10, 500_000_000n, 2n ** 255n] })
await send(users[0], { ...gl, functionName: 'buy', args: [id, 21, 20_000_000n, 2n ** 255n] })
await send(users[1], { ...gl, functionName: 'buyGuard', args: [id, 5_000_000_000n, 4, true, 2n ** 255n] })
console.log('trades + guard done')
const sh = await pub.readContract({ address: dep.shadow, abi: (await import('../src/chain.js')).ABI.shadow, functionName: 'shadowPrice', args: [A.stockId] }) as any
console.log('shadow', { expected: sh.expected, vao99: sh.vao99, es99: sh.es99, conf: sh.confidence })

await rpc('evm_setNextBlockTimestamp', ['0x' + (openTime + 5).toString(16)]); await rpc('evm_mine', [])
await report(openTime, 1, 20_020_000_000n)
await rpc('evm_increaseTime', [1300]); await rpc('evm_mine', [])
await send(owner, { ...orc, functionName: 'finalize', args: [A.stockId, openTime] })
await send(owner, { ...gl, functionName: 'settle', args: [id] })
const win = await pub.readContract({ ...gl, functionName: 'marketInfo', args: [id] }) as any
console.log('settled winner', win.winner, 'leaf', win.leaf)
await send(users[0], { ...gl, functionName: 'claim', args: [id] })
console.log('claimed')
process.exit(0)
