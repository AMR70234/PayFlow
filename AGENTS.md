# PayFlow — Smart Conditional Payments

## Arc Mainnet Deployment
- Contract: `0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0` (hardened version, 360-line source, 87 tests)
- Deploy tx: `0x638418482855b26676429909838203a68eb9b07af0b497b1d140138e61232343`
- Deployer: `0xA28e030eff0c110915d3a18b93d02d62a7436BC1` (its key was exposed in chat: hold no funds there)
- Constructor arg (USDC): `0x3600000000000000000000000000000000000000`
- Chain: Arc Mainnet (5042)
- Explorer: https://explorer.arc.io/address/0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0
- Build used for deploy: OpenZeppelin 5.1.0, Solidity 0.8.28, EVM paris, optimizer 200 runs. Live runtime code was compared with the tested build and matched.
- Superseded first-version contract (do not use): `0x2b3176f8D3d0C5D1D58e662c5a7180E4E9fEf71B`

> Built with Arc Studio — money-powered apps in minutes
> Arc Microgrants submission

This is the **project memory** - what Arc Studio remembers about building this app.

---

## What This App Does

USDC escrow for freelancers and clients. Payer creates a payment, deposits USDC into the contract, and releases funds when work is delivered. Recipient claims USDC directly. Payer can refund after deadline. Five-state machine: Created → Funded → Released → Claimed (or Refunded).

## Contract Deployments

| Network | Address | Explorer |
|---------|---------|----------|
| Arc Testnet | `0x100b29f17ee15e685c006d3cd067737d99060a22` | https://explorer.testnet.arc.io/address/0x100b29f17ee15e685c006d3cd067737d99060a22 |

Deploy tx: `0x70d49b3ce6ae5b27ee725619ddd20015c3fd636b30d00cdcb62a5356ffea6c78`

Constructor arg: `0x3600000000000000000000000000000000000000` (Arc Testnet USDC)

## Tech Stack

- Frontend: React 18, Vite, TypeScript, Tailwind CSS
- Web3: wagmi v2, viem v2, ConnectKit
- Contracts: Solidity 0.8.28 + Foundry. Sources in `contracts/`, unit tests in `contracts/test/*.t.sol`. Build with `bun run contracts:build` (`forge build`), test with `bun run contracts:test` (`forge test`).
- Wallet: injected (MetaMask, etc.)
- Chain: Arc Testnet (Chain ID: 5042002, imported from `viem/chains`)
- Token: USDC (6 decimals) (Address: 0x3600000000000000000000000000000000000000, Chain: Arc Testnet)
- Toasts: Sonner

## Key Files

- `src/App.tsx` - Main application logic
- `src/components/` - UI components
- `src/config.ts` - wagmi config (chains, connectors, transports)

## To Run

```bash
bun install
bun run dev
```


## Networks and contracts (updated 2026-12-04)

- Mainnet (5042), used by the app: PayFlowEscrow v1 `0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0`. The first-version contract `0x2b3176f8D3d0C5D1D58e662c5a7180E4E9fEf71B` is retired.
- Testnet (5042002), used by the app: PayFlowEscrow v1 (hardened) `0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494`, deploy tx `0x86bf4b90441a1e31d3e57c133d11e418bbc053077e64ab79693e1fe3875caccb`.
- Testnet only, not used by the interface yet: PayFlowEscrowV2 (optional arbiter) `0x3db10882fabce63bb65c0b827e7297f28516e8b7`, deploy tx `0xa51352527894b4bcea49fff4912c72fc96205bd2ed58fb8892ffb74eb428abfd`.
- Older Testnet contract `0x100b29f17ee15e685c006d3cd067737d99060a22` (first version) is no longer used.
- The network is chosen in `src/network.ts` (saved choice or `?network=`), and switching reloads the page.
- V2 must not go to Mainnet before an independent security review. The V2 interface is built and runs on Testnet.


## V2 (arbiter) on Arc Testnet
- PayFlowEscrowV2: 0x3db10882fabce63bb65c0b827e7297f28516e8b7 (deployment details are in contracts/contract-metadata/PayFlowEscrowV2.json)
- Hardened first contract on Testnet: 0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494
- The app creates new payments with V2 on Testnet; Mainnet still uses the first contract only (V2 waits for an independent review).
- Tests: forge test (236), bun run test:logic (165 checks), contracts/test-integration/*.fork.ts (run from the project root with bun, needs the fork test environment).
