/**
 * What each person can do with a V2 payment, mirroring the contract's own checks.
 * Pure functions with no imports from the app, so they can be tested directly.
 * The contract stays the final judge: these only decide which buttons to offer and why one is off.
 */
import { PaymentStatus } from './status'

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
export const BPS = 10_000n
export const DECISION_PERIOD_SECONDS = 14 * 24 * 60 * 60
export const FALLBACK_PERIOD_SECONDS = 28 * 24 * 60 * 60
export const RECLAIM_WINDOW_SECONDS = 30 * 24 * 60 * 60

/** The V2 payment record, as returned by getPayment. */
export interface PaymentV2 {
  id: bigint
  payer: string
  recipient: string
  amount: bigint
  description: string
  deadline: bigint
  status: PaymentStatus
  createdAt: bigint
  releasedAt: bigint
  arbiter: string
  arbiterAccepted: boolean
  arbiterSince: bigint
  disputedAt: bigint
  pendingArbiter: string
  pendingProposer: string
  payerOwed: bigint
  recipientOwed: bigint
}

export type ActionId =
  | 'setArbiter'
  | 'acceptArbiter'
  | 'fund'
  | 'release'
  | 'refund'
  | 'claim'
  | 'reclaim'
  | 'openDispute'
  | 'resolve'
  | 'proposeReplacement'
  | 'acceptReplacement'
  | 'fallbackSplit'
  | 'withdraw'

export interface ActionState {
  id: ActionId
  enabled: boolean
  /** Why the action is off, or something worth knowing before using it. */
  hint?: string
}

export interface Roles {
  payer: boolean
  recipient: boolean
  arbiter: boolean
  /** Payer or recipient. */
  party: boolean
}

export function sameAddress(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase()
}

export function hasArbiter(p: PaymentV2): boolean {
  return !sameAddress(p.arbiter, ZERO_ADDRESS)
}

export function hasPendingReplacement(p: PaymentV2): boolean {
  return !sameAddress(p.pendingArbiter, ZERO_ADDRESS)
}

export function getRoles(p: PaymentV2, viewer: string | undefined): Roles {
  const payer = sameAddress(p.payer, viewer)
  const recipient = sameAddress(p.recipient, viewer)
  const arbiter = hasArbiter(p) && sameAddress(p.arbiter, viewer)
  return { payer, recipient, arbiter, party: payer || recipient }
}

/** floor(amount * recipientBps / 10000): the recipient's share. The payer gets the rest. */
export function recipientShare(amount: bigint, recipientBps: bigint): bigint {
  return (amount * recipientBps) / BPS
}

/** When the arbiter's decision period ends (replacement can be proposed). Zero if not disputed. */
export function decisionDeadline(p: PaymentV2): number {
  return p.status === PaymentStatus.Disputed ? Number(p.arbiterSince) + DECISION_PERIOD_SECONDS : 0
}

/** When the 50/50 fallback opens. Zero if not disputed. */
export function fallbackAvailableAt(p: PaymentV2): number {
  return p.status === PaymentStatus.Disputed ? Number(p.arbiterSince) + FALLBACK_PERIOD_SECONDS : 0
}

/**
 * The actions this viewer can take on this payment right now.
 * `now` is a Unix timestamp in seconds. Actions that are not relevant to the viewer are left out;
 * relevant ones that are not possible yet are returned with `enabled: false` and a reason.
 */
export function availableActions(
  p: PaymentV2,
  viewer: string | undefined,
  now: number,
): ActionState[] {
  const r = getRoles(p, viewer)
  const out: ActionState[] = []
  const deadline = Number(p.deadline)

  switch (p.status) {
    case PaymentStatus.Created: {
      // Once the deadline has passed nobody can ever fund the payment, so changing or accepting an arbiter is pointless.
      // The contract would still allow it; we simply do not offer it.
      const expired = now > deadline
      if (r.payer) {
        if (!expired) out.push({ id: 'setArbiter', enabled: true })
        const waitingForArbiter = hasArbiter(p) && !p.arbiterAccepted
        out.push({
          id: 'fund',
          enabled: !expired && !waitingForArbiter,
          hint: expired
            ? 'The deadline has passed, so this payment can no longer be funded.'
            : waitingForArbiter
              ? 'The recipient must accept the arbiter before you can deposit.'
              : undefined,
        })
      }
      if (r.recipient && hasArbiter(p) && !p.arbiterAccepted && !expired) {
        out.push({ id: 'acceptArbiter', enabled: true })
      }
      break
    }

    case PaymentStatus.Funded: {
      if (r.payer) {
        out.push({ id: 'release', enabled: true })
        const open = now > deadline
        out.push({
          id: 'refund',
          enabled: open,
          hint: open ? undefined : 'A refund opens after the deadline.',
        })
      }
      if (r.party) {
        const ready = hasArbiter(p) && p.arbiterAccepted
        out.push({
          id: 'openDispute',
          enabled: ready,
          hint: ready ? undefined : 'Disputes need an arbiter that both of you accepted.',
        })
      }
      break
    }

    case PaymentStatus.Released: {
      if (r.recipient) out.push({ id: 'claim', enabled: true })
      if (r.payer) {
        const opensAt = Number(p.releasedAt) + RECLAIM_WINDOW_SECONDS
        const open = now >= opensAt
        out.push({
          id: 'reclaim',
          enabled: open,
          hint: open ? undefined : 'You can recover the funds only if they stay unclaimed for 30 days after release.',
        })
      }
      break
    }

    case PaymentStatus.Disputed: {
      if (r.arbiter) out.push({ id: 'resolve', enabled: true })
      if (r.party) {
        const decisionOver = now >= decisionDeadline(p)
        out.push({
          id: 'proposeReplacement',
          enabled: decisionOver,
          hint: decisionOver ? undefined : 'You can propose a replacement arbiter 14 days after the arbiter was set.',
        })
        if (hasPendingReplacement(p) && !sameAddress(p.pendingProposer, viewer)) {
          out.push({ id: 'acceptReplacement', enabled: true })
        }
        const fallbackOpen = now >= fallbackAvailableAt(p)
        out.push({
          id: 'fallbackSplit',
          enabled: fallbackOpen,
          hint: fallbackOpen ? undefined : 'A 50/50 split opens 28 days after the arbiter was set, if no decision is made.',
        })
      }
      break
    }

    case PaymentStatus.Resolved: {
      const owed = r.payer ? p.payerOwed : r.recipient ? p.recipientOwed : 0n
      if (r.party) {
        out.push({
          id: 'withdraw',
          enabled: owed > 0n,
          hint: owed > 0n ? undefined : 'You have no share left to withdraw.',
        })
      }
      break
    }

    case PaymentStatus.Claimed:
    case PaymentStatus.Refunded:
      break
  }
  return out
}
