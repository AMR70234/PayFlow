/**
 * Checks that the interface offers exactly the actions the V2 contract allows.
 * Run: bun run test:logic
 */
import assert from 'node:assert/strict'
import {
  availableActions,
  decisionDeadline,
  fallbackAvailableAt,
  recipientShare,
  ZERO_ADDRESS,
  DECISION_PERIOD_SECONDS,
  FALLBACK_PERIOD_SECONDS,
  RECLAIM_WINDOW_SECONDS,
  type ActionState,
  type PaymentV2,
} from '../src/paymentActions'
import { PaymentStatus } from '../src/status'
import { nextStep } from '../src/nextStep'
import { attentionReason } from '../src/attention'

const PAYER = '0x1111111111111111111111111111111111111111'
const RECIPIENT = '0x2222222222222222222222222222222222222222'
const ARBITER = '0x3333333333333333333333333333333333333333'
const OTHER = '0x4444444444444444444444444444444444444444'
const NEW_ARBITER = '0x5555555555555555555555555555555555555555'
const NOW = 2_000_000_000

function payment(over: Partial<PaymentV2>): PaymentV2 {
  return {
    id: 1n,
    payer: PAYER,
    recipient: RECIPIENT,
    amount: 100_000_000n,
    description: 'test',
    deadline: BigInt(NOW + 3600),
    status: PaymentStatus.Created,
    createdAt: BigInt(NOW - 100),
    releasedAt: 0n,
    arbiter: ZERO_ADDRESS,
    arbiterAccepted: false,
    arbiterSince: 0n,
    disputedAt: 0n,
    pendingArbiter: ZERO_ADDRESS,
    pendingProposer: ZERO_ADDRESS,
    payerOwed: 0n,
    recipientOwed: 0n,
    ...over,
  }
}

/** Compact summary: enabled actions as "id", disabled ones as "id!". */
function summary(actions: ActionState[]): string {
  return actions.map((a) => (a.enabled ? a.id : `${a.id}!`)).join(',')
}

let passed = 0
function check(name: string, actual: string, expected: string) {
  assert.equal(actual, expected, name)
  passed++
}

// ── Created ────────────────────────────────────────────────────────────────
check('payer, no arbiter', summary(availableActions(payment({}), PAYER, NOW)), 'setArbiter,fund')
check('recipient, no arbiter', summary(availableActions(payment({}), RECIPIENT, NOW)), '')
check('stranger sees nothing', summary(availableActions(payment({}), OTHER, NOW)), '')
check('disconnected sees nothing', summary(availableActions(payment({}), undefined, NOW)), '')
check(
  'payer waits for acceptance',
  summary(availableActions(payment({ arbiter: ARBITER }), PAYER, NOW)),
  'setArbiter,fund!',
)
check(
  'recipient can accept proposed arbiter',
  summary(availableActions(payment({ arbiter: ARBITER }), RECIPIENT, NOW)),
  'acceptArbiter',
)
check(
  'accepted arbiter unlocks funding',
  summary(availableActions(payment({ arbiter: ARBITER, arbiterAccepted: true }), PAYER, NOW)),
  'setArbiter,fund',
)
check(
  'nothing to accept once accepted',
  summary(availableActions(payment({ arbiter: ARBITER, arbiterAccepted: true }), RECIPIENT, NOW)),
  '',
)
check('arbiter has no action before funding', summary(availableActions(payment({ arbiter: ARBITER }), ARBITER, NOW)), '')
check('funding at the deadline second is allowed', summary(availableActions(payment({ deadline: BigInt(NOW) }), PAYER, NOW)), 'setArbiter,fund')
check('funding one second late is not', summary(availableActions(payment({ deadline: BigInt(NOW - 1) }), PAYER, NOW)), 'fund!')

// ── Funded ─────────────────────────────────────────────────────────────────
const funded = (over: Partial<PaymentV2> = {}) => payment({ status: PaymentStatus.Funded, ...over })
check('payer before deadline, no arbiter', summary(availableActions(funded(), PAYER, NOW)), 'release,refund!,openDispute!')
check('payer after deadline', summary(availableActions(funded({ deadline: BigInt(NOW - 1) }), PAYER, NOW)), 'release,refund,openDispute!')
check('refund is not open at the deadline second', summary(availableActions(funded({ deadline: BigInt(NOW) }), PAYER, NOW)), 'release,refund!,openDispute!')
check('recipient, no arbiter', summary(availableActions(funded(), RECIPIENT, NOW)), 'openDispute!')
const fundedArb = funded({ arbiter: ARBITER, arbiterAccepted: true })
check('payer can dispute with arbiter', summary(availableActions(fundedArb, PAYER, NOW)), 'release,refund!,openDispute')
check('recipient can dispute with arbiter', summary(availableActions(fundedArb, RECIPIENT, NOW)), 'openDispute')
check('arbiter cannot dispute', summary(availableActions(fundedArb, ARBITER, NOW)), '')

// ── Released: no disputes ─────────────────────────────────────────────────
const released = (over: Partial<PaymentV2> = {}) =>
  payment({ status: PaymentStatus.Released, releasedAt: BigInt(NOW - 100), arbiter: ARBITER, arbiterAccepted: true, ...over })
check('recipient claims', summary(availableActions(released(), RECIPIENT, NOW)), 'claim')
check('payer cannot reclaim yet, cannot dispute', summary(availableActions(released(), PAYER, NOW)), 'reclaim!')
const day30 = BigInt(NOW - RECLAIM_WINDOW_SECONDS)
check('reclaim opens at exactly 30 days', summary(availableActions(released({ releasedAt: day30 }), PAYER, NOW)), 'reclaim')
check('reclaim one second early', summary(availableActions(released({ releasedAt: day30 + 1n }), PAYER, NOW)), 'reclaim!')

// ── Disputed ──────────────────────────────────────────────────────────────
const disputed = (over: Partial<PaymentV2> = {}) =>
  payment({
    status: PaymentStatus.Disputed,
    arbiter: ARBITER,
    arbiterAccepted: true,
    disputedAt: BigInt(NOW - 100),
    arbiterSince: BigInt(NOW - 100),
    ...over,
  })
check('arbiter decides', summary(availableActions(disputed(), ARBITER, NOW)), 'resolve')
check('parties wait early on', summary(availableActions(disputed(), PAYER, NOW)), 'proposeReplacement!,fallbackSplit!')
check('stranger sees nothing', summary(availableActions(disputed(), OTHER, NOW)), '')
const day14 = BigInt(NOW - DECISION_PERIOD_SECONDS)
check('replacement opens at 14 days', summary(availableActions(disputed({ arbiterSince: day14 }), RECIPIENT, NOW)), 'proposeReplacement,fallbackSplit!')
check('replacement one second early', summary(availableActions(disputed({ arbiterSince: day14 + 1n }), RECIPIENT, NOW)), 'proposeReplacement!,fallbackSplit!')
const day28 = BigInt(NOW - FALLBACK_PERIOD_SECONDS)
check('fallback opens at 28 days', summary(availableActions(disputed({ arbiterSince: day28 }), PAYER, NOW)), 'proposeReplacement,fallbackSplit')
check('fallback one second early', summary(availableActions(disputed({ arbiterSince: day28 + 1n }), PAYER, NOW)), 'proposeReplacement,fallbackSplit!')
const pending = { arbiterSince: day14, pendingArbiter: NEW_ARBITER, pendingProposer: PAYER }
check('proposer cannot accept own proposal', summary(availableActions(disputed(pending), PAYER, NOW)), 'proposeReplacement,fallbackSplit!')
check('the other party can accept', summary(availableActions(disputed(pending), RECIPIENT, NOW)), 'proposeReplacement,acceptReplacement,fallbackSplit!')
check('old arbiter can still decide meanwhile', summary(availableActions(disputed(pending), ARBITER, NOW)), 'resolve')
check('dates', `${decisionDeadline(disputed({ arbiterSince: 10n }))}/${fallbackAvailableAt(disputed({ arbiterSince: 10n }))}`, `${10 + DECISION_PERIOD_SECONDS}/${10 + FALLBACK_PERIOD_SECONDS}`)
check('no dates when not disputed', `${decisionDeadline(funded())}/${fallbackAvailableAt(funded())}`, '0/0')

// ── Resolved ──────────────────────────────────────────────────────────────
const resolved = (over: Partial<PaymentV2> = {}) =>
  payment({ status: PaymentStatus.Resolved, arbiter: ARBITER, arbiterAccepted: true, payerOwed: 40n, recipientOwed: 60n, ...over })
check('payer withdraws own share', summary(availableActions(resolved(), PAYER, NOW)), 'withdraw')
check('recipient withdraws own share', summary(availableActions(resolved(), RECIPIENT, NOW)), 'withdraw')
check('empty share cannot be withdrawn', summary(availableActions(resolved({ recipientOwed: 0n }), RECIPIENT, NOW)), 'withdraw!')
check('arbiter has no payout', summary(availableActions(resolved(), ARBITER, NOW)), '')

// ── Final states ──────────────────────────────────────────────────────────
check('claimed is final', summary(availableActions(payment({ status: PaymentStatus.Claimed }), PAYER, NOW)), '')
check('refunded is final', summary(availableActions(payment({ status: PaymentStatus.Refunded }), RECIPIENT, NOW)), '')

// ── Address matching ignores letter case ─────────────────────────────────
check('mixed-case viewer matches', summary(availableActions(payment({}), PAYER.toUpperCase().replace('0X', '0x'), NOW)), 'setArbiter,fund')

// ── Share maths ───────────────────────────────────────────────────────────
assert.equal(recipientShare(100n, 3333n), 33n)
assert.equal(recipientShare(100_000_001n, 5000n), 50_000_000n)
assert.equal(recipientShare(1n, 9999n), 0n)
assert.equal(recipientShare(1n, 10000n), 1n)
assert.equal(recipientShare(123456789n, 0n), 0n)
passed += 5


// ---- plain-language next step and what needs attention -------------------------------------------------
const fmt = (t: number) => `T${t - NOW}`
const step = (p: PaymentV2, who: string | undefined, now = NOW) => nextStep(p, who, now, fmt)

// Created with an unaccepted arbiter: the payer waits, the recipient is asked to review
{
  const p = payment({ arbiter: ARBITER })
  assert.match(step(p, PAYER).title, /Waiting for the recipient/)
  assert.match(step(p, RECIPIENT).title, /review the arbiter/)
  assert.match(step(p, ARBITER).title, /proposed arbiter/)
  assert.match(step(payment({}), PAYER).title, /deposit/)
  assert.match(step(payment({}), RECIPIENT).title, /Waiting for the payer/)
  assert.match(step(payment({ deadline: BigInt(NOW - 1) }), PAYER).title, /expired/)
  passed += 7
}
// Funded and Released
{
  const f = payment({ status: PaymentStatus.Funded, arbiter: ARBITER, arbiterAccepted: true })
  assert.match(step(f, PAYER).title, /locked/)
  assert.match(step(f, RECIPIENT).title, /locked for you/)
  assert.match(step(f, ARBITER).title, /No decision/)
  const r = payment({ status: PaymentStatus.Released, releasedAt: BigInt(NOW) })
  assert.match(step(r, RECIPIENT).title, /claim/)
  assert.ok(step(r, PAYER).text.includes(`T${RECLAIM_WINDOW_SECONDS}`), 'reclaim date is shown')
  passed += 5
}
// Disputed: the arbiter decides, the parties wait, replace, then split
{
  const since = NOW - 100
  const d = payment({ status: PaymentStatus.Disputed, arbiter: ARBITER, arbiterAccepted: true, arbiterSince: BigInt(since) })
  assert.match(step(d, ARBITER).title, /decide/)
  assert.match(step(d, PAYER).title, /Waiting for the arbiter/)
  assert.match(step(d, PAYER, since + DECISION_PERIOD_SECONDS).title, /late/)
  assert.match(step(d, RECIPIENT, since + FALLBACK_PERIOD_SECONDS).title, /50\/50/)
  const pending = { ...d, pendingArbiter: NEW_ARBITER, pendingProposer: PAYER }
  assert.match(step(pending, PAYER, since + DECISION_PERIOD_SECONDS).title, /Waiting for the other party/)
  assert.match(step(pending, RECIPIENT, since + DECISION_PERIOD_SECONDS).title, /review the proposed arbiter/)
  passed += 6
}
// Resolved and finished
{
  const r = payment({ status: PaymentStatus.Resolved, arbiter: ARBITER, payerOwed: 600_000n, recipientOwed: 0n })
  assert.ok(step(r, PAYER).text.includes('0.6 USDC'))
  assert.match(step(r, RECIPIENT).title, /withdrawn/)
  assert.match(step(r, ARBITER).title, /decided/)
  assert.match(step(payment({ status: PaymentStatus.Claimed }), PAYER).title, /Finished/)
  assert.match(step(payment({ status: PaymentStatus.Refunded }), OTHER).title, /Finished/)
  assert.match(step(payment({ status: PaymentStatus.Funded }), OTHER).title, /viewing/)
  assert.match(step(payment({ status: PaymentStatus.Funded }), undefined).title, /viewing/)
  passed += 7
}
// Needs attention, for both contract versions
{
  const base = { role: 'payer' as const, status: PaymentStatus.Created }
  assert.equal(attentionReason(base, PAYER, NOW), 'Deposit USDC')
  assert.equal(attentionReason({ role: 'payer', status: PaymentStatus.Funded }, PAYER, NOW), 'Release when the work is done')
  assert.equal(attentionReason({ role: 'recipient', status: PaymentStatus.Released }, RECIPIENT, NOW), 'Claim your USDC')
  assert.equal(attentionReason({ role: 'recipient', status: PaymentStatus.Created }, RECIPIENT, NOW), undefined)
  const d = payment({ status: PaymentStatus.Disputed, arbiter: ARBITER, arbiterAccepted: true, arbiterSince: BigInt(NOW - 100) })
  assert.equal(attentionReason({ role: 'arbiter', status: d.status, v2: d }, ARBITER, NOW), 'Decide the dispute')
  assert.equal(attentionReason({ role: 'payer', status: d.status, v2: d }, PAYER, NOW), undefined)
  const late = NOW - 100 + FALLBACK_PERIOD_SECONDS
  assert.equal(attentionReason({ role: 'payer', status: d.status, v2: d }, PAYER, late), 'The 50/50 split is available')
  const res = payment({ status: PaymentStatus.Resolved, arbiter: ARBITER, recipientOwed: 5n })
  assert.equal(attentionReason({ role: 'recipient', status: res.status, v2: res }, RECIPIENT, NOW), 'Withdraw your share')
  assert.equal(attentionReason({ role: 'payer', status: res.status, v2: res }, PAYER, NOW), undefined)
  const wait = payment({ arbiter: ARBITER })
  assert.equal(attentionReason({ role: 'recipient', status: wait.status, v2: wait }, RECIPIENT, NOW), 'Review the arbiter')
  passed += 10
}


// A payment that expired before the deposit can never be funded: nothing is offered for it
{
  const expired = payment({ arbiter: ARBITER, deadline: BigInt(NOW - 10) })
  assert.deepEqual(availableActions(expired, RECIPIENT, NOW).map((a) => a.id), [])
  assert.deepEqual(availableActions(expired, PAYER, NOW).map((a) => a.id), ['fund'])
  assert.equal(availableActions(expired, PAYER, NOW)[0].enabled, false)
  assert.equal(attentionReason({ role: 'recipient', status: expired.status, v2: expired }, RECIPIENT, NOW), undefined)
  assert.equal(attentionReason({ role: 'payer', status: expired.status, v2: expired }, PAYER, NOW), undefined)
  assert.equal(attentionReason({ role: 'payer', status: PaymentStatus.Created, deadline: BigInt(NOW - 10) }, PAYER, NOW), undefined)
  assert.equal(attentionReason({ role: 'payer', status: PaymentStatus.Created, deadline: BigInt(NOW + 10) }, PAYER, NOW), 'Deposit USDC')
  passed += 7
}

console.log(`${passed} checks passed`)
