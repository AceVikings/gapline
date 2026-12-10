import { useApp, useTx } from '../state/app'
import { usdcAbi } from '../lib/contracts'
import { TxStatus } from './ui'

/** Approve exactly `amount` USDC to Gapline. Renders nothing when allowance is already enough. */
export function ApproveButton({ amount, allowance, onDone }: { amount: bigint; allowance: bigint; onDone?: () => void }) {
  const app = useApp()
  const tx = useTx(onDone)
  if (amount <= allowance) return null
  return (
    <div>
      <button
        className="btn w-full" disabled={!app.ready || tx.state.phase === 'signing' || tx.state.phase === 'pending'}
        onClick={() => tx.run('Approve USDC', { address: app.config!.contracts.usdc, abi: usdcAbi, functionName: 'approve', args: [app.config!.contracts.gapline, amount] })}
      >
        Approve {(Number(amount) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })} USDC
      </button>
      <TxStatus state={tx.state} onClose={tx.reset} />
    </div>
  )
}
