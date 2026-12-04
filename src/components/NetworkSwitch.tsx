import { NETWORK_KEY, NETWORKS, switchNetwork, type NetworkKey } from '../network'

const OPTIONS: { key: NetworkKey; short: string }[] = [
  { key: 'mainnet', short: 'Mainnet' },
  { key: 'testnet', short: 'Testnet' },
]

/**
 * Two-way switch between Arc Mainnet (real USDC) and Arc Testnet (test USDC).
 * Changing it reloads the page so the whole app moves to the other network and its contract.
 */
export default function NetworkSwitch() {
  return (
    <div
      role="group"
      aria-label="Network"
      className="no-print flex items-center rounded-xl p-0.5 text-xs"
      style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}
    >
      {OPTIONS.map(({ key, short }) => {
        const active = key === NETWORK_KEY
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            title={`${NETWORKS[key].label}${NETWORKS[key].realMoney ? ' (real USDC)' : ' (test USDC, no value)'}`}
            onClick={() => switchNetwork(key)}
            className="rounded-[10px] px-2.5 py-1 font-medium transition-colors"
            style={
              active
                ? {
                    background: key === 'mainnet' ? 'var(--accent)' : 'var(--violet)',
                    color: key === 'mainnet' ? '#0a1628' : '#ffffff',
                  }
                : { color: 'var(--muted)' }
            }
          >
            {short}
          </button>
        )
      })}
    </div>
  )
}
