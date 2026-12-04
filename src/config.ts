/**
 * wagmi configuration for Arc Mainnet and Arc Testnet.
 * Built with Arc Studio — https://studio.arc.io
 *
 * RPC URLs are pinned explicitly so wagmi never defers to whatever endpoint
 * the user's wallet has stored for the chain (which may be stale or wrong).
 * Arc Mainnet chain ID: 5042, Arc Testnet chain ID: 5042002.
 * USDC on both: 0x3600000000000000000000000000000000000000 (6 decimals)
 *
 * Both Arc chains are always configured. The one the app uses is chosen in ./network.ts, and it is listed
 * first so wallets and connection prompts start on it.
 */

import { http, fallback, createConfig } from 'wagmi'
import { mainnet } from 'wagmi/chains'
import { arc, arcTestnet } from 'viem/chains'
import { injected } from 'wagmi/connectors'
import { registerChain } from './tracing'
import { NETWORK, NETWORKS } from './network'

// Pre-register chain RPC URLs so trace events show correct chain names immediately
registerChain(arc.id, NETWORKS.mainnet.rpcUrls[0])
registerChain(arcTestnet.id, NETWORKS.testnet.rpcUrls[0])

export const config = createConfig({
  chains: NETWORK.key === 'mainnet' ? [arc, arcTestnet, mainnet] : [arcTestnet, arc, mainnet], // mainnet = ENS only
  connectors: [injected()],
  transports: {
    // Explicit URLs: wagmi will NOT fall back to the wallet's configured RPC
    [arc.id]: fallback(NETWORKS.mainnet.rpcUrls.map((url) => http(url))),
    [arcTestnet.id]: fallback(NETWORKS.testnet.rpcUrls.map((url) => http(url))),
    [mainnet.id]: http(), // ENS resolution only
  },
})
