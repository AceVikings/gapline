import { parseEventLogs } from 'viem'
import { pub, dep, ABI } from './chain.js'
import { config } from './config.js'
import { q, getKv, setKv } from './db.js'
import { log, now } from './util.js'
import { stocks, byStockId } from './stocks.js'
import { roundKey } from './util.js'
import { handleBook, venues } from './book.js'

// public Base Sepolia RPC caps eth_getLogs at 200 blocks
const STEP = BigInt(process.env.INDEXER_STEP ?? 200)

export function startIndexer() {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const head = await pub.getBlockNumber()
      let from = BigInt((await getKv('cursor')) ?? String(dep.deployBlock))
      while (from <= head) {
        const to = from + STEP - 1n > head ? head : from + STEP - 1n
        const logs = await pub.getLogs({ address: [dep.gapline, dep.oracle, ...venues.map((v) => v.addr!)], fromBlock: from, toBlock: to })
        if (logs.length) {
          const blocks = new Map<bigint, number>()
          const ts = async (n: bigint) => { if (!blocks.has(n)) blocks.set(n, Number((await pub.getBlock({ blockNumber: n })).timestamp)); return blocks.get(n)! }
          const gaps = parseEventLogs({ abi: ABI.gapline, logs: logs.filter((l) => l.address.toLowerCase() === dep.gapline.toLowerCase()) as any, strict: false }) as any[]
          const orcs = parseEventLogs({ abi: ABI.oracle, logs: logs.filter((l) => l.address.toLowerCase() === dep.oracle.toLowerCase()) as any, strict: false }) as any[]
          for (const v of venues) {
            const bks = parseEventLogs({ abi: v.bk.abi, logs: logs.filter((l) => l.address.toLowerCase() === v.addr!.toLowerCase()) as any, strict: false }) as any[]
            for (const e of bks) await handleBook(v, e, await ts(e.blockNumber))
          }
          for (const e of gaps) await handleGap(e, await ts(e.blockNumber))
          for (const e of orcs) await handleOracle(e, await ts(e.blockNumber))
        }
        await setKv('cursor', String(to + 1n))
        from = to + 1n
      }
    } catch (e) { log('indexer', (e as Error).message.slice(0, 200)) } finally { running = false }
  }
  setInterval(tick, 1500)
  tick()
}

async function handleGap(e: any, ts: number) {
  const a = e.args ?? {}
  switch (e.eventName) {
    case 'MarketCreated': {
      const s = byStockId(a.stock)
      await q(`insert into markets(id,ticker,stock_id,vault_id,kind,surcharge,close_time,open_time,last_close,b6,lock6,created_ts,tx_hash)
        values($1,$2,$3,$4,$5,false,$6,$7,$8,$9,$10,$11,$12) on conflict(id) do nothing`,
        [Number(a.id), s?.ticker ?? 'UNKNOWN', a.stock, Number(a.vaultId), Number(a.kind), Number(a.closeTime), Number(a.openTime), a.lastClose.toString(), a.b6.toString(), a.lock.toString(), ts, e.transactionHash])
      await q(`insert into oracle_rounds(round_key,ticker,ts,kind,updated) values($1,$2,$3,0,$4),($5,$2,$6,1,$4) on conflict do nothing`,
        [roundKey(a.stock, Number(a.closeTime), 0), s?.ticker ?? 'UNKNOWN', Number(a.closeTime), ts, roundKey(a.stock, Number(a.openTime), 1), Number(a.openTime)])
      break
    }
    case 'Traded':
      await q(`insert into trades(market_id,tx_hash,log_index,user_addr,outcome,shares6,cash6,fee6,ts,block) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
        [Number(a.id), e.transactionHash, e.logIndex, a.user.toLowerCase(), Number(a.outcome), a.shares6.toString(), a.cash6.toString(), a.fee6.toString(), ts, Number(e.blockNumber)])
      break
    case 'GuardOpened':
      await q(`insert into guards(policy_id,market_id,user_addr,notional6,edge,deep,premium6,fee6,ts,tx_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
        [Number(a.policyId), Number(a.id), a.user.toLowerCase(), a.notional6.toString(), Number(a.thresholdEdge), a.deep, a.premium6.toString(), a.fee6.toString(), ts, e.transactionHash])
      break
    case 'Settled':
      await q('update markets set state=1, open_price=$2, winner=$3, leaf=$4 where id=$1', [Number(a.id), a.openPrice.toString(), Number(a.winner), Number(a.leaf)])
      break
    case 'Voided':
      await q('update markets set state=2 where id=$1', [Number(a.id)])
      break
    case 'Claimed': case 'Refunded':
      await q('insert into claims(market_id,user_addr,kind,amount6,ts,tx_hash,log_index) values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing',
        [Number(a.id), a.user.toLowerCase(), e.eventName === 'Claimed' ? 'claim' : 'refund', a.amount.toString(), ts, e.transactionHash, e.logIndex])
      break
    case 'Attested':
      await q('insert into attestations(addr,ts) values($1,$2) on conflict(addr) do update set ts=excluded.ts', [a.user.toLowerCase(), ts])
      break
    case 'Deposited': case 'WithdrawRequested': case 'Withdrawn':
      await q('insert into lp_events(vault_id,user_addr,kind,amount6,shares6,ts,tx_hash,log_index) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing',
        [Number(a.vaultId), a.lp.toLowerCase(), e.eventName, (a.amount ?? 0n).toString(), (a.shares ?? 0n).toString(), ts, e.transactionHash, e.logIndex])
      break
  }
}

async function handleOracle(e: any, ts: number) {
  const a = e.args ?? {}
  switch (e.eventName) {
    case 'Reported':
      await q('insert into oracle_reports(round_key,source,price,ts,tx_hash,log_index) values($1,$2,$3,$4,$5,$6) on conflict do nothing',
        [a.key, a.source.toLowerCase(), a.price.toString(), ts, e.transactionHash, e.logIndex])
      break
    case 'Proposed': await q(`update oracle_rounds set status='proposed', price=$2, window_ends=$3, updated=$4 where round_key=$1`, [a.key, a.price.toString(), Number(a.windowEnds), ts]); break
    case 'Finalized': await q(`update oracle_rounds set status='final', price=$2, updated=$3 where round_key=$1`, [a.key, a.price.toString(), ts]); break
    case 'Voided': await q(`update oracle_rounds set status='void', updated=$2 where round_key=$1`, [a.key, ts]); break
    case 'Challenged': await q(`update oracle_rounds set status='disputed', updated=$2 where round_key=$1`, [a.key, ts]); break
  }
}
void stocks; void config; void now
