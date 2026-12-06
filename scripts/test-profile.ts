import assert from 'node:assert/strict'
import { summarizeProfile, type ProfileItem } from '../src/lib/profile'
import { viewFromHash, hashFromView } from '../src/router'
import { PaymentStatus as S } from '../src/status'

let checks = 0
function ok(cond: boolean, msg: string) {
  checks += 1
  assert.ok(cond, msg)
}

const U = 1_000_000n
const item = (role: ProfileItem['role'], status: S, amount: bigint, createdAt = 100n): ProfileItem => ({
  role,
  status,
  amount,
  createdAt,
});

// Empty
{
  const s = summarizeProfile([])
  ok(s.total === 0 && s.firstActivity === undefined && s.lastActivity === undefined, 'empty profile has no dates')
  ok(s.asRecipient.count === 0 && s.asPayer.count === 0 && s.asArbiter.count === 0, 'empty counts')
}

// A recipient's record
{
  const s = summarizeProfile([
    item('recipient', S.Claimed, 5n * U, 100n),
    item('recipient', S.Claimed, 7n * U, 300n),
    item('recipient', S.Refunded, 2n * U, 200n),
    item('recipient', S.Funded, 3n * U, 400n),
    item('recipient', S.Released, 1n * U, 500n),
    item('recipient', S.Disputed, 4n * U, 600n),
    item('recipient', S.Resolved, 4n * U, 700n),
    item('recipient', S.Created, 9n * U, 800n),
  ])
  const r = s.asRecipient
  ok(r.count === 8, 'recipient count')
  ok(r.paidOut === 2 && r.paidOutVolume === 12n * U, 'recipient paid out and volume')
  ok(r.refunded === 1, 'recipient refunded')
  ok(r.inProgress === 2, 'recipient in progress is Funded + Released')
  ok(r.disputed === 2, 'recipient disputes are Disputed + Resolved')
  ok(s.firstActivity === 100n && s.lastActivity === 800n, 'activity dates')
  ok(s.asPayer.count === 0, 'no payer rows')
}

// A payer's record
{
  const s = summarizeProfile([
    item('payer', S.Claimed, 10n * U),
    item('payer', S.Refunded, 3n * U),
    item('payer', S.Created, 1n * U),
    item('payer', S.Funded, 2n * U),
    item('payer', S.Resolved, 6n * U),
  ])
  const p = s.asPayer
  ok(p.count === 5, 'payer count')
  ok(p.completed === 1 && p.completedVolume === 10n * U, 'payer completed')
  ok(p.refunded === 1 && p.notFunded === 1 && p.inProgress === 1 && p.disputed === 1, 'payer other buckets')
}

// An arbiter's record, and mixed roles
{
  const s = summarizeProfile([
    item('arbiter', S.Resolved, U),
    item('arbiter', S.Disputed, U),
    item('arbiter', S.Funded, U),
    item('payer', S.Claimed, 2n * U),
    item('recipient', S.Claimed, 3n * U),
  ])
  ok(s.asArbiter.count === 3 && s.asArbiter.decided === 1, 'arbiter decided counts only Resolved')
  ok(s.asPayer.completed === 1 && s.asRecipient.paidOut === 1, 'roles do not mix')
  ok(s.total === 5, 'total counts every row')
  // Arbiter payments are not money the arbiter received or paid
  ok(s.asPayer.completedVolume === 2n * U && s.asRecipient.paidOutVolume === 3n * U, 'volumes ignore the arbiter rows')
}

// Routes
{
  const a = '0x2338aB1b2C3d4E5f60718293a4b5C6d7E8f9a585'
  const v = viewFromHash(`#/u/${a}`)
  ok(v.page === 'profile' && v.page === 'profile' && v.address === a, 'profile route parses')
  ok(hashFromView(v) === `#/u/${a}`, 'profile route round-trips')
  ok(viewFromHash('#/u/0x123').page === 'dashboard', 'short address is rejected')
  ok(viewFromHash('#/u/not-an-address').page === 'dashboard', 'garbage is rejected')
  ok(viewFromHash(`#/u/${a}x`).page === 'dashboard', 'extra characters are rejected')
  ok(viewFromHash('#/u/0x2338aB1b2C3d4E5f60718293a4b5C6d7E8f9a58G').page === 'dashboard', 'non-hex is rejected')
  ok(viewFromHash('#/u/').page === 'dashboard', 'missing address is rejected')
}

console.log(`profile checks: ${checks} passed`)
