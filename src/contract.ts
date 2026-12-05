/**
 * PayFlowEscrow contract config
 * Which network and contract the app uses is decided in ./network.ts (Mainnet by default, Testnet by choice).
 * Mainnet: 0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0 (real USDC).
 * Testnet: 0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494 (test USDC).
 * (The first-version Mainnet contract 0x2b3176f8...f71B is retired.)
 */
// ABI of the deployed PayFlowEscrow. Kept in src so the app builds without running forge first.
import abiRaw from './abi/PayFlowEscrow.abi.json'
import { getUsdc, requireChain } from '@/onchain-facts'
import { arcTestnet } from 'viem/chains'
import type { Abi } from 'viem'
import { NETWORK } from './network'
import { PaymentStatus } from './status'

export const ARC_TESTNET_CHAIN_ID = arcTestnet.id // 5042002
export const ARC_MAINNET_CHAIN_ID = 5042

// Chain the app is currently using (Arc Mainnet or Arc Testnet, see ./network.ts)
export const TARGET_CHAIN_ID = NETWORK.chainId

export const PAYFLOW_ESCROW = {
  address: NETWORK.escrow,
  abi: abiRaw as Abi,
} as const

export const USDC_FACT = getUsdc(TARGET_CHAIN_ID)!
export const USDC_ADDRESS = USDC_FACT.address as `0x${string}`
export const USDC_DECIMALS = USDC_FACT.decimals // 6

export const CHAIN = requireChain(TARGET_CHAIN_ID)
export const EXPLORER_BASE = CHAIN.explorerBase

export { PaymentStatus }

export const STATUS_LABELS: Record<PaymentStatus, string> = {
  [PaymentStatus.Created]: 'Awaiting Deposit',
  [PaymentStatus.Funded]: 'Funded',
  [PaymentStatus.Released]: 'Released',
  [PaymentStatus.Claimed]: 'Completed',
  [PaymentStatus.Refunded]: 'Refunded',
  [PaymentStatus.Disputed]: 'In Dispute',
  [PaymentStatus.Resolved]: 'Resolved',
}

export const STATUS_COLORS: Record<PaymentStatus, string> = {
  [PaymentStatus.Created]: '#8ba4c0',
  [PaymentStatus.Funded]: '#acc6e9',
  [PaymentStatus.Released]: '#8b7cf8',
  [PaymentStatus.Claimed]: '#6ed49c',
  [PaymentStatus.Refunded]: '#607a96',
  [PaymentStatus.Disputed]: '#f2b25c',
  [PaymentStatus.Resolved]: '#5fb8d4',
}

export interface PaymentStruct {
  id: bigint
  payer: `0x${string}`
  recipient: `0x${string}`
  amount: bigint
  description: string
  deadline: bigint
  status: PaymentStatus
  createdAt: bigint
  releasedAt: bigint
}
