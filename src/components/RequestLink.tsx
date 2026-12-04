import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import { Check, Copy, DollarSign, FileText, Info } from 'lucide-react'
import { toast } from 'sonner'
import { getShareBase } from '../lib/share'
import { NETWORK_KEY } from '../network'
import { buildRequestQuery, clampNote, isValidAmount } from '../paymentRequest'
import { formatAddress } from '../utils'

const QUICK_AMOUNTS = ['5', '10', '25', '50', '100']

export default function RequestLink() {
  const { address, isConnected } = useAccount()

  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [base, setBase] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // Resolve the public base URL once; copy stays disabled until it is known.
  useEffect(() => {
    let cancelled = false
    void getShareBase().then((url) => {
      if (!cancelled) setBase(url)
    })
    return () => {
      cancelled = true
    }
  }, [])

  function handleAmountChange(v: string) {
    const clean = v.replace(/[^0-9.]/g, '')
    if (clean === '' || /^\d*\.?\d{0,6}$/.test(clean)) setAmount(clean)
  }

  const amountValid = isValidAmount(amount)
  const link =
    base && isConnected && address && amountValid
      ? `${base}/?${buildRequestQuery({ recipient: address, amount, description: note.trim() })}${NETWORK_KEY === 'testnet' ? '&network=testnet' : ''}`
      : ''

  async function handleCopy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      toast.success('Request link copied')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not copy. Select the link and copy it manually.')
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
          Request a Payment
        </h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
          Create a link that opens PayFlow with the payment already filled in. Send it to your client.
        </p>
      </div>

      {!isConnected ? (
        <div
          className="rounded-2xl p-6 text-center text-sm"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            color: 'var(--subtle)',
          }}
        >
          Connect your wallet first. The request pays out to your connected address.
        </div>
      ) : (
        <div className="space-y-4">
          <div
            className="rounded-xl px-4 py-3 text-xs"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              color: 'var(--muted)',
            }}
          >
            You will receive the payment at{' '}
            <span className="mono" style={{ color: 'var(--ink-2)' }}>
              {formatAddress(address!)}
            </span>
          </div>

          <div>
            <label
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: 'var(--muted)' }}
            >
              <DollarSign className="size-3.5" /> Amount (USDC)
            </label>
            <div
              className="rounded-xl px-4 py-3"
              style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}
            >
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => handleAmountChange(e.target.value)}
                placeholder="0.00"
                className="display w-full bg-transparent text-3xl font-bold tabular-nums outline-none placeholder:opacity-20"
                style={{ color: 'var(--ink)' }}
              />
              <span className="text-xs" style={{ color: 'var(--subtle)' }}>
                USDC
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {QUICK_AMOUNTS.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setAmount(a)}
                  className="rounded-full px-3 py-1 text-xs font-medium transition-colors hover:bg-white/10"
                  style={{
                    background: amount === a ? 'var(--surface-strong)' : 'var(--surface)',
                    border: `1px solid ${amount === a ? 'var(--border-strong)' : 'var(--border)'}`,
                    color: amount === a ? 'var(--ink)' : 'var(--muted)',
                  }}
                >
                  ${a}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium"
              style={{ color: 'var(--muted)' }}
            >
              <FileText className="size-3.5" /> Description / Reference
            </label>
            <textarea
              value={note}
              onChange={(e) => setNote(clampNote(e.target.value))}
              placeholder="Logo design, invoice #42, milestone 1..."
              rows={2}
              className="w-full resize-none rounded-xl px-4 py-3 text-sm outline-none placeholder:opacity-30"
              style={{
                background: 'var(--surface-strong)',
                border: '1px solid var(--border)',
                color: 'var(--ink)',
              }}
            />
          </div>

          <div
            className="space-y-3 rounded-2xl p-4"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              Your request link
            </div>
            <div
              className="mono break-all rounded-xl px-3 py-2.5 text-xs"
              style={{
                background: 'var(--surface-strong)',
                border: '1px solid var(--border)',
                color: link ? 'var(--ink-2)' : 'var(--subtle)',
              }}
            >
              {link || (base ? 'Enter an amount to generate the link.' : 'Preparing link...')}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!link}
              className="flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40"
              style={{ background: 'var(--accent)', color: '#0a1628' }}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </div>
      )}

      <div
        className="space-y-1.5 rounded-2xl p-4 text-xs"
        style={{
          background: 'rgba(139,124,248,0.07)',
          border: '1px solid rgba(139,124,248,0.18)',
          color: 'var(--muted)',
        }}
      >
        <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--violet)' }}>
          <Info className="size-3.5" /> What the link does
        </div>
        <p>
          It only fills in the form. Your client still reviews every field, creates the payment and
          deposits the USDC from their own wallet. Nothing is sent until they confirm in their wallet.
        </p>
      </div>
    </div>
  )
}
