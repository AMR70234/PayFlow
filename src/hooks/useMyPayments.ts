import { useReadContract, useReadContracts } from 'wagmi'
import { PAYFLOW_ESCROW, TARGET_CHAIN_ID, type PaymentStruct } from '../contract'
import { PAYFLOW_ESCROW_V2 } from '../contractV2'
import { sameAddress, type PaymentV2 } from '../paymentActions'
import type { PaymentStatus } from '../status'

/** How often the lists check the chain again, so a page left open does not show an old state. */
const REFRESH_MS = 20_000

/** How many of the newest payments are read from each contract. */
export const MAX_PER_CONTRACT = 100

export type Role = 'payer' | 'recipient' | 'arbiter'

/** One payment from either contract, in a shape the lists can share. */
export interface ListedPayment {
  version: 1 | 2
  id: bigint
  payer: string
  recipient: string
  amount: bigint
  description: string
  deadline: bigint
  status: PaymentStatus
  createdAt: bigint
  /** How the connected wallet relates to it. */
  role: Role
  /** The full record for the arbiter contract, used to work out what needs attention. */
  v2?: PaymentV2
}

function uniqueIds(...lists: (readonly bigint[] | undefined)[]): bigint[] {
  const seen = new Set<string>()
  for (const list of lists) for (const id of list ?? []) seen.add(id.toString())
  return [...seen].map((s) => BigInt(s)).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
}

function newest(ids: bigint[]): bigint[] {
  return ids.slice(0, MAX_PER_CONTRACT)
}

/** The id range `count - MAX + 1 .. count`, newest last. Used to find payments where the wallet is only the arbiter. */
function latestIds(count: bigint | undefined): bigint[] {
  if (count === undefined || count === 0n) return []
  const first = count > BigInt(MAX_PER_CONTRACT) ? count - BigInt(MAX_PER_CONTRACT) + 1n : 1n
  const out: bigint[] = []
  for (let id = first; id <= count; id++) out.push(id)
  return out
}

function roleOf(payer: string, recipient: string, arbiter: string | undefined, me: string): Role | undefined {
  if (sameAddress(payer, me)) return 'payer'
  if (sameAddress(recipient, me)) return 'recipient'
  if (arbiter && sameAddress(arbiter, me)) return 'arbiter'
  return undefined
}

/**
 * Every payment the wallet takes part in, from the first contract and, where it exists, the arbiter contract.
 * Payments where the wallet is only the arbiter are found among the newest payments of the arbiter contract.
 */
export function useMyPayments(address: string | undefined) {
  const v2 = PAYFLOW_ESCROW_V2
  const me = address as `0x${string}` | undefined

  // ── First contract ──
  const v1Payer = useReadContract({
    ...PAYFLOW_ESCROW,
    functionName: 'getPayerPayments',
    args: me ? [me] : undefined,
    chainId: TARGET_CHAIN_ID,
    query: { enabled: !!me, refetchInterval: REFRESH_MS },
  })
  const v1Recipient = useReadContract({
    ...PAYFLOW_ESCROW,
    functionName: 'getRecipientPayments',
    args: me ? [me] : undefined,
    chainId: TARGET_CHAIN_ID,
    query: { enabled: !!me, refetchInterval: REFRESH_MS },
  })
  const v1All = uniqueIds(v1Payer.data as readonly bigint[] | undefined, v1Recipient.data as readonly bigint[] | undefined)
  const v1Ids = newest(v1All)
  const v1Payments = useReadContracts({
    contracts: v1Ids.map((id) => ({
      address: PAYFLOW_ESCROW.address,
      abi: PAYFLOW_ESCROW.abi,
      functionName: 'getPayment' as const,
      args: [id] as const,
      chainId: TARGET_CHAIN_ID,
    })),
    query: { enabled: v1Ids.length > 0, refetchInterval: REFRESH_MS },
  })

  // ── Arbiter contract (same shape, may not exist on this network) ──
  const v2Contract = v2 ?? PAYFLOW_ESCROW
  const v2Payer = useReadContract({
    ...v2Contract,
    functionName: 'getPayerPayments',
    args: me ? [me] : undefined,
    chainId: TARGET_CHAIN_ID,
    query: { enabled: !!me && !!v2, refetchInterval: REFRESH_MS },
  })
  const v2Recipient = useReadContract({
    ...v2Contract,
    functionName: 'getRecipientPayments',
    args: me ? [me] : undefined,
    chainId: TARGET_CHAIN_ID,
    query: { enabled: !!me && !!v2, refetchInterval: REFRESH_MS },
  })
  const v2Count = useReadContract({
    ...v2Contract,
    functionName: 'paymentCount',
    chainId: TARGET_CHAIN_ID,
    query: { enabled: !!me && !!v2, refetchInterval: REFRESH_MS },
  })
  const v2All = uniqueIds(v2Payer.data as readonly bigint[] | undefined, v2Recipient.data as readonly bigint[] | undefined)
  // Own payments (newest 100) plus the newest 100 payments overall, to find those where the wallet is only the arbiter
  const v2Ids = uniqueIds(newest(v2All), latestIds(v2Count.data as bigint | undefined))
  const v2Payments = useReadContracts({
    contracts: v2Ids.map((id) => ({
      address: v2Contract.address,
      abi: v2Contract.abi,
      functionName: 'getPayment' as const,
      args: [id] as const,
      chainId: TARGET_CHAIN_ID,
    })),
    query: { enabled: !!me && !!v2 && v2Ids.length > 0, refetchInterval: REFRESH_MS },
  })

  const items: ListedPayment[] = []
  if (me) {
    for (const r of v1Payments.data ?? []) {
      if (r.status !== 'success') continue
      const p = r.result as PaymentStruct
      const role = roleOf(p.payer, p.recipient, undefined, me)
      if (!role) continue
      items.push({ version: 1, id: p.id, payer: p.payer, recipient: p.recipient, amount: p.amount, description: p.description, deadline: p.deadline, status: p.status, createdAt: p.createdAt, role })
    }
    for (const r of v2Payments.data ?? []) {
      if (r.status !== 'success') continue
      const p = r.result as PaymentV2
      const role = roleOf(p.payer, p.recipient, p.arbiter, me)
      if (!role) continue
      items.push({ version: 2, id: p.id, payer: p.payer, recipient: p.recipient, amount: p.amount, description: p.description, deadline: p.deadline, status: p.status, createdAt: p.createdAt, role, v2: p })
    }
  }
  items.sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt > b.createdAt ? -1 : 1))

  const isLoading =
    !!me &&
    (v1Payer.isLoading ||
      v1Recipient.isLoading ||
      v1Payments.isLoading ||
      (!!v2 && (v2Payer.isLoading || v2Recipient.isLoading || v2Count.isLoading || v2Payments.isLoading)))

  // True when the wallet has more payments than are read, so numbers cover only the newest ones
  const truncated = v1All.length > MAX_PER_CONTRACT || v2All.length > MAX_PER_CONTRACT
  return { items, isLoading, truncated }
}
