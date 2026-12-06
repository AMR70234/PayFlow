import { useCallback, useSyncExternalStore } from 'react'
import { formatAddress } from '../utils'
import { labelFor, readLabels, saveLabel, subscribeLabels, type Labels } from '../lib/addressBook'

const empty: Labels = {}

/** The browser's private address book. Re-renders every component that uses it when a name changes. */
export function useAddressBook() {
  const labels = useSyncExternalStore(subscribeLabels, readLabels, () => empty)
  const nameOf = useCallback((address: string | undefined) => labelFor(labels, address), [labels])
  /** The saved name, or the short form of the address when it has none. */
  const display = useCallback(
    (address: string) => labelFor(labels, address) ?? formatAddress(address),
    [labels],
  )
  return { labels, nameOf, display, setName: saveLabel }
}
