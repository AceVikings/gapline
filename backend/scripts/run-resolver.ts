// Runs the resolver workers locally (e.g. a data source that is blocked from the server's IP). env: RESOLVER_KEYS, RESOLVER_SOURCES and the source's API key.
import { startResolvers } from '../src/resolver.js'
startResolvers()
