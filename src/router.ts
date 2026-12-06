/**
 * Tiny hash router. Every page has a shareable address such as `#/docs`, `#/payment/2` (first contract)
 * or `#/payment/v2/2` (arbiter contract).
 * A hash route needs no server configuration, so it works on any static host.
 */
export type View =
  | { page: 'dashboard' }
  | { page: 'create' }
  | { page: 'request' }
  | { page: 'detail'; paymentId: bigint; version: 1 | 2 }
  | { page: 'my-payments' }
  | { page: 'docs' }
  | { page: 'profile'; address: string }

const MAX_ID_DIGITS = 12

function isId(value: string): boolean {
  return /^\d+$/.test(value) && value.length <= MAX_ID_DIGITS && BigInt(value) > 0n
}

export function viewFromHash(hash: string): View {
  const [head = '', arg = '', arg2 = ''] = hash.replace(/^#\/?/, '').split('/')
  switch (head) {
    case 'create':
      return { page: 'create' }
    case 'request':
      return { page: 'request' }
    case 'payments':
      return { page: 'my-payments' }
    case 'docs':
      return { page: 'docs' }
    case 'u':
      // A profile address must be exactly 0x plus 40 hex digits, nothing else.
      return /^0x[0-9a-fA-F]{40}$/.test(arg) ? { page: 'profile', address: arg } : { page: 'dashboard' }
    case 'payment':
      // Only plain positive integers are accepted, so a crafted link cannot feed anything else to the contract.
      if (isId(arg)) return { page: 'detail', paymentId: BigInt(arg), version: 1 }
      if (arg === 'v2' && isId(arg2)) return { page: 'detail', paymentId: BigInt(arg2), version: 2 }
      return { page: 'dashboard' }
    default:
      return { page: 'dashboard' }
  }
}

export function hashFromView(view: View): string {
  switch (view.page) {
    case 'create':
      return '#/create'
    case 'request':
      return '#/request'
    case 'my-payments':
      return '#/payments'
    case 'docs':
      return '#/docs'
    case 'profile':
      return `#/u/${view.address}`
    case 'detail':
      return view.version === 2
        ? `#/payment/v2/${view.paymentId.toString()}`
        : `#/payment/${view.paymentId.toString()}`
    default:
      return '#/'
  }
}
