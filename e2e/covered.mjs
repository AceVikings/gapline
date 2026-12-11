// Token-backed offers, end to end in a real browser on Base Sepolia.
//   phase 1 (before the market freezes): holder gets test TSLAc, sells the upside with the Earn plan and a single token-backed offer;
//                                         a taker (script wallet) buys those offers with USDC.
//   phase 2 (after the open settles):    the holder collects; the taker claims USDC + tokens in the browser.
// Env: WALLET_A / WALLET_B (key files), FUNDER_KEY, MARKET (v2 market id; default: the TSLA market), PHASE=1|2
import fs from 'node:fs'
import { createWalletClient, http, parseAbi, parseEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { baseSepolia } from 'viem/chains'
import { newWallet, launch, API, APP, RPC, pub, checkAttribution } from './lib.mjs'
const here = (f) => new URL(f, import.meta.url).pathname
fs.mkdirSync(here('./out'), { recursive: true })
process.env.WALLET_FILE = process.env.WALLET_A || here('./.walletA.json')
const A = await newWallet()
process.env.WALLET_FILE = process.env.WALLET_B || here('./.walletB.json')
const B = await newWallet()
const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) process.exitCode = 1; return c }
const cfg = await (await fetch(`${API}/api/config`)).json()
const book = cfg.contracts.gapbook, token = cfg.contracts.covered.token, usdc = cfg.contracts.usdc
const mk = (await (await fetch(`${API}/api/book/markets`)).json()).find((m) => m.ticker === 'TSLA')
const MID = Number(process.env.MARKET || mk.id)
const phase = process.env.PHASE || '1'
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function faucet()'])
const bookAbi = parseAbi(['function attest(bytes32)', 'function buy(uint256,uint256[],uint256[],uint256,uint256) returns (uint256)', 'function attestedAt(address) view returns (uint256)'])
const tokBal = (a) => pub.readContract({ address: token, abi: erc, functionName: 'balanceOf', args: [a] })
const usdcBal = (a) => pub.readContract({ address: usdc, abi: erc, functionName: 'balanceOf', args: [a] })
const orders = async () => (await (await fetch(`${API}/api/book/markets/${MID}`)).json())

const sendsA = []
const open = async (w, sends) => {
  const l = await launch(w, (k, m) => { if (k === 'rpc' && /eth_sendTransaction/.test(m)) sends?.push(m) })
  await l.page.goto(`${APP}/market/${MID}`); await l.page.waitForTimeout(9000)
  return l
}
const text = (p) => p.locator('body').innerText()
const confirmed = (p, re, ms = 150000) => p.waitForFunction((s) => new RegExp(s, 'i').test(document.body.innerText), re, { timeout: ms }).then(() => true, () => false)
async function setup(p) {
  if (/\d OF \d DONE/i.test(await text(p)) && !/(\d) OF \1 DONE/i.test(await text(p))) {
    const usd = p.getByRole('button', { name: /^Get test USDC$/ })
    if (await usd.count() && await usd.isEnabled()) { await usd.click(); await confirmed(p, 'Get test USDC: confirmed', 90000) }
    const cb = p.getByRole('checkbox', { name: /18 or older/ })
    if (await cb.count()) { await cb.check(); await p.getByRole('button', { name: /accept and sign/i }).click(); await p.waitForFunction(() => !/GET STARTED/i.test(document.body.innerText), null, { timeout: 150000 }).catch(() => {}) }
    await p.waitForTimeout(3000)
  }
}

if (phase === '1') {
  console.log('holder', A.account.address, 'taker', B.account.address, 'market', MID, 'v2 book', book)
  const { browser, page } = await open(A, sendsA)
  ok(/What should I do with my TSLAc tonight/i.test(await text(page)), 'holder panel is on the market page')
  await setup(page)
  ok(!/Finish setup first/i.test(await text(page)), 'holder is set up (terms signed on the v2 book)')
  // 1. faucet
  const t0 = await tokBal(A.account.address)
  await page.locator('#holdings').scrollIntoViewIfNeeded()
  if (t0 < 1n * 10n ** 8n) {
    await page.getByRole('button', { name: /^Get test TSLAc$/ }).first().click()
    ok(await confirmed(page, 'Get test TSLAc: confirmed', 90000), 'faucet gave test TSLAc')
    const t1 = await tokBal(A.account.address)
    ok(t1 > t0, `token balance rose by ${Number(t1 - t0) / 1e8} TSLAc`)
  } else ok(true, `holder already has ${Number(t0) / 1e8} test TSLAc (faucet used earlier today)`)
  await page.waitForTimeout(4000)
  await page.screenshot({ path: here('./out/c1-holdings.png') })
  // 2. Earn plan: sell ranges from +0.75% up (one transaction after the approval)
  const sel = page.locator('#holdings select').nth(1); await sel.selectOption('11')
  await page.waitForTimeout(2500)
  const lockLine = await page.locator('#holdings').innerText()
  ok(/Locks\s+[\d.,]+\s+TSLAc/.test(lockLine), 'earn plan shows the tokens it locks: ' + (lockLine.match(/Locks\s+[\d.,]+\s+TSLAc/) || [''])[0])
  await page.screenshot({ path: here('./out/c2-plans.png') })
  const tb = await tokBal(A.account.address)
  await page.getByRole('button', { name: /Lock tokens and sell$/ }).click()
  ok(await confirmed(page, 'Lock tokens and sell upside: confirmed'), 'earn plan posted in one batch transaction')
  const ta = await tokBal(A.account.address)
  ok(ta < tb, `tokens left the wallet and are locked in the book: -${Number(tb - ta) / 1e8} TSLAc`)
  await page.waitForTimeout(9000)
  // 3. a single token-backed offer on the center range
  await page.locator('#offer').scrollIntoViewIfNeeded()
  await page.locator('#offer select').selectOption('10')
  await page.getByRole('button', { name: /It will not/ }).click()
  await page.getByRole('button', { name: /^My TSLAc/ }).click()
  const inputs = page.locator('#offer input'); await inputs.nth(0).fill('45'); await inputs.nth(1).fill('300')
  await page.waitForTimeout(2500)
  ok(/You lock\s+[\d.,]+\s+TSLAc/.test(await page.locator('#offer').innerText()), 'make-an-offer shows the lock for a token-backed offer')
  await page.screenshot({ path: here('./out/c3-offer.png') })
  await page.getByRole('button', { name: /^Lock tokens and post offer$/ }).click()
  ok(await confirmed(page, 'Post token-backed offer: confirmed'), 'single token-backed offer posted')
  await page.waitForTimeout(9000)
  const body = await text(page)
  ok(/Your token-backed offers/i.test(body) || /backed by/i.test(body), 'locked collateral is listed')
  await page.locator('#locked').scrollIntoViewIfNeeded().catch(() => {})
  await page.screenshot({ path: here('./out/c4-locked.png') })
  await checkAttribution(ok)
  await browser.close()
  // 4. the taker buys every token-backed offer from the holder, paying USDC
  const wcB = createWalletClient({ account: B.account, chain: baseSepolia, transport: http(RPC) })
  const wait = (h) => pub.waitForTransactionReceipt({ hash: h })
  if ((await usdcBal(B.account.address)) < 2000n * 1_000_000n) await wait(await wcB.writeContract({ address: usdc, abi: parseAbi(['function faucet()']), functionName: 'faucet' }))
  if ((await pub.readContract({ address: book, abi: bookAbi, functionName: 'attestedAt', args: [B.account.address] })) === 0n) await wait(await wcB.writeContract({ address: book, abi: bookAbi, functionName: 'attest', args: [cfg.termsHash] }))
  await wait(await wcB.writeContract({ address: usdc, abi: erc, functionName: 'approve', args: [book, 2n ** 200n] }))
  const m = await orders()
  const mine = m.orders.filter((o) => o.covered && o.maker.toLowerCase() === A.account.address.toLowerCase() && !o.isBid)
  ok(mine.length >= 2, `${mine.length} token-backed offers by the holder are visible in the book`)
  const ids = mine.map((o) => BigInt(o.id)), sizes = mine.map((o) => BigInt(Math.round(o.shares * 1e6)))
  const h = await wcB.writeContract({ address: book, abi: bookAbi, functionName: 'buy', args: [BigInt(MID), ids, sizes, 100000n * 1_000_000n, 0n] })
  const r = await wait(h)
  ok(r.status === 'success', `taker bought ${mine.length} token-backed offers with USDC (tx ${h.slice(0, 10)}…)`)
  fs.writeFileSync(here('./out/phase1.json'), JSON.stringify({ market: MID, ranges: mine.map((o) => o.outcome), a: A.account.address, b: B.account.address }))
  console.log('phase 1 done. Settlement happens at the open; then run PHASE=2.')
} else {
  const st = (await orders())
  console.log('market', MID, st.state, 'winner', st.winnerBucket, 'open', st.openPrice)
  ok(st.state === 'settled', 'market settled onchain')
  const tA0 = await tokBal(A.account.address), tB0 = await tokBal(B.account.address)
  // holder: collect (the keeper may already have swept it)
  const a = await open(A)
  await a.page.locator('#locked').scrollIntoViewIfNeeded().catch(() => {})
  const collect = a.page.getByRole('button', { name: /^Collect$/ })
  if (await collect.count()) { await collect.first().click(); await confirmed(a.page, 'Collect: confirmed', 90000) }
  await a.page.waitForTimeout(8000)
  const bodyA = await text(a.page)
  ok(/paid [\d.,]+ TSLAc, got back/i.test(bodyA), 'holder sees what was paid and returned: ' + (bodyA.match(/paid [\d.,]+ TSLAc, got back[^\n]*/) || [''])[0].slice(0, 100))
  await a.page.screenshot({ path: here('./out/c5-holder-settled.png') })
  await a.page.unrouteAll({ behavior: 'ignoreErrors' }); await a.browser.close()
  // taker: claim USDC + tokens in the browser
  const b = await open(B)
  await b.page.locator('#positions').scrollIntoViewIfNeeded().catch(() => {})
  const claim = b.page.getByRole('button', { name: /^Claim/ })
  const label = await claim.first().innerText().catch(() => '')
  console.log('claim button:', label)
  if (/TSLAc/i.test(label)) {
    await b.page.screenshot({ path: here('./out/c6-taker-claim.png') })
    await claim.first().click()
    ok(await confirmed(b.page, 'Claim: confirmed', 120000), 'taker claimed')
    const tB1 = await tokBal(B.account.address)
    ok(tB1 > tB0, `taker was paid ${Number(tB1 - tB0) / 1e8} TSLAc in kind`)
  } else console.log('no covered range hit for this taker (the open landed elsewhere): claim shows', label || 'nothing to claim')
  await b.page.unrouteAll({ behavior: 'ignoreErrors' }); await b.browser.close()
  const tA1 = await tokBal(A.account.address)
  ok(tA1 >= tA0, `holder tokens after settlement: ${Number(tA1) / 1e8} TSLAc`)
}
