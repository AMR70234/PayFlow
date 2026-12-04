# Security policy

PayFlow's escrow contract has **not had an independent security audit**. It is covered by an automated test suite
(87 tests: unit, fuzz, reentrancy and invariant tests), but that is not a substitute for a third-party review.
Please use small amounts.

## Reporting a vulnerability

Please report problems privately and do not open a public issue with exploit details.

- Use GitHub's private reporting: open the repository's **Security** tab and choose **Report a vulnerability**.
- If that option is not available, open an issue titled "Security contact request" without any details, and the
  maintainer will reply with a private channel.

Please include what you found, how to reproduce it, the affected function or page, and the impact you expect.

## Scope

- The contract `PayFlowEscrow` on Arc Mainnet at `0xf5ACcFF6670CAE3AEFDcC849C51eF7296201eaE0`
  (source: `contracts/PayFlowEscrow.sol`).
- The web app in this repository.

Out of scope: the Arc network itself, Circle's USDC contract, wallet software and third-party services.

## Good to know

- The contract has no owner, no pause and no upgrade path. A fix would mean deploying a new contract at a new address.
- Known limits (for example, there is no arbiter and the payer alone decides the release) are described in
  `docs/SECURITY_CONCERNS.md` and on the Docs page of the app. They are design limits, not vulnerabilities.
- There is no paid bug bounty at this time.
