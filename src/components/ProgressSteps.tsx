import { Check } from 'lucide-react'
import { PaymentStatus } from '../contract'

interface ProgressStepsProps {
  status: PaymentStatus
}

const NORMAL_STEPS = ['Created', 'Funded', 'Released', 'Claimed']
const REFUND_STEPS = ['Created', 'Funded', 'Refunded']
const DISPUTE_STEPS = ['Created', 'Funded', 'Dispute', 'Resolved']

/** Where a payment is in its lifecycle. Refunded payments show their own shorter path. */
export default function ProgressSteps({ status }: ProgressStepsProps) {
  const refunded = status === PaymentStatus.Refunded
  const disputed = status === PaymentStatus.Disputed || status === PaymentStatus.Resolved
  const steps = disputed ? DISPUTE_STEPS : refunded ? REFUND_STEPS : NORMAL_STEPS
  // Claimed, Refunded and Resolved are final: every step is complete
  const final = status === PaymentStatus.Claimed || refunded || status === PaymentStatus.Resolved
  const current = disputed
    ? status === PaymentStatus.Disputed
      ? 2
      : 3
    : refunded
      ? steps.length - 1
      : Number(status)

  return (
    <ol
      className="flex items-center"
      aria-label={`Payment progress: ${steps[current]}`}
    >
      {steps.map((label, i) => {
        const done = final ? true : i < current
        const active = !final && i === current
        const dotColor = done || active ? 'var(--accent)' : 'var(--surface-strong)'
        return (
          <li key={label} className="flex flex-1 items-center last:flex-none" aria-current={active ? 'step' : undefined}>
            <div className="flex flex-col items-center gap-1.5">
              <div
                className="flex size-6 items-center justify-center rounded-full text-[10px] font-bold"
                style={{
                  background: done ? dotColor : active ? 'rgba(172,198,233,0.18)' : 'var(--surface)',
                  border: `1px solid ${done || active ? 'var(--accent)' : 'var(--border)'}`,
                  color: done ? '#0a1628' : active ? 'var(--accent)' : 'var(--subtle)',
                }}
              >
                {done ? <Check className="size-3.5" /> : i + 1}
              </div>
              <span
                className="text-[11px] font-medium"
                style={{ color: done || active ? 'var(--ink-2)' : 'var(--subtle)' }}
              >
                {label}
              </span>
            </div>
            {i < steps.length - 1 && (
              <div
                className="mx-2 mb-5 h-px flex-1"
                style={{ background: done ? 'var(--accent)' : 'var(--border)' }}
              />
            )}
          </li>
        )
      })}
    </ol>
  )
}
