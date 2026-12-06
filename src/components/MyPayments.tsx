import { useState } from 'react'
import { useAccount } from 'wagmi'
import { Loader2, ArrowUpRight, ArrowDownLeft, Download, Inbox, Search, Scale } from 'lucide-react'
import { V2_ENABLED } from '../contractV2'
import { attentionReason } from '../attention'
import { useMyPayments, type ListedPayment, type Role } from '../hooks/useMyPayments'
import { useNow } from '../hooks/useNow'
import { useAddressBook } from '../hooks/useAddressBook'
import { buildCsv, type ExportRow } from '../lib/exportCsv'
import { downloadFile } from '../lib/download'
import { NETWORK_KEY } from '../network'
import { PaymentStatus } from '../status'
import { formatUsdc, formatDeadline } from '../utils'
import StatusBadge from './StatusBadge'

interface MyPaymentsProps {
  onViewPayment: (id: bigint, version: 1 | 2) => void
}

type TabFilter = 'all' | 'pending' | 'active' | 'completed' | 'refunded' | 'disputes'

const DIRECTION_TABS: { key: Role; label: string; icon: React.ElementType }[] = [
  { key: 'payer', label: 'Sent', icon: ArrowUpRight },
  { key: 'recipient', label: 'Received', icon: ArrowDownLeft },
  { key: 'arbiter', label: 'As arbiter', icon: Scale },
]

const STATUS_FILTERS: { key: TabFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Awaiting Deposit' },
  { key: 'active', label: 'Funded' },
  { key: 'completed', label: 'Completed' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'disputes', label: 'Disputes' },
]

function matchesFilter(p: ListedPayment, filter: TabFilter): boolean {
  switch (filter) {
    case 'all': return true
    case 'pending': return p.status === PaymentStatus.Created
    case 'active': return p.status === PaymentStatus.Funded || p.status === PaymentStatus.Released
    case 'completed': return p.status === PaymentStatus.Claimed
    case 'refunded': return p.status === PaymentStatus.Refunded
    case 'disputes': return p.status === PaymentStatus.Disputed || p.status === PaymentStatus.Resolved
  }
}

/** Match a payment against a search box: id, description, or either address. */
function matchesQuery(p: ListedPayment, query: string, nameOf: (address: string) => string | undefined): boolean {
  const q = query.trim().toLowerCase().replace(/^#/, '')
  if (!q) return true
  return (
    String(Number(p.id)) === q ||
    p.description.toLowerCase().includes(q) ||
    p.payer.toLowerCase().includes(q) ||
    p.recipient.toLowerCase().includes(q) ||
    (nameOf(p.payer) ?? '').toLowerCase().includes(q) ||
    (nameOf(p.recipient) ?? '').toLowerCase().includes(q)
  )
}

export default function MyPayments({ onViewPayment }: MyPaymentsProps) {
  const { address, isConnected } = useAccount()
  const now = useNow()
  const [direction, setDirection] = useState<Role>('payer')
  const [filter, setFilter] = useState<TabFilter>('all')
  const [query, setQuery] = useState('')
  const { items, isLoading } = useMyPayments(address)
  const { nameOf, display } = useAddressBook()

  if (!isConnected) {
    return (
      <div className="flex flex-col items-center gap-4 py-20">
        <Inbox className="size-10 opacity-20" style={{ color: 'var(--muted)' }} />
        <p style={{ color: 'var(--muted)' }}>Connect your wallet to view your payments.</p>
      </div>
    )
  }

  /** A spreadsheet of every payment shown on this page, for bookkeeping. */
  function exportAll() {
    const rows: ExportRow[] = items.map((p) => ({
      version: p.version,
      id: p.id,
      role: p.role,
      status: p.status,
      amount: p.amount,
      payer: p.payer,
      recipient: p.recipient,
      arbiter: p.v2?.arbiter,
      description: p.description,
      deadline: p.deadline,
      createdAt: p.createdAt,
    }))
    const day = new Date().toISOString().slice(0, 10)
    // The leading mark lets spreadsheet programs read non-English text correctly
    downloadFile(`payflow-${NETWORK_KEY}-${day}.csv`, 'text/csv', `\ufeff${buildCsv(rows, NETWORK_KEY)}`)
  }

  const tabs = DIRECTION_TABS.filter((t) => t.key !== 'arbiter' || V2_ENABLED)
  const inDirection = items.filter((p) => p.role === direction)
  const filtered = inDirection.filter((p) => matchesFilter(p, filter) && matchesQuery(p, query, nameOf))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
            My Payments
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            Track your sent and received payment agreements{V2_ENABLED ? ', and the disputes you are asked to decide' : ''}.
          </p>
        </div>
        {items.length > 0 && (
          <button
            onClick={exportAll}
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold"
            style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', color: 'var(--ink-2)' }}
            title="Download all your payments as a spreadsheet file"
          >
            <Download className="size-3.5" />
            Export CSV
          </button>
        )}
      </div>

      {/* Direction tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map(({ key, label, icon: Icon }) => {
          const count = items.filter((p) => p.role === key).length
          return (
            <button
              key={key}
              onClick={() => { setDirection(key); setFilter('all') }}
              className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all"
              style={
                direction === key
                  ? { background: 'var(--surface-strong)', border: '1px solid var(--border-strong)', color: 'var(--ink)' }
                  : { background: 'transparent', border: '1px solid var(--border)', color: 'var(--muted)' }
              }
            >
              <Icon className="size-4" />
              {label}
              <span
                className="rounded-full px-1.5 py-0.5 text-xs font-semibold"
                style={
                  direction === key
                    ? { background: 'var(--accent)', color: '#0a1628' }
                    : { background: 'var(--surface-strong)', color: 'var(--muted)' }
                }
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* Search */}
      <div
        className="flex items-center gap-2 rounded-xl px-3 py-2.5"
        style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}
      >
        <Search className="size-4 shrink-0" style={{ color: 'var(--subtle)' }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by description, address or #id"
          aria-label="Search payments"
          className="w-full bg-transparent text-sm outline-none placeholder:opacity-40"
          style={{ color: 'var(--ink)' }}
        />
      </div>

      {/* Status filter chips */}
      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.filter((f) => f.key !== 'disputes' || V2_ENABLED).map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className="rounded-full px-3 py-1 text-xs font-medium transition-colors"
            style={
              filter === key
                ? { background: 'var(--surface-strong)', border: '1px solid var(--border-strong)', color: 'var(--ink)' }
                : { background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }
            }
          >
            {label}
          </button>
        ))}
      </div>

      {/* List */}
      <div
        className="overflow-hidden rounded-2xl"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-12" style={{ color: 'var(--muted)' }}>
            <Loader2 className="size-4 animate-spin" />
            <span className="text-sm">Loading...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-12">
            <Inbox className="size-8 opacity-20" style={{ color: 'var(--muted)' }} />
            <p className="text-sm" style={{ color: 'var(--subtle)' }}>
              {inDirection.length === 0
                ? direction === 'payer'
                  ? "You haven't created any payments yet."
                  : direction === 'recipient'
                    ? "You haven't received any payments yet."
                    : 'Nobody has named you as their arbiter yet. This tab covers the newest payments.'
                : query.trim()
                  ? 'No payments match your search.'
                  : 'No payments match this filter.'}
            </p>
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {filtered.map((p) => {
              const attention = attentionReason(p, address, now)
              const expired = now * 1000 > Number(p.deadline) * 1000
              return (
                <button
                  key={`${p.version}-${Number(p.id)}`}
                  onClick={() => onViewPayment(p.id, p.version)}
                  className="flex w-full items-center justify-between px-5 py-4 text-left transition-colors hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="flex size-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold"
                      style={{
                        background: attention ? 'rgba(172,198,233,0.12)' : 'var(--surface-strong)',
                        color: attention ? 'var(--accent)' : 'var(--subtle)',
                        border: attention ? '1px solid rgba(172,198,233,0.25)' : '1px solid transparent',
                      }}
                    >
                      #{Number(p.id)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium" style={{ color: 'var(--ink)' }}>
                          {p.description || '(No description)'}
                        </span>
                        {V2_ENABLED && (
                          <span
                            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{ background: 'var(--surface-strong)', color: 'var(--subtle)' }}
                            title={p.version === 2 ? 'Arbiter contract' : 'First contract (no arbiter)'}
                          >
                            V{p.version}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs" style={{ color: 'var(--subtle)' }}>
                        <span>
                          {p.role === 'payer'
                            ? `To: ${display(p.recipient)}`
                            : `From: ${display(p.payer)}`}
                        </span>
                        <span>·</span>
                        <span style={{ color: expired && (p.status === PaymentStatus.Funded || p.status === PaymentStatus.Created) ? 'var(--danger)' : undefined }}>
                          {formatDeadline(p.deadline)}
                          {expired && (p.status === PaymentStatus.Funded || p.status === PaymentStatus.Created) ? ' (expired)' : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="ml-4 flex shrink-0 items-center gap-3">
                    <div className="tabular-nums text-sm font-semibold" style={{ color: 'var(--ink-2)' }}>
                      {formatUsdc(p.amount)} USDC
                    </div>
                    <StatusBadge status={p.status} size="sm" />
                    {attention && (
                      <>
                        <span
                          className="hidden rounded-full px-2 py-0.5 text-[11px] font-semibold sm:inline"
                          style={{ background: 'rgba(172,198,233,0.12)', color: 'var(--accent)' }}
                        >
                          {attention}
                        </span>
                        <span className="size-2 rounded-full sm:hidden" style={{ background: 'var(--accent)' }} title={attention} />
                      </>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
