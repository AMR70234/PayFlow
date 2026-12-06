/**
 * Network selection: PayFlow runs on Arc Mainnet (real USDC) or Arc Testnet (test USDC, no value).
 *
 * The choice is made once when the page loads, from (1) a `?network=testnet|mainnet` link parameter,
 * then (2) the visitor's last choice saved in this browser, then (3) Mainnet. Switching networks reloads
 * the page, so every address, chain id and explorer link in the app comes from one consistent place.
 */
export type NetworkKey = 'mainnet' | 'testnet'

export interface NetworkInfo {
  key: NetworkKey
  label: string
  chainId: 5042 | 5042002
  /** The contract this app talks to on this network. */
  escrow: `0x${string}`
  /** Arbiter version, deployed for testing but not used by the interface yet. */
  escrowV2?: `0x${string}`
  /** Transaction that deployed `escrow`. */
  deployTx: `0x${string}`
  rpcUrls: string[]
  realMoney: boolean
}

export const NETWORKS: Record<NetworkKey, NetworkInfo> = {
  mainnet: {
    key: 'mainnet',
    label: 'Arc Mainnet',
    chainId: 5042,
    escrow: '0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0',
    deployTx: '0x638418482855b26676429909838203a68eb9b07af0b497b1d140138e61232343',
    rpcUrls: ['https://rpc.mainnet.arc.io'],
    realMoney: true,
  },
  testnet: {
    key: 'testnet',
    label: 'Arc Testnet',
    chainId: 5042002,
    escrow: '0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494',
    escrowV2: '0x3db10882fabce63bb65c0b827e7297f28516e8b7',
    deployTx: '0x86bf4b90441a1e31d3e57c133d11e418bbc053077e64ab79693e1fe3875caccb',
    rpcUrls: ['https://rpc.testnet.arc.io', 'https://rpc.blockdaemon.testnet.arc.io'],
    realMoney: false,
  },
}

const STORAGE_KEY = 'payflow-network'

function isNetworkKey(value: string | null | undefined): value is NetworkKey {
  return value === 'mainnet' || value === 'testnet'
}

function save(key: NetworkKey) {
  try {
    window.localStorage.setItem(STORAGE_KEY, key)
  } catch {
    // Storage can be blocked (private mode); the choice then only lasts for this page load.
  }
}

function resolveNetwork(): NetworkKey {
  const fromLink = new URLSearchParams(window.location.search).get('network')
  if (isNetworkKey(fromLink)) {
    save(fromLink)
    return fromLink
  }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (isNetworkKey(stored)) return stored
  } catch {
    // ignore
  }
  return 'mainnet'
}

export const NETWORK_KEY: NetworkKey = resolveNetwork()
export const NETWORK: NetworkInfo = NETWORKS[NETWORK_KEY]

/** The address bar of a Testnet page carries ?network=testnet, so copying it opens the same network elsewhere. */
function urlFor(key: NetworkKey): string {
  const query = key === 'testnet' ? '?network=testnet' : ''
  return `${window.location.pathname}${query}${window.location.hash}`
}

if (window.location.search !== (NETWORK_KEY === 'testnet' ? '?network=testnet' : '') && !window.location.search.includes('to=')) {
  window.history.replaceState(null, '', urlFor(NETWORK_KEY))
}

/** Save the choice and reload, keeping the current page (the hash). */
export function switchNetwork(next: NetworkKey) {
  if (next === NETWORK_KEY) return
  save(next)
  window.history.replaceState(null, '', urlFor(next))
  window.location.reload()
}

/** Query string that makes a shared link open on the network the sender is using, whichever it is. */
export function networkQuery(): string {
  return `?network=${NETWORK_KEY}`
}

/** Another network that has the arbiter contract, if this one does not. */
export function networkWithArbiter(): NetworkInfo | undefined {
  return Object.values(NETWORKS).find((n) => n.key !== NETWORK_KEY && n.escrowV2 !== undefined)
}
