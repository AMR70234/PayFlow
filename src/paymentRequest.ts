import { isAddress } from 'viem'

/** The contract rejects descriptions over 280 bytes. */
export const MAX_NOTE_BYTES = 280

const AMOUNT_RE = /^\d{1,12}(\.\d{1,6})?$/
const encoder = new TextEncoder()

export interface PaymentRequest {
  recipient: string
  amount: string
  description: string
}

export function isValidAmount(value: string): boolean {
  return AMOUNT_RE.test(value) && Number(value) > 0
}

/** Trim a note so it fits the contract's byte limit. */
export function clampNote(value: string): string {
  let out = value
  while (encoder.encode(out).length > MAX_NOTE_BYTES) out = out.slice(0, -1)
  return out
}

/**
 * Read a payment request from a URL query string. Every value is validated:
 * a bad address, amount or note is dropped instead of being passed on.
 */
export function parsePaymentRequest(search: string): PaymentRequest | undefined {
  const params = new URLSearchParams(search)
  const to = params.get('to') ?? ''
  const amount = params.get('amount') ?? ''
  const note = clampNote((params.get('note') ?? '').trim())

  const recipient = isAddress(to) ? to : ''
  const validAmount = isValidAmount(amount) ? amount : ''
  if (!recipient && !validAmount && !note) return undefined
  return { recipient, amount: validAmount, description: note }
}

export function buildRequestQuery(request: PaymentRequest): string {
  const params = new URLSearchParams()
  params.set('to', request.recipient)
  params.set('amount', request.amount)
  if (request.description) params.set('note', request.description)
  return params.toString()
}
