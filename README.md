# PayFlow — Smart Conditional Payments

> **Built entirely with Arc Studio by Circle.**
> Arc Microgrants: Built with Arc Studio submission.

PayFlow is a USDC escrow application for freelancers, clients, and small teams. A payer deposits USDC into a smart contract, specifies the recipient and a deadline, and funds are released only when the defined conditions are met. All logic runs onchain — no intermediaries, no custody.

---

## Live App (Arc Mainnet)

The app is configured for **Arc Mainnet** (chain ID 5042) and moves real USDC. Connect a wallet on Arc Mainnet and use small amounts: the contract has **not had an independent security audit**.

**Live app:** https://payflow-escrow.vercel.app
**Mainnet contract:** `0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0`
[View on Arc Explorer](https://explorer.arc.io/address/0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0)

An earlier Testnet deployment (`0x100b29f17ee15e685c006d3cd067737d99060a22`, chain ID 5042002) was used for testing.

**Deployed version.** The Mainnet contract above is the hardened `PayFlowEscrow` (360 lines) that the 87-test suite covers. Its runtime code was compared with the tested build: same size (5422 bytes) and identical logic once the USDC immutable and the compiler metadata are excluded. It was compiled with OpenZeppelin 5.1.0, Solidity 0.8.28 and the `paris` EVM.

An earlier first-version contract (`0x2b3176f8D3d0C5D1D58e662c5a7180E4E9fEf71B`) lacked the funding-deadline check, the 280-byte description limit, the USDC code check and the paginated getters. It is superseded: do not use it. It held no funds when it was retired.

## Verified Mainnet payment

One complete payment (0.1 USDC, payment #2) went through the contract above on Arc Mainnet:

| Step | Transaction |
|------|-------------|
| Create | [`0xa85192da...201973`](https://explorer.arc.io/tx/0xa85192da006fc11f1f91eae277538f392f307978f7a61e3a995b9a2268201973) |
| Deposit | [`0xb6135950...52b802`](https://explorer.arc.io/tx/0xb613595097f9dd1d1d73e09354d27eee4ff8264be9f0712489135b587e52b802) |
| Release | [`0x353406a8...37947`](https://explorer.arc.io/tx/0x353406a8da3a6f0c22e4fe37adce4f0445be9dcbd6a2598a851944675de37947) |
| Claim | [`0x54f71228...39397f`](https://explorer.arc.io/tx/0x54f712280d70d35231d91edf8c4b748bed8484c068124b2013e8adb05e39397f) |

After the claim, the payment status is Claimed and the contract holds 0 USDC. This is a small test with two wallets controlled by the author.

## Networks

PayFlow runs on two networks, chosen with the **Mainnet / Testnet** switch in the header. The choice is saved in the browser, and links can carry it (`?network=testnet`).

| Network | Chain ID | Money | Contract the app uses |
| --- | --- | --- | --- |
| Arc Mainnet | 5042 | real USDC | `0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0` |
| Arc Testnet | 5042002 | test USDC, no value | V2 `0x3db10882fabce63bb65c0b827e7297f28516e8b7` for new payments, and the first contract `0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494` for payments made with it |

### V2 with an optional arbiter (Testnet only)

`contracts/PayFlowEscrowV2.sol` adds optional dispute resolution on top of the same escrow: the payer proposes an arbiter, the recipient must accept it before the deposit, either party can open a dispute while the payment is Funded, the arbiter splits the money by a percentage, and each party withdraws their own share. If the arbiter does not decide, the parties can agree on a replacement after 14 days, and after 28 days a 50/50 split can be triggered so funds are never locked. The design is in `contracts/PayFlowEscrowV2-design.md`.

- Deployed on Arc Testnet at `0x3db10882fabce63bb65c0b827e7297f28516e8b7`. On Testnet the app creates new payments with V2, with an optional arbiter. The interface covers proposing and accepting an arbiter, depositing, releasing, opening a dispute, the arbiter's percentage decision, each party's withdrawal, a replacement arbiter after 14 days, and the 50/50 fallback after 28 days. Payments made with the first contract still show up in My Payments.
- It is **not deployed on Mainnet** and will not be before an independent security review.
- Checks so far (internal, not an independent audit): two rounds of automated and manual review with no open findings, static analysis with no high-severity results, and 149 tests (unit, fuzz, reentrancy, failed-transfer and 8 stateful invariants). The whole project runs 236 tests with `forge test`.
- Integration and interface checks: 40 tests against a local fork of Arc Testnet using the deployed V2 code and real USDC (`contracts/test-integration/PayFlowEscrowV2.integration.fork.ts`), 165 checks of the interface's action rules, next steps, address book, CSV export, calendar files and public profiles (`bun run test:logic`), and 1,560 comparisons between what the interface offers each person and what the deployed contract accepts, across 24 stages of 5 payment lifecycles (`contracts/test-integration/ui-consistency.fork.ts`).
- Extended end-to-end checks on a local fork (`contracts/test-integration/extended-scenarios.fork.ts`): 258 checks covering a full cycle without an arbiter, 30 percentage splits with odd amounts, the arbiter replaced twice, a late decision against the 50/50 fallback, and real USDC blocklist cases. The first contract is also checked with the app's own ABI on forks of Testnet and of Mainnet, 28 checks each (`contracts/test-integration/v1-flows.fork.ts`). Nothing is sent to a live network by these scripts.

## Features

- **Link previews:** sharing the site on X, LinkedIn, Farcaster or Telegram shows a branded card (`public/og-image.png`).
- **Accessibility:** visible keyboard focus, a skip-to-content link, and no background animation for people who prefer reduced motion.
- **Security contact:** `SECURITY.md` and `/.well-known/security.txt` point to GitHub's private vulnerability reporting.

- **Live numbers from the contract:** payments created, completed, volume settled and USDC currently held in escrow, shown on the landing page and the Docs page. Only totals are shown, never individual payments or addresses.
- **Docs page** (`#/docs`): the payment lifecycle, who can do what, limits and risks, and the contract details with links.
- **Shareable payment pages:** every payment has a link such as `#/payment/2` that anyone can open without a wallet to see its status. Payment data is public onchain, so the page shows what the explorer already shows.
- **Landing page for new visitors:** before a wallet is connected, the app explains how a payment works, what is and is not guaranteed, and answers common questions.
- Footer with links to the contract, the source code and the Arc docs, and a friendly error screen if the page ever crashes.
- Create a payment with recipient, amount, description and deadline, then fund, release, claim or refund it.
- **Request links:** generate a link that opens PayFlow with the recipient, amount and note already filled in. The payer still reviews every field and confirms in their own wallet.
- **Receipts:** print or save any payment as a PDF from its detail page.
- **Deadline shortcuts:** pick 10 minutes, 1 hour, 1 day, 3 days, 1 week, 2 weeks or 30 days when creating a payment. The app requires a deadline at least 5 minutes away, because the contract rejects deposits after it.
- **Time left:** each payment explains what its deadline means right now and how long is left.
- **Search:** find a payment by description, address or #id in My Payments.
- **Address book:** give any address a name (a pencil next to an address, or a saved name suggested when you type a recipient). Names are kept only in your browser, appear in lists and confirmation screens, and can be searched.
- **Export:** download all your payments as a CSV file for bookkeeping. Text written by other people is made safe so a spreadsheet cannot run it as a formula.
- **Calendar reminders:** add the dates that matter for a payment (deadline, when a refund or reclaim opens, when a dispute can be replaced or split 50/50) to your calendar as an .ics file.
- **Public profiles** (`#/u/0x...`): anyone can open the on-chain record of an address without a wallet: payments paid out and their total, refunds, payments in progress, disputes, and arbitration. It shows only counts and totals (never what a payment was for), and it is not a rating or a verified identity.
- **Getting started guide:** the home page explains how to add the network to a wallet (with copyable details) and where to get USDC (the official faucet on Testnet; official guides on Mainnet).
- **Review before you send:** a confirmation screen shows the full recipient address, amount, description and deadline before a payment is created, with an extra warning for large amounts.
- **Progress steps and copy buttons:** each payment shows where it is in its lifecycle, and addresses can be copied in one click. The page refreshes itself every 30 seconds.
- **Accurate dashboard:** funds held in escrow and the counts of awaiting, in-progress and completed payments are calculated from the wallet's own payments.
- A notice on Mainnet reminds users that the contract has not been independently audited.
- Dashboard and My Payments show only the connected wallet's own payments.

---

## Architecture

```
Frontend (React + wagmi)
    │
    ├── ConnectKit wallet connection
    ├── useReadContract / useWriteContract (wagmi v2)
    └── All state reads from and writes to PayFlowEscrow
            │
            └── PayFlowEscrow.sol (Solidity 0.8.28)
                    │
                    └── USDC ERC-20 (0x3600...0000)
                        Arc Testnet / Arc Mainnet (same address)
```

**Stack:**
- Frontend: React 18, Vite, TypeScript, Tailwind CSS
- Web3: wagmi v2, viem, ConnectKit
- Contracts: Solidity + Foundry (OpenZeppelin 5.1.0)
- Chain: Arc (USDC-as-native-gas, sub-second finality, stable fees)

---

## Payment Lifecycle

```
createPayment()      → status: Created   (payment record exists, no funds)
fundPayment()        → status: Funded    (USDC deposited by payer)
releasePayment()     → status: Released  (payer approves delivery)
claimPayment()       → status: Claimed   [TERMINAL — recipient received USDC]

OR

refundPayment()      → status: Refunded  [TERMINAL — payer reclaimed after deadline]

OR (recovery path)

reclaimReleased()    → status: Refunded  [TERMINAL — payer reclaimed 30d after release]
```

State transitions are enforced onchain. No transition can be reversed. Each terminal state rejects all further writes.

---

## Contract Functions

| Function | Who | Precondition |
|----------|-----|--------------|
| `createPayment(recipient, amount, description, deadline)` | Anyone | recipient ≠ sender, amount > 0, deadline in future |
| `fundPayment(paymentId)` | Payer | status == Created, ERC-20 allowance ≥ amount |
| `releasePayment(paymentId)` | Payer | status == Funded |
| `claimPayment(paymentId)` | Recipient | status == Released |
| `refundPayment(paymentId)` | Payer | status == Funded, block.timestamp > deadline |
| `reclaimReleased(paymentId)` | Payer | status == Released, 30 days elapsed since release |

View: `getPayment`, `getPayerPayments`, `getRecipientPayments`, `paymentCount`, `usdc`, `RECLAIM_WINDOW`

---

## Security

| Property | Implementation |
|----------|----------------|
| Reentrancy | `nonReentrant` on all 5 state-changing functions |
| Safe token transfers | `SafeERC20.safeTransferFrom` / `safeTransfer` |
| Checks-effects-interactions | Status updated before token transfer on all fund-out paths |
| Double withdrawal | Status enum — each terminal state rejects all further writes |
| No admin key | No owner, no pause, no upgrade — fully permissionless |
| USDC address immutability | `immutable` set at construction, cannot be changed |
| Blocklist recovery | `reclaimReleased()` available 30 days after release |

**This contract has not been audited by a third-party security firm.** A balanced review was completed in Arc Studio and one Critical finding (funds lock on blocklisted recipient) was identified and fixed. An independent professional audit is required before deploying with real economic value.

### Remaining Known Risks

- `block.timestamp` manipulation: validators can shift by seconds to minutes — acceptable for day-scale deadlines.
- Payer controls release unilaterally: if a payer funds a payment and goes dark before the deadline, the recipient has no recourse until the deadline passes.
- No maximum deadline: a payer can create a payment with a deadline decades in the future.
- No dispute resolution: intentional MVP simplicity — a future version could add escrow agents or arbitration.

---

## Deployment Configuration

### Arc Testnet

| Parameter | Value |
|-----------|-------|
| Chain ID | 5042002 |
| RPC | `https://rpc.testnet.arc.io` |
| Explorer | `https://explorer.testnet.arc.io` |
| USDC | `0x3600000000000000000000000000000000000000` |
| **Contract** | **`0x100b29f17ee15e685c006d3cd067737d99060a22`** |
| Deploy tx | `0x70d49b3ce6ae5b27ee725619ddd20015c3fd636b30d00cdcb62a5356ffea6c78` |

### Arc Mainnet (live frontend target)

| Parameter | Value |
|-----------|-------|
| Chain ID | 5042 |
| RPC | `https://rpc.mainnet.arc.io` |
| Explorer | `https://explorer.arc.io` |
| USDC | `0x3600000000000000000000000000000000000000` |
| **Contract** | **`0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0`** |
| Deploy tx | `0x638418482855b26676429909838203a68eb9b07af0b497b1d140138e61232343` |

The USDC address is identical on Testnet and Mainnet, so the constructor argument is the same on both.

---

## Development Setup

```bash
# Install dependencies
bun install

# Run the frontend (targets Arc Mainnet)
bun run dev

# Build contracts
bun run contracts:build    # forge build

# Run all 87 tests
bun run contracts:test     # forge test

# Lint + typecheck frontend
bun run check
```

---

## Documentation

| Document | Contents |
|----------|----------|
| `docs/DEPLOYMENT.md` | Local setup, test commands, cast examples, Testnet end-to-end flow |
| `docs/MAINNET_MIGRATION.md` | Step-by-step Mainnet deploy + frontend migration guide |
| `docs/MAINNET_DEPLOYMENT_CHECKLIST.md` | Precise phase-by-phase Mainnet deployment checklist |
| `docs/SUBMISSION_CHECKLIST.md` | Grant requirements checklist — done vs. needs your action |
| `docs/SECURITY_CONCERNS.md` | Known risks, invariant definitions, remaining concerns |
| `docs/mainnet-readiness-review.md` | Full security and config review from Oct 17 2026 |
| `docs/AUDIT_HANDOFF.md` | Package for an independent reviewer of the arbiter contract: scope, build, behaviour, claims to attack, known limits |
| `contracts/PayFlowEscrowV2-design.md` | Approved design of the arbiter contract |

---

## How Arc Studio Was Used

This project was built end-to-end in Arc Studio, starting from a blank project:

1. **Contract** — Written by Arc Studio's contract writer from a detailed spec, with OpenZeppelin security primitives.
2. **Security review** — A balanced review ran automatically. One Critical finding (funds-lock on blocklisted recipient) was identified and fixed by adding the `reclaimReleased()` recovery function.
3. **Unit + invariant tests** — 87 tests written and run in Arc Studio (80 unit/fuzz + 6 stateful invariants + 1 counter test; 128k calls/invariant). All pass. Reentrancy, failed-transfer rollback, and race-condition tests added across three sessions.
4. **Testnet deployment** — Deployed to Arc Testnet via Arc Studio's platform deployer. Address: `0x100b29f17ee15e685c006d3cd067737d99060a22`.
5. **Frontend** — Full React/wagmi application built in Arc Studio with Arc Dark design language.
6. **Deployment-readiness review** — USDC address and chain ID verified by live `eth_call` to Arc Mainnet. Mainnet deployment checklist produced.
7. **Submission docs** — DEPLOYMENT.md, MAINNET_MIGRATION.md, SUBMISSION_CHECKLIST.md all written in Arc Studio.

---

## Arc Microgrants Submission Status

| Deliverable | Status |
|-------------|--------|
| Smart contract (Arc Studio) | DONE |
| 87/87 tests passing | DONE |
| Working frontend | DONE |
| Testnet deployment + explorer link | DONE |
| README | DONE |
| Deployment + migration docs | DONE |
| Public app URL | DONE (Vercel) |
| Public GitHub repository | DONE |
| Arc Mainnet deployment | DONE (`0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0`, hardened version) |
| USDC moved through the Mainnet contract | DONE: a full payment cycle, see "Verified Mainnet payment" above |
| Independent security audit | **NOT DONE.** Do not use large amounts. |

See `docs/SUBMISSION_CHECKLIST.md` for the full itemized checklist.
