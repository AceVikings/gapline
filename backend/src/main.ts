import { migrate } from './db.js'
import { buildApi } from './api.js'
import { startIndexer } from './indexer.js'
import { startKeeper } from './keeper.js'
import { startResolvers } from './resolver.js'
import { config } from './config.js'
import { migrateBook, startBookKeeper, startMaker } from './book.js'
import { log } from './util.js'

await migrate()
await migrateBook()
const app = await buildApi()
await app.listen({ port: config.port, host: '0.0.0.0' })
log('api', `listening on :${config.port} chain=${config.chainId}`)
if (config.runIndexer) startIndexer()
if (config.runKeeper) { startKeeper(); startResolvers(); startBookKeeper(); startMaker() }
