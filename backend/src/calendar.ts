// NYSE/Nasdaq session calendar (regular hours 09:30–16:00 America/New_York; early closes at 13:00).
const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
])
const EARLY = new Set(['2026-11-27', '2026-12-24', '2027-11-26'])

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
export const ymd = (d: Date) => fmt.format(d)

function nyOffsetMinutes(utc: Date): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const p = Object.fromEntries(f.formatToParts(utc).map((x) => [x.type, x.value]))
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second)
  return (asUtc - utc.getTime()) / 60000
}
/** unix seconds of HH:MM New York wall time on date string YYYY-MM-DD */
export function nyTime(date: string, hh: number, mm: number): number {
  const [y, m, d] = date.split('-').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm))
  const off = nyOffsetMinutes(guess)
  return Math.floor((guess.getTime() - off * 60000) / 1000)
}
export const isTradingDay = (date: string) => {
  const dow = new Date(date + 'T12:00:00Z').getUTCDay()
  return dow !== 0 && dow !== 6 && !HOLIDAYS.has(date)
}
export const addDays = (date: string, n: number) => ymd(new Date(new Date(date + 'T12:00:00Z').getTime() + n * 86400000))
export const nextTradingDay = (date: string) => { let d = addDays(date, 1); while (!isTradingDay(d)) d = addDays(d, 1); return d }
export const closeTs = (date: string) => (EARLY.has(date) ? nyTime(date, 13, 0) : nyTime(date, 16, 0))
export const openTs = (date: string) => nyTime(date, 9, 30)

export interface Boundary { closeDate: string; openDate: string; closeTime: number; openTime: number; kind: 'weekend' | 'holiday' | 'overnight'; calendarDays: number }
/** all session boundaries whose close is within [fromTs - lookback, fromTs + horizon] */
export function boundaries(fromTs: number, horizonSec = 7 * 86400, lookbackSec = 2 * 86400): Boundary[] {
  const out: Boundary[] = []
  let d = ymd(new Date((fromTs - lookbackSec) * 1000))
  const end = fromTs + horizonSec
  for (let i = 0; i < 40; i++) {
    if (isTradingDay(d)) {
      const n = nextTradingDay(d)
      const ct = closeTs(d)
      if (ct > end) break
      const days = Math.round((new Date(n).getTime() - new Date(d).getTime()) / 86400000)
      const dow = new Date(d + 'T12:00:00Z').getUTCDay()
      const kind = days === 1 ? 'overnight' : dow === 5 && days === 3 ? 'weekend' : 'holiday'
      out.push({ closeDate: d, openDate: n, closeTime: ct, openTime: openTs(n), kind, calendarDays: days })
    }
    d = addDays(d, 1)
  }
  return out
}
