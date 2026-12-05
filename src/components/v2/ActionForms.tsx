import { useState } from 'react'
import { useReadContract } from 'wagmi'
import { erc20Abi, formatUnits, isAddress, type Address } from 'viem'
import { toast } from 'sonner'
import { TARGET_CHAIN_ID, USDC_ADDRESS, USDC_DECIMALS } from '../../contract'
import { PAYFLOW_ESCROW_V2 } from '../../contractV2'
import { useContractAction } from '../../hooks/useContractAction'
import {
  hasArbiter,
  recipientShare,
  sameAddress,
  ZERO_ADDRESS,
  type PaymentV2,
} from '../../paymentActions'
import { formatAddress } from '../../utils'
import CopyButton from '../CopyButton'
import TxButton from '../TxButton'
import { ActionCall } from './ActionKit'

const usdc = (x: bigint) => formatUnits(x, USDC_DECIMALS)

const INPUT_STYLE = {
  background: 'var(--surface-strong)',
  border: '1px solid var(--border)',
  color: 'var(--ink)',
} as const

interface FormProps {
  payment: PaymentV2
  onDone: () => void
}

/** Approve exactly the payment amount, then deposit it. */
export function FundForm({ payment, viewer, onDone }: FormProps & { viewer: string }) {
  const owner = viewer as Address
  const spender = PAYFLOW_ESCROW_V2?.address
  const { data: allowance, refetch: refetchAllowance } = useReadContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'allowance',
    args: spender ? [owner, spender] : undefined,
    chainId: TARGET_CHAIN_ID,
    query: { enabled: !!spender, refetchInterval: 15_000 },
  })
  const { data: balance } = useReadContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [owner],
    chainId: TARGET_CHAIN_ID,
    query: { refetchInterval: 15_000 },
  })
  const approve = useContractAction(() => {
    toast.success('USDC approved. You can deposit now.')
    void refetchAllowance()
  })

  if (!spender) return null
  const short = balance !== undefined && balance < payment.amount
  const approved = allowance !== undefined && allowance >= payment.amount

  if (short) {
    return (
      <p className="text-xs" style={{ color: 'var(--danger)' }}>
        Your wallet has {usdc(balance)} USDC, and this payment needs {usdc(payment.amount)} USDC.
      </p>
    )
  }
  if (!approved) {
    return (
      <div className="space-y-2">
        <p className="text-xs" style={{ color: 'var(--subtle)' }}>
          Step 1 of 2: allow the contract to take exactly {usdc(payment.amount)} USDC, and nothing more.
        </p>
        <TxButton
          label={`Approve ${usdc(payment.amount)} USDC`}
          isPending={approve.isPending}
          isConfirming={approve.isConfirming}
          onClick={() =>
            approve.run({
              address: USDC_ADDRESS,
              abi: erc20Abi,
              functionName: 'approve',
              args: [spender, payment.amount],
            })
          }
        />
        {approve.errorText && !approve.isPending && (
          <p className="text-xs" style={{ color: 'var(--danger)' }}>
            {approve.errorText}
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <p className="text-xs" style={{ color: 'var(--subtle)' }}>
        Step 2 of 2: deposit {usdc(payment.amount)} USDC into the escrow.
      </p>
      <ActionCall
        label={`Deposit ${usdc(payment.amount)} USDC`}
        functionName="fundPayment"
        args={[payment.id]}
        successMessage="Deposited. The funds are now locked in escrow."
        onDone={onDone}
      />
    </div>
  )
}

function AddressField({
  value,
  onChange,
  invalid,
  message,
}: {
  value: string
  onChange: (v: string) => void
  invalid: boolean
  message: string
}) {
  return (
    <div>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
        placeholder="0x... arbiter address"
        aria-label="Arbiter address"
        className="mono w-full rounded-xl px-3 py-2.5 text-sm outline-none placeholder:opacity-30"
        style={{ ...INPUT_STYLE, borderColor: invalid ? 'var(--danger)' : 'var(--border)' }}
      />
      {invalid && (
        <p className="mt-1 text-xs" style={{ color: 'var(--danger)' }}>
          {message}
        </p>
      )}
    </div>
  )
}

/** Payer: propose a different arbiter, or remove it, while the payment is still Created. */
export function SetArbiterForm({ payment, onDone }: FormProps) {
  const [value, setValue] = useState('')
  const filled = value.length > 0
  const badFormat = filled && !isAddress(value)
  const badRole = filled && (sameAddress(value, payment.payer) || sameAddress(value, payment.recipient))
  const valid = filled && !badFormat && !badRole
  return (
    <div className="space-y-2">
      <AddressField
        value={value}
        onChange={setValue}
        invalid={badFormat || badRole}
        message={badFormat ? 'Enter a valid address.' : 'The arbiter cannot be the payer or the recipient.'}
      />
      <ActionCall
        label={hasArbiter(payment) ? 'Change arbiter' : 'Propose an arbiter'}
        functionName="setArbiter"
        args={[payment.id, value]}
        disabled={!valid}
        successMessage="Arbiter updated. The recipient must accept it before you can deposit."
        onDone={() => {
          setValue('')
          onDone()
        }}
      />
      {hasArbiter(payment) && (
        <ActionCall
          label="Remove the arbiter"
          variant="secondary"
          functionName="setArbiter"
          args={[payment.id, ZERO_ADDRESS]}
          confirm="Without an arbiter this payment cannot be disputed. It works like a simple escrow."
          successMessage="Arbiter removed."
          onDone={onDone}
        />
      )}
    </div>
  )
}

/** Either party: propose a replacement once the arbiter has been silent for 14 days. */
export function ReplacementForm({ payment, onDone }: FormProps) {
  const [value, setValue] = useState('')
  const filled = value.length > 0
  const badFormat = filled && !isAddress(value)
  const badRole =
    filled &&
    (sameAddress(value, payment.payer) ||
      sameAddress(value, payment.recipient) ||
      sameAddress(value, payment.arbiter))
  return (
    <div className="space-y-2">
      <AddressField
        value={value}
        onChange={setValue}
        invalid={badFormat || badRole}
        message={
          badFormat
            ? 'Enter a valid address.'
            : 'The replacement cannot be the payer, the recipient or the current arbiter.'
        }
      />
      <ActionCall
        label="Propose replacement"
        functionName="proposeReplacementArbiter"
        args={[payment.id, value]}
        disabled={!filled || badFormat || badRole}
        successMessage="Proposed. The other party must accept it."
        onDone={() => {
          setValue('')
          onDone()
        }}
      />
    </div>
  )
}

/** Shows the full address and asks for an explicit tick before the accept button works. */
export function ReviewedAddressAction({
  address,
  functionName,
  args,
  label,
  successMessage,
  onDone,
}: {
  address: string
  functionName: string
  args: readonly unknown[]
  label: string
  successMessage: string
  onDone: () => void
}) {
  const [checked, setChecked] = useState(false)
  return (
    <div className="space-y-3">
      <div
        className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
        style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}
      >
        <span className="mono break-all text-xs" style={{ color: 'var(--ink)' }}>
          {address}
        </span>
        <CopyButton value={address} label="arbiter address" />
      </div>
      <label className="flex items-start gap-2 text-xs" style={{ color: 'var(--muted)' }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5"
        />
        <span>
          I checked that this is the arbiter I want ({formatAddress(address)}) and I agree that they can decide
          a dispute on this payment.
        </span>
      </label>
      <ActionCall
        label={label}
        functionName={functionName}
        args={args}
        disabled={!checked}
        successMessage={successMessage}
        onDone={onDone}
      />
    </div>
  )
}

const SPLIT_PRESETS = [
  { label: 'Refund the payer', pct: '0' },
  { label: '50 / 50', pct: '50' },
  { label: 'Pay the recipient', pct: '100' },
]

/** Arbiter: choose what share of the money the recipient gets. The payer gets the rest. */
export function ResolveForm({ payment, onDone }: FormProps) {
  const [pct, setPct] = useState('50')
  const number = pct === '' ? NaN : Number(pct)
  const valid = Number.isFinite(number) && number >= 0 && number <= 100
  const bps = valid ? BigInt(Math.round(number * 100)) : 0n
  const toRecipient = valid ? recipientShare(payment.amount, bps) : 0n
  const toPayer = valid ? payment.amount - toRecipient : 0n

  function edit(v: string) {
    if (v === '' || /^\d{0,3}(\.\d{0,2})?$/.test(v)) setPct(v)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {SPLIT_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => setPct(p.pct)}
            className="rounded-full px-3 py-1 text-xs font-medium"
            style={{
              background: pct === p.pct ? 'var(--surface-strong)' : 'var(--surface)',
              border: `1px solid ${pct === p.pct ? 'var(--border-strong)' : 'var(--border)'}`,
              color: pct === p.pct ? 'var(--ink)' : 'var(--muted)',
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={valid ? number : 0}
          onChange={(e) => setPct(e.target.value)}
          aria-label="Share for the recipient, in percent"
          className="flex-1"
        />
        <div className="flex items-center gap-1">
          <input
            inputMode="decimal"
            value={pct}
            onChange={(e) => edit(e.target.value)}
            aria-label="Recipient share in percent"
            className="w-20 rounded-xl px-3 py-2 text-right text-sm tabular-nums outline-none"
            style={INPUT_STYLE}
          />
          <span className="text-sm" style={{ color: 'var(--muted)' }}>
            %
          </span>
        </div>
      </div>
      <div
        className="grid grid-cols-2 gap-2 text-xs"
        style={{ color: 'var(--muted)' }}
      >
        <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface-strong)' }}>
          Recipient gets
          <div className="tabular-nums text-sm font-semibold" style={{ color: 'var(--ink)' }}>
            {usdc(toRecipient)} USDC
          </div>
        </div>
        <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface-strong)' }}>
          Payer gets
          <div className="tabular-nums text-sm font-semibold" style={{ color: 'var(--ink)' }}>
            {usdc(toPayer)} USDC
          </div>
        </div>
      </div>
      {!valid && (
        <p className="text-xs" style={{ color: 'var(--danger)' }}>
          Enter a percentage from 0 to 100.
        </p>
      )}
      <ActionCall
        label="Record decision"
        functionName="resolve"
        args={[payment.id, bps]}
        disabled={!valid}
        confirm={`You are giving ${usdc(toRecipient)} USDC to the recipient and ${usdc(toPayer)} USDC to the payer. This cannot be changed afterwards.`}
        successMessage="Decision recorded. Each party can now withdraw their share."
        onDone={onDone}
      />
    </div>
  )
}
