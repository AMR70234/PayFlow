/**
 * Tiny hash router. Every page has a shareable address such as `#/docs` or `#/payment/2`.
 * A hash route needs no server configuration, so it works on any static host.
 */
export type View =
  | { page: 'dashboard' }
  | { page: 'create' }
  | { page: 'request' }
  | { page: 'detail'; paymentId: bigint }
  | { page: 'my-payments' }
  | { page: 'docs' }

const MAX_ID_DIGITS = 12

export function viewFromHash(hash: string): View {
  const [head = '', arg = ''] = hash.replace(/^#\/?/, '').split('/')
  switch (head) {
    case 'create':
      return { page: 'create' }
    case 'request':
      return { page: 'request' }
    case 'payments':
      return { page: 'my-payments' }
    case 'docs':
      return { page: 'docs' }
    case 'payment':
      // Only plain positive integers are accepted, so a crafted link cannot feed anything else to the contract.
      if (/^\d+$/.test(arg) && arg.length <= MAX_ID_DIGITS && BigInt(arg) > 0n) {
        return { page: 'detail', paymentId: BigInt(arg) }
      }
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
    case 'detail':
      return `#/payment/${view.paymentId.toString()}`
    default:
      return '#/'
  }
}
