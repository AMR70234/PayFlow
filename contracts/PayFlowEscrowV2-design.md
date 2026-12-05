# PayFlowEscrowV2: design doc (arbiter and dispute resolution)

## 1. Metadata

- Status: **Approved by the maintainer on 2026-12-04, with the adjustments listed in section 19. Implementation in progress. No independent security review yet.**
- Authors: PayFlow maintainer, drafted with Arc Studio
- Target chains: Arc Testnet (5042002) first, Arc Mainnet (5042) only after review and an independent audit
- Language and toolchain: Solidity ^0.8.20, compiled with 0.8.28 (EVM paris), Foundry, OpenZeppelin 5.1.0
- Milestone: testnet deployment, then independent audit, then mainnet
- Review tracker:
  - [ ] Design review (the maintainer confirms section 19)
  - [ ] Security review (independent audit, not started)

## 2. Action items (living)

- [ ] Confirm decisions D1 to D5 in section 19
- [ ] Decide how long the app supports v1 and v2 side by side (section 13)

## 3. Goals and non-goals

Goals
- Let a payer and a recipient agree on a neutral arbiter before any money is deposited.
- Let either party open a dispute on a Funded payment, and let the arbiter split the money by a percentage.
- Make sure funds can never stay locked forever, even if the arbiter disappears or refuses to answer.
- Keep every v1 behavior for payments that have no arbiter.

Non-goals
- No arbiter fee, staking, reputation or arbiter marketplace.
- No upgradeability, pause switch or admin role.
- No support for tokens other than USDC.
- No partial releases or milestones (a separate future contract).
- No onchain evidence storage: parties and arbiter share evidence off chain.

## 4. Requirements

Functional
- F1. A payer may create a payment with or without a proposed arbiter.
- F2. If an arbiter is proposed, the recipient must accept it before the payment can be funded.
- F3. The payer may change the proposed arbiter until the recipient accepts one.
- F4. Either party may open a dispute on a Funded payment that has an accepted arbiter. A Released payment cannot be disputed.
- F5. The arbiter may resolve a dispute with a recipient share from 0 to 100 percent (basis points).
- F6. After a resolution each party withdraws only their own share.
- F7. If the arbiter has not decided after 14 days, either party may propose a replacement and the other may accept it.
- F8. If no decision and no replacement exist 28 days after the arbiter was set, either party may trigger a 50/50 split.
- F9. v1 flows (release, claim, refund, reclaim after 30 days) stay unchanged.

Security (each is a testable assertion)
- S1. Money only ever leaves the contract to the payer or the recipient of that payment, never to the arbiter or a third party.
- S2. The sum of both shares of a payment always equals its amount, and no payment can pay out more than once.
- S3. A payment without an accepted arbiter can never be disputed, and an arbiter can only act on payments where they are the current arbiter.
- S4. One party being unable to receive USDC (blocklist) never blocks the other party's withdrawal.
- S5. No path leaves a Disputed payment permanently locked.
- S6. Contract USDC balance is at least the sum of Funded, Released, Disputed amounts plus unwithdrawn resolved shares.

## 5. Terminology and actors

- Payer: creates and funds the payment, releases it.
- Recipient: claims the payment and must accept the arbiter.
- Arbiter: a third-party address agreed on by both sides, valid for one payment.
- Dispute: a payment frozen in the Disputed state until it is resolved.
- Decision period: 14 days from when the current arbiter was set (dispute opening or accepted replacement).
- Basis points (bps): 10000 equals 100 percent.

| Actor | On or off chain | Trust level | What they can do |
| --- | --- | --- | --- |
| Payer | onchain wallet | untrusted | create, set arbiter, fund, release, refund, reclaim, dispute, propose or accept replacement, fallback, withdraw own share |
| Recipient | onchain wallet | untrusted | accept arbiter, claim, dispute, propose or accept replacement, fallback, withdraw own share |
| Arbiter (per payment) | onchain wallet or multisig | semi-trusted, accepted by both parties | resolve a dispute on payments where they are the current arbiter |
| Anyone else | any | untrusted | read only |

## 6. Language and runtime

- Solidity 0.8.28 (checked arithmetic), evm_version paris so it runs on any EVM chain, Foundry for build and tests.
- Base contracts: OpenZeppelin `ReentrancyGuard` and `SafeERC20`. The v1 contract (`PayFlowEscrow.sol`) is the starting point and its rules are preserved.

## 7. Transaction and execution model

Every call is atomic. External calls happen only in functions that move USDC (fund, claim, refund, reclaim, withdrawResolved). Each of these follows checks, effects, then the token call, and is `nonReentrant`. Resolution, replacement and fallback functions only change storage, so they have no re-entry surface.

## 8. Chain standards and interfaces

- USDC through the ERC-20 interface at the constructor address (Arc: `0x3600000000000000000000000000000000000000`, 6 decimals). On Arc the native gas view of USDC uses 18 decimals, which the contract never touches.
- Not a port of another design, so no role mapping table is needed.

## 9. Architecture overview

State machine

```mermaid
stateDiagram-v2
    [*] --> Created: createPayment
    Created --> Created: setArbiter / acceptArbiter
    Created --> Funded: fundPayment (arbiter accepted or none, before deadline)
    Funded --> Released: releasePayment (payer)
    Funded --> Refunded: refundPayment (payer, after deadline)
    Funded --> Disputed: openDispute (either party, arbiter required)
    Released --> Claimed: claimPayment (recipient)
    Released --> Refunded: reclaimReleased (payer, 30 days after release)
    Disputed --> Resolved: resolve (arbiter) or fallbackSplit (28 days)
    Disputed --> Disputed: replacement arbiter accepted
    Resolved --> Resolved: withdrawResolved (each party once)
    Claimed --> [*]
    Refunded --> [*]
```

Dispute sequence

```mermaid
sequenceDiagram
    participant P as Payer
    participant R as Recipient
    participant A as Arbiter
    participant C as Contract
    P->>C: createPayment(recipient, amount, note, deadline, arbiter)
    R->>C: acceptArbiter(id, expectedArbiter)
    P->>C: fundPayment(id)
    R->>C: openDispute(id)
    A->>C: resolve(id, recipientBps)
    P->>C: withdrawResolved(id)
    R->>C: withdrawResolved(id)
```

Flow of funds

| Step | Who moves what | Invariant |
| --- | --- | --- |
| fund | payer to contract, `amount` | balance rises by `amount`, status Funded |
| claim | contract to recipient, `amount` | status set to Claimed before the transfer |
| refund or reclaim | contract to payer, `amount` | status set to Refunded before the transfer |
| resolve | no transfer, only records shares | `payerOwed + recipientOwed == amount` |
| fallbackSplit | no transfer, records 50/50 | `payerOwed + recipientOwed == amount` |
| withdrawResolved | contract to the caller, only their share | the share is set to 0 before the transfer |

Resting-state invariant: contract USDC balance equals the sum of amounts of Funded, Released and Disputed payments plus unwithdrawn resolved shares, plus any USDC sent to it directly by mistake.

Dependencies: the USDC contract (blocklist and pause behavior are Circle's), and the chain's timestamps.

## 10. Contract design

Roles

| Role | Holder | Permissions | Why it exists |
| --- | --- | --- | --- |
| Payer | creator of the payment | fund, release, refund, reclaim, set arbiter before acceptance, dispute | owns the money until released |
| Recipient | address named at creation | accept arbiter, claim, dispute | receives the money |
| Arbiter | per payment, accepted by the recipient | resolve disputes on that payment | neutral decision on disputes |
| Owner, admin, pauser | none | none | removes a central point of failure |

Storage (per payment, in addition to the v1 fields)

| Field | Type | Meaning |
| --- | --- | --- |
| id, payer, recipient, amount, description, deadline, status, createdAt, releasedAt | as in v1 | unchanged |
| arbiter | address | zero means no arbiter, no disputes possible |
| arbiterAccepted | bool | recipient accepted `arbiter` |
| arbiterSince | uint256 | when the current arbiter took over a dispute (set when the dispute opens or a replacement is accepted) |
| disputedAt | uint256 | when the dispute opened |
| pendingArbiter, pendingProposer | address | one open replacement proposal |
| payerOwed, recipientOwed | uint256 | unwithdrawn shares after a resolution |

Global: immutable `usdc`, counter, per-payment mapping, payer and recipient index lists (as in v1), paginated getters.

Constants: `RECLAIM_WINDOW = 30 days`, `DECISION_PERIOD = 14 days`, `FALLBACK_PERIOD = 28 days`, `MAX_DESCRIPTION_LENGTH = 280`, `BPS = 10000`.

Write functions

| Function | Caller | State change | Reverts when |
| --- | --- | --- | --- |
| createPayment(recipient, amount, description, deadline, arbiter) | anyone | new payment in Created; if arbiter is non-zero it is only proposed | recipient zero or self, amount zero, deadline not in the future, description too long, arbiter equals payer or recipient |
| setArbiter(id, newArbiter) | payer | replaces the proposed arbiter, clears acceptance | not payer, status not Created, newArbiter equals payer or recipient |
| acceptArbiter(id, expectedArbiter) | recipient | arbiterAccepted = true | not recipient, status not Created, no arbiter proposed, expectedArbiter differs from the stored proposal (so a payer cannot swap the arbiter right before the acceptance executes) |
| fundPayment(id) | payer | pulls USDC, status Funded | not payer, status not Created, deadline passed, arbiter proposed but not accepted |
| releasePayment(id) | payer | status Released, releasedAt set | not payer, status not Funded |
| claimPayment(id) | recipient | status Claimed, sends amount | not recipient, status not Released |
| refundPayment(id) | payer | status Refunded, sends amount | not payer, status not Funded, deadline not passed |
| reclaimReleased(id) | payer | status Refunded, sends amount | not payer, status not Released, less than 30 days since release |
| openDispute(id) | payer or recipient | status Disputed, disputedAt and arbiterSince set | not a party, status not Funded, no accepted arbiter |
| resolve(id, recipientBps) | current arbiter | status Resolved, shares recorded | not the arbiter, status not Disputed, bps above 10000 |
| proposeReplacementArbiter(id, newArbiter) | payer or recipient | records pendingArbiter and proposer | not a party, status not Disputed, decision period not over, bad address |
| acceptReplacementArbiter(id, newArbiter) | the other party | arbiter replaced, arbiterSince reset, proposal cleared | not the other party, no proposal, address mismatch |
| fallbackSplit(id) | payer or recipient | status Resolved with a 50/50 split | not a party, status not Disputed, 28 days since arbiterSince not reached |
| withdrawResolved(id) | payer or recipient | caller's share set to 0, then sent | not a party, status not Resolved, caller's share is zero |

Resolution math: `recipientOwed = amount * recipientBps / 10000` (rounded down), `payerOwed = amount - recipientOwed`. The fallback uses `recipientOwed = amount / 2` and gives the remaining unit to the payer.

Views: getPayment, getPayerPayments, getRecipientPayments, paymentCount, paginated versions, and `decisionDeadline(id)` and `fallbackAvailableAt(id)` for the app.

Events: every v1 event, plus `ArbiterProposed(id, arbiter)`, `ArbiterAccepted(id, arbiter)`, `DisputeOpened(id, openedBy)`, `PaymentResolved(id, arbiter, recipientBps, payerOwed, recipientOwed)`, `ReplacementProposed(id, proposer, newArbiter)`, `ArbiterReplaced(id, oldArbiter, newArbiter)`, `FallbackSplit(id, payerOwed, recipientOwed)`, `ResolvedWithdrawn(id, party, amount)`. Payment id and the parties are indexed.

## 11. Specification tables

N/A: the contract does not implement an external baseline specification.

## 12. Deployment and initialization

- Constructor takes the USDC address and rejects zero or code-less addresses, as in v1. No initializer.
- Deploy to Testnet first through Arc Studio. For Mainnet, deploy from a fresh wallet with an encrypted Foundry keystore, after the audit.
- Post-deploy checks: `usdc()`, the constants, runtime bytecode compared with the tested build.

## 13. Upgradeability

Not upgradeable by design. Migration story: contract switch. v2 is a new address. The app keeps v1 and v2 side by side: payments already on v1 stay on v1, new payments go to v2 once it is live on that network. No funds move between contracts.

## 14. Key management and signing

No off-chain signatures. The only keys are users' wallets and the deployer wallet, which holds no privilege after deployment.

## 15. Security considerations

| Vulnerability | Applicable? | Mitigation |
| --- | --- | --- |
| Reentrancy | Yes, on every token transfer | CEI plus `nonReentrant` on fund, claim, refund, reclaim, withdrawResolved |
| Access control | Yes | every write function checks the exact caller role and status |
| Integer overflow | Checked arithmetic | no `unchecked` blocks; resolution math uses checked multiplication |
| Unchecked external call | Yes | `SafeERC20` for all transfers |
| Fee-on-transfer or rebasing tokens | No | only USDC, fixed at deployment |
| Signature replay | N/A | no signatures |
| Front-running | Partly | fallback and replacement calls can race the arbiter, first valid transaction wins; a released payment cannot be frozen by a dispute (D2) |
| Oracle or flash-loan | N/A | no price data |
| Denial of service | Yes | pull payments after resolution, so a blocklisted party cannot block the other; no unbounded loops in writes |
| Delegatecall or proxy | N/A | not upgradeable |
| Timestamp dependence | Yes | only day-scale periods (14, 28, 30 days) |
| Approval persistence | Yes | the app asks for the exact amount; the contract only pulls `amount` |
| Centralization | Reduced | no owner; arbiter is per payment and mutually accepted |
| Arbiter collusion | Yes | arbiter cannot receive funds (S1); worst case is a bad split of that one payment; replacement and fallback paths exist |
| Dispute griefing | Yes | opening a dispute is free; see D2 and the trade-offs |

## 16. Trust model and threat analysis

| Privileged actor | Maximum damage if compromised or malicious | Mitigation | Detection |
| --- | --- | --- | --- |
| Arbiter | decide any split on the disputed payments they were accepted for (up to each payment's amount); cannot touch other payments or take funds themselves | both parties must accept them; replacement after 14 days; fallback after 28 days | `PaymentResolved` events |
| Payer | freeze a Funded payment by opening a dispute | arbiter decides; timeouts prevent permanent lock | `DisputeOpened` events |
| Recipient | freeze a Funded payment before the payer can refund | same as above | same |
| Deployer | none after deployment | no roles | N/A |

## 17. Emergency response

Custody-wide freeze: all payments share one USDC balance at the contract address. If Circle blocklists the contract address itself, every outgoing transfer fails for every payment, and no rescue function could bypass it. Recovery would need Circle's cooperation. This is an accepted risk (it also applies to v1) and is stated in the Docs page.

No pause and no rescue function, on purpose: they would be an admin power over user funds. Incident response is: stop promoting the contract, tell users in the app and README, and deploy a fixed version at a new address. USDC sent to the contract by mistake cannot be recovered.

## 18. Failure scenarios

- Arbiter never answers: after 14 days the parties can agree on a replacement; after 28 days either party triggers the 50/50 split. Funds are never locked forever.
- A party is blocklisted by Circle: their share stays unclaimed but the other party withdraws theirs normally.
- Arbiter key lost: same as "never answers".
- Replacement proposed but the other party is silent: the fallback still opens at day 28.
- USDC pauses transfers: every withdrawal reverts and can be retried later; no state is corrupted because shares are cleared only together with the transfer in one transaction.

## 19. Priorities, tradeoffs and decisions

Decided by the maintainer on 2026-12-04: arbiter optional and without fees, both parties agree before the deposit, disputes only while Funded, percentage split with each party withdrawing their own share, and a 50/50 split after 28 days if no replacement arbiter is agreed.

| ID | Decision | Choice in this draft | Rejected alternatives |
| --- | --- | --- | --- |
| D1 | Final fallback when nobody decides | 50/50 split 28 days after the arbiter was set | full refund to payer (punishes a recipient who delivered), full release to recipient (punishes a payer who was not served), keep locked (violates S5) |
| D2 | Who may dispute and when | **Decided by the maintainer:** either party, only while the payment is Funded. A Released payment can no longer be disputed, so a payer cannot freeze a release before the recipient claims | allow disputes on Released payments too (rejected: lets a payer freeze money the recipient is already owed) |
| D3 | Is an arbiter optional | yes: no arbiter means v1 behavior and no disputes | arbiter mandatory on every payment |
| D4 | Arbiter payment | none in this version | fee in the contract (more code and more attack surface) |
| D5 | Payout after resolution | pull: each party withdraws their own share | push to both in the resolve transaction (one blocklisted party would block both) |

Other trade-offs: more storage per payment than v1 (higher gas), and a dispute is free to open, so arbiters can be spammed. A dispute bond can be added later.

## 20. Testing strategy

- Foundry unit tests for every function and every revert, deadline and period boundaries (13, 14, 27, 28 days), arbiter edge cases, share rounding.
- Fuzz tests for bps values, amounts and timing.
- Stateful invariants: balance accounting (S6), shares always sum to the amount (S2), no double withdrawal, arbiter never receives funds (S1), status transitions are valid, a disputed payment always has an exit (S5).
- Reentrancy tests with a malicious token for fund, claim, refund, reclaim and withdrawResolved, and failed-transfer tests that confirm state rolls back.
- Slither before every deployment. Command: `forge test` from the project root.
- Gate: all tests green and the testnet run reviewed before an independent audit; audit findings fixed before Mainnet.

## 21. Third-party libraries

| Library | Version | Already used | Why |
| --- | --- | --- | --- |
| OpenZeppelin Contracts (ReentrancyGuard, SafeERC20) | 5.1.0 | yes | audited and widely used |

## 22. Monitoring and alerting

`DisputeOpened` (info), `PaymentResolved` (info), `FallbackSplit` (warning: an arbiter failed), `ArbiterReplaced` (info). The app shows these on each payment page.

## 23. Stakeholders

Maintainer (design and decisions), independent auditor (security review, not engaged yet), the arbiters themselves (must be told what they are signing up for).

## 24. Message encoding

N/A: no cross-chain messages.

## 25. Types and enums

`PaymentStatus { Created, Funded, Released, Claimed, Refunded, Disputed, Resolved }`. The first five values keep the numbers used by v1, so the app can reuse its labels.

## 26. Worked example

A payer creates a 100 USDC payment with arbiter A and the recipient accepts A. The payer funds it. The recipient delivers part of the work and the payer disagrees, so the payer opens a dispute. A looks at the evidence off chain and calls `resolve(id, 7000)`. The recipient can withdraw 70 USDC and the payer 30 USDC, each in their own transaction. If A had stayed silent, after 14 days the parties could name a new arbiter, and after 28 days either of them could trigger a 50/50 split (50 USDC each).
