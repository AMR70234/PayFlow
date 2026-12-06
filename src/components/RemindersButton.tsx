import { CalendarPlus } from 'lucide-react'
import { useNow } from '../hooks/useNow'
import { buildIcs, remindersFor, type ReminderInput } from '../lib/reminders'
import { downloadFile } from '../lib/download'
import { NETWORK_KEY } from '../network'

/** Downloads a calendar file with the dates that matter for this payment, so nobody misses a deadline. */
export default function RemindersButton({ input, url }: { input: ReminderInput; url: string }) {
  const now = useNow()
  const reminders = remindersFor(input, now)
  if (reminders.length === 0) return null

  function download() {
    const file = buildIcs(reminders, { network: NETWORK_KEY, version: input.version, id: input.id, url, now })
    downloadFile(`payflow-${input.version === 2 ? 'v2-' : ''}${input.id}-reminders.ics`, 'text/calendar', file)
  }

  return (
    <button
      onClick={download}
      className="no-print flex w-full items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-left text-xs"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}
    >
      <span>
        Add {reminders.length === 1 ? 'the date' : `${reminders.length} dates`} for this payment to your calendar
      </span>
      <CalendarPlus className="size-4 shrink-0" style={{ color: 'var(--accent)' }} />
    </button>
  )
}
