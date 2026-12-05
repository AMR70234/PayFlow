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

/** Replaces the first limit on networks that have the arbiter contract. */
export const ARBITER_LIMIT =
  'An arbiter is optional. Without one, the payer alone decides when to release, so the recipient trusts the payer. With one, either party can freeze a funded payment and the arbiter can split the money in any proportion, so only agree to an arbiter you trust.'

export const ARBITER_FLOW = [
  'When you create a payment you can name an arbiter. The recipient has to accept that exact address before the payer can deposit.',
  'While a payment is Funded, either party can open a dispute. That freezes the money. A released payment can no longer be disputed.',
  'The arbiter chooses what share of the money the recipient gets, from 0% to 100%. The payer gets the rest. The arbiter never receives any of the money.',
  'Each party then withdraws their own share, so a problem with one address cannot block the other.',
  'If the arbiter has not decided after 14 days, either party can propose a replacement and the other party accepts it. After 28 days with no decision, either party can split the money 50/50.',
]

export const IDEAS = [
  'An independent security audit of the final contract',
  'The arbiter on Mainnet, after an independent review (it works on Testnet now)',
  'Milestone payments',
  'Notifications when a payment changes status',
]
