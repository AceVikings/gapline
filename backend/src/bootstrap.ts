// One-off testnet bootstrap: bonds the resolver set and enrols it in GapOracle (owner = deployer).
// env: DEPLOYER_KEY, RESOLVER_KEYS (comma list of 3+ keys), RPC_URL, CHAIN_ID
import { pub, walletFor, orc, erc, dep } from './chain.js'
import { config } from './config.js'
import { log } from './util.js'

const dk = process.env.DEPLOYER_KEY as `0x${string}`
if (!dk || config.resolverKeys.length < 3) throw new Error('DEPLOYER_KEY and >= 3 RESOLVER_KEYS required')
const owner = walletFor(dk)
const bond = (await pub.readContract({ ...orc, functionName: 'resolverBond' })) as bigint
const send = async (c: any, req: any) => { const h = await c.client.writeContract(req); await pub.waitForTransactionReceipt({ hash: h }); return h }
for (const pk of config.resolverKeys) {
  const r = walletFor(pk)
  if (await pub.readContract({ ...orc, functionName: 'isResolver', args: [r.account.address] })) { log('bootstrap', r.account.address, 'already a resolver'); continue }
  const bal = (await pub.getBalance({ address: r.account.address }))
  if (bal < 10n ** 15n) await owner.client.sendTransaction({ to: r.account.address, value: 3n * 10n ** 15n }).then((h) => pub.waitForTransactionReceipt({ hash: h }))
  const have = (await pub.readContract({ ...erc, functionName: 'balanceOf', args: [r.account.address] })) as bigint
  if (have < bond) await send(owner, { ...erc, functionName: 'mint', args: [r.account.address, bond - have] })
  await send(r, { ...erc, functionName: 'approve', args: [dep.oracle, bond] })
  await send(r, { ...orc, functionName: 'postBond', args: [bond] })
  await send(owner, { ...orc, functionName: 'addResolver', args: [r.account.address] })
  log('bootstrap', 'enrolled resolver', r.account.address)
}
