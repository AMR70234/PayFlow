# PayFlowEscrowV2: audit hand-off package

This package is for an independent security reviewer. It states what we ask, what is in scope, how to build and test it, how the contract is meant to behave, and what we already know about its risks. Nothing here is an audit result. No independent audit of this contract has taken place.

Date prepared: 2026-12-05. Prepared by the PayFlow maintainer with Arc Studio.

## 1. What we ask for

A manual security review of one Solidity contract, `PayFlowEscrowV2`, before it is deployed on Arc Mainnet. It holds users' USDC in escrow, so we are most concerned with:

1. Any way for funds to be lost, stolen, locked or paid twice.
2. Any way for the optional arbiter, a payer or a recipient to take more than the design allows.
3. Griefing and timing attacks across the dispute flow.
4. Behaviour of the USDC token that the code does not expect.

We ask for a written report with severities, and a review of our fixes afterwards (re-review of the changed lines is enough).

## 2. Scope

| In scope | Path | Lines (about) |
| --- | --- | --- |
| The contract under review | `contracts/PayFlowEscrowV2.sol` | 608 (about 369 without comments and blank lines) |
| Approved design (the specification) | `contracts/PayFlowEscrowV2-design.md` | n/a |

| Context only | Path | Note |
| --- | --- | --- |
| First version, live on Mainnet | `contracts/PayFlowEscrow.sol` | 360 lines. V2 keeps its behaviour for payments without an arbiter. Comparisons are useful, and observations about it are welcome. |
| OpenZeppelin 5.1.0 | `ReentrancyGuard`, `SafeERC20`, `IERC20` | Used unmodified from the npm package. |
| USDC | `0x3600000000000000000000000000000000000000` on Arc (6 decimals) | A third-party contract. See section 8. |
| Frontend | `src/` | Not in scope. It only calls the contract. |

File fingerprints (SHA-256) so you can confirm you hold the same code we describe:

```
bfe89e3b8a89dd262ae3028e4af3751f7bbf32e205bbf17b89b9fd1d46da658d  contracts/PayFlowEscrowV2.sol
c503358fc5ad230ce25d20f6b01272834c16d8d0a2b8429ba49238b2344b197e  contracts/PayFlowEscrow.sol
```

Repository: https://github.com/AMR70234/PayFlow . The commit to audit will be named by the maintainer when the code is frozen. Until then, compare the hashes above.

## 3. Build and test

Toolchain: Foundry 1.7.1, solc 0.8.28 (fixed, no auto-detect), EVM version `paris`, optimizer on with 200 runs, OpenZeppelin Contracts 5.1.0 (pinned in `package.json`).

```bash
git clone https://github.com/AMR70234/PayFlow && cd PayFlow
bun install            # or npm install; installs OpenZeppelin 5.1.0 into node_modules
forge build
forge test             # about 3 minutes; the invariant suites are slow
```

Expected result: 236 tests pass, 0 fail. That is 149 for V2 and 87 for the first version.

| V2 suite | Tests | Covers |
| --- | --- | --- |
| `PayFlowEscrowV2.t.sol` | 35 | First-version behaviour for payments without an arbiter |
| `PayFlowEscrowV2.Arbiter.t.sol` | 24 | Proposal, acceptance, the swapped-arbiter attack |
| `PayFlowEscrowV2.Dispute.t.sol` | 29 | Opening a dispute, the arbiter's decision, withdrawals |
| `PayFlowEscrowV2.Timing.t.sol` | 28 | 14-day, 28-day and 30-day boundaries, replacement, fallback |
| `PayFlowEscrowV2.Fuzz.t.sol` | 11 | Share arithmetic against full-precision maths |
| `PayFlowEscrowV2.Security.t.sol` | 14 | Re-entrant token, failed transfers |
| `PayFlowEscrowV2.Invariant.t.sol` | 8 | Stateful invariants (128 runs, depth 300) |

Other evidence in the repository:

- `contracts/test-integration/PayFlowEscrowV2.integration.fork.ts`: 40 tests against a local fork of Arc Testnet that uses the deployed V2 code and the real USDC contract. It moves time to exercise the 14, 28 and 30-day paths. It needs a fork test environment, so it is for reproduction rather than for you to run.
- `contracts/test-integration/ui-consistency.fork.ts`: 1,560 comparisons between what our interface offers each person and what the contract accepts, across 24 stages of five payment lifecycles. No differences.
- `contracts/test-integration/extended-scenarios.fork.ts`: 258 checks on the same kind of fork. They cover a full cycle without an arbiter, 30 percentage splits (odd amounts, 0%, 100%, and the rounding edge), the arbiter replaced twice with the clocks restarting, a late arbiter decision against the 50/50 fallback, and real USDC blocklist cases: a blocked recipient cannot withdraw while the payer still can, a blocked recipient of a released payment lets the payer reclaim after 30 days, and a blocked escrow address makes every transfer fail without changing any state and everything works again once the block is lifted. It ends by checking that the escrow's balance equals what it owes. No problems found.

## 4. How the contract is meant to behave

PayFlow V2 is a USDC escrow for one payer and one recipient per payment, with an optional arbiter per payment.

- There is no owner, no admin function, no pause, no upgrade path and no fee. The USDC address is set once in the constructor (it must be non-zero and contain code).
- All state-changing functions are `nonReentrant` and follow checks-effects-interactions.
- Money moves only through `fundPayment` (in), and `claimPayment`, `refundPayment`, `reclaimReleased`, `withdrawResolved` (out). Every outgoing transfer goes to the payer or the recipient of that payment. The arbiter never receives funds.

Statuses: `Created, Funded, Released, Claimed, Refunded, Disputed, Resolved` (0 to 6).

```
Created --fund--> Funded --release--> Released --claim--> Claimed
                    |  \                  \--reclaim (30 days after release, payer)--> Refunded
                    |   \--refund (after deadline, payer)--> Refunded
                    \--openDispute (payer or recipient, accepted arbiter)--> Disputed
Disputed --resolve (arbiter)--------------> Resolved --withdrawResolved (each party)
Disputed --fallbackSplit (28 days)--------> Resolved
Disputed --replacement (14 days)--> Disputed (new arbiter, clocks restart)
```

### Who can call what

| Function | Caller | Requires | Effect |
| --- | --- | --- | --- |
| `createPayment(recipient, amount, description, deadline, arbiter)` | anyone (becomes payer) | recipient not zero and not payer; amount above 0; deadline in the future; description at most 280 bytes; arbiter zero, or not payer or recipient | records a Created payment |
| `setArbiter(id, newArbiter)` | payer | status Created; new arbiter zero, or not a party | changes the proposed arbiter and clears acceptance |
| `acceptArbiter(id, expectedArbiter)` | recipient | status Created; a proposed arbiter exists; `expectedArbiter` equals it | marks the arbiter accepted |
| `fundPayment(id)` | payer | status Created; deadline not passed; arbiter accepted if one is set | pulls the amount from the payer, status Funded |
| `releasePayment(id)` | payer | status Funded | status Released (no deadline limit) |
| `claimPayment(id)` | recipient | status Released | sends the amount to the recipient |
| `refundPayment(id)` | payer | status Funded; deadline passed | sends the amount back to the payer |
| `reclaimReleased(id)` | payer | status Released; 30 days since release | sends the amount back to the payer |
| `openDispute(id)` | payer or recipient | status Funded; arbiter accepted | status Disputed; starts both clocks |
| `resolve(id, recipientBps)` | current arbiter | status Disputed; bps at most 10000 | records the split (no transfer), status Resolved |
| `proposeReplacementArbiter(id, a)` | payer or recipient | Disputed; 14 days since `arbiterSince`; `a` is new and not a party | stores a pending replacement |
| `acceptReplacementArbiter(id, a)` | the other party | Disputed; matching pending address; not the proposer | installs the replacement, restarts the clocks |
| `fallbackSplit(id)` | payer or recipient | Disputed; 28 days since `arbiterSince` | records 50/50 (odd unit to the payer), status Resolved |
| `withdrawResolved(id)` | payer or recipient | status Resolved; caller's share above 0 | clears the caller's share, then transfers it |

Constants: `RECLAIM_WINDOW` 30 days, `DECISION_PERIOD` 14 days, `FALLBACK_PERIOD` 28 days, `BPS` 10000, `MAX_DESCRIPTION_LENGTH` 280.

## 5. Properties we believe hold (please try to break them)

1. **Conservation.** The contract's USDC balance equals the sum of the amounts of all Funded, Released and Disputed payments, plus the unwithdrawn shares of Resolved payments, plus any tokens sent to it directly.
2. **Pay once, to the right people.** A payment's money leaves at most once, in total no more than its amount, and only to that payment's payer or recipient.
3. **The arbiter never receives funds.** The arbiter can only choose how the amount is split between the two parties.
4. **Terminal states stay terminal.** `Claimed` and `Refunded` accept no further action. `Resolved` accepts only `withdrawResolved`.
5. **Share arithmetic.** `recipientOwed = floor(amount * bps / 10000)` and `payerOwed = amount - recipientOwed`, so the two shares always add up to the amount. The contract computes it as `(a / BPS) * bps + ((a % BPS) * bps) / BPS`, which equals the floor exactly and avoids overflow for very large amounts.
6. **Pull payments isolate failures.** If one party cannot receive USDC, the other can still withdraw their share.
7. **Disputes need consent.** A dispute can be opened only while a payment is Funded and its arbiter was accepted by the recipient. A Released payment can never be disputed.
8. **Acceptance is bound to what the recipient reviewed.** `acceptArbiter` takes the address the recipient looked at and reverts if the payer changed the proposal in between.
9. **Time rules.** Funding works through the deadline second and fails after it. A refund opens strictly after the deadline. Reclaim opens 30 days after release. Replacement opens 14 days, and the fallback 28 days, after `arbiterSince`.

## 6. Reviews and tests done so far (internal, not independent)

- **Review rounds.** Two rounds of manual and automated review, at the most thorough setting we have. Round one found:
  - High: `acceptArbiter` was not bound to the arbiter the recipient reviewed, so a payer could swap the proposal just before the acceptance executed. Fixed by adding `expectedArbiter`. Test: `PayFlowEscrowV2.Arbiter.t.sol` replays the swap.
  - Medium: if the USDC issuer blocklists the escrow address itself, every payment is stuck. This cannot be fixed in code and exists in the first version too. Documented in the contract's NatSpec.
  - Low: some errors lacked context. Fixed.
  Round two found nothing new.
- **Static analysis (Slither).** No high-severity results. One medium result, divide-before-multiply in `resolve`, which we consider a false positive because of the identity in section 5 (a fuzz test compares it with `Math.mulDiv`). Low and informational results concern `block.timestamp` comparisons (day-scale) and OpenZeppelin internals.
- **Foundry tests.** 236 pass (section 3). All V2 outgoing transfers are covered for re-entrancy and for failed transfers. Failed transfers leave status and shares unchanged.
- **Fork tests.** 40 integration tests, 1,560 interface-versus-contract comparisons, and 258 extended end-to-end checks including real USDC blocklist cases (section 3). The blocklist checks confirm limitations 4 and 5 in section 7 behave as described: one party's block does not stop the other, and a blocked escrow address stops all payouts safely.
- **Live Testnet.** One complete dispute flow was run through the interface: create with an arbiter, acceptance, deposit, dispute, the arbiter's decision, and both parties' withdrawals. The payment ended Resolved with nothing left to withdraw.

## 7. Known limitations and trade-offs

We accepted these on purpose. Please tell us if you disagree with any.

1. **No arbiter fee or incentive.** The arbiter is trusted and unpaid.
2. **Free disputes.** Either party can freeze a Funded payment at any time, including just before the payer's refund opens. The way out is the arbiter's decision, a replacement after 14 days, or the 50/50 fallback after 28 days.
3. **The payer controls release.** After the deadline the payer can refund a Funded payment even if the recipient already did the work. With no arbiter there is no dispute path.
4. **A party who cannot receive USDC.** A blocklisted address or a lost key leaves that party's share unwithdrawable. There is no "withdraw to another address" and no rescue function.
5. **Issuer freeze of the escrow address.** All payments are stuck (see section 6).
6. **Direct token transfers to the contract** cannot be recovered.
7. **A trusted arbiter can choose any split from 0% to 100%.** An arbiter who colludes with one party can give that party the whole amount of that payment. The recipient and payer both accept the arbiter up front, and each payment is independent.
8. **Rounding.** The recipient's share rounds down, and the odd unit of the fallback goes to the payer. The difference is at most one USDC unit (0.000001).
9. **Timestamps** are used at day scale, so small validator drift does not matter.
10. **Repeated `acceptArbiter`** while the status is Created, with the same arbiter, has no effect.
11. **`resolve` on a payment with no arbiter** is stopped only by the status check, because the caller would be `address(0)`. Such a payment cannot become Disputed.
12. **A race near day 28** between the arbiter's decision and `fallbackSplit` is decided by transaction order.
13. **Unbounded id arrays** in `getPayerPayments` and `getRecipientPayments` (paginated versions exist).

## 8. About USDC

USDC on Arc is Circle's token with 6 decimals. It can blocklist addresses, and the issuer may be able to pause or upgrade it. Arc also uses USDC as its gas token (the native balance has 18 decimals), but this contract uses only the ERC-20 interface. We assume the token has no transfer fee, no rebasing and no transfer hooks. Please tell us if any assumption about the token is unsafe.

## 9. Questions for the reviewer

1. Is there any sequence of calls that makes a payment's money leave twice, leave to the wrong address, or stay locked beyond section 7?
2. Is the replacement and fallback design safe against griefing? For example, could a party repeatedly reset or block the other party's path to the 50/50 split?
3. Is binding acceptance to `expectedArbiter` enough, or should the proposal also carry a nonce?
4. Should a party be able to withdraw to a different address, for the blocklist and lost-key case?
5. Is there any state in which `resolve` or `withdrawResolved` can be called by an unexpected address, including the zero address?
6. Does any function behave differently for a payment created without an arbiter than the first version does?
7. Are there gas or storage-layout issues you would change before a Mainnet deployment?
8. Is anything in the specification (`contracts/PayFlowEscrowV2-design.md`) ambiguous or inconsistent with the code?

## 10. Deployments

| Network | Contract | Address |
| --- | --- | --- |
| Arc Testnet (5042002) | PayFlowEscrowV2 (this audit) | `0x3db10882fabce63bb65c0b827e7297f28516e8b7` |
| Arc Testnet (5042002) | First version, hardened (context) | `0x9135e6ae0aabd77fc8c0aaadeb5070703b87b494` |
| Arc Mainnet (5042) | First version, hardened (context, live) | `0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0` |
| Arc Mainnet (5042) | PayFlowEscrowV2 | none yet. It will be deployed only after this review is addressed. |

Constructor argument for any deployment: the USDC address `0x3600000000000000000000000000000000000000`.

## 11. What is not done yet

- No independent audit of V2. This package is the request for one.
- The replacement (14-day) and fallback (28-day) paths have been run only on a local fork with moved time, not on the live Testnet.
- No deployment of V2 on Mainnet.

## 12. How to reach us

Please report findings privately through the repository's Security tab (private vulnerability reporting is enabled): https://github.com/AMR70234/PayFlow/security . Do not post findings in public issues. For each finding, a severity, the affected lines, a short explanation, and a proof of concept (a Foundry test is ideal) help us fix it quickly. After the fixes we will send you the changed lines for a re-review.
