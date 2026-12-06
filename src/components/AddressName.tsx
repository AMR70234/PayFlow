import { useState } from 'react'
import { Check, Pencil, User, X } from 'lucide-react'
import { useAddressBook } from '../hooks/useAddressBook'
import { MAX_LABEL_LENGTH } from '../lib/addressBook'

/** Shows the name you gave an address in this browser, and lets you set or change it. */
export default function AddressName({ address, profileLink = true }: { address: string; profileLink?: boolean }) {
  const { nameOf, setName } = useAddressBook()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const name = nameOf(address)

  function start() {
    setDraft(name ?? '')
    setEditing(true)
  }
  function save() {
    setName(address, draft)
    setEditing(false)
  }

  if (editing) {
    return (
      <span className="inline-flex items-center gap-1">
        <input
          autoFocus
          value={draft}
          maxLength={MAX_LABEL_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') setEditing(false)
          }}
          aria-label="Name for this address"
          placeholder="Name (only you see it)"
          className="w-40 rounded-lg px-2 py-1 text-xs outline-none"
          style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', color: 'var(--ink)' }}
        />
        <button onClick={save} aria-label="Save name" className="rounded p-1 hover:bg-white/10" style={{ color: 'var(--success)' }}>
          <Check className="size-3.5" />
        </button>
        <button onClick={() => setEditing(false)} aria-label="Cancel" className="rounded p-1 hover:bg-white/10" style={{ color: 'var(--muted)' }}>
          <X className="size-3.5" />
        </button>
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-1">
      {name && (
        <span className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>
          {name}
        </span>
      )}
      <button
        onClick={start}
        aria-label={name ? `Rename ${name}` : 'Name this address'}
        title={name ? 'Rename (only you see names)' : 'Name this address (only you see it)'}
        className="rounded p-1 hover:bg-white/10"
        style={{ color: 'var(--subtle)' }}
      >
        <Pencil className="size-3" />
      </button>
      {profileLink && (
        <a
          href={`#/u/${address}`}
          aria-label="View this address's public record"
          title="View this address's public record"
          className="rounded p-1 hover:bg-white/10"
          style={{ color: 'var(--subtle)' }}
        >
          <User className="size-3" />
        </a>
      )}
    </span>
  )
}
