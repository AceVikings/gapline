import { BaseError } from 'viem'

const MESSAGES: Record<string, string> = {
  Slippage: 'Price moved beyond your slippage limit. Refresh the quote or raise slippage.',
  NotAttested: 'You have not accepted the terms on this wallet yet. Attest first.',
  Blocked: 'This wallet is blocked from trading.',
  NotTrading: 'This market is not trading (frozen, settled or void).',
  DepthTooLow: 'Market depth is below the Gap Guard minimum, so no firm quote is possible.',
  FaucetCooldown: 'The faucet is on cooldown for this wallet.',
  Paused: 'The protocol is paused by the guardian.',
  BadParams: 'The parameters are outside what the contract accepts.',
  NotKeeper: 'Only the keeper can do this.',
  InsufficientBalance: 'Insufficient USDC balance.',
  InsufficientAllowance: 'USDC allowance is too low. Approve first.',
}

export function parseError(e: unknown): string {
  if (e instanceof BaseError) {
    const walked = e.walk((x) => typeof x === 'object' && x !== null && 'errorName' in x && typeof (x as { errorName?: unknown }).errorName === 'string') as
      | (Error & { errorName: string; args?: readonly unknown[] })
      | null
    if (walked) {
      const name = walked.errorName
      let msg = MESSAGES[name] ?? name
      if (name === 'FaucetCooldown' && walked.args?.[0] !== undefined) {
        const at = Number(walked.args[0])
        msg = `Faucet available again ${new Date(at * 1000).toLocaleString()}.`
      }
      return msg
    }
    const rejected = e.walk((x) => (x as { code?: number }).code === 4001)
    if (rejected) return 'Request rejected in the wallet.'
    const reason = e.walk((x) => typeof (x as { reason?: unknown }).reason === 'string') as (Error & { reason: string }) | null
    if (reason) return reason.reason
    return e.shortMessage || e.message
  }
  if (e instanceof Error) return e.message
  return String(e)
}
