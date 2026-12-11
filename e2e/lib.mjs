import { chromium } from 'playwright-core'
import { createPublicClient, createWalletClient, http, parseEther } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { baseSepolia } from 'viem/chains'
import fs from 'fs'
export const RPC = process.env.RPC_URL || 'https://sepolia.base.org'
export const API = process.env.API_URL || 'https://d3e0rssck84ym0.cloudfront.net'
export const APP = process.env.APP_URL || 'https://gapline-61vg.onrender.com'
export const sent = []   // every transaction the app asked the wallet to send
export const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC) })
export async function newWallet(fund = true) {
  const f = process.env.WALLET_FILE || new URL('./.wallet.json', import.meta.url).pathname
  let key
  if (fs.existsSync(f)) key = JSON.parse(fs.readFileSync(f)).key
  else { key = generatePrivateKey(); fs.writeFileSync(f, JSON.stringify({ key }), { mode: 0o600 }) }
  const account = privateKeyToAccount(key)
  const wc = createWalletClient({ account, chain: baseSepolia, transport: http(RPC) })
  if (fund && (await pub.getBalance({ address: account.address })) < parseEther('0.002')) {
    if (!process.env.FUNDER_KEY) throw new Error('wallet needs Base Sepolia ETH: send some to ' + account.address + ' or set FUNDER_KEY')
    const dk = privateKeyToAccount(process.env.FUNDER_KEY)
    const dw = createWalletClient({ account: dk, chain: baseSepolia, transport: http(RPC) })
    const h = await dw.sendTransaction({ to: account.address, value: parseEther('0.004') })
    await pub.waitForTransactionReceipt({ hash: h })
  }
  return { account, wc }
}
export async function launch({ account, wc }, log) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chromium', headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.DSF || 1) })
  await ctx.exposeFunction('__rpc', async (method, params) => {
    log?.('rpc', method)
    switch (method) {
      case 'eth_requestAccounts': case 'eth_accounts': return [account.address]
      case 'eth_chainId': return '0x14a34'
      case 'wallet_switchEthereumChain': case 'wallet_addEthereumChain': return null
      case 'eth_sendTransaction': {
        const t = params[0]
        const hash = await wc.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined, gas: t.gas ? BigInt(t.gas) : undefined })
        sent.push({ hash, data: t.data })
        return hash
      }
      case 'personal_sign': return wc.signMessage({ message: { raw: params[0] } })
      default: return pub.request({ method, params })
    }
  })
  await ctx.addInitScript(() => {
    const listeners = {}
    const eth = {
      isMetaMask: true,
      request: ({ method, params }) => window.__rpc(method, params ?? []),
      on: (e, f) => { (listeners[e] ||= []).push(f) }, removeListener: () => {},
    }
    window.ethereum = eth
    const info = { uuid: 'e2e-wallet', name: 'E2E Wallet', icon: 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>', rdns: 'io.metamask' }
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider: eth }) }))
    window.addEventListener('eip6963:requestProvider', announce); announce()
  })
  await ctx.route(API + '/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    const res = await route.fetch()
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } })
  })
  const page = await ctx.newPage()
  page.on('console', (m) => { if (m.type() === 'error') log?.('console.error', m.text().slice(0, 200)) })
  return { browser, page }
}

/** Builder Code attribution (ERC-8021): the calldata of every app transaction must end with the code, its length, schema 0 and the 16-byte 0x8021 marker. */
export const BUILDER_CODE = 'bc_cwqeh8as'
export async function checkAttribution(ok) {
  const hex = (s) => Buffer.from(s, 'utf8').toString('hex')
  const suffix = hex(BUILDER_CODE) + BUILDER_CODE.length.toString(16).padStart(2, '0') + '00' + '80218021802180218021802180218021'
  let good = 0
  for (const t of sent) {
    const tx = await pub.getTransaction({ hash: t.hash })
    if (tx.input.toLowerCase().endsWith(suffix)) good++
  }
  ok(sent.length > 0 && good === sent.length, `Builder Code ${BUILDER_CODE} is the ERC-8021 suffix of ${good}/${sent.length} app transactions` + (sent[0] ? ` (e.g. ${sent[0].hash})` : ''))
}
