// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title  PayFlowEscrow
/// @notice Permissionless USDC escrow for conditional freelancer/client payments.
///         A payer creates a payment, deposits USDC, and releases it to the recipient
///         once work is delivered. If the deadline passes with funds still locked, the
///         payer may reclaim them via refundPayment. If the payer releases but the
///         recipient is permanently unable to claim (e.g. Circle blocklist), the payer
///         may reclaim via reclaimReleased after a 30-day window.
///
/// @dev    State machine per payment:
///           Created ──fund──► Funded ──release──► Released ──claim──► Claimed
///                                │                    │
///                          refund (post-deadline)    reclaimReleased (post 30d)
///                                └──────────────────► Refunded
///
///         All amounts are in USDC 6-decimal units.
///         The contract is non-upgradeable and has no admin key.
contract PayFlowEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ─────────────────────────────────────────────────────────────────────────
    // Types
    // ─────────────────────────────────────────────────────────────────────────

    enum PaymentStatus {
        Created,   // 0 — record exists, no funds
        Funded,    // 1 — USDC deposited into escrow
        Released,  // 2 — payer approved release to recipient
        Claimed,   // 3 — recipient withdrew funds (terminal)
        Refunded   // 4 — payer reclaimed funds (terminal)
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

    // ─────────────────────────────────────────────────────────────────────────
    // Constants
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Duration after releasePayment that a payer may reclaim stuck funds
    ///         if the recipient cannot claim (e.g. USDC blocklist). 30 days.
    uint256 public constant RECLAIM_WINDOW = 30 days;

    /// @notice Maximum length of a payment description in bytes (UTF-8 encoded).
    ///         Keeps calldata costs predictable and prevents on-chain bloat.
    uint256 public constant MAX_DESCRIPTION_LENGTH = 280;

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
    /// @return paymentId   Unique ID of the created payment (monotonically increasing).
    function createPayment(
        address recipient,
        uint256 amount,
        string calldata description,
        uint256 deadline
    ) external nonReentrant returns (uint256 paymentId) {
        if (recipient == address(0) || recipient == msg.sender) revert InvalidRecipient();
        if (amount == 0) revert ZeroAmount();
        if (deadline <= block.timestamp) revert InvalidDeadline();
        if (bytes(description).length > MAX_DESCRIPTION_LENGTH) revert DescriptionTooLong();

        _paymentCount += 1;
        paymentId = _paymentCount;

        _payments[paymentId] = Payment({
            id:          paymentId,
            payer:       msg.sender,
            recipient:   recipient,
            amount:      amount,
            description: description,
            deadline:    deadline,
            status:      PaymentStatus.Created,
            createdAt:   block.timestamp,
            releasedAt:  0
        });

        _payerPayments[msg.sender].push(paymentId);
        _recipientPayments[recipient].push(paymentId);

        emit PaymentCreated(paymentId, msg.sender, recipient, amount, description, deadline);
    }

    /// @notice Deposit USDC into escrow for an existing Created payment.
    ///         Caller must have approved at least payment.amount to this contract first.
    ///         Reverts if the payment's deadline has already passed — funding an expired
    ///         agreement is undefined behaviour and prevents an immediate-refund exploit.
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

        usdc.safeTransferFrom(msg.sender, address(this), payment.amount);

        payment.status = PaymentStatus.Funded;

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

    // ─────────────────────────────────────────────────────────────────────────
    // Internal helpers
    // ─────────────────────────────────────────────────────────────────────────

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
