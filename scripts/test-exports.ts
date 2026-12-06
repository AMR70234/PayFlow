/**
 * Checks the address book, the spreadsheet export and the calendar reminders.
 * Run: bun run test:logic
 */
import assert from 'node:assert/strict'
import { MAX_LABELS, MAX_LABEL_LENGTH, labelFor, parseLabels, sanitizeLabel, withLabel } from '../src/lib/addressBook'
import { buildCsv, csvCell, CSV_HEADER, type ExportRow } from '../src/lib/exportCsv'
import { buildIcs, icsText, remindersFor, type ReminderInput } from '../src/lib/reminders'
import { PaymentStatus } from '../src/status'

let passed = 0
const ok = (cond: boolean, name: string) => {
  assert.ok(cond, name)
  passed++
}
const eq = (actual: unknown, expected: unknown, name: string) => {
  assert.equal(actual, expected, name)
  passed++
}

const A = '0x1111111111111111111111111111111111111111'
const B = '0x2222222222222222222222222222222222222222'

// ---- address book -------------------------------------------------------------------------------------------
eq(sanitizeLabel('  Sara   the\tclient\n'), 'Sara the client', 'spaces and control characters are cleaned')
eq(sanitizeLabel('x'.repeat(100)).length, MAX_LABEL_LENGTH, 'names are cut to the maximum length')
eq(sanitizeLabel('\u0000\u0007'), '', 'control characters alone leave an empty name')
{
  let labels = withLabel({}, A.toUpperCase().replace('0X', '0x'), 'Sara')
  eq(labelFor(labels, A), 'Sara', 'lookup ignores the case of the address')
  eq(labelFor(labels, undefined), undefined, 'no address, no name')
  labels = withLabel(labels, A, 'Sara K')
  eq(labelFor(labels, A), 'Sara K', 'a name can be changed')
  labels = withLabel(labels, A, '   ')
  eq(labelFor(labels, A), undefined, 'an empty name removes the entry')
  eq(Object.keys(labels).length, 0, 'nothing is left behind')
}
{
  let labels: Record<string, string> = {}
  for (let i = 0; i < MAX_LABELS + 5; i++) {
    const address = `0x${i.toString(16).padStart(40, '0')}`
    labels = { ...withLabel(labels, address, `n${i}`) }
  }
  eq(Object.keys(labels).length, MAX_LABELS, 'the address book has a maximum size')
}
eq(Object.keys(parseLabels(null)).length, 0, 'nothing stored')
eq(Object.keys(parseLabels('not json')).length, 0, 'broken storage is ignored')
eq(Object.keys(parseLabels('["a"]')).length, 0, 'an array is ignored')
eq(Object.keys(parseLabels(JSON.stringify({ [A]: 'Sara', '0xnope': 'x', [B]: 5 }))).length, 1, 'only valid entries are kept')
eq(parseLabels(JSON.stringify({ [A]: '  Sara\n' }))[A], 'Sara', 'stored names are cleaned again')

// ---- spreadsheet export -------------------------------------------------------------------------------------
eq(csvCell('plain'), 'plain', 'plain text is unchanged')
eq(csvCell('a,b'), '"a,b"', 'commas are quoted')
eq(csvCell('say "hi"'), '"say ""hi"""', 'quotes are doubled')
eq(csvCell('line1\nline2'), '"line1\nline2"', 'line breaks are quoted')
for (const bad of ['=SUM(A1)', '+1', '-1', '@cmd', '\tx']) {
  ok(csvCell(bad).startsWith("'") || csvCell(bad).startsWith('"\''), `formula start is defused: ${JSON.stringify(bad)}`)
}
eq(csvCell(5n), '5', 'numbers are written as they are')
{
  const rows: ExportRow[] = [
    {
      version: 2,
      id: 3n,
      role: 'payer',
      status: PaymentStatus.Resolved,
      amount: 1_500_000n,
      payer: A,
      recipient: B,
      arbiter: '0x3333333333333333333333333333333333333333',
      description: '=HYPERLINK("http://evil","click")',
      deadline: 1_800_000_000n,
      createdAt: 0n,
    },
    {
      version: 1,
      id: 1n,
      role: 'recipient',
      status: PaymentStatus.Claimed,
      amount: 100_000n,
      payer: A,
      recipient: B,
      description: 'plain, with comma',
      deadline: 1_800_000_000n,
      createdAt: 1_790_000_000n,
    },
  ]
  const csv = buildCsv(rows, 'testnet')
  const lines = csv.trimEnd().split('\r\n')
  eq(lines.length, 3, 'a header and two payments')
  eq(lines[0], CSV_HEADER.join(','), 'the header comes first')
  ok(lines[1].includes(",1.5,"), 'amount is written in USDC, not in raw units')
  ok(lines[1].includes('Resolved') && lines[1].includes('arbiter'), 'status and contract are named')
  ok(!lines[1].includes(',=HYPERLINK'), 'a formula in a description cannot start a cell')
  ok(lines[1].endsWith(',2027-01-15T08:00:00.000Z,'), 'a missing creation time is left empty')
  ok(lines[2].includes('"plain, with comma"'), 'a comma in a description is quoted')
  ok(lines[2].includes(',0.1,'), 'small amounts keep their decimals')
}

// ---- reminders ----------------------------------------------------------------------------------------------
const NOW = 1_800_000_000
const input = (over: Partial<ReminderInput>): ReminderInput => ({
  version: 2,
  id: 7n,
  status: PaymentStatus.Created,
  role: 'payer',
  amount: 2_000_000n,
  description: 'x',
  deadline: BigInt(NOW + 3600),
  ...over,
})
{
  const r = remindersFor(input({}), NOW)
  eq(r.length, 1, 'a created payment has its deposit deadline')
  eq(r[0].at, NOW + 3600, 'at the deadline')
  ok(r[0].title.includes('#7') && r[0].details.startsWith('2 USDC'), 'the title names the payment and the details the amount')
  eq(remindersFor(input({ deadline: BigInt(NOW - 1) }), NOW).length, 0, 'a deadline in the past gives nothing')
  eq(remindersFor(input({ status: PaymentStatus.Funded }), NOW)[0].title.includes('refund opens'), true, 'a funded payment: refund opens for the payer')
  eq(remindersFor(input({ status: PaymentStatus.Funded, role: 'recipient' }), NOW)[0].title.includes('payer can refund'), true, 'and the recipient is warned')
  eq(remindersFor(input({ status: PaymentStatus.Claimed }), NOW).length, 0, 'finished payments need none')
  const released = remindersFor(input({ status: PaymentStatus.Released, releasedAt: BigInt(NOW) }), NOW)
  eq(released[0].at, NOW + 30 * 86400, 'reclaim opens 30 days after the release')
  eq(remindersFor(input({ status: PaymentStatus.Released, releasedAt: 0n }), NOW).length, 0, 'no release time, no reminder')
  const dispute = remindersFor(input({ status: PaymentStatus.Disputed, arbiterSince: BigInt(NOW) }), NOW)
  eq(dispute.length, 2, 'a dispute has the replacement and the fallback dates')
  eq(dispute[0].at, NOW + 14 * 86400, 'replacement after 14 days')
  eq(dispute[1].at, NOW + 28 * 86400, 'fallback after 28 days')
  const arbiter = remindersFor(input({ status: PaymentStatus.Disputed, role: 'arbiter', arbiterSince: BigInt(NOW) }), NOW)
  ok(arbiter[0].title.includes('your decision period ends'), 'the arbiter sees their own deadline')
  eq(remindersFor(input({ status: PaymentStatus.Disputed, arbiterSince: BigInt(NOW - 20 * 86400) }), NOW).length, 1, 'only the dates still ahead are kept')
}

// ---- calendar file ------------------------------------------------------------------------------------------
eq(icsText('a,b;c\\d'), 'a\\,b\\;c\\\\d', 'separators are escaped')
eq(icsText('x\r\nBEGIN:VEVENT\nEND:VEVENT'), 'x  BEGIN:VEVENT END:VEVENT', 'line breaks cannot add fields')
{
  const reminders = remindersFor(input({ status: PaymentStatus.Disputed, arbiterSince: BigInt(NOW) }), NOW)
  const ics = buildIcs(reminders, { network: 'testnet', version: 2, id: 7n, url: 'https://example.com/#/payment/v2/7', now: NOW })
  ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'), 'a calendar wrapper with proper line endings')
  eq(ics.split('BEGIN:VEVENT').length - 1, 2, 'one event per reminder')
  eq(ics.split('BEGIN:VALARM').length - 1, 2, 'each with an alert')
  ok(/DTSTART:\d{8}T\d{6}Z/.test(ics), 'times are in UTC format')
  ok(ics.includes('UID:payflow-testnet-v2-7-replace@payflow-escrow'), 'ids are stable, so importing twice does not duplicate')
  const nasty = buildIcs([{ kind: 'x', title: 'a\r\nEND:VCALENDAR', at: NOW + 5, details: 'd' }], { network: 'n', version: 1, id: 1n, url: 'u', now: NOW })
  eq(nasty.split('\r\n').filter((line) => line === 'END:VCALENDAR').length, 1, 'text in a title cannot end the calendar early')
}

console.log(`${passed} checks passed`)
