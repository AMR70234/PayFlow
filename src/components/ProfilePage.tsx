import { useAccount } from 'wagmi'
import { ArrowLeft, ExternalLink, Info, Loader2 } from 'lucide-react'
import { getAddress } from 'viem'
import { useMyPayments } from '../hooks/useMyPayments'
import { useAddressBook } from '../hooks/useAddressBook'
import { useShareBase } from '../lib/useShareBase'
import { summarizeProfile } from '../lib/profile'
import { NETWORK, networkQuery } from '../network'
import { explorerAddress, formatUsdc } from '../utils'
import CopyButton from './CopyButton'
import AddressName from './AddressName'

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="text-xs" style={{ color: 'var(--muted)' }}>
        {label}
      </div>
      <div className="display mt-1 text-2xl font-bold tabular-nums" style={{ color: 'var(--ink)' }}>
        {value}
      </div>
      {hint && (
        <div className="mt-0.5 text-xs" style={{ color: 'var(--subtle)' }}>
          {hint}
        </div>
      )}
    </div>
  )
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="display text-lg font-bold" style={{ color: 'var(--ink)' }}>
          {title}
        </h2>
        {note && (
          <p className="text-xs" style={{ color: 'var(--subtle)' }}>
            {note}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{children}</div>
    </section>
  )
}

/**
 * What the chain says about one address: counts and totals from the payments it took part in.
 * It is a record of facts, not a rating, and it never shows what a payment was for.
 */
export default function ProfilePage({ address, onBack }: { address: string; onBack: () => void }) {
  const { address: viewer } = useAccount()
  const { nameOf } = useAddressBook()
  const shareBase = useShareBase()
  const { items, isLoading, truncated } = useMyPayments(address)

  const checksummed = getAddress(address)
  const isYou = viewer?.toLowerCase() === address.toLowerCase()
  const name = nameOf(address)
  const summary = summarizeProfile(items)
  const link = shareBase ? `${shareBase}/${networkQuery()}#/u/${checksummed}` : undefined
  const since = summary.firstActivity
    ? new Date(Number(summary.firstActivity) * 1000).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : undefined
  const r = summary.asRecipient
  const p = summary.asPayer

  return (
    <div className="space-y-6">
      <button onClick={onBack} className="flex items-center gap-1.5 text-sm" style={{ color: 'var(--muted)' }}>
        <ArrowLeft className="size-4" /> Back
      </button>

      <div className="rounded-2xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <div className="text-xs font-medium uppercase tracking-wide" style={{ color: 'var(--subtle)' }}>
          Public profile on {NETWORK.label}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {name && (
            <span className="display text-xl font-bold" style={{ color: 'var(--ink)' }}>
              {name}
            </span>
          )}
          {isYou && (
            <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: 'var(--surface-strong)', color: 'var(--accent)' }}>
              You
            </span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="mono break-all text-sm" style={{ color: 'var(--ink-2)' }}>
            {checksummed}
          </span>
          <CopyButton value={checksummed} label="address" />
          <a href={explorerAddress(checksummed)} target="_blank" rel="noopener noreferrer" aria-label="Open in the explorer">
            <ExternalLink className="size-3.5" style={{ color: 'var(--muted)' }} />
          </a>
          <AddressName address={checksummed} profileLink={false} />
        </div>
        {link && (
          <div className="no-print mt-3 flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-xs" style={{ background: 'var(--surface-strong)', color: 'var(--muted)' }}>
            <span>Share this record. Anyone can open it without connecting a wallet.</span>
            <CopyButton value={link} label="profile link" />
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--muted)' }}>
          <Loader2 className="size-4 animate-spin" /> Reading the chain...
        </div>
      ) : summary.total === 0 ? (
        <div className="rounded-2xl p-6 text-sm" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}>
          No PayFlow payments for this address on {NETWORK.label}. If this person uses the other network, switch it at the top of the page.
        </div>
      ) : (
        <>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            {summary.total} payment{summary.total === 1 ? '' : 's'}
            {since ? `, first one on ${since}` : ''}.
          </p>

          {r.count > 0 && (
            <Group title="Getting paid" note={`${r.count} payment${r.count === 1 ? '' : 's'} where this address is the recipient`}>
              <Tile label="Paid out" value={String(r.paidOut)} hint={`${formatUsdc(r.paidOutVolume, 2)} USDC`} />
              <Tile label="Refunded to payer" value={String(r.refunded)} />
              <Tile label="In progress" value={String(r.inProgress)} />
              <Tile label="Disputes" value={String(r.disputed)} />
            </Group>
          )}

          {p.count > 0 && (
            <Group title="Paying" note={`${p.count} payment${p.count === 1 ? '' : 's'} where this address is the payer`}>
              <Tile label="Paid out" value={String(p.completed)} hint={`${formatUsdc(p.completedVolume, 2)} USDC`} />
              <Tile label="Refunded to this address" value={String(p.refunded)} />
              <Tile label="In progress" value={String(p.inProgress)} />
              <Tile label="Disputes" value={String(p.disputed)} hint={p.notFunded > 0 ? `${p.notFunded} never funded` : undefined} />
            </Group>
          )}

          {summary.asArbiter.count > 0 && (
            <Group title="Arbitrating" note="Payments where this address was named as the arbiter">
              <Tile label="Named as arbiter" value={String(summary.asArbiter.count)} />
              <Tile label="Decisions made" value={String(summary.asArbiter.decided)} />
            </Group>
          )}
        </>
      )}

      <div
        className="flex gap-3 rounded-2xl p-4 text-xs leading-relaxed"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}
      >
        <Info className="mt-0.5 size-4 shrink-0" style={{ color: 'var(--accent)' }} />
        <div>
          These numbers come straight from the PayFlow contracts on {NETWORK.label}. They are not a rating. An address is
          not a verified identity, and one person can use several. A refund or a dispute is not proof that anyone acted
          badly, because deadlines and disagreements happen. The record only covers the latest payments on each contract
          {truncated ? ' (this address has more than that, so older ones are left out)' : ''}, and it never shows what a
          payment was for.
        </div>
      </div>
    </div>
  )
}
