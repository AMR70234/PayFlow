import { useState, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { PAYFLOW_ESCROW_V2 } from '../../contractV2'
import { useContractAction } from '../../hooks/useContractAction'
import { explorerTx } from '../../utils'
import TxButton from '../TxButton'

/** A titled box for one thing the viewer can do. A hint explains why it is off or what to know first. */
export function ActionCard({
  title,
  text,
  hint,
  children,
}: {
  title: string
  text: string
  hint?: string
  children?: ReactNode
}) {
  return (
    <div
      className="space-y-3 rounded-2xl p-4"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      <div>
        <div className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
          {title}
        </div>
        <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
          {text}
        </p>
      </div>
      {children}
      {hint && (
        <p className="text-xs" style={{ color: 'var(--subtle)' }}>
          {hint}
        </p>
      )}
    </div>
  )
}

export interface ActionCallProps {
  label: string
  functionName: string
  args: readonly unknown[]
  successMessage: string
  onDone: () => void
  variant?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
  /** When set, the first press only asks; a second press with a clear warning sends the transaction. */
  confirm?: string
}

/** One call to the V2 contract: wallet prompt, confirmation, readable errors, then refresh. */
export function ActionCall({
  label,
  functionName,
  args,
  successMessage,
  onDone,
  variant = 'primary',
  disabled,
  confirm,
}: ActionCallProps) {
  const [armed, setArmed] = useState(false)
  const tx = useContractAction(() => {
    toast.success(successMessage)
    setArmed(false)
    onDone()
  })
  const busy = tx.isPending || tx.isConfirming

  function send() {
    if (!PAYFLOW_ESCROW_V2) return
    tx.run({ ...PAYFLOW_ESCROW_V2, functionName, args })
  }

  return (
    <div className="space-y-2">
      {confirm && armed && !busy && !tx.isSuccess && (
        <p
          className="rounded-xl px-3 py-2 text-xs leading-relaxed"
          style={{
            background: 'rgba(245,158,11,0.08)',
            border: '1px solid rgba(245,158,11,0.25)',
            color: 'var(--muted)',
          }}
        >
          {confirm}
        </p>
      )}
      <div className="flex gap-2">
        <TxButton
          label={confirm && !armed ? label : confirm ? `Yes, ${label.toLowerCase()}` : label}
          variant={variant}
          disabled={disabled}
          isPending={tx.isPending}
          isConfirming={tx.isConfirming}
          isSuccess={tx.isSuccess}
          successLabel="Done"
          onClick={() => (confirm && !armed ? setArmed(true) : send())}
        />
        {confirm && armed && !busy && !tx.isSuccess && (
          <button
            type="button"
            onClick={() => setArmed(false)}
            className="shrink-0 rounded-2xl px-4 text-sm"
            style={{ color: 'var(--muted)', border: '1px solid var(--border)' }}
          >
            Cancel
          </button>
        )}
      </div>
      {tx.errorText && !busy && (
        <p className="text-xs" style={{ color: 'var(--danger)' }}>
          {tx.errorText}
        </p>
      )}
      {tx.isSuccess && tx.hash && (
        <a
          href={explorerTx(tx.hash)}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 text-xs"
          style={{ color: 'var(--accent)' }}
        >
          View transaction <ExternalLink className="size-3" />
        </a>
      )}
    </div>
  )
}
