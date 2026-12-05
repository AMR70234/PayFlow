import { formatUnits } from 'viem'
import {
  DECISION_PERIOD_SECONDS,
  FALLBACK_PERIOD_SECONDS,
  RECLAIM_WINDOW_SECONDS,
  ZERO_ADDRESS,
  getRoles,
  type PaymentV2,
} from './paymentActions'
import { PaymentStatus } from './status'

export interface NextStep {
  title: string
  text: string
}

const usdc = (amount: bigint) => formatUnits(amount, 6)

/**
 * A plain-language answer to "what happens now?" for whoever is looking at an arbiter-contract payment.
 * Pure, so it can be tested without a browser. `fmtDate` turns a unix time into text for the screen.
 */
export function nextStep(
  p: PaymentV2,
  viewer: string | undefined,
  now: number,
  fmtDate: (unixSeconds: number) => string,
): NextStep {
  const r = getRoles(p, viewer)
  const hasArbiter = p.arbiter !== ZERO_ADDRESS
  const amount = `${usdc(p.amount)} USDC`
  const deadline = Number(p.deadline)

  switch (p.status) {
    case PaymentStatus.Created:
      if (now > deadline) {
        return {
          title: 'This payment expired',
          text: 'The deadline passed before a deposit was made, so it can no longer be funded. Create a new payment with a later deadline.',
        }
      }
      if (r.payer) {
        return hasArbiter && !p.arbiterAccepted
          ? {
              title: 'Waiting for the recipient',
              text: 'The recipient has to accept your arbiter before you can deposit. You can also change or remove the arbiter below.',
            }
          : {
              title: 'Your move: deposit',
              text: `Deposit ${amount} to start. The recipient is paid only after you release it. You have until ${fmtDate(deadline)}.`,
            }
      }
      if (r.recipient) {
        return hasArbiter && !p.arbiterAccepted
          ? {
              title: 'Your move: review the arbiter',
              text: 'The payer named an arbiter. If you accept, that person can split the money between you and the payer when you cannot agree. Only accept someone you trust.',
            }
          : { title: 'Waiting for the payer', text: 'The payer has not deposited yet. Nothing is locked.' }
      }
      if (r.arbiter) {
        return {
          title: 'You are the proposed arbiter',
          text: 'Nothing to do yet. You only act if the recipient accepts you, the payment is funded, and one of them opens a dispute.',
        }
      }
      break

    case PaymentStatus.Funded:
      if (r.payer) {
        return {
          title: 'Funds are locked',
          text: `Release ${amount} when the work is done. If you disagree and an arbiter was accepted, you can open a dispute. After ${fmtDate(deadline)} you can take a refund instead.`,
        }
      }
      if (r.recipient) {
        return {
          title: 'Funds are locked for you',
          text: `${amount} is held for you. The payer releases it when the work is done. If you disagree and an arbiter was accepted, you can open a dispute.`,
        }
      }
      if (r.arbiter) {
        return { title: 'No decision needed', text: 'You are only asked to act if one of the two parties opens a dispute.' }
      }
      break

    case PaymentStatus.Released:
      if (r.recipient) {
        return { title: 'Your move: claim', text: `${amount} was released to you. Claim it whenever you like.` }
      }
      if (r.payer) {
        return {
          title: 'Released to the recipient',
          text: `The recipient can claim ${amount} now. If they have not claimed it by ${fmtDate(Number(p.releasedAt) + RECLAIM_WINDOW_SECONDS)}, you can take it back.`,
        }
      }
      break

    case PaymentStatus.Disputed: {
      const replaceFrom = Number(p.arbiterSince) + DECISION_PERIOD_SECONDS
      const fallbackFrom = Number(p.arbiterSince) + FALLBACK_PERIOD_SECONDS
      if (r.arbiter) {
        return {
          title: 'Your move: decide',
          text: 'Choose what share of the money the recipient gets. The payer receives the rest. Your decision counts until a replacement arbiter is accepted or the 50/50 split is used.',
        }
      }
      if (r.party) {
        if (p.pendingArbiter !== ZERO_ADDRESS) {
          const mine = p.pendingProposer.toLowerCase() === (viewer ?? '').toLowerCase()
          return mine
            ? { title: 'Waiting for the other party', text: 'You proposed a replacement arbiter. They have to accept the same address.' }
            : { title: 'Your move: review the proposed arbiter', text: 'The other party proposed a replacement arbiter. Accept only if you trust that address.' }
        }
        if (now < replaceFrom) {
          return {
            title: 'Waiting for the arbiter',
            text: `The arbiter has until ${fmtDate(replaceFrom)} to decide. After that you can propose a replacement.`,
          }
        }
        if (now < fallbackFrom) {
          return {
            title: 'The arbiter is late',
            text: `You can propose a replacement arbiter, and the other party has to accept it. If nothing is decided by ${fmtDate(fallbackFrom)}, the money can be split 50/50.`,
          }
        }
        return { title: 'The 50/50 split is available', text: 'No decision was made in time. Either of you can now split the money equally.' }
      }
      break
    }

    case PaymentStatus.Resolved:
      if (r.payer || r.recipient) {
        const mine = r.payer ? p.payerOwed : p.recipientOwed
        return mine > 0n
          ? { title: 'Your move: withdraw', text: `Your share is ${usdc(mine)} USDC. Withdraw it whenever you like.` }
          : { title: 'You have withdrawn your share', text: 'Nothing more to do for you.' }
      }
      if (r.arbiter) return { title: 'You decided', text: 'Nothing more to do. The parties withdraw their own shares.' }
      break

    case PaymentStatus.Claimed:
      return { title: 'Finished', text: 'The recipient claimed the money.' }
    case PaymentStatus.Refunded:
      return { title: 'Finished', text: 'The money went back to the payer.' }
  }
  return {
    title: 'You are viewing this payment',
    text: 'Only the payer, the recipient and the arbiter can act on it.',
  }
}
