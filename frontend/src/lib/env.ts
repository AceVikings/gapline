export const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:8787').replace(/\/$/, '')
export const ENV_CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID ?? 84532)
export const ENV_RPC_URL = import.meta.env.VITE_RPC_URL || undefined
