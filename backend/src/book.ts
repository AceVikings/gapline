// Peer-to-peer book: indexer handlers, market keeper, team market maker, and the read API.
// Prices are set by posted orders and fills; the maker wallet only quotes around the crowd, it never pools anyone's money.
import { parseEventLogs, type Hex } from 'viem'
import { pub, walletFor, bk as bk1, bk2, orc, erc, dep, termsHash, ABI } from './chain.js'
import { tokenCfg } from './tokenized.js'
import { config } from './config.js'
import { q as rawQ } from './db.js'
import { stocks, byStockId, LAUNCH } from './stocks.js'
import { boundaries } from './calendar.js'
import { bucketBounds } from './gaps.js'
import { buildPrior, gapSigma } from './prior.js'
import { roundKey, now, log, sleep } from './util.js'


// Two book contracts run side by side: v1 (USDC-only offers) and v2 (adds token-backed "covered" offers). Each has its own tables.
export interface Venue { name: 'v1' | 'v2'; p: string; bk: any; addr?: `0x${string}`; q: <T = any>(sql: string, params?: unknown[]) => Promise<T[]>; covered: boolean }
const mkVenue = (name: 'v1' | 'v2', p: string, bk: any, addr: `0x${string}` | undefined, covered: boolean): Venue => ({
  name, p, bk, addr, covered, q: (sql, params) => rawQ(sql.replaceAll('bk_', p), params),
})
export const V1 = mkVenue('v1', 'bk_', bk1, dep.gapbook, false)
export const V2 = mkVenue('v2', 'v2_', bk2, dep.gapbookV2, true)
export const venues = [V1, V2].filter((v) => v.addr)
export const activeVenue = () => (dep.bookVersion === 2 && V2.addr ? V2 : V1)
export const venueOf = (req: any) => (String(req?.query?.venue ?? '') === 'v2' && V2.addr ? V2 : String(req?.query?.venue ?? '') === 'v1' ? V1 : activeVenue())

const STATE = ['trading', 'settled', 'void'] as const
const KIND = ['weekend', 'holiday', 'earnings', 'macro', 'overnight'] as const
const usd = (x: bigint | number | string) => Number(x) / 1e6
const FIRST = 0, LAST = 20 // the maker quotes every bucket: deep in the middle, thin in the tails

export async function migrateBook() { for (const v of venues) await migrateVenue(v) }
async function migrateVenue(v: Venue) {
  const q = v.q
  await q(`
  create table if not exists bk_markets (
    id int primary key, ticker text not null, stock_id text not null, kind int not null, close_time bigint not null, open_time bigint not null,
    last_close numeric not null, scale_ppm int not null, state int not null default 0, winner int, open_price numeric, prior jsonb, sigma double precision,
    created_ts bigint not null, tx_hash text
  );
  create table if not exists bk_orders (
    id bigint primary key, market_id int not null, maker text not null, outcome int not null, is_bid boolean not null, price int not null,
    size6 numeric not null, remaining6 numeric not null, status text not null default 'open', ts bigint not null, tx_hash text
  );
  create index if not exists bk_orders_market on bk_orders(market_id, status);
  create index if not exists bk_orders_maker on bk_orders(maker, status);
  create table if not exists bk_fills (
    id bigserial primary key, order_id bigint not null, market_id int not null, taker text not null, maker text not null, outcome int not null,
    taker_buys_yes boolean not null, price int not null, shares6 numeric not null, fee6 numeric not null, ts bigint not null, tx_hash text not null, log_index int not null,
    unique (tx_hash, log_index)
  );
  create index if not exists bk_fills_market on bk_fills(market_id, id desc);
  alter table bk_markets add column if not exists coll_token text, add column if not exists mu_ppm int;
  alter table bk_orders add column if not exists covered boolean not null default false, add column if not exists lock_raw numeric not null default 0,
    add column if not exists settled boolean not null default false, add column if not exists owed_raw numeric, add column if not exists back_raw numeric, add column if not exists premium6 numeric;
  `)
}

// ---------------------------------------------------------------------------- indexer
export async function handleBook(v: Venue, e: any, ts: number) {
  const q = v.q
  const a = e.args ?? {}
  switch (e.eventName) {
    case 'MarketCreated': {
      const s = byStockId(a.stock)
      await q(`insert into bk_markets(id,ticker,stock_id,kind,close_time,open_time,last_close,scale_ppm,created_ts,tx_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict(id) do nothing`,
        [Number(a.mid), s?.ticker ?? 'UNKNOWN', a.stock, Number(a.kind), Number(a.closeTime), Number(a.openTime), a.lastClose.toString(), s?.scalePpm ?? 1_000_000, ts, e.transactionHash])
      break
    }
    case 'OrderPosted':
      await q(`insert into bk_orders(id,market_id,maker,outcome,is_bid,price,size6,remaining6,ts,tx_hash) values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9) on conflict(id) do nothing`,
        [a.id.toString(), Number(a.mid), a.maker.toLowerCase(), Number(a.outcome), a.isBid, Number(a.price), a.size.toString(), ts, e.transactionHash])
      break
    case 'OrderCancelled':
      await q(`update bk_orders set status='cancelled' where id=$1 and status='open'`, [a.id.toString()])
      break
    case 'Filled':
      await q(`insert into bk_fills(order_id,market_id,taker,maker,outcome,taker_buys_yes,price,shares6,fee6,ts,tx_hash,log_index) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict do nothing`,
        [a.id.toString(), Number(a.mid), a.taker.toLowerCase(), a.maker.toLowerCase(), Number(a.outcome), a.takerBuysYes, Number(a.price), a.shares.toString(), a.fee.toString(), ts, e.transactionHash, e.logIndex])
      await q(`update bk_orders set remaining6 = greatest(remaining6 - $2, 0), status = case when remaining6 - $2 <= 0 then 'filled' else status end where id=$1`, [a.id.toString(), a.shares.toString()])
      break
    case 'CollateralSet':
      await q('update bk_markets set coll_token=$2, mu_ppm=$3 where id=$1', [Number(a.mid), a.token.toLowerCase(), Number(a.muPpm)])
      break
    case 'CoveredPosted':
      await q('update bk_orders set covered=true, lock_raw=$2 where id=$1', [a.id.toString(), a.locked.toString()])
      break
    case 'CoveredCancelled':
      await q(`update bk_orders set lock_raw = lock_raw - $2 where id=$1`, [a.id.toString(), a.tokensBack.toString()])
      break
    case 'CoveredSettled':
      await q(`update bk_orders set settled=true, status = case when status='open' then 'cancelled' else status end, owed_raw=$2, back_raw=$3, premium6=$4 where id=$1`, [a.id.toString(), a.tokensOwed.toString(), a.tokensBack.toString(), a.premiumUsdc.toString()])
      break
    case 'Settled':
      await q('update bk_markets set state=1, winner=$2, open_price=$3 where id=$1', [Number(a.mid), Number(a.winner), a.openPrice.toString()])
      break
    case 'Voided':
      await q('update bk_markets set state=2 where id=$1', [Number(a.mid)])
      break
  }
}

// ---------------------------------------------------------------------------- keeper
function bookKeeperTick(v: Venue): (() => Promise<void>) | null {
  const q = v.q, bk = v.bk
  if (!v.addr || !config.keeperKey) { log('book', `${v.name} keeper disabled`); return null }
  const { client } = walletFor(config.keeperKey)
  const send = async (req: any) => {
    const hash = await client.writeContract(req)
    const rc = await pub.waitForTransactionReceipt({ hash })
    if (rc.status !== 'success') throw new Error(`tx reverted ${hash}`)
    return { hash, rc }
  }
  const finalOf = async (key: Hex) => (await pub.readContract({ ...orc, functionName: 'finalPrice', args: [key] })) as [boolean, bigint]
  const tick = async () => {
    const t = now()
    for (const s of stocks.slice(0, LAUNCH)) for (const b of boundaries(t, 5 * 86400)) {
      try {
        if (t < b.closeTime + 90 || t > b.openTime - 120) continue
        if ((await q('select id from bk_markets where ticker=$1 and close_time=$2', [s.ticker, b.closeTime])).length) continue
        const [ok] = await finalOf(roundKey(s.stockId, b.closeTime, 0))
        if (!ok) continue
        const gm = (await q<{ kind: number }>('select kind from markets where ticker=$1 and close_time=$2', [s.ticker, b.closeTime]))[0]
        const kind = gm ? Number(gm.kind) : b.kind === 'weekend' ? 0 : b.kind === 'holiday' ? 1 : 4
        const tk = v.covered ? await tokenCfg(s.ticker) : null
        const { hash, rc } = tk
          ? await send({ ...bk, functionName: 'createMarketCovered', args: [s.stockId, kind, b.closeTime, b.openTime, s.scalePpm, tk.address, tk.muPpm] })
          : await send({ ...bk, functionName: 'createMarket', args: [s.stockId, kind, b.closeTime, b.openTime, s.scalePpm] })
        const ev = parseEventLogs({ abi: bk.abi, logs: rc.logs, eventName: 'MarketCreated' })[0] as any
        const sigma = gapSigma(s.annVol, b.kind, b.calendarDays, kind === 2)
        const pr = buildPrior(sigma, s.scalePpm)
        const id = Number(ev.args.mid)
        await q(`insert into bk_markets(id,ticker,stock_id,kind,close_time,open_time,last_close,scale_ppm,created_ts,tx_hash,prior,sigma) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                 on conflict(id) do update set prior=excluded.prior, sigma=excluded.sigma`,
          [id, s.ticker, s.stockId, kind, b.closeTime, b.openTime, ev.args.lastClose.toString(), s.scalePpm, t, hash, JSON.stringify(pr.prior), sigma])
        if (tk) await q('update bk_markets set coll_token=$2, mu_ppm=$3 where id=$1', [id, tk.address.toLowerCase(), tk.muPpm])
        log('book', `${v.name} market #${id} ${s.ticker} ${b.kind}${tk ? ' (token-backed offers on)' : ''}`)
      } catch (e) { log('book', `create ${s.ticker}`, (e as Error).message.slice(0, 140)) }
    }
    const live = await q<any>('select id,ticker,stock_id,open_time,mu_ppm from bk_markets where state=0')
    for (const row of live) {
      try {
        const openTime = Number(row.open_time)
        // a changed share multiplier (split or similar) before the open voids a token-backed market so everyone unwinds at cost
        if (v.covered && row.mu_ppm) {
          const cur = await tokenCfg(row.ticker)
          if (cur && cur.muPpm !== Number(row.mu_ppm) && t < openTime) { await send({ ...bk, functionName: 'voidCorporateAction', args: [BigInt(row.id)] }); log('book', `voided #${row.id}: multiplier changed`); continue }
        }
        if (t < openTime + 20) continue
        const key = roundKey(row.stock_id, openTime, 1)
        const [ok] = await finalOf(key)
        if (ok) { await send({ ...bk, functionName: 'settle', args: [BigInt(row.id)] }); log('book', `settled #${row.id}`); continue }
        if (t > openTime + 86400 + 60) { await send({ ...bk, functionName: 'voidMarket', args: [BigInt(row.id)] }).catch(() => {}) }
      } catch (e) { log('book', `drive #${row.id}`, (e as Error).message.slice(0, 140)) }
    }
    if (v.covered) { // pay token-backed makers back as soon as their market is over: tokens minus what is owed, plus the premium on a miss
      const due = await q<any>(`select o.id from bk_orders o join bk_markets m on m.id=o.market_id where o.covered and not o.settled and m.state in (1,2) order by o.id limit 12`)
      for (const o of due) await send({ ...bk, functionName: 'settleCovered', args: [BigInt(o.id)] }).then(() => log('book', `settled covered offer ${o.id}`)).catch((e) => log('book', `settleCovered ${o.id}`, (e as Error).message.slice(0, 100)))
    }
  }
  return tick
}

// ---------------------------------------------------------------------------- team market maker
const TICK = 10 // price grid in 1/10000 of $1 the maker uses

function makerTick(v: Venue): (() => Promise<void>) | null {
  const q = v.q, bk = v.bk
  if (!v.addr || !config.makerKey) { log('maker', 'market maker disabled (no MAKER_KEY)'); return null }
  const { account, client } = walletFor(config.makerKey)
  const me = account.address.toLowerCase()
  log('maker', 'running as', account.address)
  const send = async (req: any) => {
    const hash = await client.writeContract(req)
    const rc = await pub.waitForTransactionReceipt({ hash })
    if (rc.status !== 'success') throw new Error('reverted ' + hash)
  }
  const ready = async () => {
    const att = (await pub.readContract({ ...bk, functionName: 'attestedAt', args: [account.address] })) as bigint
    if (att === 0n) await send({ ...bk, functionName: 'attest', args: [termsHash] })
    const allow = (await pub.readContract({ ...erc, functionName: 'allowance', args: [account.address, bk.address] })) as bigint
    if (allow < 10n ** 12n) await send({ ...erc, functionName: 'approve', args: [bk.address, 2n ** 255n] })
  }
  let setup = false
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

  const requote = async (m: any) => {
    const prior: number[] = typeof m.prior === 'string' ? JSON.parse(m.prior) : m.prior
    if (!prior) return
    const mid = Number(m.id)
    const fills = await q<any>('select outcome, price, ts from bk_fills where market_id=$1 order by id desc limit 200', [mid])
    const lastPx = new Map<number, number>(); for (const f of fills) if (!lastPx.has(f.outcome)) lastPx.set(f.outcome, f.price / 10000)
    const open = await q<any>(`select id,outcome,is_bid,price,remaining6 from bk_orders where market_id=$1 and maker=$2 and status='open'`, [mid, me])
    let budget = 14 // transactions per market per pass
    for (let o = FIRST; o <= LAST && budget > 0; o++) {
      // fair value: the crowd's last price leans on the prior; heavier weight to trades as they accumulate
      const nTrades = fills.filter((f: any) => f.outcome === o).length
      const w = Math.min(0.7, nTrades * 0.12)
      const fair = clamp((1 - w) * prior[o] + w * (lastPx.get(o) ?? prior[o]), 0.003, 0.97)
      const half = Math.max(0.004, 0.05 * fair)
      const tail = o <= 8 || o >= 12
      const depth = Math.round(tail ? 1500 : 420 + 900 * Math.sqrt(fair))   // shares per side; deep enough in the tails for real downside cover, middle scaled by price
      for (const isBid of [true, false]) {
        const px = Math.round(((isBid ? fair - half : fair + half) * 10000) / TICK) * TICK
        const price = clamp(px, 10, 9990)
        const mine = open.find((r: any) => r.outcome === o && r.is_bid === isBid)
        const off = mine ? Math.abs(Number(mine.price) - price) : 0
        const thin = mine ? Number(mine.remaining6) / 1e6 < depth * 0.7 : false
        if (mine && off < 25 && !thin) continue
        if (budget <= 0) break
        try {
          if (mine) { await send({ ...bk, functionName: 'cancel', args: [BigInt(mine.id)] }); budget-- }
          await send({ ...bk, functionName: 'post', args: [BigInt(mid), o, isBid, price, BigInt(depth) * 1_000_000n] }); budget--
        } catch (e) { log('maker', `quote #${mid}/${o}`, (e as Error).message.slice(0, 100)) }
      }
    }
  }

  // give collateral back: a held YES plus a held NO of the same bucket merge into $1 per pair
  const tidy = async (m: any) => {
    for (let o = FIRST; o <= LAST; o++) {
      const [y, n] = await Promise.all([
        pub.readContract({ ...bk, functionName: 'balanceOf', args: [account.address, (BigInt(m.id) << 8n) | BigInt(o)] }) as Promise<bigint>,
        pub.readContract({ ...bk, functionName: 'balanceOf', args: [account.address, (BigInt(m.id) << 8n) | BigInt(32 + o)] }) as Promise<bigint>,
      ])
      const pair = y < n ? y : n
      if (pair >= 10_000n) await send({ ...bk, functionName: 'merge', args: [BigInt(m.id), o, pair] }).catch(() => {})
    }
  }

  // clear crossed books: when someone bids above someone else's ask, buy the ask and sell into the bid (a plain arbitrage that tightens prices)
  const arb = async (m: any) => {
    const open = await q<any>(`select id,outcome,is_bid,price,remaining6 from bk_orders where market_id=$1 and status='open' and remaining6>0 and maker<>$2`, [Number(m.id), me])
    let budget = 4
    for (let o = 0; o <= 20 && budget > 0; o++) {
      const bids = open.filter((r: any) => r.outcome === o && r.is_bid).sort((a: any, b: any) => b.price - a.price)
      const asks = open.filter((r: any) => r.outcome === o && !r.is_bid).sort((a: any, b: any) => a.price - b.price)
      if (!bids.length || !asks.length || Number(bids[0].price) <= Number(asks[0].price)) continue
      const size = BigInt(Math.floor(Math.min(Number(bids[0].remaining6), Number(asks[0].remaining6)) / 10_000)) * 10_000n
      if (size <= 0n) continue
      try {
        const cost = (size * BigInt(asks[0].price)) / 10_000n
        await send({ ...bk, functionName: 'buy', args: [BigInt(m.id), [BigInt(asks[0].id)], [size], cost + cost / 50n + 10_000n, 0n] })
        await send({ ...bk, functionName: 'sell', args: [BigInt(m.id), [BigInt(bids[0].id)], [size], 0n] })
        budget -= 2
        log('maker', `cleared crossed book #${m.id}/${o} ${Number(size) / 1e6} shares`)
      } catch (e) { log('maker', `arb #${m.id}/${o}`, (e as Error).message.slice(0, 90)) }
    }
  }

  const claimed = new Set<number>()
  const tick = async () => {
    if (!setup) { await ready(); setup = true }
    const t = now()
    const rows = await q<any>('select * from bk_markets where state=0 order by id')
    for (const m of rows) {
      if (t >= Number(m.close_time) + 20 && t < Number(m.open_time) - 90) { await arb(m); await requote(m); await tidy(m) }
    }
    const done = await q<any>('select id from bk_markets where state in (1,2)')
    for (const m of done) {
      if (claimed.has(Number(m.id))) continue
      try { await send({ ...bk, functionName: 'claim', args: [BigInt(m.id)] }) } catch { /* nothing to claim */ }
      claimed.add(Number(m.id))
    }
  }
  void sleep
  return tick
}

/** One loop per job so the keeper and maker wallets never send two transactions at once (nonce clashes). */
export function startBookKeeper() {
  const ticks = venues.map(bookKeeperTick).filter(Boolean) as (() => Promise<void>)[]
  let busy = false
  const run = async () => { if (busy) return; busy = true; try { for (const t of ticks) await t().catch((e) => log('book', 'tick', e.message)) } finally { busy = false } }
  if (ticks.length) { setInterval(run, 30_000); run() }
}
export function startMaker() {
  const ticks = venues.map(makerTick).filter(Boolean) as (() => Promise<void>)[]
  let busy = false
  const run = async () => { if (busy) return; busy = true; try { for (const t of ticks) await t().catch((e) => log('maker', 'tick', (e as Error).message.slice(0, 140))) } finally { busy = false } }
  if (ticks.length) setInterval(run, 20_000)
}

// ---------------------------------------------------------------------------- read API
function levels(orders: any[], isBid: boolean) {
  const map = new Map<number, number>()
  for (const o of orders) if (o.is_bid === isBid) map.set(o.price, (map.get(o.price) ?? 0) + Number(o.remaining6) / 1e6)
  return [...map.entries()].sort((a, b) => (isBid ? b[0] - a[0] : a[0] - b[0])).map(([price, shares]) => ({ price: price / 10000, shares }))
}

async function bookSummary(v: Venue, row: any) {
  const q = v.q
  const [orders, fills, stat] = await Promise.all([
    q<any>(`select id,maker,outcome,is_bid,price,remaining6,covered from bk_orders where market_id=$1 and status='open' and remaining6>0`, [row.id]),
    q<any>('select outcome,price from bk_fills where market_id=$1 order by id desc limit 300', [row.id]),
    q<any>('select coalesce(sum(shares6*price/10000),0) vol, count(distinct taker) takers, count(*) n, max(ts) last from bk_fills where market_id=$1', [row.id]),
  ])
  const prior: number[] = row.prior ? (typeof row.prior === 'string' ? JSON.parse(row.prior) : row.prior) : new Array(21).fill(1 / 21)
  const lastPx = new Map<number, number>(); for (const f of fills) if (!lastPx.has(f.outcome)) lastPx.set(f.outcome, f.price / 10000)
  const bb = bucketBounds(Number(row.scale_ppm))
  const buckets = bb.map((b: any) => {
    const os = orders.filter((o: any) => o.outcome === b.index)
    const bids = levels(os, true), asks = levels(os, false)
    const bestBid = bids[0]?.price ?? null, bestAsk = asks[0]?.price ?? null
    const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : bestAsk ?? bestBid ?? lastPx.get(b.index) ?? prior[b.index]
    return { ...b, price: mid, bestBid, bestAsk, bidShares: bids[0]?.shares ?? 0, askShares: asks[0]?.shares ?? 0, last: lastPx.get(b.index) ?? null }
  })
  const tot = buckets.reduce((a: number, b: any) => a + b.price, 0) || 1
  for (const b of buckets) b.price = b.price / tot // normalised crowd distribution
  const depthUsd = orders.filter((o: any) => !o.is_bid).reduce((a: number, o: any) => a + (Number(o.remaining6) / 1e6) * (o.price / 10000), 0)
  return { orders, buckets, stat: stat[0], lastPx, depthUsd }
}

/** Shadow-style summary computed from the crowd's own prices (normalised bucket mids). */
function shadowOf(row: any, buckets: any[], depthUsd: number, fills: number) {
  const last = Number(row.last_close)
  const lo_ = (b: any) => Math.max(b.loGap ?? -300000, -300000), hi_ = (b: any) => Math.min(b.hiGap ?? 300000, 300000)
  const g = (b: any) => (lo_(b) + hi_(b)) / 2
  const mean = buckets.reduce((a, b) => a + b.price * g(b), 0)
  const quant = (q: number) => {
    let c = 0
    for (const b of buckets) {
      const lo = lo_(b), hi = hi_(b)
      if (c + b.price >= q) return lo + ((q - c) / Math.max(b.price, 1e-9)) * (hi - lo)
      c += b.price
    }
    return 300000
  }
  const q01 = quant(0.01)
  let tailMass = 0, tailSum = 0
  for (const b of buckets) if (hi_(b) <= q01 + 1) { tailMass += b.price; tailSum += b.price * g(b) }
  const es = tailMass > 0 ? tailSum / tailMass : q01
  const at = (ppm: number) => BigInt(Math.round(last * (1 + ppm / 1e6))).toString()
  return {
    expected: at(mean), low80: at(quant(0.1)), high80: at(quant(0.9)), expectedGap: Math.round(mean), vao95: Math.round(quant(0.05)), vao99: Math.round(q01), es99: Math.round(Math.abs(es)),
    confidence: Math.max(10, Math.min(95, Math.round(30 + depthUsd / 150 + fills * 1.5))), censored: false,
  }
}

const coll = (row: any) => row.coll_token ? { token: row.coll_token, symbol: tokenSymbol(row.ticker), muPpm: Number(row.mu_ppm), decimals: 8, test: true } : null
function summaryRow(row: any, s: { stat: any; buckets?: any[]; depthUsd?: number }) {
  return {
    id: Number(row.id), ticker: row.ticker, stockId: row.stock_id, kind: KIND[Number(row.kind)], state: STATE[Number(row.state)],
    closeTime: Number(row.close_time), openTime: Number(row.open_time), tradingOpensAt: Number(row.close_time), freezeAt: Number(row.open_time) - 60,
    lastClose: row.last_close.toString(), openPrice: row.state === 1 ? row.open_price?.toString() ?? null : null, winnerBucket: row.state === 1 ? Number(row.winner) : null,
    scalePpm: Number(row.scale_ppm), volumeUsd: Number(s.stat.vol) / 1e6, traders: Number(s.stat.takers), fills: Number(s.stat.n), lastTradeAt: s.stat.last ? Number(s.stat.last) : null,
    venue: 'book', collateral: coll(row), vaultId: 0, vaultName: 'Peer-to-peer', surcharge: false, bUsd: s.depthUsd ?? 0, lockUsd: 0, winnerLeaf: null,
    shadow: s.buckets ? shadowOf(row, s.buckets, s.depthUsd ?? 0, Number(s.stat.n)) : undefined,
  }
}

export function registerBookRoutes(app: any) {
  app.get('/api/book/markets', async (req: any) => {
    const q = venueOf(req).q, v = venueOf(req)
    const status = req.query.status ?? 'trading'
    const rows = await q<any>(`select * from bk_markets ${status === 'all' ? '' : `where state=${['trading', 'settled', 'void'].indexOf(status)}`} order by close_time desc, id desc limit 100`)
    return Promise.all(rows.map(async (r: any) => { const b = await bookSummary(v, r); return { ...summaryRow(r, b), buckets: b.buckets.map((x: any) => ({ index: x.index, label: x.label, loGap: x.loGap, hiGap: x.hiGap, price: x.price, kind: x.kind })), leaves: [], trades: [], history: [], oracle: { closeRound: null, openRound: null }, vaultStats: null } }))
  })

  app.get('/api/book/markets/:id', async (req: any, reply: any) => {
    const q = venueOf(req).q, v = venueOf(req)
    const row = (await q<any>('select * from bk_markets where id=$1', [Number(req.params.id)]))[0]
    if (!row) return reply.code(404).send({ error: 'market not found' })
    const b = await bookSummary(v, row)
    const trades = await q<any>('select tx_hash,taker,maker,outcome,taker_buys_yes,price,shares6,fee6,ts from bk_fills where market_id=$1 order by id desc limit 60', [row.id])
    // crowd expectation from the normalised mids
    const bb = b.buckets
    const mean = bb.reduce((a: number, x: any) => a + x.price * ((x.loGap ?? -150000) + (x.hiGap ?? 150000)) / 2e6, 0)
    let c = 0, low = null as number | null, high = null as number | null
    for (const x of bb) { c += x.price; if (low === null && c >= 0.1) low = x.loGap ?? -150000; if (high === null && c >= 0.9) high = x.hiGap ?? 150000 }
    const last = Number(row.last_close) / 1e8
    return {
      ...summaryRow(row, b), buckets: b.buckets, leaves: [], history: [], oracle: { closeRound: null, openRound: null }, vaultStats: null,
      orders: b.orders.map((o: any) => ({ id: o.id.toString(), maker: o.maker, outcome: o.outcome, isBid: o.is_bid, covered: !!o.covered, price: o.price / 10000, shares: Number(o.remaining6) / 1e6 })),
      trades: trades.map((t: any) => ({ txHash: t.tx_hash, taker: t.taker, maker: t.maker, outcome: t.outcome, takerBuysYes: t.taker_buys_yes, price: t.price / 10000, shares: Number(t.shares6) / 1e6, feeUsd: Number(t.fee6) / 1e6, ts: Number(t.ts) })),
      crowd: { expectedGap: mean, expectedOpen: last * (1 + mean), low80: low !== null ? last * (1 + low / 1e6) : null, high80: high !== null ? last * (1 + high / 1e6) : null },
    }
  })

  app.get('/api/book/orders', async (req: any) => {
    const q = venueOf(req).q
    const maker = String(req.query.maker ?? '').toLowerCase()
    if (!/^0x[0-9a-f]{40}$/.test(maker)) return []
    const rows = await q<any>(`select o.id,o.market_id,o.outcome,o.is_bid,o.price,o.remaining6,o.covered,o.lock_raw,o.size6,m.ticker from bk_orders o join bk_markets m on m.id=o.market_id where o.maker=$1 and o.status='open' order by o.id desc limit 200`, [maker])
    return rows.map((o: any) => ({ id: o.id.toString(), marketId: o.market_id, ticker: o.ticker, outcome: o.outcome, isBid: o.is_bid, price: o.price / 10000, shares: Number(o.remaining6) / 1e6, covered: o.covered, lockedTokens: Number(o.lock_raw) / 1e8 }))
  })

  // covered offers a maker still has to collect: the market is over and the tokens/premium have not been paid back yet
  app.get('/api/book/covered', async (req: any) => {
    const q = venueOf(req).q
    const maker = String(req.query.maker ?? '').toLowerCase()
    if (!/^0x[0-9a-f]{40}$/.test(maker)) return []
    const rows = await q<any>(`select o.id,o.market_id,o.outcome,o.price,o.size6,o.remaining6,o.lock_raw,o.settled,o.owed_raw,o.back_raw,o.premium6,m.ticker,m.state,m.winner from bk_orders o join bk_markets m on m.id=o.market_id where o.maker=$1 and o.covered and (o.status in ('open','filled') or o.settled) order by o.id desc limit 100`, [maker])
    return rows.map((o: any) => ({ id: o.id.toString(), marketId: o.market_id, ticker: o.ticker, outcome: o.outcome, price: o.price / 10000, filledShares: (Number(o.size6) - Number(o.remaining6)) / 1e6, lockedTokens: Number(o.lock_raw) / 1e8, marketState: ['trading', 'settled', 'void'][Number(o.state)], winner: o.winner, settled: o.settled, owedTokens: o.owed_raw === null ? null : Number(o.owed_raw) / 1e8, backTokens: o.back_raw === null ? null : Number(o.back_raw) / 1e8, premiumUsd: o.premium6 === null ? null : Number(o.premium6) / 1e6 }))
  })
}
const tokenSymbol = (ticker: string) => ticker + 'c'
export { usd, KIND }
