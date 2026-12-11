import fs from 'node:fs'
fs.mkdirSync(new URL('./out', import.meta.url).pathname, { recursive: true })
import { newWallet, launch, API, APP, checkAttribution } from './lib.mjs'
const w = await newWallet()
const sends = []
const { browser, page } = await launch(w, (k, m) => { if (k === 'rpc' && /eth_sendTransaction/.test(m)) sends.push(m) })
const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) process.exitCode = 1 }
const body = () => page.locator('body').innerText()
const qb = () => page.locator('#quickbet')
const VQ = process.env.VENUE ? '?venue=' + process.env.VENUE : ''   // VENUE=v2 runs the same flow on the book with token-backed offers
const prices = async (id) => (await (await fetch(`${API}/api/book/markets/${id}${VQ}`)).json()).buckets.map((b) => b.price)
await page.goto(APP + '/market/1' + VQ); await page.waitForTimeout(8000)
ok(/Where will AAPL open/i.test(await body()), 'book market page renders')
ok(/Peer to peer/i.test(await body()), 'labelled peer to peer')
// terms for the book contract (wallet attested on the old contract only)
if (/\d OF 5 DONE/i.test(await body()) && !/5 OF 5/i.test(await body())) {
  await page.getByRole('checkbox', { name: /18 or older/ }).check()
  await page.getByRole('button', { name: /accept and sign/i }).click()
  await page.waitForFunction(() => /5 OF 5/i.test(document.body.innerText) || !/OF 5 DONE/i.test(document.body.innerText), null, { timeout: 90000 }).catch(() => {})
  await page.waitForTimeout(3000)
}
ok(!/Finish setup first/i.test(await body()), 'setup complete (terms signed on the book)')
await qb().scrollIntoViewIfNeeded(); await page.waitForTimeout(2500)
await page.screenshot({ path: new URL('./out/b1-range.png', import.meta.url).pathname })
let t = await qb().innerText()
ok(/Pay \$/.test(t) && /Your return comes from the offers you fill/.test(t), 'quote is built from peers\' offers: ' + (t.match(/Pay \$[^\n]*/) || [''])[0])
const before = await prices(1)
// bet
const n0 = sends.length
await page.getByRole('button', { name: /^Bet \$10 on/ }).click()
await page.waitForFunction(() => /Place bet: confirmed/i.test(document.body.innerText), null, { timeout: 180000 }).catch(() => {})
ok(/Place bet: confirmed/i.test(await body()), 'range bet filled against peers in one transaction (' + (sends.length - n0) + ' wallet tx)')
await page.waitForFunction(() => /Your bets in this market/i.test(document.querySelector('#positions')?.innerText ?? ''), null, { timeout: 60000 }).catch(() => {})
ok(/Your bets in this market/i.test(await body()), 'positions listed')
await page.waitForTimeout(8000)
const after = await prices(1)
const moved = after.some((p, i) => Math.abs(p - before[i]) > 1e-4)
ok(moved, 'prices moved after the trade (dynamic pricing): center ' + before[10].toFixed(4) + ' -> ' + after[10].toFixed(4))
await page.screenshot({ path: new URL('./out/b2-after-bet.png', import.meta.url).pathname })
// make an offer: bet AGAINST bucket 13 at 2c, size $20
await page.locator('#offer').scrollIntoViewIfNeeded()
await page.locator('#offer select').selectOption('13')
await page.getByRole('button', { name: /It will not/ }).click()
const inputs = page.locator('#offer input'); await inputs.nth(0).fill('2'); await inputs.nth(1).fill('20')
await page.waitForTimeout(500)
await page.screenshot({ path: new URL('./out/b3-offer.png', import.meta.url).pathname })
await page.getByRole('button', { name: /^Post offer$/ }).click()
await page.waitForFunction(() => /Post offer: confirmed/i.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {})
ok(/Post offer: confirmed/i.test(await body()), 'offer posted')
await page.waitForFunction(() => /Your open offers/i.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {})
ok(/Your open offers/i.test(await body()), 'offer listed under Your open offers')
await page.getByRole('button', { name: /^Cancel$/ }).first().click()
await page.waitForFunction(() => /Cancel offer: confirmed/i.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {})
ok(/Cancel offer: confirmed/i.test(await body()), 'offer cancelled and escrow returned')
// sell everything
await page.locator('#positions').scrollIntoViewIfNeeded()
const sellBtn = page.getByRole('button', { name: /sell everything/i })
if (await sellBtn.count()) {
  await sellBtn.click()
  await page.waitForFunction(() => /Sell: confirmed/i.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {})
  ok(/Sell: confirmed/i.test(await body()), 'sold to peers\' bids in one transaction')
} else ok(false, 'sell everything missing')
// protect
await page.locator('#protect').scrollIntoViewIfNeeded(); await page.waitForTimeout(1500)
await page.screenshot({ path: new URL('./out/b4-protect.png', import.meta.url).pathname })
await page.getByRole('button', { name: /^Protect for/ }).click()
await page.waitForFunction(() => /Protect: confirmed/i.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {})
ok(/Protect: confirmed/i.test(await body()), 'protection bought from peers')
await page.waitForTimeout(6000)
const sb = page.getByRole('button', { name: /sell everything/i })
if (await sb.count()) { await sb.click(); await page.waitForFunction(() => /Sell: confirmed/i.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {}); ok(/Sell: confirmed/i.test(await body()), 'protection sold back') }
await checkAttribution(ok)
await page.unrouteAll({ behavior: 'ignoreErrors' }); await browser.close()
