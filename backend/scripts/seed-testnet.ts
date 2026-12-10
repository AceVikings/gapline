// Seeds live gap markets with real onchain activity from team-operated testnet wallets, so the book, tape, volume
// and vault figures reflect actual transactions on the deployed contracts. Re-runnable; every action is a normal
// contract call (faucet, approve, attest, buy, sell, depositLP), so nothing here is simulated.
// env: DEPLOYER_KEY, SEED_KEYS (comma list), RPC_URL, CHAIN_ID, API_URL, [MARKET_ID], [ROUNDS]
import { pub, walletFor, gl, erc, dep, termsHash } from '../src/chain.js'

const API = (process.env.API_URL ?? 'http://localhost:8787').replace(/\/$/, '')
const get = (p: string) => fetch(API + p).then((r) => { if (!r.ok) throw new Error(`${p} ${r.status}`); return r.json() as Promise<any> })
const owner = walletFor(process.env.DEPLOYER_KEY as `0x${string}`)
const traders = (process.env.SEED_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((k) => walletFor(k as `0x${string}`))
if (traders.length < 2) throw new Error('SEED_KEYS needs at least 2 keys')
const send = async (w: ReturnType<typeof walletFor>, req: any) => {
  const h = await w.client.writeContract(req)
  const rc = await pub.waitForTransactionReceipt({ hash: h })
  if (rc.status !== 'success') throw new Error('reverted ' + h)
  return h
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const USDC = 1_000_000n

// 1. fund and onboard each trader wallet (idempotent)
for (const t of traders) {
  const a = t.account.address
  if ((await pub.getBalance({ address: a })) < 10n ** 15n) await owner.client.sendTransaction({ to: a, value: 3n * 10n ** 15n }).then((h) => pub.waitForTransactionReceipt({ hash: h }))
  const bal = (await pub.readContract({ ...erc, functionName: 'balanceOf', args: [a] })) as bigint
  if (bal < 3_000n * USDC) await send(owner, { ...erc, functionName: 'mint', args: [a, 10_000n * USDC] })
  const allow = (await pub.readContract({ ...erc, functionName: 'allowance', args: [a, dep.gapline] })) as bigint
  if (allow < 1_000_000n * USDC) await send(t, { ...erc, functionName: 'approve', args: [dep.gapline, 2n ** 255n] })
  const att = (await pub.readContract({ ...gl, functionName: 'attestedAt', args: [a] })) as bigint
  if (att === 0n) await send(t, { ...gl, functionName: 'attest', args: [termsHash] })
  console.log('ready', a)
}

// 2. each trader holds a view on the gap and trades towards it
const views = [-0.012, -0.004, 0.0, 0.004, 0.011, -0.002, 0.007]
const list: any[] = await get('/api/markets?status=trading')
const only = process.env.MARKET_ID ? Number(process.env.MARKET_ID) : null
const rounds = Number(process.env.ROUNDS ?? 2)
for (const sm of list) {
  if (only !== null && sm.id !== only) continue
  const m = await get(`/api/markets/${sm.id}`)
  const now = Math.floor(Date.now() / 1000)
  if (now > m.freezeAt - 120) { console.log('skip', m.ticker, sm.id, 'too close to the freeze'); continue }
  const bucketFor = (g: number) => m.buckets.find((b: any) => (b.loGap == null || g * 1e6 >= b.loGap) && (b.hiGap == null || g * 1e6 < b.hiGap))?.index ?? 10
  console.log('market', sm.id, m.ticker)
  for (let r = 0; r < rounds; r++) {
    for (const [i, t] of traders.entries()) {
      const view = views[i % views.length] + rnd(-0.0015, 0.0015)
      const target = bucketFor(view)
      const picks = [target, Math.max(0, target - 1), Math.min(20, target + 1)]
      for (const o of picks) {
        const shares = BigInt(Math.round(rnd(60, o === target ? 420 : 160))) * USDC
        try { await send(t, { ...gl, functionName: 'buy', args: [BigInt(sm.id), o, shares, 2n ** 255n] }); console.log(' buy', i, 'bucket', o, Number(shares / USDC)) }
        catch (e) { console.log(' buy failed', (e as Error).message.slice(0, 90)) }
      }
      // a protective tail position from some traders
      if (i % 3 === 0) {
        const o = rnd(0, 1) > 0.5 ? 1 : 19
        try { await send(t, { ...gl, functionName: 'buy', args: [BigInt(sm.id), o, BigInt(Math.round(rnd(30, 90))) * USDC, 2n ** 255n] }); console.log(' tail buy', i, 'bucket', o) } catch {}
      }
      // two-sided flow: sell part of an earlier holding
      const held = (await pub.readContract({ ...gl, functionName: 'balanceOf', args: [t.account.address, (BigInt(sm.id) << 8n) | BigInt(target)] })) as bigint
      if (r > 0 && held > 100n * USDC) {
        try { await send(t, { ...gl, functionName: 'sell', args: [BigInt(sm.id), target, held / 3n, 0n] }); console.log(' sell', i, 'bucket', target) } catch (e) { console.log(' sell failed', (e as Error).message.slice(0, 90)) }
      }
    }
  }
}

// 3. a capital provider in the Utility vault (owner deposits are always allowed)
try {
  const bal = (await pub.readContract({ ...erc, functionName: 'balanceOf', args: [owner.account.address] })) as bigint
  if (bal < 50_000n * USDC) await send(owner, { ...erc, functionName: 'mint', args: [owner.account.address, 100_000n * USDC] })
  const allow = (await pub.readContract({ ...erc, functionName: 'allowance', args: [owner.account.address, dep.gapline] })) as bigint
  if (allow < 50_000n * USDC) await send(owner, { ...erc, functionName: 'approve', args: [dep.gapline, 2n ** 255n] })
  await send(owner, { ...gl, functionName: 'depositLP', args: [0, 25_000n * USDC] })
  console.log('LP deposit 25,000 to the Utility vault')
} catch (e) { console.log('LP deposit skipped', (e as Error).message.slice(0, 90)) }
console.log('done')
