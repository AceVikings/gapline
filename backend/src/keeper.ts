// Keeper: opens markets by rule, drives oracle rounds to finality, settles and voids. Holds no discretion over flags or outcomes.
import { parseAbi, parseEventLogs, type Hex } from 'viem'
import { pub, walletFor, gl, orc, shd, dep } from './chain.js'
import { config } from './config.js'
import { stocks, LAUNCH, type Stock } from './stocks.js'
import { boundaries, type Boundary, ymd } from './calendar.js'
import { flags, flagFor } from './events.js'
import { buildPrior, gapSigma, toWad } from './prior.js'
import { pythUpdate } from './sources.js'
import { q } from './db.js'
import { roundKey, now, log } from './util.js'

const pythAbi = parseAbi(['function getUpdateFee(bytes[] updateData) view returns (uint256)'])
const STATUS = ['open', 'proposed', 'disputed', 'final', 'void'] as const

export function startKeeper() {
  if (!config.keeperKey) { log('keeper', 'no KEEPER_KEY; keeper disabled'); return }
  const { account, client } = walletFor(config.keeperKey)
  log('keeper', 'running as', account.address)
  const send = async (req: any) => {
    const hash = await client.writeContract(req)
    const rc = await pub.waitForTransactionReceipt({ hash })
    if (rc.status !== 'success') throw new Error(`tx reverted ${hash}`)
    return { hash, rc }
  }
  const quorum = async () => Number(await pub.readContract({ ...orc, functionName: 'quorum' }))
  const round = async (key: Hex) => {
    const [status, price, windowEnds] = (await pub.readContract({ ...orc, functionName: 'roundInfo', args: [key] })) as any
    const [, valid] = (await pub.readContract({ ...orc, functionName: 'aggregate', args: [key] })) as [bigint, bigint]
    return { status: STATUS[Number(status)], price: BigInt(price), windowEnds: Number(windowEnds), valid: Number(valid) }
  }

  async function pythReport(s: Stock, ts: number, kind: 0 | 1, key: Hex) {
    if (dep.pyth === '0x0000000000000000000000000000000000000000') return
    const done = await pub.readContract({ ...orc, functionName: 'reported', args: [key, dep.pyth] })
    if (done) return
    const data = await pythUpdate(s.pythFeedId, ts)
    if (!data) return
    const fee = (await pub.readContract({ address: dep.pyth, abi: pythAbi, functionName: 'getUpdateFee', args: [data] })) as bigint
    try {
      const { hash } = await send({ ...orc, functionName: 'reportPyth', args: [s.stockId, ts, kind, data], value: fee })
      log('keeper', `pyth ${s.ticker} ${kind ? 'open' : 'close'} reported`, hash)
    } catch (e) { log('keeper', 'pyth report failed', (e as Error).message.slice(0, 120)) }
  }

  async function ensureMarket(s: Stock, b: Boundary) {
    const t = now()
    if (t < b.closeTime + 90) return
    const existing = await q('select id from markets where ticker=$1 and close_time=$2', [s.ticker, b.closeTime])
    if (existing.length) return
    // classification by rule
    let kind = b.kind === 'weekend' ? 0 : b.kind === 'holiday' ? 1 : -1
    let vaultId = 0, surcharge = false, depthMul = 1, earnings = false
    if (b.kind === 'overnight') {
      const f = flagFor(await flags(stocks.map((x) => x.ticker)), s.ticker, b.closeDate, b.openDate)
      // unflagged weekday overnights trade as plain overnight markets (kind 4): Utility vault, no surcharge, half depth
      if (!f) { kind = 4; vaultId = 0; depthMul = 0.5 }
      else if (f.kind === 'earnings') { kind = 2; vaultId = 1; surcharge = true; earnings = true } else { kind = 3; vaultId = 0; surcharge = true; depthMul = 0.5 }
    }
    const closeKey = roundKey(s.stockId, b.closeTime, 0)
    let r: Awaited<ReturnType<typeof round>> = await round(closeKey)
    if (r.status === 'open') {
      await pythReport(s, b.closeTime, 0, closeKey)
      r = await round(closeKey)
      if (r.valid >= (await quorum())) { await send({ ...orc, functionName: 'propose', args: [s.stockId, b.closeTime, 0] }); r = await round(closeKey) }
    }
    if (r.status !== 'final') return
    if (t > b.openTime - 120) return
    const sigma = gapSigma(s.annVol, b.kind, b.calendarDays, earnings)
    const pr = buildPrior(sigma, s.scalePpm)
    const params = {
      stock: s.stockId, vaultId, kind, surcharge, closeTime: b.closeTime, openTime: b.openTime, scalePpm: s.scalePpm,
      b6: BigInt(Math.round(config.baseDepthUsd * depthMul)) * 1_000_000n,
      prior: toWad(pr.prior), priorDown: toWad(pr.ladderDown), priorUp: toWad(pr.ladderUp),
    }
    const { hash, rc } = await send({ ...gl, functionName: 'createMarket', args: [params] })
    const ev = parseEventLogs({ abi: gl.abi, logs: rc.logs, eventName: 'MarketCreated' })[0] as any
    const id = Number(ev.args.id)
    await q(
      `insert into markets(id,ticker,stock_id,vault_id,kind,surcharge,close_time,open_time,last_close,b6,lock6,created_ts,tx_hash,benchmark,prior,sigma)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       on conflict(id) do update set benchmark=excluded.benchmark, prior=excluded.prior, sigma=excluded.sigma`,
      [id, s.ticker, s.stockId, vaultId, kind, surcharge, b.closeTime, b.openTime, ev.args.lastClose.toString(), ev.args.b6.toString(), ev.args.lock.toString(), t, hash, JSON.stringify(pr.benchmark), JSON.stringify(pr.prior), sigma],
    )
    log('keeper', `market #${id} ${s.ticker} ${b.kind} b=$${Number(ev.args.b6) / 1e6} lock=$${Number(ev.args.lock) / 1e6}`)
  }

  async function drive(row: { id: number; ticker: string; stock_id: Hex; open_time: string; state: number }) {
    const t = now()
    const openTime = Number(row.open_time)
    const s = stocks.find((x) => x.ticker === row.ticker)!
    const key = roundKey(row.stock_id, openTime, 1)
    const st = (await pub.readContract({ ...gl, functionName: 'marketInfo', args: [BigInt(row.id)] })) as any
    const state = Number(st.state)
    if (state !== 0) return
    if (t >= openTime + 20) {
      let r: Awaited<ReturnType<typeof round>> = await round(key)
      if (r.status === 'open') {
        await pythReport(s, openTime, 1, key)
        r = await round(key)
        if (r.valid >= (await quorum())) { await send({ ...orc, functionName: 'propose', args: [row.stock_id, openTime, 1] }); r = await round(key); log('keeper', `${row.ticker} open proposed ${Number(r.price) / 1e8}`) }
      }
      if (r.status === 'proposed' && t >= r.windowEnds) { await send({ ...orc, functionName: 'finalize', args: [row.stock_id, openTime] }); r = await round(key) }
      if (r.status === 'final') { const { hash } = await send({ ...gl, functionName: 'settle', args: [BigInt(row.id)] }); log('keeper', `settled #${row.id}`, hash); return }
      if (r.status === 'void' || t > openTime + 86400 + 60) {
        try { const { hash } = await send({ ...gl, functionName: 'voidMarket', args: [BigInt(row.id)] }); log('keeper', `voided #${row.id}`, hash) } catch (e) { log('keeper', 'void failed', (e as Error).message.slice(0, 100)) }
      }
    }
  }

  async function snapshot(row: { id: number; close_time: string; open_time: string }) {
    const t = now()
    if (t < Number(row.close_time) || t > Number(row.open_time)) return
    const last = (await q<{ ts: string }>('select ts from snapshots where market_id=$1 order by ts desc limit 1', [row.id]))[0]
    if (last && t - Number(last.ts) < 300 && !(t > Number(row.open_time) - 120)) return
    if (last && t - Number(last.ts) < 60) return
    try {
      const sh = (await pub.readContract({ ...shd, functionName: 'shadow', args: [BigInt(row.id)] })) as any
      const probs = (await pub.readContract({ ...gl, functionName: 'bucketPrices', args: [BigInt(row.id)] })) as bigint[]
      const leaves = (await pub.readContract({ ...gl, functionName: 'leafPrices', args: [BigInt(row.id)] })) as readonly bigint[]
      await q('insert into snapshots(market_id,ts,expected_gap,low80,high80,vao95,vao99,es99,confidence,probs) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [row.id, t, sh.expectedGap.toString(), sh.low80.toString(), sh.high80.toString(), sh.vao95.toString(), sh.vao99.toString(), sh.es99.toString(), sh.confidence,
          JSON.stringify({ buckets: probs.map((p) => Number(p) / 1e18), leaves: leaves.map((p) => Number(p) / 1e18) })])
    } catch (e) { log('keeper', 'snapshot failed', (e as Error).message.slice(0, 100)) }
  }

  const tick = async () => {
    try {
      const t = now()
      for (const s of stocks.slice(0, LAUNCH)) for (const b of boundaries(t, 5 * 86400)) { try { await ensureMarket(s, b) } catch (e) { log('keeper', `ensure ${s.ticker}`, (e as Error).message.slice(0, 160)) } }
      const live = await q<any>('select id,ticker,stock_id,open_time,close_time,state from markets where state=0 order by id')
      for (const row of live) { try { await drive(row); await snapshot(row) } catch (e) { log('keeper', `drive #${row.id}`, (e as Error).message.slice(0, 160)) } }
    } catch (e) { log('keeper', 'tick error', (e as Error).message) }
  }
  setInterval(tick, 30_000)
  tick()
  void ymd
}
