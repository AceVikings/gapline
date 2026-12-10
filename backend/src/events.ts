// Flag calendar. Flags are rules, not discretion (spec §6.2): earnings from the public calendar, macro from the published schedule.
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { root, config } from './config.js'
import { ymd } from './calendar.js'

export interface Flag { kind: 'earnings' | 'macro'; ticker?: string; date: string; label: string } // date = the trading day whose OPEN follows the flagged close... see below
/** macro/earnings dates are the *release* dates; the flagged overnight is the one whose open is on the release day (pre-market) or following day (after-close). */
let cache: { at: number; flags: Flag[] } = { at: 0, flags: [] }

function fileFlags(): Flag[] {
  const p = resolve(root, 'backend/config/events.json')
  if (!existsSync(p)) return []
  return JSON.parse(readFileSync(p, 'utf8')) as Flag[]
}

async function finnhubEarnings(tickers: string[]): Promise<Flag[]> {
  if (!config.finnhubKey) return []
  const from = ymd(new Date()), to = ymd(new Date(Date.now() + 14 * 86400000))
  const out: Flag[] = []
  for (const t of tickers) {
    try {
      const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&symbol=${t}&token=${config.finnhubKey}`, { signal: AbortSignal.timeout(15000) })
      if (!r.ok) continue
      const j = (await r.json()) as any
      for (const e of j.earningsCalendar ?? []) out.push({ kind: 'earnings', ticker: t, date: e.date, label: `${t} earnings (${e.hour || 'tbd'})` })
    } catch { /* skip */ }
  }
  return out
}

export async function flags(tickers: string[]): Promise<Flag[]> {
  if (Date.now() - cache.at < 3600_000) return cache.flags
  const f = [...fileFlags(), ...(await finnhubEarnings(tickers))]
  cache = { at: Date.now(), flags: f }
  return f
}

/** a boundary (closeDate -> openDate) is flagged if an event releases after close on closeDate or pre-market on openDate */
export function flagFor(f: Flag[], ticker: string, closeDate: string, openDate: string): Flag | undefined {
  return f.find((x) => (x.kind === 'macro' || x.ticker === ticker) && (x.date === closeDate || x.date === openDate))
}
