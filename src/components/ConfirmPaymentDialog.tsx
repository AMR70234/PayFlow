import { useEffect } from 'react'
import { AlertTriangle } from 'lucide-react'
import TxButton from './TxButton'
import { useAddressBook } from '../hooks/useAddressBook'

/** Amounts at or above this show an extra warning (USDC). */
const LARGE_AMOUNT = 100

interface ConfirmPaymentDialogProps {
  recipient: string
  amount: string
  description: string
  deadlineTs: number
  /** Proposed arbiter, when there is one. */
  arbiter?: string
  isPending: boolean
  isConfirming: boolean
  onConfirm: () => void
  onCancel: () => void
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1 px-4 py-3">
      <div className="text-xs font-medium" style={{ color: 'var(--subtle)' }}>
        {label}
      </div>
      <div className="break-words text-sm" style={{ color: 'var(--ink)' }}>
        {children}
      </div>
    </div>
  )
}

/** Shows the name you saved for an address, above the full address. */
function Named({ address }: { address: string }) {
  const { nameOf } = useAddressBook()
  const name = nameOf(address)
  return (
    <span className="flex flex-col items-end gap-0.5">
      {name && (
        <span className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>
          {name}
        </span>
      )}
      <span className="mono break-all text-xs">{address}</span>
    </span>
  )
}

export default function ConfirmPaymentDialog({
  recipient,
  amount,
  description,
  deadlineTs,
  arbiter,
  isPending,
  isConfirming,
  onConfirm,
  onCancel,
}: ConfirmPaymentDialogProps) {
  const busy = isPending || isConfirming

  // Escape closes the dialog unless a transaction is in flight
  useEffect(() => {
    if (busy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const large = Number(amount) >= LARGE_AMOUNT

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
      style={{ background: 'rgba(3,8,16,0.72)', backdropFilter: 'blur(6px)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
    >
      <div
        className="w-full max-w-md space-y-4 rounded-3xl p-5"
        style={{ background: '#0b1a30', border: '1px solid var(--border-strong)' }}
      >
        <div>
          <h2 id="confirm-title" className="display text-lg font-bold" style={{ color: 'var(--ink)' }}>
            Review before you create
          </h2>
          <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
            Check every detail. A payment sent to the wrong address cannot be undone.
          </p>
        </div>

        <div
          className="divide-y overflow-hidden rounded-2xl"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderColor: 'var(--border)' }}
        >
          <Row label="Recipient (full address)">
            <Named address={recipient} />
          </Row>
          <Row label="Amount">
            <span className="display text-xl font-bold tabular-nums">{amount} USDC</span>
          </Row>
          <Row label="Description">{description}</Row>
          <Row label="Deadline">{new Date(deadlineTs * 1000).toLocaleString()}</Row>
          <Row label="Arbiter">
            {arbiter ? (
              <>
                <Named address={arbiter} />
                <p className="mt-1 text-xs" style={{ color: 'var(--subtle)' }}>
                  The recipient must accept this arbiter before you can deposit. They can split the money if there
                  is a dispute.
                </p>
              </>
            ) : (
              <span style={{ color: 'var(--muted)' }}>None (no disputes possible)</span>
            )}
          </Row>
        </div>

        {large && (
          <div
            className="flex items-start gap-2 rounded-xl p-3 text-xs"
            style={{
              background: 'rgba(245,158,11,0.08)',
              border: '1px solid rgba(245,158,11,0.25)',
              color: 'var(--muted)',
            }}
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" style={{ color: '#f59e0b' }} />
            <span>
              This is a large amount. The contract has not had an independent security audit, so consider a
              smaller payment first.
            </span>
          </div>
        )}

        <div className="space-y-2">
          <TxButton
            onClick={onConfirm}
            isPending={isPending}
            isConfirming={isConfirming}
            label="Confirm and Create Payment"
          />
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="w-full rounded-xl px-4 py-2.5 text-sm font-medium transition-colors hover:bg-white/10 disabled:opacity-40"
            style={{ color: 'var(--muted)' }}
          >
            Edit details
          </button>
        </div>
      </div>
    </div>
  )
}
