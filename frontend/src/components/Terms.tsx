import { useAsync, useApp } from '../state/app'
import { loadTerms, termsHashOf } from '../lib/terms'

export function useTerms() {
  const app = useApp()
  const { data } = useAsync(loadTerms, [], 0)
  const hash = data ? termsHashOf(data.text) : null
  const match = !!hash && !!app.config && hash.toLowerCase() === app.config.termsHash.toLowerCase()
  return { text: data?.text ?? '', source: data?.source, hash, match }
}

export function TermsBlock() {
  const app = useApp()
  const t = useTerms()
  return (
    <div>
      <pre className="hair m-0 max-h-[420px] overflow-auto whitespace-pre-wrap rounded-3xl p-6 text-sm" style={{ fontFamily: 'var(--font-sans)', letterSpacing: '-0.01em' }}>{t.text}</pre>
      <dl className="mono-sm mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 break-all">
        <dt className="muted">keccak256</dt><dd className="m-0">{t.hash ?? '…'}</dd>
        <dt className="muted">config.termsHash</dt><dd className="m-0">{app.config?.termsHash}</dd>
        <dt className="muted">Version</dt><dd className="m-0">{String(app.config?.termsVersion ?? '–')}</dd>
        <dt className="muted">Verification</dt><dd className="m-0 font-bold">{t.match ? 'MATCH: this text is what you attest to' : t.hash ? 'MISMATCH: attestation is disabled until the published text matches' : '…'}</dd>
      </dl>
    </div>
  )
}
