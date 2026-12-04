// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title  PayFlowEscrowV2
/// @notice Permissionless USDC escrow for conditional freelancer/client payments.
///         A payer creates a payment, deposits USDC, and releases it to the recipient
///         once work is delivered. If the deadline passes with funds still locked, the
///         payer may reclaim them via refundPayment. If the payer releases but the
///         recipient is permanently unable to claim (e.g. Circle blocklist), the payer
///         may reclaim via reclaimReleased after a 30-day window.
///         An optional, recipient-accepted arbiter may resolve Funded-payment disputes.
///         If the USDC issuer blocklists this escrow contract itself, outgoing transfers
///         for all payments fail, including claims, refunds, reclaims and resolved withdrawals.
///         No rescue function can bypass this custody-wide freeze; recovery requires the issuer.
/// @dev    Payments without an arbiter retain the v1 lifecycle. A dispute can only
///         open while Funded; resolution records independent, pull-based party shares.
///         After 14 days both parties may agree on a replacement; after 28 days either
///         party may trigger a 50/50 split. Both clocks restart on accepted replacement.
///         All amounts are in USDC 6-decimal units.
///         The contract is non-upgradeable and has no admin key or arbiter fees.
contract PayFlowEscrowV2 is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ─────────────────────────────────────────────────────────────────────────
    // Types
    // ─────────────────────────────────────────────────────────────────────────

    enum PaymentStatus {
        Created,   // 0 — record exists, no funds
        Funded,    // 1 — USDC deposited into escrow
        Released,  // 2 — payer approved release to recipient
        Claimed,   // 3 — recipient withdrew funds (terminal)
        Refunded,  // 4 — payer reclaimed funds (terminal)
        Disputed,  // 5 — funds await an arbiter decision or fallback
        Resolved   // 6 — final split recorded; each party withdraws its own share
    }

    struct Payment {
        uint256 id;
        address payer;
        address recipient;
        uint256 amount;       // USDC amount, 6-decimal units
        string  description;
        uint256 deadline;     // Unix timestamp; refund allowed after this
        PaymentStatus status;
        uint256 createdAt;
        uint256 releasedAt;   // Set by releasePayment; used for reclaim-window check
        address arbiter;      // Zero disables arbitration
        bool arbiterAccepted;
        uint256 arbiterSince; // Dispute opening or latest accepted replacement
        uint256 disputedAt;   // Original dispute opening timestamp
        address pendingArbiter;
        address pendingProposer;
        uint256 payerOwed;    // Unwithdrawn resolved share
        uint256 recipientOwed;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Errors
    // ─────────────────────────────────────────────────────────────────────────

    error PaymentNotFound();
    error Unauthorized();
    error InvalidStatus(PaymentStatus current, PaymentStatus required);
    error ZeroAmount();
    error InvalidDeadline();
    error DeadlineExpired();
    error InvalidRecipient();
    /// @dev Thrown by the constructor when usdcAddress has no deployed code.
    error InvalidUsdcAddress();
    error DeadlineNotPassed();
    error ReclaimWindowNotOpen();
    error DescriptionTooLong();
    /// @dev Thrown by paginated getters when offset >= total length.
    error InvalidPaginationOffset();
    /// @dev An arbiter must be distinct from both payment parties; replacements
    ///      must additionally be non-zero and distinct from the current arbiter.
    error InvalidArbiter();
    error NoArbiterProposed();
    error ArbiterMismatch(address stored, address supplied);
    error ArbiterNotAccepted();
    error InvalidBasisPoints();
    error DecisionPeriodNotOver(uint256 availableAt);
    error FallbackNotAvailable(uint256 availableAt);
    error NoReplacementProposed();
    error ReplacementArbiterMismatch(address expected, address supplied);
    error NothingToWithdraw();

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event PaymentCreated(
        uint256 indexed paymentId,
        address indexed payer,
        address indexed recipient,
        uint256 amount,
        string  description,
        uint256 deadline
    );
    event PaymentFunded(uint256 indexed paymentId, address indexed payer, uint256 amount);
    event PaymentReleased(uint256 indexed paymentId, address indexed payer, address indexed recipient);
    event PaymentClaimed(uint256 indexed paymentId, address indexed recipient, uint256 amount);
    event PaymentRefunded(uint256 indexed paymentId, address indexed payer, uint256 amount);
    event PaymentReclaimed(uint256 indexed paymentId, address indexed payer, uint256 amount);
    event ArbiterProposed(uint256 indexed paymentId, address indexed arbiter);
    event ArbiterAccepted(uint256 indexed paymentId, address indexed arbiter);
    event DisputeOpened(uint256 indexed paymentId, address indexed openedBy);
    event PaymentResolved(
        uint256 indexed paymentId,
        address indexed arbiter,
        uint256 recipientBps,
        uint256 payerOwed,
        uint256 recipientOwed
    );
    event ReplacementProposed(
        uint256 indexed paymentId,
        address indexed proposer,
        address indexed newArbiter
    );
    event ArbiterReplaced(
        uint256 indexed paymentId,
        address indexed oldArbiter,
        address indexed newArbiter
    );
    event FallbackSplit(uint256 indexed paymentId, uint256 payerOwed, uint256 recipientOwed);
    event ResolvedWithdrawn(uint256 indexed paymentId, address indexed party, uint256 amount);

    // ─────────────────────────────────────────────────────────────────────────
    // Constants
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Duration after releasePayment that a payer may reclaim stuck funds
    ///         if the recipient cannot claim (e.g. USDC blocklist). 30 days.
    uint256 public constant RECLAIM_WINDOW = 30 days;

    /// @notice Maximum length of a payment description in bytes (UTF-8 encoded).
    ///         Keeps calldata costs predictable and prevents on-chain bloat.
    uint256 public constant MAX_DESCRIPTION_LENGTH = 280;

    /// @notice Time from dispute opening or accepted replacement until replacement proposals open.
    uint256 public constant DECISION_PERIOD = 14 days;
    /// @notice Time from dispute opening or accepted replacement until either party may split equally.
    uint256 public constant FALLBACK_PERIOD = 28 days;
    /// @notice Basis-point denominator: 10000 is 100 percent.
    uint256 public constant BPS = 10000;

    // ─────────────────────────────────────────────────────────────────────────
    // State
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice The USDC token contract this escrow accepts. Set once at deploy.
    IERC20 public immutable usdc;

    uint256 private _paymentCount;
    mapping(uint256 => Payment)  private _payments;
    mapping(address => uint256[]) private _payerPayments;
    mapping(address => uint256[]) private _recipientPayments;

    // ─────────────────────────────────────────────────────────────────────────
    // Constructor
    // ─────────────────────────────────────────────────────────────────────────

    /// @param usdcAddress Address of the USDC ERC-20 contract.
    ///        Must be non-zero and must point to a deployed contract.
    constructor(address usdcAddress) {
        if (usdcAddress == address(0)) revert InvalidUsdcAddress();

        // Verify the address actually has deployed code. This catches typos
        // where a non-zero but empty address is passed by mistake.
        uint256 codeSize;
        assembly {
            codeSize := extcodesize(usdcAddress)
        }
        if (codeSize == 0) revert InvalidUsdcAddress();

        usdc = IERC20(usdcAddress);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // External state-changing functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Create a conditional payment agreement.
    /// @param  recipient   Address that will receive the funds once released and claimed.
    /// @param  amount      USDC amount in 6-decimal units. Must be > 0.
    /// @param  description Human-readable reference (invoice number, milestone, etc.).
    ///                     Maximum MAX_DESCRIPTION_LENGTH bytes.
    /// @param  deadline    Unix timestamp after which the payer may refund the payment.
    ///                     Must be strictly in the future.
    /// @param  arbiter     Optional proposed arbiter, distinct from both parties.
    ///                     Zero means v1 behavior with no possibility of a dispute.
    /// @return paymentId   Unique ID of the created payment (monotonically increasing).
    function createPayment(
        address recipient,
        uint256 amount,
        string calldata description,
        uint256 deadline,
        address arbiter
    ) external nonReentrant returns (uint256 paymentId) {
        if (recipient == address(0) || recipient == msg.sender) revert InvalidRecipient();
        if (amount == 0) revert ZeroAmount();
        if (deadline <= block.timestamp) revert InvalidDeadline();
        if (bytes(description).length > MAX_DESCRIPTION_LENGTH) revert DescriptionTooLong();
        if (arbiter == msg.sender || arbiter == recipient) revert InvalidArbiter();

        _paymentCount += 1;
        paymentId = _paymentCount;

        // The ID is new, so all arbitration flags, clocks and shares start at zero.
        Payment storage payment = _payments[paymentId];
        payment.id          = paymentId;
        payment.payer       = msg.sender;
        payment.recipient   = recipient;
        payment.amount      = amount;
        payment.description = description;
        payment.deadline    = deadline;
        payment.status      = PaymentStatus.Created;
        payment.createdAt   = block.timestamp;
        payment.arbiter     = arbiter;

        _payerPayments[msg.sender].push(paymentId);
        _recipientPayments[recipient].push(paymentId);

        emit PaymentCreated(paymentId, msg.sender, recipient, amount, description, deadline);
        if (arbiter != address(0)) emit ArbiterProposed(paymentId, arbiter);
    }

    /// @notice Payer changes or removes the proposed arbiter while the payment is Created.
    /// @dev Always clears recipient acceptance, even when setting the same address.
    /// @param paymentId The payment to update.
    /// @param newArbiter New neutral arbiter, or zero to disable arbitration.
    function setArbiter(uint256 paymentId, address newArbiter) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        if (msg.sender != payment.payer) revert Unauthorized();
        if (payment.status != PaymentStatus.Created) {
            revert InvalidStatus(payment.status, PaymentStatus.Created);
        }
        if (newArbiter == payment.payer || newArbiter == payment.recipient) revert InvalidArbiter();

        payment.arbiter = newArbiter;
        payment.arbiterAccepted = false;
        emit ArbiterProposed(paymentId, newArbiter);
    }

    /// @notice Recipient accepts the currently proposed non-zero arbiter before funding.
    /// @param paymentId The payment whose current proposal is accepted.
    /// @param expectedArbiter The reviewed non-zero arbiter; must match the current proposal.
    function acceptArbiter(uint256 paymentId, address expectedArbiter) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        if (msg.sender != payment.recipient) revert Unauthorized();
        if (payment.status != PaymentStatus.Created) {
            revert InvalidStatus(payment.status, PaymentStatus.Created);
        }
        if (payment.arbiter == address(0)) revert NoArbiterProposed();
        if (expectedArbiter != payment.arbiter) revert ArbiterMismatch(payment.arbiter, expectedArbiter);

        payment.arbiterAccepted = true;
        emit ArbiterAccepted(paymentId, payment.arbiter);
    }

    /// @notice Deposit USDC into escrow for an existing Created payment.
    ///         Caller must have approved at least payment.amount to this contract first.
    ///         Reverts if the payment's deadline has already passed — funding an expired
    ///         agreement is undefined behaviour and prevents an immediate-refund exploit.
    ///         A proposed non-zero arbiter must have been accepted by the recipient.
    /// @param  paymentId The ID returned by createPayment.
    function fundPayment(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);

        if (msg.sender != payment.payer) revert Unauthorized();
        if (payment.status != PaymentStatus.Created) {
            revert InvalidStatus(payment.status, PaymentStatus.Created);
        }
        // Prevent funding an agreement that has already expired.
        // Without this check, a payer could fund and immediately refund (post-deadline),
        // wasting the recipient's time and confusing the payment lifecycle.
        if (block.timestamp > payment.deadline) revert DeadlineExpired();
        if (payment.arbiter != address(0) && !payment.arbiterAccepted) revert ArbiterNotAccepted();

        // CEI: a failed token transfer atomically rolls back the Funded status.
        payment.status = PaymentStatus.Funded;
        usdc.safeTransferFrom(msg.sender, address(this), payment.amount);

        emit PaymentFunded(paymentId, msg.sender, payment.amount);
    }

    /// @notice Mark a Funded payment as released, authorising the recipient to claim.
    ///         The payer may release at any time — including after the deadline — because
    ///         the deadline governs the payer's refund right, not their release right.
    /// @param  paymentId The ID returned by createPayment.
    function releasePayment(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);

        if (msg.sender != payment.payer) revert Unauthorized();
        if (payment.status != PaymentStatus.Funded) {
            revert InvalidStatus(payment.status, PaymentStatus.Funded);
        }

        payment.status     = PaymentStatus.Released;
        payment.releasedAt = block.timestamp;

        emit PaymentReleased(paymentId, payment.payer, payment.recipient);
    }

    /// @notice Recipient claims USDC from a Released payment.
    ///         Uses checks-effects-interactions: status is set to Claimed before the
    ///         transfer so a re-entrant call would receive InvalidStatus(Claimed, Released).
    ///         The ReentrancyGuard provides a second independent layer of protection.
    /// @param  paymentId The ID returned by createPayment.
    function claimPayment(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);

        if (msg.sender != payment.recipient) revert Unauthorized();
        if (payment.status != PaymentStatus.Released) {
            revert InvalidStatus(payment.status, PaymentStatus.Released);
        }

        // CEI: update state before external call
        payment.status = PaymentStatus.Claimed;
        usdc.safeTransfer(payment.recipient, payment.amount);

        emit PaymentClaimed(paymentId, payment.recipient, payment.amount);
    }

    /// @notice Payer reclaims USDC from a Funded payment after the deadline has passed.
    ///         Uses checks-effects-interactions: status is set to Refunded before transfer.
    /// @param  paymentId The ID returned by createPayment.
    function refundPayment(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);

        if (msg.sender != payment.payer) revert Unauthorized();
        if (payment.status != PaymentStatus.Funded) {
            revert InvalidStatus(payment.status, PaymentStatus.Funded);
        }
        if (block.timestamp <= payment.deadline) revert DeadlineNotPassed();

        // CEI: update state before external call
        payment.status = PaymentStatus.Refunded;
        usdc.safeTransfer(payment.payer, payment.amount);

        emit PaymentRefunded(paymentId, payment.payer, payment.amount);
    }

    /// @notice Emergency recovery: payer reclaims USDC from a Released-but-unclaimed
    ///         payment after RECLAIM_WINDOW has elapsed since release.
    ///
    ///         This path exists solely for the case where the recipient is permanently
    ///         unable to claim (e.g. the address is on the USDC blocklist). Calling this
    ///         before the recipient has had a reasonable chance to claim is a breach of
    ///         the off-chain agreement; the contract cannot enforce that constraint.
    ///
    ///         CEI: status is set to Refunded before the transfer.
    /// @param  paymentId The ID returned by createPayment.
    function reclaimReleased(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);

        if (msg.sender != payment.payer) revert Unauthorized();
        if (payment.status != PaymentStatus.Released) {
            revert InvalidStatus(payment.status, PaymentStatus.Released);
        }
        if (block.timestamp < payment.releasedAt + RECLAIM_WINDOW) {
            revert ReclaimWindowNotOpen();
        }

        // CEI: update state before external call
        payment.status = PaymentStatus.Refunded;
        usdc.safeTransfer(payment.payer, payment.amount);

        emit PaymentReclaimed(paymentId, payment.payer, payment.amount);
    }

    /// @notice Either party freezes a Funded payment for its accepted arbiter to decide.
    /// @dev Released payments cannot be disputed. Starts both arbitration clocks.
    /// @param paymentId The Funded payment to dispute.
    function openDispute(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        _requireParty(payment);
        if (payment.status != PaymentStatus.Funded) {
            revert InvalidStatus(payment.status, PaymentStatus.Funded);
        }
        if (payment.arbiter == address(0) || !payment.arbiterAccepted) revert ArbiterNotAccepted();

        payment.status = PaymentStatus.Disputed;
        payment.disputedAt = block.timestamp;
        payment.arbiterSince = block.timestamp;
        emit DisputeOpened(paymentId, msg.sender);
    }

    /// @notice Current arbiter records a final split; no tokens are transferred.
    /// @dev A late decision remains valid until a replacement is accepted or fallback executes.
    ///      Recipient share rounds down; the payer receives the remainder.
    /// @param paymentId The disputed payment to resolve.
    /// @param recipientBps Recipient share in basis points, from 0 through BPS inclusive.
    function resolve(uint256 paymentId, uint256 recipientBps) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        if (msg.sender != payment.arbiter) revert Unauthorized();
        if (payment.status != PaymentStatus.Disputed) {
            revert InvalidStatus(payment.status, PaymentStatus.Disputed);
        }
        if (recipientBps > BPS) revert InvalidBasisPoints();

        // Exactly floor(amount * recipientBps / BPS), without overflowing the
        // intermediate multiplication for large uint256 amounts. All math is checked.
        uint256 recipientOwed = (payment.amount / BPS) * recipientBps
            + ((payment.amount % BPS) * recipientBps) / BPS;
        _recordResolution(payment, recipientOwed);
        emit PaymentResolved(paymentId, msg.sender, recipientBps, payment.payerOwed, recipientOwed);
    }

    /// @notice Either party proposes a different neutral arbiter after the decision period.
    /// @dev Replaces any pending proposal, but does not reset either timeout or revoke
    ///      the current arbiter. Only acceptance by the other party installs a replacement.
    /// @param paymentId The disputed payment.
    /// @param newArbiter Non-zero replacement distinct from both parties and the current arbiter.
    function proposeReplacementArbiter(uint256 paymentId, address newArbiter) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        _requireParty(payment);
        if (payment.status != PaymentStatus.Disputed) {
            revert InvalidStatus(payment.status, PaymentStatus.Disputed);
        }
        if (block.timestamp < payment.arbiterSince + DECISION_PERIOD) revert DecisionPeriodNotOver(payment.arbiterSince + DECISION_PERIOD);
        if (
            newArbiter == address(0) || newArbiter == payment.payer
                || newArbiter == payment.recipient || newArbiter == payment.arbiter
        ) revert InvalidArbiter();

        payment.pendingArbiter = newArbiter;
        payment.pendingProposer = msg.sender;
        emit ReplacementProposed(paymentId, msg.sender, newArbiter);
    }

    /// @notice The other party accepts the matching pending replacement arbiter.
    /// @dev Resets both clocks, preserves disputedAt, and clears the pending proposal.
    /// @param paymentId The disputed payment.
    /// @param newArbiter Must exactly match the currently pending proposal.
    function acceptReplacementArbiter(uint256 paymentId, address newArbiter) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        _requireParty(payment);
        if (payment.status != PaymentStatus.Disputed) {
            revert InvalidStatus(payment.status, PaymentStatus.Disputed);
        }
        if (payment.pendingArbiter == address(0)) revert NoReplacementProposed();
        if (msg.sender == payment.pendingProposer) revert Unauthorized();
        if (newArbiter != payment.pendingArbiter) revert ReplacementArbiterMismatch(payment.pendingArbiter, newArbiter);

        address oldArbiter = payment.arbiter;
        payment.arbiter = newArbiter;
        payment.arbiterAccepted = true;
        payment.arbiterSince = block.timestamp;
        payment.pendingArbiter = address(0);
        payment.pendingProposer = address(0);
        emit ArbiterReplaced(paymentId, oldArbiter, newArbiter);
    }

    /// @notice Either party records a 50/50 split after the current arbiter's fallback period.
    /// @dev A pending replacement proposal does not prevent fallback. Any odd unit goes
    ///      to the payer. No tokens are transferred until each party withdraws.
    /// @param paymentId The disputed payment to resolve without an arbiter decision.
    function fallbackSplit(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        _requireParty(payment);
        if (payment.status != PaymentStatus.Disputed) {
            revert InvalidStatus(payment.status, PaymentStatus.Disputed);
        }
        if (block.timestamp < payment.arbiterSince + FALLBACK_PERIOD) revert FallbackNotAvailable(payment.arbiterSince + FALLBACK_PERIOD);

        _recordResolution(payment, payment.amount / 2);
        emit FallbackSplit(paymentId, payment.payerOwed, payment.recipientOwed);
    }

    /// @notice Withdraw only the caller's own non-zero share of a Resolved payment.
    /// @dev CEI: clears that share before transfer. A failed transfer rolls back only
    ///      this transaction and cannot block the other party's independent withdrawal.
    /// @param paymentId The resolved payment to withdraw from.
    function withdrawResolved(uint256 paymentId) external nonReentrant {
        Payment storage payment = _getPayment(paymentId);
        _requireParty(payment);
        if (payment.status != PaymentStatus.Resolved) {
            revert InvalidStatus(payment.status, PaymentStatus.Resolved);
        }

        uint256 amount;
        if (msg.sender == payment.payer) {
            amount = payment.payerOwed;
            payment.payerOwed = 0;
        } else {
            amount = payment.recipientOwed;
            payment.recipientOwed = 0;
        }
        if (amount == 0) revert NothingToWithdraw();

        usdc.safeTransfer(msg.sender, amount);
        emit ResolvedWithdrawn(paymentId, msg.sender, amount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // View functions
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Return the full Payment struct for a given ID.
    function getPayment(uint256 paymentId) external view returns (Payment memory) {
        return _getPayment(paymentId);
    }

    /// @notice Return all payment IDs where `payer` is the initiating party.
    function getPayerPayments(address payer) external view returns (uint256[] memory) {
        return _payerPayments[payer];
    }

    /// @notice Return all payment IDs where `recipient` is the receiving party.
    function getRecipientPayments(address recipient) external view returns (uint256[] memory) {
        return _recipientPayments[recipient];
    }

    /// @notice Paginated version of getPayerPayments.
    ///         Returns up to `limit` IDs starting at `offset` (0-indexed).
    ///         Reverts if offset >= total count (to surface bugs in callers).
    ///         Returns a shorter slice when offset + limit > total count.
    /// @param  payer  Address to query.
    /// @param  offset Zero-based start index into the payer's payment ID array.
    /// @param  limit  Maximum number of IDs to return. 0 returns 0 IDs.
    function getPayerPaymentsPaginated(
        address payer,
        uint256 offset,
        uint256 limit
    ) external view returns (uint256[] memory ids, uint256 total) {
        return _paginate(_payerPayments[payer], offset, limit);
    }

    /// @notice Paginated version of getRecipientPayments.
    ///         Same semantics as getPayerPaymentsPaginated.
    function getRecipientPaymentsPaginated(
        address recipient,
        uint256 offset,
        uint256 limit
    ) external view returns (uint256[] memory ids, uint256 total) {
        return _paginate(_recipientPayments[recipient], offset, limit);
    }

    /// @notice Total number of payments ever created (monotonically increasing).
    function paymentCount() external view returns (uint256) {
        return _paymentCount;
    }

    /// @notice Timestamp when replacement proposals become possible for the current arbiter.
    /// @dev Returns zero before a dispute opens; retains the last scheduled timestamp
    ///      after resolution. This is not a cutoff for the current arbiter's decision.
    function decisionDeadline(uint256 paymentId) external view returns (uint256) {
        Payment storage payment = _getPayment(paymentId);
        if (payment.disputedAt == 0) return 0;
        return payment.arbiterSince + DECISION_PERIOD;
    }

    /// @notice Timestamp when fallback becomes possible for the current arbiter.
    /// @dev Returns zero before a dispute opens; retains the last scheduled timestamp
    ///      after resolution. Fallback execution additionally requires Disputed status.
    function fallbackAvailableAt(uint256 paymentId) external view returns (uint256) {
        Payment storage payment = _getPayment(paymentId);
        if (payment.disputedAt == 0) return 0;
        return payment.arbiterSince + FALLBACK_PERIOD;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Internal helpers
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Restrict a dispute operation to the two payment parties.
    function _requireParty(Payment storage payment) internal view {
        if (msg.sender != payment.payer && msg.sender != payment.recipient) revert Unauthorized();
    }

    /// @dev Finalize accounting without external calls. Callers validate status and shares.
    function _recordResolution(Payment storage payment, uint256 recipientOwed) internal {
        payment.status = PaymentStatus.Resolved;
        payment.recipientOwed = recipientOwed;
        payment.payerOwed = payment.amount - recipientOwed;
        payment.pendingArbiter = address(0);
        payment.pendingProposer = address(0);
    }

    function _getPayment(uint256 paymentId) internal view returns (Payment storage payment) {
        if (paymentId == 0 || paymentId > _paymentCount) revert PaymentNotFound();
        payment = _payments[paymentId];
    }

    function _paginate(
        uint256[] storage source,
        uint256 offset,
        uint256 limit
    ) internal view returns (uint256[] memory ids, uint256 total) {
        total = source.length;
        if (total == 0) {
            return (new uint256[](0), 0);
        }
        if (offset >= total) revert InvalidPaginationOffset();
        uint256 available = total - offset;
        uint256 count     = limit < available ? limit : available;
        ids = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            ids[i] = source[offset + i];
        }
    }
}
