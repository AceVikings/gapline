import { stockIdOf } from './chain.js'

export type VolClass = 'low' | 'mid' | 'high'
export interface Stock { ticker: string; name: string; volClass: VolClass; scalePpm: number; annVol: number; pythFeedId: string; stockId: `0x${string}` }
const scale: Record<VolClass, number> = { low: 750_000, mid: 1_000_000, high: 1_500_000 }
const raw: [string, string, VolClass, number, string][] = [
  ['AAPL', 'Apple', 'low', 0.26, '49f6b65cb1de6b10eaf75e7c03ca029c306d0357e91b5311b175084a5ad55688'],
  ['MSFT', 'Microsoft', 'low', 0.24, 'd0ca23c1cc005e004ccf1db5bf76aeb6a49218f43dac3d4b275e92de12ded4d1'],
  ['NVDA', 'NVIDIA', 'high', 0.5, 'b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593'],
  ['TSLA', 'Tesla', 'high', 0.6, '16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1'],
  ['AMZN', 'Amazon', 'mid', 0.32, 'b5d0e0fa58a1f8b81498ae670ce93c872d14434b72c364885d4fa1b257cbb07a'],
  ['GOOGL', 'Alphabet', 'mid', 0.3, '5a48c03e9b9cb337801073ed9d166817473697efff0d138874e0f6a33d6d5aa6'],
  ['META', 'Meta Platforms', 'mid', 0.38, '78a3e3b8e676a8f73c439f5d749737034b139bbbe899ba5775216fba596607fe'],
]
export const stocks: Stock[] = raw.map(([ticker, name, volClass, annVol, f]) => ({ ticker, name, volClass, scalePpm: scale[volClass], annVol, pythFeedId: '0x' + f, stockId: stockIdOf(ticker) }))
// launch set is the first 5 (spec §2); the rest are enabled when per-stock volume passes the published threshold
export const LAUNCH = 5
export const byTicker = (t: string) => stocks.find((s) => s.ticker === t.toUpperCase())
export const byStockId = (id: string) => stocks.find((s) => s.stockId.toLowerCase() === id.toLowerCase())
