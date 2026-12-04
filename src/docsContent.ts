/** Static text for the Docs page. Keep it in line with contracts/PayFlowEscrow.sol. */

export const STATES = [
  {
    name: 'Awaiting Deposit',
    onchain: 'Created',
    meaning: 'The payment is recorded. No USDC has moved yet.',
    next: 'The payer deposits before the deadline.',
  },
  {
    name: 'Funded',
    onchain: 'Funded',
    meaning: 'The USDC is locked in the contract.',
    next: 'The payer releases it, or refunds it once the deadline has passed.',
  },
  {
    name: 'Released',
    onchain: 'Released',
    meaning: 'The payer approved. The recipient can claim.',
    next: 'The recipient claims, or the payer reclaims after 30 days.',
  },
  {
    name: 'Completed',
    onchain: 'Claimed',
    meaning: 'The recipient received the USDC.',
    next: 'Final. Nothing else can happen.',
  },
  {
    name: 'Refunded',
    onchain: 'Refunded',
    meaning: 'The USDC went back to the payer.',
    next: 'Final. Nothing else can happen.',
  },
]

export const RULES = [
  {
    fn: 'createPayment',
    who: 'Anyone (becomes the payer)',
    when: 'The recipient is not you or the zero address, the amount is above zero, the deadline is in the future and the description is at most 280 bytes.',
  },
  {
    fn: 'fundPayment',
    who: 'The payer',
    when: 'The payment is Awaiting Deposit and the deadline has not passed. Needs a prior USDC approval for the exact amount.',
  },
  {
    fn: 'releasePayment',
    who: 'The payer',
    when: 'The payment is Funded. This is not limited by the deadline.',
  },
  {
    fn: 'claimPayment',
    who: 'The recipient',
    when: 'The payment is Released. The USDC goes only to the recipient set at creation.',
  },
  {
    fn: 'refundPayment',
    who: 'The payer',
    when: 'The payment is still Funded and the deadline has passed.',
  },
  {
    fn: 'reclaimReleased',
    who: 'The payer',
    when: 'The payment is Released and 30 days have passed since the release.',
  },
]

export const LIMITS = [
  'There is no arbiter. The payer alone decides when to release, so the recipient trusts the payer to release once the work is done. The deadline only gives the payer a way out.',
  'After the deadline, a Funded payment can be refunded by the payer even if the recipient has already worked. Agree on a realistic deadline before the payer deposits.',
  'The contract has no owner, no pause and no upgrade path. A bug in it cannot be fixed in place, and a new version would be a new contract at a new address.',
  'It supports one token only: USDC. If USDC cannot be sent to an address (for example, a blocked address), a released payment cannot be claimed, which is why the payer can reclaim it after 30 days.',
  'USDC is also Arc\'s gas token. The app reads and shows USDC with six decimals, and your wallet needs a little USDC to pay network fees besides the payment amount.',
  'The contract has not had an independent security audit. Use small amounts.',
]

export const IDEAS = [
  'An independent security audit of the final contract',
  'An optional arbiter for disputes',
  'Milestone payments',
  'Notifications when a payment changes status',
]
