import { formatUnits } from 'viem'
import { STATUS_NAMES } from '../status'

/** One payment as the export needs it. Works for both contracts. */
export interface ExportRow {
  version: 1 | 2
  id: bigint
  role: 'payer' | 'recipient' | 'arbiter'
  status: number
  amount: bigint
  payer: string
  recipient: string
  arbiter?: string
  description: string
  deadline: bigint
  createdAt: bigint
}

/**
 * Make one value safe for a spreadsheet. Text that starts with = + - @ or a tab could run as a formula when the
 * file is opened, and the description of a payment is written by somebody else, so it gets a leading apostrophe.
 */
export function csvCell(value: string | number | bigint): string {
  let text = String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`
  return text
}

const isoDate = (seconds: bigint) => (seconds > 0n ? new Date(Number(seconds) * 1000).toISOString() : '')

export const CSV_HEADER = [
  'network',
  'contract',
  'payment_id',
  'your_role',
  'status',
  'amount_usdc',
  'payer',
  'recipient',
  'arbiter',
  'description',
  'deadline_utc',
  'created_utc',
]

/** The whole file: a header line and one line per payment. */
export function buildCsv(rows: readonly ExportRow[], network: string): string {
  const lines = [CSV_HEADER.join(',')]
  for (const r of rows) {
    lines.push(
      [
        network,
        r.version === 2 ? 'arbiter' : 'first',
        r.id,
        r.role,
        STATUS_NAMES[r.status] ?? String(r.status),
        formatUnits(r.amount, 6),
        r.payer,
        r.recipient,
        r.arbiter ?? '',
        r.description,
        isoDate(r.deadline),
        isoDate(r.createdAt),
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return `${lines.join('\r\n')}\r\n`
}
