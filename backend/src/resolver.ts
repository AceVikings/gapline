// Bonded resolver workers: each resolver key reports the official print from its own independent source (spec §3).
import { type Hex } from 'viem'
import { pub, walletFor, orc, dep } from './chain.js'
import { config } from './config.js'
import { sources } from './sources.js'
import { stocks, LAUNCH } from './stocks.js'
import { boundaries } from './calendar.js'
import { roundKey, now, log } from './util.js'

export function startResolvers() {
  if (!config.resolverKeys.length) { log('resolver', 'no RESOLVER_KEYS configured; resolver workers disabled'); return }
  config.resolverKeys.forEach((pk, i) => {
    const srcName = config.resolverSources[i]
    const src = srcName ? sources[srcName] : undefined
    if (!src || !src.configured()) { log('resolver', `resolver #${i} (${srcName}) has no credentials; disabled`); return }
    const { account, client } = walletFor(pk)
    log('resolver', `#${i} ${account.address} using ${src.name}`)
    const tick = async () => {
      try {
        const t = now()
        for (const b of boundaries(t, 6 * 86400)) {
          for (const s of stocks.slice(0, LAUNCH)) {
            for (const kind of [0, 1] as const) {
              const ts = kind === 0 ? b.closeTime : b.openTime
              const wait = kind === 0 ? 120 : 45
              if (t < ts + wait || t > ts + 36 * 3600) continue
              const key = roundKey(s.stockId, ts, kind)
              const [done, status] = await Promise.all([
                pub.readContract({ ...orc, functionName: 'reported', args: [key, account.address] }) as Promise<boolean>,
                pub.readContract({ ...orc, functionName: 'roundInfo', args: [key] }).then((r: any) => Number(r[0])),
              ])
              if (done || status !== 0) continue
              // only report rounds that someone is waiting on: flagged boundaries already have a market or are weekends/holidays
              if (b.kind === 'overnight' && !(await hasMarketOrFlag(s.ticker, b.closeTime))) continue
              const date = kind === 0 ? b.closeDate : b.openDate
              const price = await src.get(s.ticker, date, kind === 0 ? 'close' : 'open')
              if (!price) continue
              const hash = await client.writeContract({ ...orc, functionName: 'report', args: [s.stockId, ts, kind, price] } as any)
              await pub.waitForTransactionReceipt({ hash })
              log('resolver', `#${i} ${s.ticker} ${kind === 0 ? 'close' : 'open'} ${date} = ${Number(price) / 1e8} (${hash})`)
            }
          }
        }
      } catch (e) { log('resolver', `#${i} error`, (e as Error).message) }
    }
    setInterval(tick, 30_000)
    tick()
  })
  void dep
}

import { q } from './db.js'
import { flags, flagFor } from './events.js'
import { ymd } from './calendar.js'
async function hasMarketOrFlag(ticker: string, closeTime: number) {
  const r = await q('select 1 from markets where ticker=$1 and close_time=$2', [ticker, closeTime])
  if (r.length) return true
  const f = await flags(stocks.map((s) => s.ticker))
  const d = ymd(new Date(closeTime * 1000))
  return !!f.find((x) => (x.kind === 'macro' || x.ticker === ticker) && x.date >= d)
}
export type { Hex }
