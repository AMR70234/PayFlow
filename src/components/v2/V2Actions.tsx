import { formatUnits } from 'viem'
import { USDC_DECIMALS } from '../../contract'
import {
  availableActions,
  getRoles,
  hasArbiter,
  type ActionState,
  type PaymentV2,
} from '../../paymentActions'
import { PaymentStatus } from '../../status'
import { ActionCall, ActionCard } from './ActionKit'
import {
  FundForm,
  ResolveForm,
  ReplacementForm,
  ReviewedAddressAction,
  SetArbiterForm,
} from './ActionForms'

const usdc = (x: bigint) => formatUnits(x, USDC_DECIMALS)

interface Props {
  payment: PaymentV2
  viewer: string | undefined
  now: number
  onDone: () => void
}

/** What a person with no action to take should read instead. */
function waitingText(p: PaymentV2, viewer: string | undefined): string {
  if (!viewer) return 'Connect your wallet to act on this payment.'
  const r = getRoles(p, viewer)
  if (!r.party && !r.arbiter) {
    return 'You are viewing this payment. Only the payer, the recipient and the arbiter can act on it.'
  }
  switch (p.status) {
    case PaymentStatus.Created:
      return r.recipient
        ? 'Waiting for the payer to deposit the USDC.'
        : r.arbiter
          ? 'You are the proposed arbiter. Nothing is needed from you until the payment is funded and disputed.'
          : 'Nothing to do right now.'
    case PaymentStatus.Funded:
      return r.recipient
        ? 'The funds are locked. Waiting for the payer to release them, or for the deadline.'
        : 'You are the arbiter. Nothing is needed from you unless one of the parties opens a dispute.'
    case PaymentStatus.Released:
      return 'The payer released the funds. Waiting for the recipient to claim them.'
    case PaymentStatus.Disputed:
      return 'Waiting for the arbiter to decide.'
    case PaymentStatus.Resolved:
      return 'This dispute is decided and your share is already withdrawn or empty.'
    default:
      return 'This payment is finished. Nothing more to do.'
  }
}

function ActionBody({ action, payment, viewer, onDone }: { action: ActionState; payment: PaymentV2; viewer: string; onDone: () => void }) {
  const id = payment.id
  const on = action.enabled
  const common = { onDone }

  switch (action.id) {
    case 'setArbiter':
      return (
        <ActionCard
          title={hasArbiter(payment) ? 'Arbiter' : 'Add an arbiter (optional)'}
          text="An arbiter is a neutral third party who can decide a dispute while the funds are locked. The recipient has to accept them before you can deposit. Without an arbiter this payment works like a simple escrow."
        >
          <SetArbiterForm payment={payment} {...common} />
        </ActionCard>
      )
    case 'acceptArbiter':
      return (
        <ActionCard
          title="Review the arbiter"
          text="The payer proposed this arbiter. If you accept, they can split the money between you and the payer if either of you opens a dispute. The payer cannot deposit until you accept. Accept only someone you trust."
        >
          <ReviewedAddressAction
            address={payment.arbiter}
            functionName="acceptArbiter"
            args={[id, payment.arbiter]}
            label="Accept this arbiter"
            successMessage="Arbiter accepted. The payer can deposit now."
            {...common}
          />
        </ActionCard>
      )
    case 'fund':
      return (
        <ActionCard title="Deposit USDC" text="Lock the payment amount in the escrow contract." hint={action.hint}>
          {on && <FundForm payment={payment} viewer={viewer} {...common} />}
        </ActionCard>
      )
    case 'release':
      return (
        <ActionCard
          title="Release the funds"
          text="Approve the work. The recipient can then claim the USDC."
        >
          <ActionCall
            label="Release to recipient"
            functionName="releasePayment"
            args={[id]}
            confirm="After you release, the recipient can claim at any time and you can no longer open a dispute on this payment."
            successMessage="Released. The recipient can claim the funds."
            {...common}
          />
        </ActionCard>
      )
    case 'refund':
      return (
        <ActionCard
          title="Take a refund"
          text="The deadline has passed without a release, so you can take your USDC back."
          hint={action.hint}
        >
          <ActionCall
            label="Refund to me"
            functionName="refundPayment"
            args={[id]}
            disabled={!on}
            successMessage="Refunded. The USDC is back in your wallet."
            {...common}
          />
        </ActionCard>
      )
    case 'claim':
      return (
        <ActionCard title="Claim your USDC" text="The payer released this payment. Claim it to your wallet.">
          <ActionCall
            label={`Claim ${usdc(payment.amount)} USDC`}
            functionName="claimPayment"
            args={[id]}
            successMessage="Claimed. The USDC is in your wallet."
            {...common}
          />
        </ActionCard>
      )
    case 'reclaim':
      return (
        <ActionCard
          title="Recover unclaimed funds"
          text="A safety net for a recipient who can never claim, for example because their address is blocked for USDC."
          hint={action.hint}
        >
          <ActionCall
            label="Recover the funds"
            variant="secondary"
            functionName="reclaimReleased"
            args={[id]}
            disabled={!on}
            confirm="Only do this if the recipient truly cannot claim. Releasing the funds was your decision."
            successMessage="Recovered. The USDC is back in your wallet."
            {...common}
          />
        </ActionCard>
      )
    case 'openDispute':
      return (
        <ActionCard
          title="Open a dispute"
          text="Freeze the funds until the arbiter decides how to split them. You can only do this while the payment is Funded."
          hint={action.hint}
        >
          <ActionCall
            label="Open a dispute"
            variant="danger"
            functionName="openDispute"
            args={[id]}
            disabled={!on}
            confirm="The money stays locked until the arbiter decides. If they stay silent, you can replace them after 14 days and a 50/50 split opens after 28 days."
            successMessage="Dispute opened. The arbiter can now decide."
            {...common}
          />
        </ActionCard>
      )
    case 'resolve':
      return (
        <ActionCard
          title="Decide the dispute"
          text="Choose what share of the money goes to the recipient. The payer gets the rest. Each party then withdraws their own share. You never receive any of the money."
        >
          <ResolveForm payment={payment} {...common} />
        </ActionCard>
      )
    case 'proposeReplacement':
      return (
        <ActionCard
          title="Propose a replacement arbiter"
          text="The arbiter has not decided for 14 days. You can propose another one. The other party must accept before they take over, and the current arbiter can still decide until then."
          hint={action.hint}
        >
          {on && <ReplacementForm payment={payment} {...common} />}
        </ActionCard>
      )
    case 'acceptReplacement':
      return (
        <ActionCard
          title="A replacement arbiter was proposed"
          text="The other party proposed this arbiter. If you accept, they replace the current one and the decision clock starts again."
        >
          <ReviewedAddressAction
            address={payment.pendingArbiter}
            functionName="acceptReplacementArbiter"
            args={[id, payment.pendingArbiter]}
            label="Accept the replacement"
            successMessage="Replacement accepted. The new arbiter can decide now."
            {...common}
          />
        </ActionCard>
      )
    case 'fallbackSplit':
      return (
        <ActionCard
          title="Split 50/50"
          text="If no arbiter decision comes within 28 days, either party can split the money equally so it never stays locked."
          hint={action.hint}
        >
          <ActionCall
            label="Split 50/50"
            variant="secondary"
            functionName="fallbackSplit"
            args={[id]}
            disabled={!on}
            confirm="Each party will be able to withdraw half. If the amount is odd, the extra unit goes to the payer."
            successMessage="Split recorded. Each party can withdraw their half."
            {...common}
          />
        </ActionCard>
      )
    case 'withdraw': {
      const mine = getRoles(payment, viewer).payer ? payment.payerOwed : payment.recipientOwed
      return (
        <ActionCard
          title="Withdraw your share"
          text={`The dispute is decided. Your share is ${usdc(mine)} USDC.`}
          hint={action.hint}
        >
          <ActionCall
            label={`Withdraw ${usdc(mine)} USDC`}
            functionName="withdrawResolved"
            args={[id]}
            disabled={!on}
            successMessage="Withdrawn. The USDC is in your wallet."
            {...common}
          />
        </ActionCard>
      )
    }
  }
}

/** The actions for the connected person, in the order they matter. */
export default function V2Actions({ payment, viewer, now, onDone }: Props) {
  const actions = availableActions(payment, viewer, now)
  if (!viewer || actions.length === 0) {
    return (
      <p className="rounded-2xl px-4 py-3 text-sm" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}>
        {waitingText(payment, viewer)}
      </p>
    )
  }
  return (
    <div className="space-y-3">
      {actions.map((action) => (
        <ActionBody key={action.id} action={action} payment={payment} viewer={viewer} onDone={onDone} />
      ))}
    </div>
  )
}
