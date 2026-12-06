import { availableActions, type ActionId, type PaymentV2 } from './paymentActions'
import { PaymentStatus } from './status'

/** The part of a listed payment that decides whether something waits for the wallet. */
export interface AttentionInput {
  role: 'payer' | 'recipient' | 'arbiter'
  status: PaymentStatus
  /** Needed for the first contract, where a payment that expired unfunded needs nothing from anyone. */
  deadline?: bigint
  v2?: PaymentV2
}

/** Short labels for the actions that are worth interrupting someone for, most urgent first. */
const REASONS: [ActionId, string][] = [
  ['resolve', 'Decide the dispute'],
  ['claim', 'Claim your USDC'],
  ['withdraw', 'Withdraw your share'],
  ['acceptArbiter', 'Review the arbiter'],
  ['acceptReplacement', 'Review the proposed arbiter'],
  ['fallbackSplit', 'The 50/50 split is available'],
  ['fund', 'Deposit USDC'],
  ['release', 'Release when the work is done'],
  ['refund', 'Refund is available'],
]

/** What is waiting for this wallet on a payment, or undefined when nothing needs doing. */
export function attentionReason(p: AttentionInput, address: string | undefined, now: number): string | undefined {
  if (p.v2) {
    const enabled = new Set(availableActions(p.v2, address, now).filter((a) => a.enabled).map((a) => a.id))
    return REASONS.find(([id]) => enabled.has(id))?.[1]
  }
  if (p.role === 'payer' && p.status === PaymentStatus.Created) {
    return p.deadline !== undefined && BigInt(now) > p.deadline ? undefined : 'Deposit USDC'
  }
  if (p.role === 'payer' && p.status === PaymentStatus.Funded) return 'Release when the work is done'
  if (p.role === 'recipient' && p.status === PaymentStatus.Released) return 'Claim your USDC'
  return undefined
}
