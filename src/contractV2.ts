/**
 * The arbiter version of PayFlow (V2), for the network the app is currently on.
 * Only networks that list an `escrowV2` in ./network.ts have it (today: Arc Testnet).
 * Built with Arc Studio — https://studio.arc.io
 */
import type { Abi } from 'viem'
import abiV2 from './abi/PayFlowEscrowV2.abi.json'
import { NETWORK } from './network'

export const PAYFLOW_ESCROW_V2 = NETWORK.escrowV2
  ? ({ address: NETWORK.escrowV2, abi: abiV2 as Abi } as const)
  : undefined

/** True when this network has the arbiter contract, so new payments can use it. */
export const V2_ENABLED = PAYFLOW_ESCROW_V2 !== undefined

export type ContractVersion = 1 | 2
