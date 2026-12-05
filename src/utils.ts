import { formatUnits } from 'viem'
import { USDC_DECIMALS, EXPLORER_BASE } from './contract'

export function formatUsdc(amount: bigint, decimals = 2): string {
  const formatted = formatUnits(amount, USDC_DECIMALS)
  return Number(formatted).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function formatAddress(addr: string): string {
  if (!addr || addr.length < 10) return addr
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`
}

export function formatDeadline(deadline: bigint): string {
  const d = new Date(Number(deadline) * 1000)
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function isDeadlinePassed(deadline: bigint): boolean {
  return Date.now() > Number(deadline) * 1000
}

/** Time left until a deadline as a short string such as "2d 4h", "3h 12m" or "5m". */
export function formatTimeLeft(deadline: bigint): string {
  const diff = Math.max(0, Math.floor((Number(deadline) * 1000 - Date.now()) / 1000))
  const days = Math.floor(diff / 86400)
  const hours = Math.floor((diff % 86400) / 3600)
  const minutes = Math.floor((diff % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${Math.max(1, minutes)}m`
}

export function formatRelativeTime(ts: bigint): string {
  const now = Date.now()
  const diff = Math.floor((Number(ts) * 1000 - now) / 1000)
  if (diff < 0) {
    const past = -diff
    if (past < 60) return `${past}s ago`
    if (past < 3600) return `${Math.floor(past / 60)}m ago`
    if (past < 86400) return `${Math.floor(past / 3600)}h ago`
    return `${Math.floor(past / 86400)}d ago`
  }
  if (diff < 60) return `in ${diff}s`
  if (diff < 3600) return `in ${Math.floor(diff / 60)}m`
  if (diff < 86400) return `in ${Math.floor(diff / 3600)}h`
  return `in ${Math.floor(diff / 86400)}d`
}

export function explorerTx(hash: string): string {
  return `${EXPLORER_BASE}/tx/${hash}`
}

export function explorerAddress(addr: string): string {
  return `${EXPLORER_BASE}/address/${addr}`
}

export function parseOnchainError(error: unknown): string {
  const msg = (error as Error)?.message?.toLowerCase() ?? ''
  if (msg.includes('user rejected') || (error as { code?: number })?.code === 4001) {
    return 'Transaction cancelled.'
  }
  if (msg.includes('insufficient funds') || msg.includes('exceeds balance')) {
    return 'Insufficient balance. Add funds and try again.'
  }
  if (msg.includes('insufficientallowance') || msg.includes('erc20: insufficient allowance')) {
    return 'You need to approve USDC spending first.'
  }
  if (msg.includes('reverted')) {
    if (msg.includes('unauthorized')) return 'Not authorized for this action.'
    if (msg.includes('invalidstatus')) return 'This action is not available for the current payment status.'
    if (msg.includes('deadlinenotpassed')) return 'The deadline has not passed yet.'
    if (msg.includes('reclaimwindownotopen')) return 'The 30-day reclaim window has not opened yet.'
    if (msg.includes('zeroamount')) return 'Amount must be greater than zero.'
    if (msg.includes('deadlineexpired')) {
      return "This payment's deadline has passed, so it can no longer be funded. Create a new payment."
    }
    if (msg.includes('descriptiontoolong')) return 'The description is too long. Keep it under 280 characters.'
    if (msg.includes('invaliddeadline')) return 'Deadline must be in the future.'
    if (msg.includes('invalidrecipient')) return 'Invalid recipient address.'
    if (msg.includes('paymentnotfound')) return 'Payment not found.'
    if (msg.includes('arbiternotaccepted')) return 'The recipient has not accepted the arbiter yet.'
    if (msg.includes('arbitermismatch')) {
      return 'The arbiter changed since you looked. Reload the page, check the new arbiter, and try again.'
    }
    if (msg.includes('replacementarbitermismatch')) {
      return 'The proposed replacement changed since you looked. Reload the page and check it again.'
    }
    if (msg.includes('invalidarbiter')) {
      return 'Choose a different arbiter: it cannot be the payer, the recipient or the current arbiter.'
    }
    if (msg.includes('noarbiterproposed')) return 'No arbiter is proposed for this payment.'
    if (msg.includes('invalidbasispoints')) return 'The share must be between 0% and 100%.'
    if (msg.includes('decisionperiodnotover')) return 'The arbiter still has time to decide (14 days).'
    if (msg.includes('fallbacknotavailable')) return 'The 50/50 split opens 28 days after the arbiter was set.'
    if (msg.includes('noreplacementproposed')) return 'There is no replacement arbiter to accept.'
    if (msg.includes('nothingtowithdraw')) return 'You have nothing left to withdraw from this payment.'
    return 'Transaction failed. Please try again.'
  }
  if (msg.includes('network') || msg.includes('timeout')) {
    return 'Network error. Check your connection and retry.'
  }
  return 'Something went wrong. Please try again.'
}
