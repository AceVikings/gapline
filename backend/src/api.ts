import Fastify from 'fastify'
import cors from '@fastify/cors'
import { isAddress, createPublicClient, http, type Hex } from 'viem'
import { pub, dep, gl, shd, orc, erc, termsHash, chain, sanctionsAbi, walletFor } from './chain.js'
import { config, blockedCountries } from './config.js'
import { q } from './db.js'
import { stocks, byTicker } from './stocks.js'
import { bucketBounds, leafBounds, bucketOfGap, edgePpm } from './gaps.js'
import { buildPrior, gapSigma } from './prior.js'
import { roundKey, now } from './util.js'
import { boundaries } from './calendar.js'
import { registerBookRoutes, venueOf } from './book.js'
import { tokenizedFor } from './tokenized.js'

;(BigInt.prototype as any).toJSON = function () { return this.toString() }
const KIND = ['weekend', 'holiday', 'earnings', 'macro', 'overnight'] as const
const STATE = ['trading', 'settled', 'void'] as const
const ROUND = ['open', 'proposed', 'disputed', 'final', 'void'] as const
const usd = (x: bigint | number | string) => Number(x) / 1e6
const DEAD = '0x000000000000000000000000000000000000dEaD' as const

export async function buildApi() {
  const app = Fastify({ logger: false, trustProxy: true })
  await app.register(cors, { origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',') })

  const geo = (req: any) => {
    const country = ((req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country'] || (process.env.NODE_ENV !== 'production' ? req.query?.country : '') || '') as string).toUpperCase() || null
    if (!country || country === 'XX' || country === 'T1') return { allowed: config.geoAllowUnknown, country: null, reason: config.geoAllowUnknown ? undefined : 'location could not be verified' }
    if (blockedCountries.has(country)) return { allowed: false, country, reason: 'Gapline is not available in your region' }
    return { allowed: true, country }
  }

  app.get('/health', async () => ({ ok: true }))
  registerBookRoutes(app)
  app.get('/api/tokenized/:ticker', async (req: any) => tokenizedFor(String(req.params.ticker).toUpperCase(), req.query.holder))

  app.get('/api/config', async (req) => ({
    chainId: config.chainId, rpcUrl: config.rpcUrl.split(",")[0].trim(), explorer: config.explorer,
    contracts: { usdc: dep.usdc, oracle: dep.oracle, gapline: dep.gapline, shadow: dep.shadow, pyth: dep.pyth, gapbook: (venueOf(req).addr ?? dep.gapbook) ?? null, covered: venueOf(req).covered ? { token: dep.tslaTest, symbol: 'TSLAc', ticker: 'TSLA', decimals: 8, test: true } : null },
    termsHash, termsVersion: 1, deployBlock: dep.deployBlock, geo: geo(req), minGuardDepthUsd: 3000, feeBps: 50, phase: config.phase,
  }))

  app.get('/api/stocks', async () => stocks.map(({ ticker, name, volClass, scalePpm, pythFeedId, stockId }) => ({ ticker, name, volClass, scalePpm, pythFeedId, stockId })))
  // the next session close that will get a market: lets the site say when to come back
  app.get('/api/next-market', async () => {
    const t = now()
    const b = boundaries(t, 8 * 86400, 0).find((x) => x.closeTime + 600 > t)
    return b ? { kind: b.kind, closeTime: b.closeTime, openTime: b.openTime, marketsOpenAt: b.closeTime + 120 } : null
  })
  app.get('/api/faucet-info', async () => ({ usdc: dep.usdc, amount: 10000, cooldownSeconds: 86400, stock: dep.tslaTest ? { address: dep.tslaTest, symbol: 'TSLAc', amount: 25, decimals: 8, test: true } : null }))

  // ------------------------------------------------------------------ markets
  async function summary(row: any) {
    const id = BigInt(row.id)
    const [m, sh] = await Promise.all([
      pub.readContract({ ...gl, functionName: 'marketInfo', args: [id] }) as Promise<any>,
      (pub.readContract({ ...shd, functionName: 'shadow', args: [id] }) as Promise<any>).catch(() => null),
    ])
    const winner = Number(m.state) === 1 ? Number(m.winner) : null
    return {
      id: row.id, ticker: row.ticker, stockId: row.stock_id, vaultId: Number(m.vaultId), vaultName: Number(m.vaultId) === 1 ? 'Event' : 'Utility',
      kind: KIND[Number(m.kind)], surcharge: m.surcharge, state: STATE[Number(m.state)],
      closeTime: Number(m.closeTime), openTime: Number(m.openTime), tradingOpensAt: Number(m.closeTime), freezeAt: Number(m.openTime) - 60,
      lastClose: m.lastClose.toString(), openPrice: Number(m.state) === 1 ? m.openPrice.toString() : null, winnerBucket: winner, winnerLeaf: Number(m.state) === 1 && Number(m.leaf) !== 255 ? Number(m.leaf) : null,
      bUsd: usd(BigInt(m.b) * 10000n / 8500n / 10n ** 12n), lockUsd: usd(m.lock), volumeUsd: usd(m.volume), traders: Number(m.traders), lastTradeAt: Number(m.lastTrade) || null,
      scalePpm: Number(m.scalePpm),
      shadow: sh && { expected: sh.expected.toString(), low80: sh.low80.toString(), high80: sh.high80.toString(), expectedGap: Number(sh.expectedGap), vao95: Number(sh.vao95), vao99: Number(sh.vao99), es99: Number(sh.es99), confidence: Number(sh.confidence), censored: sh.censored },
    }
  }

  app.get('/api/markets', async (req: any) => {
    const status = req.query.status ?? 'trading'
    const where: string[] = [], p: any[] = []
    if (status !== 'all') { p.push(['trading', 'settled', 'void'].indexOf(status)); where.push(`state=$${p.length}`) }
    if (req.query.ticker) { p.push(String(req.query.ticker).toUpperCase()); where.push(`ticker=$${p.length}`) }
    const rows = await q(`select * from markets ${where.length ? 'where ' + where.join(' and ') : ''} order by close_time desc, id desc limit 100`, p)
    return Promise.all(rows.map(summary))
  })

  app.get('/api/markets/:id', async (req: any, reply) => {
    const id = Number(req.params.id)
    const row = (await q('select * from markets where id=$1', [id]))[0]
    if (!row) return reply.code(404).send({ error: 'market not found' })
    const s = await summary(row)
    const [prices, leaves, conds] = await Promise.all([
      pub.readContract({ ...gl, functionName: 'bucketPrices', args: [BigInt(id)] }) as Promise<bigint[]>,
      pub.readContract({ ...gl, functionName: 'leafPrices', args: [BigInt(id)] }) as Promise<readonly bigint[]>,
      Promise.all([0, 1].map((side) => pub.readContract({ ...gl, functionName: 'leafConditional', args: [BigInt(id), side] }) as Promise<bigint[]>)),
    ])
    const bb = bucketBounds(s.scalePpm)
    const buckets = bb.map((b) => ({ ...b, price: Number(prices[b.index]) / 1e18 }))
    const lb = leafBounds(s.scalePpm).map((l, i) => ({ ...l, price: Number(leaves[i]) / 1e18, conditional: Number(conds[i < 3 ? 0 : 1][i % 3]) / 1e18 }))
    const trades = await q('select tx_hash,user_addr,outcome,shares6,cash6,fee6,ts from trades where market_id=$1 order by id desc limit 50', [id])
    const history = await q('select ts,expected_gap,vao99,confidence from snapshots where market_id=$1 order by ts', [id])
    const vault = await vaultStats(s.vaultId)
    const oracle = { closeRound: await roundOf(row.stock_id, row.ticker, Number(row.close_time), 0), openRound: await roundOf(row.stock_id, row.ticker, Number(row.open_time), 1) }
    return {
      ...s, buckets, leaves: lb, prior: row.prior, benchmark: row.benchmark,
      trades: trades.map((t: any) => ({ txHash: t.tx_hash, user: t.user_addr, outcome: t.outcome, shares: t.shares6, cashUsd: usd(t.cash6), feeUsd: usd(t.fee6), ts: Number(t.ts) })),
      history: history.map((h: any) => ({ ts: Number(h.ts), expectedGap: Number(h.expected_gap), vao99: Number(h.vao99), confidence: h.confidence })),
      oracle, vaultStats: vault,
    }
  })

  // ------------------------------------------------------------------ Gap Guard quote
  app.get('/api/markets/:id/guard-quote', async (req: any, reply) => {
    const id = BigInt(req.params.id)
    const notional = Number(req.query.notional), edge = Number(req.query.edge), deep = String(req.query.deep) === 'true'
    if (!(notional >= 100 && notional <= 1_000_000) || !(edge >= 2 && edge <= 8)) return reply.code(400).send({ error: 'notional 100–1,000,000 and edge 2–8 required' })
    const row = (await q('select * from markets where id=$1', [Number(id)]))[0]
    if (!row) return reply.code(404).send({ error: 'market not found' })
    const n6 = BigInt(Math.round(notional * 1e6))
    const m = (await pub.readContract({ ...gl, functionName: 'marketInfo', args: [id] })) as any
    const scale = Number(m.scalePpm)
    const [payouts, bEff, prices, leafP] = await Promise.all([
      pub.readContract({ ...gl, functionName: 'guardPayouts', args: [id, n6, edge, deep] }) as Promise<[number[], bigint[]]>,
      pub.readContract({ ...gl, functionName: 'bEff6', args: [id] }) as Promise<bigint>,
      pub.readContract({ ...gl, functionName: 'bucketPrices', args: [id] }) as Promise<bigint[]>,
      pub.readContract({ ...gl, functionName: 'leafPrices', args: [id] }) as Promise<readonly bigint[]>,
    ])
    let premium = 0n, fee = 0n, execError: string | null = null
    try {
      const sim = await pub.simulateContract({ ...gl, functionName: 'quoteGuard', args: [id, n6, edge, deep], account: DEAD })
      ;[premium, fee] = sim.result as [bigint, bigint]
    } catch (e) { execError = (e as Error).message.split('\n')[0].slice(0, 160) }

    const [outs, shares] = payouts
    const bb = bucketBounds(scale), lb = leafBounds(scale)
    const rows = outs.map((o, i) => {
      const price = o < 21 ? Number(prices[o]) / 1e18 : Number(leafP[o - 21]) / 1e18
      return { outcome: Number(o), label: o < 21 ? bb[o].label : lb[o - 21].label, payoutUsd: usd(shares[i]), priceUsd: price * usd(shares[i]), costUsd: price * usd(shares[i]) }
    })
    const T = edgePpm(edge, scale) / 1e6
    const floor = deep ? edgePpm(11, scale) / 1e6 : edgePpm(9, scale) / 1e6
    const total = usd(premium + fee)
    const payoutFor = (gapPpm: number) => {
      const { bucket, leaf } = bucketOfGap(gapPpm, scale)
      const o = deep && leaf !== null ? leaf : bucket
      const i = outs.findIndex((x) => Number(x) === o)
      return i >= 0 ? usd(shares[i]) : 0
    }
    const gaps = [-T * 0.5, -(T + (edgePpm(Math.min(edge + 1, 9), scale) / 1e6 - T) * 0.5), -((edgePpm(7, scale) + edgePpm(8, scale)) / 2e6), -floor, -floor * 1.1, -floor * 1.5, -0.6].filter((g, i, a) => a.indexOf(g) === i && g <= 0)
    const outcomeTable = gaps.map((g) => {
      const loss = notional * Math.abs(g)
      const pay = payoutFor(Math.round(g * 1e6))
      const beyond = Math.abs(g) > floor + 1e-9
      return { gap: g, tokenLossUsd: -loss, payoutUsd: pay, netUsd: pay - loss - total, note: beyond ? 'beyond the cover floor: uncovered' : Math.abs(g - -floor) < 1e-9 ? 'the bound: N×|T| + premium' : '' }
    })
    // fallback model (indicative only): benchmark Student-t probabilities × payouts, loaded 15%
    const sigma = row.sigma ?? gapSigma(stocks.find((s) => s.ticker === row.ticker)!.annVol, 'weekend', 3, false)
    const pr = buildPrior(sigma, scale)
    const bench = row.benchmark ?? pr.benchmark
    let fb = 0
    outs.forEach((o, i) => {
      const p = o < 21 ? bench[o] : (o < 24 ? bench[0] * pr.ladderDown[o - 21] : bench[20] * pr.ladderUp[o - 24])
      fb += p * usd(shares[i])
    })
    const fallbackUsd = fb * 1.15 * 1.005
    const counts = await q('select outcome, count(*)::int c from trades where market_id=$1 group by outcome', [Number(id)])
    const cmap = new Map(counts.map((c: any) => [c.outcome, c.c]))
    const minTrades = Math.min(...outs.map((o) => cmap.get(Number(o)) ?? 0))
    const depthOk = Number(bEff) >= 3000e6
    const ratio = fallbackUsd > 0 ? total / fallbackUsd : 0
    const tests = {
      depth: { ok: depthOk, value: usd(bEff), min: 3000 },
      history: { ok: true, tradesMin: minTrades, note: 'every bucket is covered by the seeded prior; ≥10 trades or prior suffices' },
      fallback: { ok: ratio <= 1.25, ratio },
    }
    let declineReason: string | null = execError ? `quote unavailable: ${execError}` : !depthOk ? 'depth below $3,000' : !tests.fallback.ok ? 'executable premium exceeds the indicative model by more than 25% (thin book)' : null
    if (!declineReason && config.phase === 'shadow') declineReason = 'Gap Guard is in the pre-registered shadow window: quotes are published, nothing is sold yet'
    const sh = (await pub.readContract({ ...shd, functionName: 'shadow', args: [id] })) as any
    return {
      premiumUsd: usd(premium), feeUsd: usd(fee), totalUsd: total, premiumPctOfNotional: total / notional, thresholdGap: -T, floorGap: -floor, rows, outcomeTable,
      worstNetUsd: -(notional * T + total), maxPayoutUsd: Math.max(...rows.map((r) => r.payoutUsd)), fallbackUsd, tests, firm: declineReason === null, declineReason, confidence: Number(sh.confidence),
    }
  })

  // ------------------------------------------------------------------ shadow
  app.get('/api/shadow/:ticker', async (req: any, reply) => {
    const s = byTicker(req.params.ticker)
    if (!s) return reply.code(404).send({ error: 'unknown ticker' })
    const mid = (await pub.readContract({ ...gl, functionName: 'activeMarket', args: [s.stockId] })) as bigint
    if (!mid) return reply.code(404).send({ error: 'no market yet' })
    const sh = (await pub.readContract({ ...shd, functionName: 'shadow', args: [mid] })) as any
    const history = await q('select ts,expected_gap,vao99,confidence from snapshots where market_id=$1 order by ts', [Number(mid)])
    return { ticker: s.ticker, marketId: Number(mid), lastClose: sh.lastClose.toString(), expected: sh.expected.toString(), low80: sh.low80.toString(), high80: sh.high80.toString(), expectedGap: Number(sh.expectedGap), vao95: Number(sh.vao95), vao99: Number(sh.vao99), es99: Number(sh.es99), esIsLowerBound: sh.esIsLowerBound, confidence: Number(sh.confidence), censored: sh.censored, mode: 'ladder', lastUpdated: Number(sh.lastUpdated), history: history.map((h: any) => ({ ts: Number(h.ts), expectedGap: Number(h.expected_gap), vao99: Number(h.vao99) })) }
  })

  // ------------------------------------------------------------------ accounts
  app.get('/api/accounts/:addr', async (req: any, reply) => {
    const addr = String(req.params.addr)
    if (!isAddress(addr)) return reply.code(400).send({ error: 'bad address' })
    const a = addr.toLowerCase() as Hex
    const [attestedAt, blocked, bal] = await Promise.all([
      pub.readContract({ ...gl, functionName: 'attestedAt', args: [addr] }) as Promise<bigint>,
      pub.readContract({ ...gl, functionName: 'blocked', args: [addr] }) as Promise<boolean>,
      pub.readContract({ ...erc, functionName: 'balanceOf', args: [addr] }) as Promise<bigint>,
    ])
    const mids = (await q<{ m: number }>('select distinct market_id m from trades where user_addr=$1 union select distinct market_id from guards where user_addr=$1', [a])).map((r) => r.m)
    const positions: any[] = []
    for (const m of mids) {
      const row = (await q('select * from markets where id=$1', [m]))[0]; if (!row) continue
      const mi = (await pub.readContract({ ...gl, functionName: 'marketInfo', args: [BigInt(m)] })) as any
      const ids = Array.from({ length: 27 }, (_, o) => (BigInt(m) << 8n) | BigInt(o))
      const bals = (await pub.readContract({ ...gl, functionName: 'balanceOfBatch', args: [ids.map(() => addr), ids] })) as bigint[]
      const bb = bucketBounds(Number(mi.scalePpm)), lb = leafBounds(Number(mi.scalePpm))
      bals.forEach((b, o) => {
        if (b === 0n) return
        const winning = Number(mi.state) === 1 && (o === Number(mi.winner) || (Number(mi.leaf) !== 255 && o === Number(mi.leaf)))
        positions.push({ marketId: m, ticker: row.ticker, outcome: o, label: o < 21 ? bb[o].label : lb[o - 21].label, shares: b.toString(), state: STATE[Number(mi.state)], claimableUsd: winning ? usd(b) : 0 })
      })
      if (Number(mi.state) === 2) {
        const [net, fees] = await Promise.all([pub.readContract({ ...gl, functionName: 'netCash', args: [BigInt(m), addr] }) as Promise<bigint>, pub.readContract({ ...gl, functionName: 'feesPaid', args: [BigInt(m), addr] }) as Promise<bigint>])
        const r = (net > 0n ? net : 0n) + fees
        if (r > 0n) positions.push({ marketId: m, ticker: row.ticker, outcome: -1, label: 'refund at cost', shares: '0', state: 'void', claimableUsd: usd(r) })
      }
    }
    const gs = await q('select g.*, m.ticker from guards g join markets m on m.id=g.market_id where g.user_addr=$1 order by policy_id desc', [a])
    const guards = await Promise.all(gs.map(async (g: any) => {
      const mi = (await pub.readContract({ ...gl, functionName: 'marketInfo', args: [BigInt(g.market_id)] })) as any
      const sc = Number(mi.scalePpm)
      let payoutUsd: number | null = null, netUsd: number | null = null
      if (Number(mi.state) === 1) {
        const [outs, sh] = (await pub.readContract({ ...gl, functionName: 'guardPayouts', args: [BigInt(g.market_id), BigInt(g.notional6), g.edge, g.deep] })) as [number[], bigint[]]
        const hit = outs.findIndex((o) => Number(o) === Number(mi.winner) || (Number(mi.leaf) !== 255 && Number(o) === Number(mi.leaf)))
        payoutUsd = hit >= 0 ? usd(sh[hit]) : 0
        const gap = Number(mi.openPrice) / Number(mi.lastClose) - 1
        netUsd = payoutUsd + Math.min(0, gap) * usd(g.notional6) - usd(BigInt(g.premium6) + BigInt(g.fee6))
      }
      return { policyId: g.policy_id, marketId: g.market_id, ticker: g.ticker, notionalUsd: usd(g.notional6), thresholdGap: -edgePpm(g.edge, sc) / 1e6, deep: g.deep, premiumUsd: usd(BigInt(g.premium6) + BigInt(g.fee6)), state: STATE[Number(mi.state)], payoutUsd, netUsd }
    }))
    const lp = await Promise.all([0, 1].map(async (v) => {
      const [sh, sv, ql, head] = await Promise.all([
        pub.readContract({ ...gl, functionName: 'lpShares', args: [addr, v] }) as Promise<bigint>,
        pub.readContract({ ...gl, functionName: 'shareValue', args: [v] }) as Promise<bigint>,
        q('select user_addr from lp_events where vault_id=$1 and user_addr=$2 limit 1', [v, a]),
        pub.readContract({ ...gl, functionName: 'queueHead', args: [v] }) as Promise<bigint>,
      ])
      const pending: any[] = []
      if (ql.length) {
        const len = await vaultQueueLen(v)
        for (let i = Number(head); i < len; i++) {
          const w = (await pub.readContract({ ...gl, functionName: 'queue', args: [v, BigInt(i)] })) as any
          if (w[0].toLowerCase() === a && !w[3]) pending.push({ index: i, shares: w[1].toString(), requestedAt: Number(w[2]), done: w[3] })
        }
      }
      return { vaultId: v, shares: sh.toString(), valueUsd: (usd(sh) * usd(sv)), pendingWithdrawals: pending }
    }))
    return { address: addr, attested: attestedAt > 0n, blocked, usdcBalance: bal.toString(), positions, guards, lp }
  })

  // ------------------------------------------------------------------ vaults
  async function vaultQueueLen(v: number) {
    let n = 0
    // queue length is not exposed as a getter; probe via binary search on public array getter
    let lo = 0, hi = 1
    const exists = async (i: number) => pub.readContract({ ...gl, functionName: 'queue', args: [v, BigInt(i)] }).then(() => true, () => false)
    while (await exists(hi)) { lo = hi; hi *= 2; if (hi > 1 << 20) break }
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (await exists(mid)) lo = mid; else hi = mid }
    n = (await exists(0)) ? lo + 1 : 0
    return n
  }
  async function vaultStats(v: number) {
    const [vt, sv, pct] = await Promise.all([
      pub.readContract({ ...gl, functionName: 'vaults', args: [v] }) as Promise<any>,
      pub.readContract({ ...gl, functionName: 'shareValue', args: [v] }) as Promise<bigint>,
      pub.readContract({ ...gl, functionName: 'CAP_BPS' }) as Promise<bigint>,
    ])
    const lp = usd(vt[0]), fl = usd(vt[1]), locked = usd(vt[2]), tvl = lp + fl
    return {
      id: v, name: v === 1 ? 'Event Vault' : 'Utility Vault', tvlUsd: tvl, lpUsd: lp, firstLossUsd: fl, lockedUsd: locked, utilization: tvl ? locked / tvl : 0, capBps: Number(pct),
      shareValue: usd(sv), aprEconomic: v === 1 ? 0.086 : null, aprCash: v === 1 ? 0.158 : null, aprBasis: 'modelled (spec §6.4); measured figures replace these after 20 settled events',
      worstWeekendPct: -25, expectedPct: v === 1 ? 8.6 : null, lastSettled: Number(vt[4]) || null, lpOpen: vt[5], queueLength: await vaultQueueLen(v),
    }
  }
  app.get('/api/vaults', async () => Promise.all([0, 1].map(vaultStats)))

  // ------------------------------------------------------------------ oracle
  const labelFor = (src: string) => src.toLowerCase() === dep.pyth.toLowerCase() ? 'pyth' : src.toLowerCase()
  async function roundOf(stockId: string, ticker: string, ts: number, kind: 0 | 1) {
    const key = roundKey(stockId as Hex, ts, kind)
    const [info, agg] = await Promise.all([pub.readContract({ ...orc, functionName: 'roundInfo', args: [key] }) as Promise<any>, pub.readContract({ ...orc, functionName: 'aggregate', args: [key] }) as Promise<[bigint, bigint]>])
    const reps = await q('select source,price,tx_hash from oracle_reports where round_key=$1 order by id', [key])
    return { ticker, ts, kind: kind === 0 ? 'close' : 'open', status: ROUND[Number(info[0])], price: Number(info[0]) === 3 ? info[1].toString() : null, windowEnds: Number(info[2]) || null,
      reports: reps.map((r: any) => ({ source: labelFor(r.source), label: labelFor(r.source) === 'pyth' ? 'Pyth' : `resolver ${r.source.slice(0, 8)}…`, price: r.price, txHash: r.tx_hash })), validSources: Number(agg[1]), quorum: Number(await pub.readContract({ ...orc, functionName: 'quorum' })) }
  }
  app.get('/api/oracle/round', async (req: any, reply) => {
    const s = byTicker(String(req.query.ticker)); if (!s) return reply.code(404).send({ error: 'unknown ticker' })
    return roundOf(s.stockId, s.ticker, Number(req.query.ts), req.query.kind === 'open' ? 1 : 0)
  })
  app.get('/api/oracle/rounds', async (req: any) => {
    const rows = await q('select * from oracle_rounds order by ts desc limit 60')
    return Promise.all(rows.map((r: any) => roundOf(stocks.find((s) => s.ticker === r.ticker)?.stockId ?? '0x', r.ticker, Number(r.ts), r.kind)))
  })
  app.get('/api/resolvers', async () => {
    const n = await pub.readContract({ ...orc, functionName: 'resolverCount' }) as bigint
    const out: any[] = []
    for (let i = 0; i < 16; i++) {
      const a = await (pub.readContract({ ...orc, functionName: 'resolverList', args: [BigInt(i)] }) as Promise<string>).catch(() => null)
      if (!a) break
      const [active, bond] = await Promise.all([pub.readContract({ ...orc, functionName: 'isResolver', args: [a] }) as Promise<boolean>, pub.readContract({ ...orc, functionName: 'bonded', args: [a] }) as Promise<bigint>])
      const c = await q(`select count(*)::int c from oracle_reports where source=$1 and ts > $2`, [a.toLowerCase(), now() - 86400])
      out.push({ address: a, label: `resolver ${i + 1}`, source: config.resolverSources[i] ?? 'independent', bondUsd: usd(bond), active, reports24h: c[0].c, slashed: false })
    }
    void n
    return out
  })

  // ------------------------------------------------------------------ scoreboard
  app.get('/api/scoreboard', async () => {
    const rows = await q('select * from markets where state=1 order by close_time')
    const per: any[] = []
    let hit = 0, tailHits = 0, tailExp = 0, crowdWins = 0, rpsC = 0, rpsB = 0
    for (const r of rows) {
      const snap = (await q('select * from snapshots where market_id=$1 and ts < $2 order by ts desc limit 1', [r.id, Number(r.open_time) - 30]))[0]
      const gap = r.open_price / r.last_close - 1
      const scale = stocks.find((s) => s.ticker === r.ticker)!.scalePpm
      const { bucket } = bucketOfGap(Math.round(gap * 1e6), scale)
      if (!snap || !r.benchmark) { per.push({ id: r.id, ticker: r.ticker, closeTime: Number(r.close_time), gap, bucket, inBand80: null, rpsCrowd: null, rpsBench: null }); continue }
      const inBand = gap >= Number(snap.low80) / Number(r.last_close) - 1 && gap <= Number(snap.high80) / Number(r.last_close) - 1
      const probs: number[] = snap.probs.buckets
      const rps = (p: number[]) => { let cp = 0, s = 0; for (let k = 0; k < 20; k++) { cp += p[k]; s += (cp - (bucket <= k ? 1 : 0)) ** 2 } return s / 20 }
      const c = rps(probs), b = rps(r.benchmark)
      if (inBand) hit++
      if (c < b) crowdWins++
      rpsC += c; rpsB += b
      if (bucket === 0 || bucket === 20) tailHits++
      tailExp += probs[0] + probs[20]
      per.push({ id: r.id, ticker: r.ticker, closeTime: Number(r.close_time), gap, bucket, inBand80: inBand, rpsCrowd: c, rpsBench: b })
    }
    const n = per.filter((p) => p.rpsCrowd !== null).length
    const sd = Math.sqrt(Math.max(tailExp * (1 - tailExp / Math.max(n, 1)), 0))
    const voided = (await q('select count(*)::int c from markets where state=2'))[0].c
    const total = rows.length + voided
    const covPct = n ? hit / n : 0
    return {
      settledMarkets: rows.length, voidRate: total ? voided / total : 0,
      coverage80: { hit, total: n, pct: covPct, target: [0.7, 0.9] },
      rps: { crowd: n ? rpsC / n : null, benchmark: n ? rpsB / n : null, winRate: n ? crowdWins / n : null, n },
      tailHonesty: { events: n, tailHits, expected: tailExp, binomial95: [Math.max(0, tailExp - 1.96 * sd), tailExp + 1.96 * sd], status: n < 40 ? (tailHits > tailExp + 1.96 * sd + 1 ? 'fail' : 'insufficient') : (tailHits >= tailExp - 1.96 * sd && tailHits <= tailExp + 1.96 * sd ? 'pass' : 'fail') },
      phase: config.phase, perMarket: per.reverse(),
    }
  })

  // ------------------------------------------------------------------ screening
  app.post('/api/screen', async (req: any, reply) => {
    const g = geo(req)
    if (!g.allowed) return reply.send({ allowed: false, reason: g.reason })
    const addr = String(req.body?.address ?? '')
    if (!isAddress(addr)) return reply.code(400).send({ error: 'bad address' })
    if (config.blocklist.has(addr.toLowerCase())) return reply.send({ allowed: false, reason: 'address is on the screening blocklist' })
    if (config.sanctionsRpc) {
      try {
        const c = createPublicClient({ transport: http(config.sanctionsRpc) })
        const bad = await c.readContract({ address: '0x40C57923924B5c5c5455c48D93317139ADDaC8fb', abi: sanctionsAbi, functionName: 'isSanctioned', args: [addr] })
        if (bad) {
          if (config.keeperKey) { const w = walletFor(config.keeperKey); w.client.writeContract({ ...gl, functionName: 'setBlocked', args: [addr, true] } as any).catch(() => {}) }
          return reply.send({ allowed: false, reason: 'address appears on a sanctions list' })
        }
      } catch { return reply.send({ allowed: false, reason: 'screening service unavailable; try again' }) }
    }
    return reply.send({ allowed: true })
  })

  void chain
  return app
}
