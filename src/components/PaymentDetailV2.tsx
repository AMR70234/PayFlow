import { useAccount, useReadContract, useSwitchChain } from 'wagmi'
import { ArrowLeft, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { PAYFLOW_ESCROW_V2 } from '../contractV2'
import { TARGET_CHAIN_ID } from '../contract'
import { NETWORK, networkQuery, networkWithArbiter, switchNetwork } from '../network'
import { useNow } from '../hooks/useNow'
import { nextStep } from '../nextStep'
import { useShareBase } from '../lib/useShareBase'
import {
  decisionDeadline,
  fallbackAvailableAt,
  getRoles,
  hasArbiter,
  hasPendingReplacement,
  type PaymentV2,
} from '../paymentActions'
import { PaymentStatus } from '../status'
import { explorerAddress, formatAddress, formatDeadline, formatUsdc } from '../utils'
import AddressName from './AddressName'
import CopyButton from './CopyButton'
import RemindersButton from './RemindersButton'
import ProgressSteps from './ProgressSteps'
import StatusBadge from './StatusBadge'
import V2Actions from './v2/V2Actions'

interface Props {
  paymentId: bigint
  onBack: () => void
}

/** The page for one payment on the arbiter contract. */
export default function PaymentDetailV2({ paymentId, onBack }: Props) {
  const other = networkWithArbiter()
  if (!PAYFLOW_ESCROW_V2) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-12 text-center">
        <p style={{ color: 'var(--muted)' }}>
          This payment uses the arbiter contract, which is not on {NETWORK.label}.
          {other ? ` It is on ${other.label}.` : ''}
        </p>
        {other && (
          <button
            onClick={() => switchNetwork(other.key)}
            className="rounded-xl px-5 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--accent)', color: '#0a1628' }}
          >
            Open on {other.label}
          </button>
        )}
        <div>
          <button onClick={onBack} className="text-sm underline" style={{ color: 'var(--accent)' }}>
            Back
          </button>
        </div>
      </div>
    )
  }
  return <Loaded paymentId={paymentId} onBack={onBack} contract={PAYFLOW_ESCROW_V2} />
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 py-3 text-sm">
      <span className="shrink-0" style={{ color: 'var(--muted)' }}>
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 text-right" style={{ color: 'var(--ink-2)' }}>
        {children}
      </div>
    </div>
  )
}

function Party({ address, viewer }: { address: string; viewer?: string }) {
  const you = !!viewer && viewer.toLowerCase() === address.toLowerCase()
  return (
    <>
      <a
        href={explorerAddress(address)}
        target="_blank"
        rel="noreferrer"
        className="mono inline-flex items-center gap-1 hover:underline"
        title={address}
      >
        {formatAddress(address)} <ExternalLink className="size-3 opacity-50" />
      </a>
      <CopyButton value={address} label="address" />
      <AddressName address={address} />
      {you && (
        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: 'rgba(172,198,233,0.15)', color: 'var(--accent)' }}>
          You
        </span>
      )}
    </>
  )
}

function whenText(ts: number): string {
  return new Date(ts * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function Loaded({
  paymentId,
  onBack,
  contract,
}: Props & { contract: NonNullable<typeof PAYFLOW_ESCROW_V2> }) {
  const { address, isConnected, chainId } = useAccount()
  const { switchChain } = useSwitchChain()
  const now = useNow()
  const shareBase = useShareBase()

  const { data, isLoading, isError, refetch } = useReadContract({
    ...contract,
    functionName: 'getPayment',
    args: [paymentId],
    chainId: TARGET_CHAIN_ID,
    query: { refetchInterval: 15_000 },
  })

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24" style={{ color: 'var(--muted)' }}>
        <Loader2 className="size-5 animate-spin" /> Loading payment...
      </div>
    )
  }
  if (isError || !data) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-12 text-center">
        <p style={{ color: 'var(--muted)' }}>
          Payment #{paymentId.toString()} was not found on the arbiter contract on {NETWORK.label}.
        </p>
        <button onClick={onBack} className="text-sm underline" style={{ color: 'var(--accent)' }}>
          Back
        </button>
      </div>
    )
  }

  const payment = data as unknown as PaymentV2
  const roles = getRoles(payment, address)
  const wrongChain = isConnected && chainId !== TARGET_CHAIN_ID
  const disputed = payment.status === PaymentStatus.Disputed
  const resolved = payment.status === PaymentStatus.Resolved
  const shareLink = shareBase
    ? `${shareBase}/${networkQuery()}#/payment/v2/${paymentId.toString()}`
    : undefined
  const step = nextStep(payment, isConnected ? address : undefined, now, (t) => new Date(t * 1000).toLocaleString())
  const roleLabel = roles.payer ? 'the payer' : roles.recipient ? 'the recipient' : roles.arbiter ? 'the arbiter' : ''

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="flex items-center gap-1.5 text-sm" style={{ color: 'var(--muted)' }}>
          <ArrowLeft className="size-4" /> Back
        </button>
        <button
          onClick={() => void refetch()}
          aria-label="Refresh"
          className="flex items-center gap-1.5 text-xs"
          style={{ color: 'var(--subtle)' }}
        >
          <RefreshCw className="size-3.5" /> Refresh
        </button>
      </div>

      <div>
        <div className="flex items-center gap-3">
          <h1 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
            Payment #{paymentId.toString()}
          </h1>
          <StatusBadge status={payment.status} />
        </div>
        <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
          {payment.description || '(No description)'}
        </p>
        {roleLabel && (
          <p className="mt-1 text-xs" style={{ color: 'var(--subtle)' }}>
            You are {roleLabel}.
          </p>
        )}
      </div>

      <div className="rounded-2xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <div className="display text-3xl font-bold tabular-nums" style={{ color: 'var(--ink)' }}>
          {formatUsdc(payment.amount)} <span className="text-base font-medium" style={{ color: 'var(--muted)' }}>USDC</span>
        </div>
        <div className="mt-5">
          <ProgressSteps status={payment.status} />
        </div>
      </div>

      {/* What happens next */}
      <div
        className="rounded-2xl px-5 py-4"
        style={{ background: 'rgba(172,198,233,0.06)', border: '1px solid rgba(172,198,233,0.2)' }}
        aria-live="polite"
      >
        <div className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
          {step.title}
        </div>
        <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
          {step.text}
        </p>
      </div>

      {/* Details */}
      <div className="divide-y rounded-2xl" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderColor: 'var(--border)' }}>
        <Row label="Payer"><Party address={payment.payer} viewer={address} /></Row>
        <Row label="Recipient"><Party address={payment.recipient} viewer={address} /></Row>
        <Row label="Arbiter">
          {hasArbiter(payment) ? (
            <>
              <Party address={payment.arbiter} viewer={address} />
              <span className="text-xs" style={{ color: payment.arbiterAccepted ? 'var(--success)' : '#f59e0b' }}>
                {payment.arbiterAccepted ? 'accepted by both' : 'waiting for the recipient'}
              </span>
            </>
          ) : (
            <span style={{ color: 'var(--muted)' }}>None (no disputes possible)</span>
          )}
        </Row>
        <Row label="Deadline">{formatDeadline(payment.deadline)}</Row>
        <Row label="Created">{whenText(Number(payment.createdAt))}</Row>
      </div>

      {/* Dispute timing */}
      {disputed && (
        <div
          className="space-y-2 rounded-2xl p-4 text-sm"
          style={{ background: 'rgba(242,178,92,0.08)', border: '1px solid rgba(242,178,92,0.25)', color: 'var(--muted)' }}
        >
          <div className="font-semibold" style={{ color: 'var(--ink)' }}>
            This payment is in dispute
          </div>
          <div>Opened {whenText(Number(payment.disputedAt))}. The funds are frozen until a decision.</div>
          <div>
            The arbiter has until <strong style={{ color: 'var(--ink-2)' }}>{whenText(decisionDeadline(payment))}</strong>{' '}
            before a replacement can be proposed, and a 50/50 split opens on{' '}
            <strong style={{ color: 'var(--ink-2)' }}>{whenText(fallbackAvailableAt(payment))}</strong> if nothing is decided.
          </div>
          {hasPendingReplacement(payment) && (
            <div className="flex flex-wrap items-center gap-1.5">
              Proposed replacement: <Party address={payment.pendingArbiter} viewer={address} />
              (proposed by <Party address={payment.pendingProposer} viewer={address} />)
            </div>
          )}
        </div>
      )}

      {/* Resolution */}
      {resolved && (
        <div className="rounded-2xl p-4 text-sm" style={{ background: 'rgba(95,184,212,0.08)', border: '1px solid rgba(95,184,212,0.25)', color: 'var(--muted)' }}>
          <div className="font-semibold" style={{ color: 'var(--ink)' }}>
            Decision recorded
          </div>
          <div className="mt-1">
            Still to withdraw: payer {formatUsdc(payment.payerOwed)} USDC, recipient {formatUsdc(payment.recipientOwed)} USDC.
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="no-print space-y-3">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
          What you can do
        </h2>
        {wrongChain ? (
          <button
            onClick={() => switchChain({ chainId: TARGET_CHAIN_ID })}
            className="w-full rounded-2xl py-3.5 text-sm font-semibold"
            style={{ background: 'var(--accent)', color: '#0a1628' }}
          >
            Switch to {NETWORK.label}
          </button>
        ) : (
          <V2Actions payment={payment} viewer={isConnected ? address : undefined} now={now} onDone={() => void refetch()} />
        )}
      </div>

      {shareLink && (
        <div className="no-print flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <span style={{ color: 'var(--muted)' }}>Share this payment&apos;s status. Anyone with the link can view it.</span>
          <CopyButton value={shareLink} label="payment link" />
        </div>
      )}
      {shareLink && (roles.payer || roles.recipient || roles.arbiter) && (
        <RemindersButton
          url={shareLink}
          input={{
            version: 2,
            id: paymentId,
            status: payment.status,
            role: roles.payer ? 'payer' : roles.recipient ? 'recipient' : 'arbiter',
            amount: payment.amount,
            description: payment.description,
            deadline: payment.deadline,
            releasedAt: payment.releasedAt,
            arbiterSince: payment.arbiterSince,
          }}
        />
      )}
    </div>
  )
}
