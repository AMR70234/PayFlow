import { erc20Abi } from 'viem'
import { useReadContract, useReadContracts } from 'wagmi'
import { PAYFLOW_ESCROW, PaymentStatus, TARGET_CHAIN_ID, USDC_ADDRESS, type PaymentStruct } from '../contract'
import { NETWORK } from '../network'
import { formatUsdc } from '../utils'

// Only the most recent payments are read for the volume figures, so the page stays fast.
const SAMPLE = 200
const REFRESH_MS = 60_000

function Stat({ label, value, hint }: { label: string; value: string | undefined; hint?: string }) {
  return (
    <div
      className="rounded-2xl p-4"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      <div className="text-xs" style={{ color: 'var(--subtle)' }}>
        {label}
      </div>
      <div className="display mt-1 text-xl font-bold tabular-nums" style={{ color: 'var(--ink)' }}>
        {value ?? <span className="skeleton" role="status" aria-label="Loading" />}
      </div>
      {hint && (
        <div className="mt-0.5 text-xs" style={{ color: 'var(--subtle)' }}>
          {hint}
        </div>
      )}
    </div>
  )
}

/**
 * Aggregate numbers read straight from the contract. No individual payment, address or note is shown.
 */
export default function ProtocolStats() {
  const { data: count } = useReadContract({
    ...PAYFLOW_ESCROW,
    functionName: 'paymentCount',
    chainId: TARGET_CHAIN_ID,
    query: { refetchInterval: REFRESH_MS },
  })
  const { data: held } = useReadContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [PAYFLOW_ESCROW.address],
    chainId: TARGET_CHAIN_ID,
    query: { refetchInterval: REFRESH_MS },
  })

  const total = count !== undefined ? Number(count) : undefined
  const first = total !== undefined ? Math.max(1, total - SAMPLE + 1) : 1
  const ids =
    total !== undefined && total > 0
      ? Array.from({ length: total - first + 1 }, (_, i) => BigInt(first + i))
      : []

  const { data: results } = useReadContracts({
    contracts: ids.map((id) => ({
      ...PAYFLOW_ESCROW,
      functionName: 'getPayment',
      args: [id],
      chainId: TARGET_CHAIN_ID,
    })),
    query: { enabled: ids.length > 0, refetchInterval: REFRESH_MS },
  })

  const payments = (results ?? []).flatMap((r) =>
    r.status === 'success' ? [r.result as PaymentStruct] : [],
  )
  const completed = payments.filter((p) => p.status === PaymentStatus.Claimed)
  const settled = completed.reduce((sum, p) => sum + p.amount, 0n)

  const ready = total !== undefined && (total === 0 || results !== undefined)
  const truncated = total !== undefined && total > SAMPLE

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Payments created" value={total !== undefined ? String(total) : undefined} />
        <Stat label="Completed" value={ready ? String(completed.length) : undefined} />
        <Stat
          label="Volume settled"
          value={ready ? `${formatUsdc(settled)} USDC` : undefined}
          hint="Claimed by recipients"
        />
        <Stat
          label="Held in escrow now"
          value={held !== undefined ? `${formatUsdc(held)} USDC` : undefined}
          hint="Balance of the contract"
        />
      </div>
      <p className="mt-2 text-xs" style={{ color: 'var(--subtle)' }}>
        Read from the contract on {NETWORK.label} and refreshed every minute.
        {truncated ? ` Completed and volume figures cover the latest ${SAMPLE} payments.` : ''}
      </p>
    </div>
  )
}
