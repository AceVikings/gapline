// Independent open/close print adapters. Each returns an 8-decimal integer price or null when the source has no print yet.
import { config } from './config.js'
import { ymd } from './calendar.js'

export type Kind = 'open' | 'close'
export interface PrintSource { name: string; configured(): boolean; get(ticker: string, date: string, kind: Kind): Promise<bigint | null> }
const to8 = (x: number | string) => BigInt(Math.round(Number(x) * 1e8))
async function json(url: string, headers: Record<string, string> = {}) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })
  if (!r.ok) throw new Error(`${url.split('?')[0]} -> ${r.status}`)
  return r.json() as Promise<any>
}

/** Finnhub quote: o = today's official open, c = last/close, pc = previous close. Valid for the current trading day only. */
const finnhub: PrintSource = {
  name: 'finnhub',
  configured: () => !!config.finnhubKey,
  async get(ticker, date, kind) {
    const j = await json(`https://finnhub.io/api/v1/quote?symbol=${ticker}&token=${config.finnhubKey}`)
    if (!j || !j.t) return null
    const quoteDate = ymd(new Date(j.t * 1000))
    if (kind === 'open') return quoteDate === date && j.o > 0 ? to8(j.o) : null
    if (quoteDate === date && j.c > 0) return to8(j.c)
    return null
  },
}

/** Alpaca daily bars (IEX feed on the free plan; SIP on paid). */
const alpaca: PrintSource = {
  name: 'alpaca',
  configured: () => !!config.alpacaKey && !!config.alpacaSecret,
  async get(ticker, date, kind) {
    const next = new Date(new Date(date + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10)
    const j = await json(`https://data.alpaca.markets/v2/stocks/${ticker}/bars?timeframe=1Day&start=${date}&end=${next}&adjustment=raw&feed=${process.env.ALPACA_FEED || 'iex'}`, {
      'APCA-API-KEY-ID': config.alpacaKey!, 'APCA-API-SECRET-KEY': config.alpacaSecret!,
    })
    const bar = j?.bars?.find((b: any) => (b.t as string).startsWith(date))
    if (!bar) return null
    return to8(kind === 'open' ? bar.o : bar.c)
  },
}

/** Twelve Data daily series. */
const twelve: PrintSource = {
  name: 'twelvedata',
  configured: () => !!config.twelveKey,
  async get(ticker, date, kind) {
    // single-day start/end ranges return 400 "no data"; a short recent series is reliable
    const j = await json(`https://api.twelvedata.com/time_series?symbol=${ticker}&interval=1day&outputsize=10&apikey=${config.twelveKey}`)
    const v = j?.values?.find((x: any) => x.datetime === date)
    if (!v) return null
    return to8(kind === 'open' ? v.open : v.close)
  },
}

/** Massive (formerly Polygon) official daily open/close. */
const massive: PrintSource = {
  name: 'massive',
  configured: () => !!config.massiveKey,
  async get(ticker, date, kind) {
    const j = await json(`https://api.massive.com/v1/open-close/${ticker}/${date}?adjusted=false&apiKey=${config.massiveKey}`)
    if (!j || j.status !== 'OK') return null
    return to8(kind === 'open' ? j.open : j.close)
  },
}

const avCache = new Map<string, { at: number; series: any }>()
/** Alpha Vantage daily series. */
const alphavantage: PrintSource = {
  name: 'alphavantage',
  configured: () => !!config.alphaVantageKey,
  async get(ticker, date, kind) {
    // free tier is 25 requests/day: cache each ticker's series and never refetch within 30 minutes
    const hit = avCache.get(ticker)
    let series = hit && Date.now() - hit.at < 1_800_000 ? hit.series : undefined
    if (!series) {
      const j = await json(`https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${ticker}&outputsize=compact&apikey=${config.alphaVantageKey}`)
      series = j?.['Time Series (Daily)']
      if (!series) return null // quota/"Information" responses carry no series
      avCache.set(ticker, { at: Date.now(), series })
    }
    const v = series[date]
    if (!v) return null
    return to8(kind === 'open' ? v['1. open'] : v['4. close'])
  },
}

export const sources: Record<string, PrintSource> = { finnhub, alpaca, twelvedata: twelve, massive, alphavantage }

/** Pyth Hermes update payload for [ts, ts+120s] — verified onchain by GapOracle.reportPyth. */
export async function pythUpdate(feedId: string, ts: number): Promise<`0x${string}`[] | null> {
  const headers: Record<string, string> = {}
  if (config.hermesHeader) { const [k, ...v] = config.hermesHeader.split(':'); headers[k.trim()] = v.join(':').trim() }
  try {
    const j = await json(`${config.hermesUrl}/v2/updates/price/${ts}?ids[]=${feedId}&encoding=hex&parsed=true`, headers)
    const parsed = j?.parsed?.[0]
    if (!parsed || parsed.price.publish_time < ts || parsed.price.publish_time > ts + 120) return null
    return (j.binary.data as string[]).map((h) => (h.startsWith('0x') ? h : '0x' + h) as `0x${string}`)
  } catch { return null }
}
