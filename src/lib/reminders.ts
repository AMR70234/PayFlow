import { formatUnits } from 'viem'
import { PaymentStatus } from '../status'

const DAY = 86_400
const RECLAIM_WINDOW = 30 * DAY
const DECISION_PERIOD = 14 * DAY
const FALLBACK_PERIOD = 28 * DAY

/** What a reminder needs to know about a payment. Works for both contracts. */
export interface ReminderInput {
  version: 1 | 2
  id: bigint
  status: PaymentStatus
  role: 'payer' | 'recipient' | 'arbiter'
  amount: bigint
  description: string
  deadline: bigint
  releasedAt?: bigint
  /** Start of the arbiter's decision period (V2 disputes). */
  arbiterSince?: bigint
}

export interface Reminder {
  /** Stable name so importing the same file twice does not duplicate the event. */
  kind: string
  title: string
  /** When it happens, in seconds. */
  at: number
  details: string
}

/** The moments worth a reminder for this person, in the future only. */
export function remindersFor(p: ReminderInput, now: number): Reminder[] {
  const out: Reminder[] = []
  const tag = `PayFlow #${p.id}`
  const amount = `${formatUnits(p.amount, 6)} USDC`
  const add = (kind: string, title: string, at: number, details: string) => {
    if (at > now) out.push({ kind, title: `${tag}: ${title}`, at, details: `${amount}. ${details}` })
  }
  const deadline = Number(p.deadline)

  switch (p.status) {
    case PaymentStatus.Created:
      add(
        'deadline',
        p.role === 'payer' ? 'last moment to deposit' : 'deposit deadline',
        deadline,
        'After this the payment can no longer be funded.',
      )
      break
    case PaymentStatus.Funded:
      add(
        'deadline',
        p.role === 'payer' ? 'refund opens' : 'deadline: the payer can refund',
        deadline,
        'After the deadline the payer can take the money back if it was not released.',
      )
      break
    case PaymentStatus.Released:
      if (p.releasedAt !== undefined && p.releasedAt > 0n) {
        const at = Number(p.releasedAt) + RECLAIM_WINDOW
        add(
          'reclaim',
          p.role === 'recipient' ? 'claim before the payer can reclaim' : 'unclaimed funds can be reclaimed',
          at,
          'Thirty days after the release the payer can recover USDC the recipient has not claimed.',
        )
      }
      break
    case PaymentStatus.Disputed:
      if (p.arbiterSince !== undefined && p.arbiterSince > 0n) {
        const since = Number(p.arbiterSince)
        add(
          'replace',
          p.role === 'arbiter' ? 'your decision period ends' : 'a replacement arbiter can be proposed',
          since + DECISION_PERIOD,
          'The arbiter had 14 days to decide.',
        )
        add('fallback', 'the 50/50 split opens', since + FALLBACK_PERIOD, 'If there is still no decision, either side can split the money evenly.')
      }
      break
    default:
      break
  }
  return out
}

// ---- iCalendar file --------------------------------------------------------------------------------------------

/** Escape text for an iCalendar value. Control characters and line breaks are removed so nothing can inject extra fields. */
export function icsText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .trim()
}

function icsDate(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** One calendar file with an event for each reminder, each with an alert one hour before. */
export function buildIcs(
  reminders: readonly Reminder[],
  options: { network: string; version: 1 | 2; id: bigint; url: string; now: number },
): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PayFlow//Reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
  for (const r of reminders) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:payflow-${options.network}-v${options.version}-${options.id}-${r.kind}@payflow-escrow`,
      `DTSTAMP:${icsDate(options.now)}`,
      `DTSTART:${icsDate(r.at)}`,
      `DTEND:${icsDate(r.at + 1800)}`,
      `SUMMARY:${icsText(r.title)}`,
      `DESCRIPTION:${icsText(`${r.details} ${options.url}`)}`,
      'BEGIN:VALARM',
      'TRIGGER:-PT1H',
      'ACTION:DISPLAY',
      `DESCRIPTION:${icsText(r.title)}`,
      'END:VALARM',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return `${lines.join('\r\n')}\r\n`
}
