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
              const date = kind === 0 ? b.closeDate : b.openDate
              try {
                const price = await src.get(s.ticker, date, kind === 0 ? 'close' : 'open')
                if (!price) continue
                const hash = await client.writeContract({ ...orc, functionName: 'report', args: [s.stockId, ts, kind, price] } as any)
                await pub.waitForTransactionReceipt({ hash })
                log('resolver', `#${i} ${s.ticker} ${kind === 0 ? 'close' : 'open'} ${date} = ${Number(price) / 1e8} (${hash})`)
              } catch (e) { log('resolver', `#${i} ${s.ticker} ${kind === 0 ? 'close' : 'open'} error`, (e as Error).message.slice(0, 120)) }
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

export type { Hex }
