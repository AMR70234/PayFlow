/**
 * A private address book kept in this browser only. Names are never sent anywhere and
 * never stored onchain, so they cannot be seen or changed by anybody else.
 */

const STORAGE_KEY = 'payflow-address-book'
export const MAX_LABEL_LENGTH = 40
export const MAX_LABELS = 200

export type Labels = Readonly<Record<string, string>>

/** Trim, drop control characters, collapse spaces and cut to the maximum length. */
export function sanitizeLabel(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_LENGTH)
}

const key = (address: string) => address.toLowerCase()

/** The saved name for an address, if any. */
export function labelFor(labels: Labels, address: string | undefined): string | undefined {
  if (!address) return undefined
  return labels[key(address)]
}

/** Returns a new set of labels with this address named, or without it when the name is empty. */
export function withLabel(labels: Labels, address: string, raw: string): Labels {
  const label = sanitizeLabel(raw)
  const next: Record<string, string> = { ...labels }
  if (label === '') {
    delete next[key(address)]
    return next
  }
  if (!(key(address) in next) && Object.keys(next).length >= MAX_LABELS) return labels
  next[key(address)] = label
  return next
}

/** Parse what was stored, ignoring anything that does not look right. */
export function parseLabels(raw: string | null): Labels {
  if (!raw) return {}
  try {
    const data: unknown = JSON.parse(raw)
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return {}
    const out: Record<string, string> = {}
    for (const [address, value] of Object.entries(data)) {
      if (/^0x[0-9a-f]{40}$/.test(address) && typeof value === 'string') {
        const label = sanitizeLabel(value)
        if (label !== '') out[address] = label
      }
    }
    return out
  } catch {
    return {}
  }
}

// ---- the browser store (used only from the interface) ---------------------------------------------------

let cache: Labels | undefined
const listeners = new Set<() => void>()

export function readLabels(): Labels {
  if (cache === undefined) {
    try {
      cache = parseLabels(window.localStorage.getItem(STORAGE_KEY))
    } catch {
      cache = {}
    }
  }
  return cache
}

export function saveLabel(address: string, raw: string): void {
  cache = withLabel(readLabels(), address, raw)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  } catch {
    // Storage can be blocked; the name then lasts only for this page load.
  }
  for (const listener of listeners) listener()
}

export function subscribeLabels(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cache = undefined
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
