import { keccak256, toBytes } from 'viem'
import { API_URL } from './env'

/** Bundled terms. The app verifies keccak256(utf8(text)) against config.termsHash before allowing attestation. */
export const BUNDLED_TERMS = `Gapline Terms of Use (v1)
1. You confirm you are at least 18 years old.
2. You are not located in, or a resident of, the United States or any sanctioned jurisdiction, and you are not on a sanctions list.
3. Gap Markets and Gap Guard are risk products; positions can lose their full cost. Shadow Price is an input, not a guarantee.
4. You will not trade on material non-public information.
5. This software runs on a test network; tokens have no monetary value.`

export const termsHashOf = (text: string) => keccak256(toBytes(text))

/** Prefer the text served by the backend (if it exposes one); fall back to the bundled text. */
export async function loadTerms(): Promise<{ text: string; source: 'api' | 'bundled' }> {
  try {
    const r = await fetch(API_URL + '/api/terms')
    if (r.ok) {
      const ct = r.headers.get('content-type') ?? ''
      if (ct.includes('json')) {
        const j = await r.json()
        const t = typeof j === 'string' ? j : j.text ?? j.terms
        if (typeof t === 'string') return { text: t, source: 'api' }
      } else {
        return { text: await r.text(), source: 'api' }
      }
    }
  } catch { /* fall through */ }
  return { text: BUNDLED_TERMS, source: 'bundled' }
}
