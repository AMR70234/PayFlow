import { PaymentStatus } from '../status'

/** The few fields of a payment the public profile needs. */
export interface ProfileItem {
  role: 'payer' | 'recipient' | 'arbiter'
  status: PaymentStatus
  amount: bigint
  createdAt: bigint
}

export interface ProfileSummary {
  /** Payments where this address is a party or the arbiter. */
  total: number
  asRecipient: {
    count: number
    /** Claimed by this address. */
    paidOut: number
    paidOutVolume: bigint
    /** Returned to the payer instead of being paid out. */
    refunded: number
    /** Locked in escrow or released, not finished yet. */
    inProgress: number
    /** Opened a dispute at some point (open or decided). */
    disputed: number
  }
  asPayer: {
    count: number
    /** Paid out to the recipient. */
    completed: number
    completedVolume: bigint
    refunded: number
    inProgress: number
    disputed: number
    /** Created but never funded. */
    notFunded: number
  }
  asArbiter: { count: number; decided: number }
  firstActivity?: bigint
  lastActivity?: bigint
}

const IN_PROGRESS = new Set([PaymentStatus.Funded, PaymentStatus.Released])
const DISPUTED = new Set([PaymentStatus.Disputed, PaymentStatus.Resolved])

/**
 * Turns a list of payments into plain counts and totals.
 * It only counts facts that are stored on the chain; it makes no judgement about the person.
 */
export function summarizeProfile(items: readonly ProfileItem[]): ProfileSummary {
  const out: ProfileSummary = {
    total: items.length,
    asRecipient: { count: 0, paidOut: 0, paidOutVolume: 0n, refunded: 0, inProgress: 0, disputed: 0 },
    asPayer: { count: 0, completed: 0, completedVolume: 0n, refunded: 0, inProgress: 0, disputed: 0, notFunded: 0 },
    asArbiter: { count: 0, decided: 0 },
  }

  for (const p of items) {
    if (out.firstActivity === undefined || p.createdAt < out.firstActivity) out.firstActivity = p.createdAt
    if (out.lastActivity === undefined || p.createdAt > out.lastActivity) out.lastActivity = p.createdAt

    if (p.role === 'recipient') {
      const r = out.asRecipient
      r.count += 1
      if (p.status === PaymentStatus.Claimed) {
        r.paidOut += 1
        r.paidOutVolume += p.amount
      } else if (p.status === PaymentStatus.Refunded) r.refunded += 1
      else if (IN_PROGRESS.has(p.status)) r.inProgress += 1
      if (DISPUTED.has(p.status)) r.disputed += 1
    } else if (p.role === 'payer') {
      const r = out.asPayer
      r.count += 1
      if (p.status === PaymentStatus.Claimed) {
        r.completed += 1
        r.completedVolume += p.amount
      } else if (p.status === PaymentStatus.Refunded) r.refunded += 1
      else if (IN_PROGRESS.has(p.status)) r.inProgress += 1
      else if (p.status === PaymentStatus.Created) r.notFunded += 1
      if (DISPUTED.has(p.status)) r.disputed += 1
    } else {
      out.asArbiter.count += 1
      if (p.status === PaymentStatus.Resolved) out.asArbiter.decided += 1
    }
  }
  return out
}
