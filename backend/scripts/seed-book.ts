// Seeds the peer-to-peer book with real onchain activity from team-operated testnet wallets: they post offers to each other and
// take each other's offers, so prices, depth and volume come from actual orders and fills. Re-runnable.
// env: DEPLOYER_KEY, SEED_KEYS (comma list), RPC_URL, CHAIN_ID, API_URL, [MARKET_ID], [ROUNDS]
import { pub, walletFor, bk as bk1, bk2, erc, termsHash } from '../src/chain.js'

const VENUE = process.env.VENUE === 'v2' ? 'v2' : 'v1'   // v2 = the book that also takes token-backed offers
const bk = VENUE === 'v2' ? bk2 : bk1

const API = (process.env.API_URL ?? 'http://localhost:8787').replace(/\/$/, '')
const get = async (p: string): Promise<any> => {
  for (let i = 0; ; i++) {
    try { const r = await fetch(API + p + (p.includes('?') ? '&' : '?') + 'venue=' + VENUE); if (!r.ok) throw new Error(`${p} ${r.status}`); return await r.json() } catch (e) { if (i >= 6) throw e; await new Promise((r) => setTimeout(r, 4000)) }
  }
}
const owner = walletFor(process.env.DEPLOYER_KEY as `0x${string}`)
const traders = (process.env.SEED_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((k) => walletFor(k as `0x${string}`))
if (traders.length < 2) throw new Error('SEED_KEYS needs at least 2 keys')
const send = async (w: ReturnType<typeof walletFor>, req: any) => {
  const h = await w.client.writeContract(req)
  const rc = await pub.waitForTransactionReceipt({ hash: h })
  if (rc.status !== 'success') throw new Error('reverted ' + h)
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]
const lot = (x: number) => Math.floor(x / 0.01 + 1e-9) * 0.01
const to6 = (x: number) => BigInt(Math.round(x * 1e6))
const USDC = 1_000_000n

for (const t of traders) {
  const a = t.account.address
  if ((await pub.getBalance({ address: a })) < 10n ** 15n) await owner.client.sendTransaction({ to: a, value: 3n * 10n ** 15n }).then((h) => pub.waitForTransactionReceipt({ hash: h }))
  const bal = (await pub.readContract({ ...erc, functionName: 'balanceOf', args: [a] })) as bigint
  if (bal < 3_000n * USDC) await send(owner, { ...erc, functionName: 'mint', args: [a, 10_000n * USDC] })
  if ((await pub.readContract({ ...erc, functionName: 'allowance', args: [a, bk.address] })) as bigint < 1_000_000n * USDC) await send(t, { ...erc, functionName: 'approve', args: [bk.address, 2n ** 255n] })
  if ((await pub.readContract({ ...bk, functionName: 'attestedAt', args: [a] })) as bigint === 0n) await send(t, { ...bk, functionName: 'attest', args: [termsHash] })
  console.log('ready', a)
}

const views = [-0.012, -0.004, 0.0, 0.004, 0.011, -0.002, 0.007]
const rounds = Number(process.env.ROUNDS ?? 3)
const only = process.env.MARKET_ID ? Number(process.env.MARKET_ID) : null
for (const sm of (await get('/api/book/markets')) as any[]) {
  if (only !== null && sm.id !== only) continue
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < traders.length; i++) {
      const t = traders[i]
      const m = await get(`/api/book/markets/${sm.id}`)
      if (m.state !== 'trading') break
      const view = views[(i + r) % views.length]
      const near = m.buckets.filter((b: any) => b.index >= 7 && b.index <= 13)
      const center = near.reduce((best: any, b: any) => Math.abs((b.loGap + b.hiGap) / 2e6 - view) < Math.abs((best.loGap + best.hiGap) / 2e6 - view) ? b : best, near[0])
      const roll = Math.random()
      try {
        if (roll < 0.55) {
          // take: back a small range around my view by filling the cheapest asks others posted
          const outs = [center.index, ...(Math.random() < 0.6 ? [center.index + (view >= 0 ? 1 : -1)] : [])]
          const fills: { id: string; shares: number }[] = []
          let want = lot(rnd(30, 160)), ok = true
          for (const o of outs) {
            const asks = m.orders.filter((x: any) => !x.isBid && !x.covered && x.outcome === o).sort((a: any, b: any) => a.price - b.price)
            let need = want
            for (const a of asks) { if (need < 0.01) break; const take = lot(Math.min(need, a.shares)); if (take > 0) { fills.push({ id: a.id, shares: take }); need -= take } }
            if (need > 0.01) ok = false
          }
          if (!ok || !fills.length) continue
          const cost = fills.reduce((a, f) => a + f.shares * (m.orders.find((x: any) => x.id === f.id).price), 0) * 1.006 + 0.05
          await send(t, { ...bk, functionName: 'buy', args: [BigInt(sm.id), fills.map((f) => BigInt(f.id)), fills.map((f) => to6(f.shares)), to6(cost * 1.02), 0n] })
          console.log(' take', sm.id, i, outs.join(','), 'x', want.toFixed(0))
        } else if (roll < 0.75) {
          // make: back my view slightly inside the best price so the book tightens
          const b = center; const raw = (b.bestBid ?? b.price * 0.9) + rnd(0.002, 0.012); const px = Math.max(0.01, Math.min(0.95, b.bestAsk !== null ? Math.min(raw, b.bestAsk - 0.002) : raw))
          await send(t, { ...bk, functionName: 'post', args: [BigInt(sm.id), b.index, true, Math.round(px * 10000), to6(lot(rnd(80, 320)))] })
          console.log(' bid', sm.id, i, b.index, (px * 100).toFixed(1) + 'c')
        } else {
          // make: bet against a bucket that looks too popular
          const popular = near.slice().sort((a: any, b: any) => b.price - a.price)[Math.floor(Math.random() * 2)]
          const rawA = (popular.bestAsk ?? popular.price * 1.1) - rnd(0.002, 0.01); const px = Math.max(0.02, Math.min(0.97, popular.bestBid !== null ? Math.max(rawA, popular.bestBid + 0.002) : rawA))
          await send(t, { ...bk, functionName: 'post', args: [BigInt(sm.id), popular.index, false, Math.round(px * 10000), to6(lot(rnd(60, 260)))] })
          console.log(' ask', sm.id, i, popular.index, (px * 100).toFixed(1) + 'c')
        }
      } catch (e) { console.log(' skip', (e as Error).message.slice(0, 90)) }
    }
  }
}
console.log('done'); process.exit(0)
