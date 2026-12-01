/**
 * wagmi configuration — Arc Mainnet
 * Built with Arc Studio — https://studio.arc.io
 *
 * RPC URLs are pinned explicitly so wagmi never defers to whatever endpoint
 * the user's wallet has stored for the chain (which may be stale or wrong).
 * Arc Mainnet chain ID: 5042
 * Arc Mainnet USDC: 0x3600000000000000000000000000000000000000 (6 decimals)
 */

import { http, fallback, createConfig } from 'wagmi'
import { mainnet } from 'wagmi/chains'
import { arc } from 'viem/chains'
import { injected } from 'wagmi/connectors'
import { registerChain } from './tracing'

// Official Arc Mainnet RPC endpoint
const ARC_MAINNET_RPC_PRIMARY = 'https://rpc.mainnet.arc.io'

// Pre-register chain RPC URLs so trace events show correct chain names immediately
registerChain(arc.id, ARC_MAINNET_RPC_PRIMARY)

export const config = createConfig({
  chains: [arc, mainnet], // mainnet included for ENS resolution only
  connectors: [injected()],
  transports: {
    // Explicit URL — wagmi will NOT fall back to the wallet's configured RPC
    [arc.id]: fallback([
      http(ARC_MAINNET_RPC_PRIMARY),
    ]),
    [mainnet.id]: http(), // ENS resolution only
  },
})
