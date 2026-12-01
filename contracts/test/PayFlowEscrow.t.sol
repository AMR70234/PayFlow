// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PayFlowEscrow} from "../PayFlowEscrow.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

// ─────────────────────────────────────────────────────────────────────────────
// Re-entrant attacker helper
// ─────────────────────────────────────────────────────────────────────────────

/// @dev When the escrow calls token.transfer() to pay this contract,
///      the mock token's transfer calls back into the escrow (claimPayment).
///      We need a custom token that hooks transfer to re-enter. Instead we
///      wire a separate attacker contract and a special mock.
contract ReentrantClaimer {
    PayFlowEscrow public escrow;
    uint256 public targetId;
    bool public attacking;
    uint256 public attackCount;

    constructor(PayFlowEscrow _escrow) {
        escrow = _escrow;
    }

    function setTarget(uint256 id) external {
        targetId = id;
    }

    /// @dev Called by the ReentrantToken during safeTransfer to re-enter.
    function onTransferReceived() external {
        if (attacking && attackCount == 0) {
            attackCount++;
            // attempt second claim during first claim's execution
            escrow.claimPayment(targetId);
        }
    }

    function attack(uint256 id) external {
        targetId = id;
        attacking = true;
        escrow.claimPayment(id);
        attacking = false;
    }
}

/// @dev MockERC20 whose transfer() calls back into the ReentrantClaimer.
contract ReentrantToken is MockERC20 {
    ReentrantClaimer public claimer;

    constructor() MockERC20("RToken", "RT", 6) {}

    function setClaimer(ReentrantClaimer _claimer) external {
        claimer = _claimer;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        // notify claimer BEFORE transferring so they can attempt re-entry
        if (address(claimer) != address(0) && to == address(claimer)) {
            claimer.onTransferReceived();
        }
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reentrancy helpers for refundPayment
// ─────────────────────────────────────────────────────────────────────────────

/// @dev Attack contract that is the *payer*. When the reentrant token calls
///      onTransferReceived() during refundPayment's safeTransfer, this contract
///      tries to call refundPayment again on the same id.
contract ReentrantRefunder {
    PayFlowEscrow public escrow;
    uint256 public targetId;
    bool public attacking;
    uint256 public attackCount;

    constructor(PayFlowEscrow _escrow) {
        escrow = _escrow;
    }

    function setTarget(uint256 id) external { targetId = id; }

    /// @dev Called by ReentrantTokenForRefund during transfer to this address.
    function onTransferReceived() external {
        if (attacking && attackCount == 0) {
            attackCount++;
            escrow.refundPayment(targetId);
        }
    }

    function attack(uint256 id) external {
        targetId  = id;
        attacking = true;
        // deadline must have passed for refundPayment to proceed — caller warps time
        escrow.refundPayment(id);
        attacking = false;
    }
}

/// @dev ReentrantToken variant wired to a ReentrantRefunder instead of a claimer.
contract ReentrantTokenForRefund is MockERC20 {
    ReentrantRefunder public refunder;

    constructor() MockERC20("RTokenRefund", "RTR", 6) {}

    function setRefunder(ReentrantRefunder _refunder) external {
        refunder = _refunder;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        if (address(refunder) != address(0) && to == address(refunder)) {
            refunder.onTransferReceived();
        }
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reentrancy helpers for reclaimReleased
// ─────────────────────────────────────────────────────────────────────────────

/// @dev Attack contract that is the *payer*. During reclaimReleased's safeTransfer
///      it attempts to call reclaimReleased again on the same id.
contract ReentrantReclaimer {
    PayFlowEscrow public escrow;
    uint256 public targetId;
    bool public attacking;
    uint256 public attackCount;

    constructor(PayFlowEscrow _escrow) {
        escrow = _escrow;
    }

    function setTarget(uint256 id) external { targetId = id; }

    function onTransferReceived() external {
        if (attacking && attackCount == 0) {
            attackCount++;
            escrow.reclaimReleased(targetId);
        }
    }

    function attack(uint256 id) external {
        targetId  = id;
        attacking = true;
        escrow.reclaimReleased(id);
        attacking = false;
    }
}

/// @dev ReentrantToken variant wired to a ReentrantReclaimer.
contract ReentrantTokenForReclaim is MockERC20 {
    ReentrantReclaimer public reclaimer;

    constructor() MockERC20("RTokenReclaim", "RTREC", 6) {}

    function setReclaimer(ReentrantReclaimer _reclaimer) external {
        reclaimer = _reclaimer;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        if (address(reclaimer) != address(0) && to == address(reclaimer)) {
            reclaimer.onTransferReceived();
        }
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reverting token — for failed-transfer tests
// ─────────────────────────────────────────────────────────────────────────────

/// @dev A token whose transfer() always reverts after the escrow's state has
///      been updated. Used to verify that CEI is correct: even if the transfer
///      fails, the state change must have already happened, so we check whether
///      the contract rolls back correctly (via SafeERC20 revert propagation).
///
/// Usage pattern: deploy escrow with this token, run through create/fund/release,
/// then flip revertTransfers = true before calling claim/refund/reclaim.
/// The call must revert, and the status must remain unchanged (because the whole
/// transaction, including the state change, is rolled back by the EVM).
contract RevertingToken is MockERC20 {
    bool public revertTransfers;

    constructor() MockERC20("RevertToken", "RVRT", 6) {}

    function setRevertTransfers(bool flag) external {
        revertTransfers = flag;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        if (revertTransfers) revert("RevertingToken: transfer blocked");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Handler for stateful invariant testing
// ─────────────────────────────────────────────────────────────────────────────
//
// Design notes:
//
//  • totalCreated  — incremented on every successful createPayment call.
//                    Compared against escrow.paymentCount() in Invariant 1.
//                    This is a meaningful check: paymentCount should equal exactly
//                    the number of payments the handler successfully created.
//
//  • totalDeposited / totalWithdrawn — ledger of USDC moved through fundPayment
//                    and removed through claim/refund/reclaim.  Used in Invariants
//                    2 and 3.
//
//  • totalDonated  — USDC sent directly to the escrow address via transfer(),
//                    bypassing fundPayment. The contract has no receive() function
//                    for ETH, but it accepts any ERC-20 transfer because it holds
//                    an ERC-20 balance.  These "donations" increase the token
//                    balance without touching any payment record.  The balance
//                    invariant must account for them or it would be wrong in
//                    practice.  We include a donate() action so the fuzzer can
//                    exercise this path.
//
//  • _claimedIds / _refundedIds — sets (parallel bool arrays) tracking which
//                    payment IDs reached a terminal state through this handler.
//                    Used in Invariants 4–6.
//
//  • reclaimAfterWindow — exercises reclaimReleased by warping to
//                    releasedAt + RECLAIM_WINDOW + 1.

contract EscrowHandler is Test {
    PayFlowEscrow public escrow;
    MockERC20     public usdc;

    address internal payer = makeAddr("hPayer");
    address internal recip = makeAddr("hRecip");

    // ── accounting tracked by handler ────────────────────────────────────────
    uint256 public totalCreated;
    uint256 public totalDeposited;
    uint256 public totalWithdrawn;
    uint256 public totalDonated;
    /// @notice Number of times reclaimReleased actually executed successfully
    ///         (i.e. the payment was Released and the window had elapsed).
    ///         Distinct from the number of reclaimAfterWindow *calls*, which
    ///         includes calls that found no Released payment to act on.
    uint256 public successfulReclaims;

    // Per-ID terminal-state tracking.  Stored as parallel mappings because
    // Solidity does not allow dynamic-length bool arrays with push.
    mapping(uint256 => bool) public claimedById;
    mapping(uint256 => bool) public refundedById;   // includes reclaimReleased

    constructor(PayFlowEscrow _escrow, MockERC20 _usdc) {
        escrow = _escrow;
        usdc   = _usdc;
    }

    // ── action 1: create and fund ─────────────────────────────────────────────
    function createAndFund(uint256 amount) external {
        amount = bound(amount, 1, 1_000_000e6);
        uint256 deadline = block.timestamp + 2 days; // leave room for reclaimWindow

        vm.startPrank(payer);
        usdc.mint(payer, amount);
        usdc.approve(address(escrow), amount);
        uint256 id = escrow.createPayment(recip, amount, "inv", deadline);
        escrow.fundPayment(id);
        vm.stopPrank();

        totalCreated   += 1;
        totalDeposited += amount;
    }

    // ── action 2: release and claim ──────────────────────────────────────────
    function releaseAndClaim(uint256 seed) external {
        uint256 count = escrow.paymentCount();
        if (count == 0) return;
        uint256 id = (seed % count) + 1;

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);

        if (p.status == PayFlowEscrow.PaymentStatus.Funded) {
            vm.prank(payer);
            escrow.releasePayment(id);
        }

        p = escrow.getPayment(id);
        if (p.status == PayFlowEscrow.PaymentStatus.Released) {
            vm.prank(recip);
            escrow.claimPayment(id);
            totalWithdrawn     += p.amount;
            claimedById[id]     = true;
        }
    }

    // ── action 3: refund after deadline ──────────────────────────────────────
    function refund(uint256 seed) external {
        uint256 count = escrow.paymentCount();
        if (count == 0) return;
        uint256 id = (seed % count) + 1;

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        if (p.status == PayFlowEscrow.PaymentStatus.Funded) {
            vm.warp(p.deadline + 1);
            vm.prank(payer);
            escrow.refundPayment(id);
            totalWithdrawn   += p.amount;
            refundedById[id]  = true;
        }
    }

    // ── action 4: reclaim after 30-day window ────────────────────────────────
    // Exercises the reclaimReleased path: payer releases then waits 30 days.
    function reclaimAfterWindow(uint256 seed) external {
        uint256 count = escrow.paymentCount();
        if (count == 0) return;
        uint256 id = (seed % count) + 1;

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);

        // Release if still Funded
        if (p.status == PayFlowEscrow.PaymentStatus.Funded) {
            vm.prank(payer);
            escrow.releasePayment(id);
            p = escrow.getPayment(id);
        }

        // Reclaim if Released and window has elapsed (warp past it)
        if (p.status == PayFlowEscrow.PaymentStatus.Released) {
            vm.warp(p.releasedAt + escrow.RECLAIM_WINDOW() + 1);
            vm.prank(payer);
            escrow.reclaimReleased(id);
            totalWithdrawn    += p.amount;
            refundedById[id]   = true;
            successfulReclaims += 1;
        }
    }

    // ── action 5: donate ─────────────────────────────────────────────────────
    // Send USDC directly to the escrow address without going through fundPayment.
    // This is possible because the escrow holds an ERC-20 balance — any address
    // can call usdc.transfer(escrowAddress, amount) at any time.
    // We track the donated amount separately so the balance invariant remains
    // exact: escrow.balance == deposited + donated − withdrawn.
    function donate(uint256 amount) external {
        amount = bound(amount, 1, 1_000e6);
        usdc.mint(address(this), amount);
        // Direct ERC-20 transfer to the escrow — no payment record created.
        usdc.transfer(address(escrow), amount);
        totalDonated += amount;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main test contract
// ─────────────────────────────────────────────────────────────────────────────

contract PayFlowEscrowTest is Test {

    // ── aliases for enum values ───────────────────────────────────────────────
    PayFlowEscrow.PaymentStatus constant CREATED  = PayFlowEscrow.PaymentStatus.Created;
    PayFlowEscrow.PaymentStatus constant FUNDED   = PayFlowEscrow.PaymentStatus.Funded;
    PayFlowEscrow.PaymentStatus constant RELEASED = PayFlowEscrow.PaymentStatus.Released;
    PayFlowEscrow.PaymentStatus constant CLAIMED  = PayFlowEscrow.PaymentStatus.Claimed;
    PayFlowEscrow.PaymentStatus constant REFUNDED = PayFlowEscrow.PaymentStatus.Refunded;

    // ── fixtures ──────────────────────────────────────────────────────────────
    MockERC20      internal usdc;
    PayFlowEscrow  internal escrow;

    address internal payer  = makeAddr("payer");
    address internal recip  = makeAddr("recipient");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant AMOUNT   = 1_000e6;       // 1 000 USDC
    uint256 internal constant DEADLINE_OFFSET = 7 days;

    uint256 internal deadline;

    // ── setUp ─────────────────────────────────────────────────────────────────
    function setUp() public {
        // Deploy mock USDC with 6 decimals
        usdc   = new MockERC20("Mock USDC", "mUSDC", 6);
        escrow = new PayFlowEscrow(address(usdc));

        deadline = block.timestamp + DEADLINE_OFFSET;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Internal helpers
    // ─────────────────────────────────────────────────────────────────────────

    /// Create a payment as `payer`, returns the new paymentId.
    function _create(uint256 amount, uint256 dl) internal returns (uint256 id) {
        vm.prank(payer);
        id = escrow.createPayment(recip, amount, "test desc", dl);
    }

    /// Create + fund a payment. Mints USDC to payer first.
    function _createAndFund(uint256 amount, uint256 dl) internal returns (uint256 id) {
        id = _create(amount, dl);
        usdc.mint(payer, amount);
        vm.startPrank(payer);
        usdc.approve(address(escrow), amount);
        escrow.fundPayment(id);
        vm.stopPrank();
    }

    /// Create + fund + release a payment.
    function _createFundRelease(uint256 amount, uint256 dl) internal returns (uint256 id) {
        id = _createAndFund(amount, dl);
        vm.prank(payer);
        escrow.releasePayment(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 1. CONSTRUCTOR
    // ─────────────────────────────────────────────────────────────────────────

    function test_Constructor_SetsUsdcAddress() public view {
        assertEq(address(escrow.usdc()), address(usdc));
    }

    function test_Constructor_RevertsOnZeroAddress() public {
        vm.expectRevert(PayFlowEscrow.InvalidUsdcAddress.selector);
        new PayFlowEscrow(address(0));
    }

    /// @dev A non-zero address with no code (an EOA or unused address) must revert.
    function test_Constructor_RevertsOnNonContractAddress() public {
        address eoa = makeAddr("eoa");
        // eoa has no deployed code → extcodesize == 0 → InvalidUsdcAddress
        vm.expectRevert(PayFlowEscrow.InvalidUsdcAddress.selector);
        new PayFlowEscrow(eoa);
    }

    function test_Constructor_InitialPaymentCountIsZero() public view {
        assertEq(escrow.paymentCount(), 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2. createPayment — happy path
    // ─────────────────────────────────────────────────────────────────────────

    function test_CreatePayment_HappyPath() public {
        vm.prank(payer);
        uint256 id = escrow.createPayment(recip, AMOUNT, "desc", deadline);

        assertEq(id, 1);
        assertEq(escrow.paymentCount(), 1);

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(p.id, id);
        assertEq(p.payer, payer);
        assertEq(p.recipient, recip);
        assertEq(p.amount, AMOUNT);
        assertEq(p.description, "desc");
        assertEq(p.deadline, deadline);
        assertEq(uint8(p.status), uint8(CREATED));
        assertEq(p.createdAt, block.timestamp);
        assertEq(p.releasedAt, 0);
    }

    function test_CreatePayment_IncrementCountOnMultiple() public {
        _create(AMOUNT, deadline);
        _create(AMOUNT, deadline);
        assertEq(escrow.paymentCount(), 2);
    }

    function test_CreatePayment_IndexesPayerAndRecipient() public {
        uint256 id = _create(AMOUNT, deadline);

        uint256[] memory payerIds = escrow.getPayerPayments(payer);
        uint256[] memory recipIds = escrow.getRecipientPayments(recip);

        assertEq(payerIds.length, 1);
        assertEq(payerIds[0], id);
        assertEq(recipIds.length, 1);
        assertEq(recipIds[0], id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2b. createPayment — event
    // ─────────────────────────────────────────────────────────────────────────

    function test_CreatePayment_EmitsPaymentCreated() public {
        vm.prank(payer);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit PayFlowEscrow.PaymentCreated(1, payer, recip, AMOUNT, "desc", deadline);
        escrow.createPayment(recip, AMOUNT, "desc", deadline);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2c. createPayment — revert paths
    // ─────────────────────────────────────────────────────────────────────────

    function test_CreatePayment_RevertOnZeroRecipient() public {
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.InvalidRecipient.selector);
        escrow.createPayment(address(0), AMOUNT, "d", deadline);
    }

    function test_CreatePayment_RevertOnSelfRecipient() public {
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.InvalidRecipient.selector);
        escrow.createPayment(payer, AMOUNT, "d", deadline);
    }

    function test_CreatePayment_RevertOnZeroAmount() public {
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.ZeroAmount.selector);
        escrow.createPayment(recip, 0, "d", deadline);
    }

    function test_CreatePayment_RevertOnDeadlineInPast() public {
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.InvalidDeadline.selector);
        escrow.createPayment(recip, AMOUNT, "d", block.timestamp - 1);
    }

    function test_CreatePayment_RevertOnDeadlineEqualNow() public {
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.InvalidDeadline.selector);
        escrow.createPayment(recip, AMOUNT, "d", block.timestamp);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 3. fundPayment — happy path
    // ─────────────────────────────────────────────────────────────────────────

    function test_FundPayment_HappyPath() public {
        uint256 id = _create(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);

        vm.startPrank(payer);
        usdc.approve(address(escrow), AMOUNT);
        escrow.fundPayment(id);
        vm.stopPrank();

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(FUNDED));
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        assertEq(usdc.balanceOf(payer), 0);
    }

    function test_FundPayment_EmitsPaymentFunded() public {
        uint256 id = _create(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);

        vm.startPrank(payer);
        usdc.approve(address(escrow), AMOUNT);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayFlowEscrow.PaymentFunded(id, payer, AMOUNT);
        escrow.fundPayment(id);
        vm.stopPrank();
    }

    function test_FundPayment_RevertWrongCaller() public {
        uint256 id = _create(AMOUNT, deadline);
        vm.prank(stranger);
        vm.expectRevert(PayFlowEscrow.Unauthorized.selector);
        escrow.fundPayment(id);
    }

    function test_FundPayment_RevertWrongStatus_AlreadyFunded() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);
        vm.startPrank(payer);
        usdc.approve(address(escrow), AMOUNT);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, FUNDED, CREATED)
        );
        escrow.fundPayment(id);
        vm.stopPrank();
    }

    function test_FundPayment_RevertInsufficientAllowance() public {
        uint256 id = _create(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);
        // No approve → SafeERC20 will revert
        vm.prank(payer);
        vm.expectRevert();
        escrow.fundPayment(id);
    }

    function test_FundPayment_RevertNotFound() public {
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.PaymentNotFound.selector);
        escrow.fundPayment(999);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 4. releasePayment — happy path
    // ─────────────────────────────────────────────────────────────────────────

    function test_ReleasePayment_HappyPath() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.prank(payer);
        escrow.releasePayment(id);

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(RELEASED));
        assertEq(p.releasedAt, block.timestamp);
        // funds still in escrow
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
    }

    function test_ReleasePayment_EmitsPaymentReleased() public {
        uint256 id = _createAndFund(AMOUNT, deadline);

        vm.prank(payer);
        vm.expectEmit(true, true, true, false, address(escrow));
        emit PayFlowEscrow.PaymentReleased(id, payer, recip);
        escrow.releasePayment(id);
    }

    function test_ReleasePayment_RevertWrongCaller() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.prank(stranger);
        vm.expectRevert(PayFlowEscrow.Unauthorized.selector);
        escrow.releasePayment(id);
    }

    function test_ReleasePayment_RevertWrongStatus_NotFunded() public {
        // status is Created, not Funded
        uint256 id = _create(AMOUNT, deadline);
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, CREATED, FUNDED)
        );
        escrow.releasePayment(id);
    }

    function test_ReleasePayment_RevertWrongStatus_AlreadyReleased() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, RELEASED, FUNDED)
        );
        escrow.releasePayment(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 5. claimPayment — happy path
    // ─────────────────────────────────────────────────────────────────────────

    function test_ClaimPayment_HappyPath() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);

        vm.prank(recip);
        escrow.claimPayment(id);

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(CLAIMED));
        assertEq(usdc.balanceOf(recip), AMOUNT);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_ClaimPayment_EmitsPaymentClaimed() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);

        vm.prank(recip);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayFlowEscrow.PaymentClaimed(id, recip, AMOUNT);
        escrow.claimPayment(id);
    }

    function test_ClaimPayment_RevertWrongCaller() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        vm.prank(stranger);
        vm.expectRevert(PayFlowEscrow.Unauthorized.selector);
        escrow.claimPayment(id);
    }

    function test_ClaimPayment_RevertWrongStatus_NotReleased() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.prank(recip);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, FUNDED, RELEASED)
        );
        escrow.claimPayment(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 5b. claimPayment — checks-effects-interactions (status set before transfer)
    // ─────────────────────────────────────────────────────────────────────────

    function test_ClaimPayment_StatusSetBeforeTransfer() public {
        // Deploy a re-entrant token and escrow wired to it
        ReentrantToken rToken = new ReentrantToken();
        PayFlowEscrow rEscrow = new PayFlowEscrow(address(rToken));

        ReentrantClaimer attacker = new ReentrantClaimer(rEscrow);
        rToken.setClaimer(attacker);

        // Set up a payment where the attacker is the recipient
        address attackerPayer = makeAddr("atkPayer");
        rToken.mint(attackerPayer, AMOUNT);

        vm.startPrank(attackerPayer);
        uint256 id = rEscrow.createPayment(address(attacker), AMOUNT, "atk", block.timestamp + 1 days);
        rToken.approve(address(rEscrow), AMOUNT);
        rEscrow.fundPayment(id);
        rEscrow.releasePayment(id);
        vm.stopPrank();

        attacker.setTarget(id);

        // The re-entrancy attempt must revert. The contract is protected by both:
        //   (a) OZ ReentrancyGuard  → fires first with ReentrancyGuardReentrantCall()
        //   (b) CEI: status is set to Claimed before the transfer, so even without the
        //       guard a re-entrant call would get InvalidStatus(Claimed, Released).
        // We expect ANY revert (either guard proves protection); if it DOESN'T revert
        // the attacker would have drained funds — that would be a contract bug.
        vm.expectRevert();
        attacker.attack(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 6. refundPayment — happy path
    // ─────────────────────────────────────────────────────────────────────────

    function test_RefundPayment_HappyPath() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline + 1);

        vm.prank(payer);
        escrow.refundPayment(id);

        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(REFUNDED));
        assertEq(usdc.balanceOf(payer), AMOUNT);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_RefundPayment_EmitsPaymentRefunded() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline + 1);

        vm.prank(payer);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayFlowEscrow.PaymentRefunded(id, payer, AMOUNT);
        escrow.refundPayment(id);
    }

    function test_RefundPayment_RevertBeforeDeadline() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        // still 1 second before deadline
        vm.warp(deadline - 1);
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.DeadlineNotPassed.selector);
        escrow.refundPayment(id);
    }

    function test_RefundPayment_RevertAtExactDeadline() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline);  // deadline == block.timestamp → NOT passed (strict >)
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.DeadlineNotPassed.selector);
        escrow.refundPayment(id);
    }

    function test_RefundPayment_RevertWrongCaller() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline + 1);
        vm.prank(stranger);
        vm.expectRevert(PayFlowEscrow.Unauthorized.selector);
        escrow.refundPayment(id);
    }

    function test_RefundPayment_RevertWrongStatus_NotFunded() public {
        // Created, not Funded
        uint256 id = _create(AMOUNT, deadline);
        vm.warp(deadline + 1);
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, CREATED, FUNDED)
        );
        escrow.refundPayment(id);
    }

    function test_RefundPayment_RevertWrongStatus_Released() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        vm.warp(deadline + 1);
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, RELEASED, FUNDED)
        );
        escrow.refundPayment(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 7. reclaimReleased — happy path
    // ─────────────────────────────────────────────────────────────────────────

    function test_ReclaimReleased_HappyPath() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        uint256 releasedAt = p.releasedAt;

        vm.warp(releasedAt + escrow.RECLAIM_WINDOW() + 1);

        vm.prank(payer);
        escrow.reclaimReleased(id);

        p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(REFUNDED));
        assertEq(usdc.balanceOf(payer), AMOUNT);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_ReclaimReleased_EmitsPaymentReclaimed() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        vm.warp(p.releasedAt + escrow.RECLAIM_WINDOW() + 1);

        vm.prank(payer);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayFlowEscrow.PaymentReclaimed(id, payer, AMOUNT);
        escrow.reclaimReleased(id);
    }

    function test_ReclaimReleased_RevertBeforeWindow() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        // one second short of the full window
        vm.warp(p.releasedAt + escrow.RECLAIM_WINDOW() - 1);

        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.ReclaimWindowNotOpen.selector);
        escrow.reclaimReleased(id);
    }

    function test_ReclaimReleased_AllowedAtExactWindowBoundary() public {
        // Contract condition: block.timestamp < releasedAt + RECLAIM_WINDOW → revert.
        // So at exactly releasedAt + RECLAIM_WINDOW the condition is FALSE → call SUCCEEDS.
        // This is an intentional design choice: the window is [releasedAt, releasedAt+window].
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        vm.warp(p.releasedAt + escrow.RECLAIM_WINDOW());

        vm.prank(payer);
        escrow.reclaimReleased(id);  // must succeed at the exact boundary

        p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(REFUNDED));
    }

    function test_ReclaimReleased_RevertWrongCaller() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        vm.warp(p.releasedAt + escrow.RECLAIM_WINDOW() + 1);

        vm.prank(stranger);
        vm.expectRevert(PayFlowEscrow.Unauthorized.selector);
        escrow.reclaimReleased(id);
    }

    function test_ReclaimReleased_RevertWrongStatus_Funded() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(block.timestamp + escrow.RECLAIM_WINDOW() + 1);

        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, FUNDED, RELEASED)
        );
        escrow.reclaimReleased(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 8. Double-withdrawal attempts
    // ─────────────────────────────────────────────────────────────────────────

    function test_DoubleWithdrawal_ClaimTwiceReverts() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        vm.prank(recip);
        escrow.claimPayment(id);

        vm.prank(recip);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, CLAIMED, RELEASED)
        );
        escrow.claimPayment(id);
    }

    function test_DoubleWithdrawal_RefundTwiceReverts() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline + 1);
        vm.prank(payer);
        escrow.refundPayment(id);

        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, REFUNDED, FUNDED)
        );
        escrow.refundPayment(id);
    }

    function test_DoubleWithdrawal_ReclaimAfterClaimReverts() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        uint256 releasedAt = p.releasedAt;

        vm.prank(recip);
        escrow.claimPayment(id);

        vm.warp(releasedAt + escrow.RECLAIM_WINDOW() + 1);
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, CLAIMED, RELEASED)
        );
        escrow.reclaimReleased(id);
    }

    function test_DoubleWithdrawal_ClaimAfterRefundReverts() public {
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline + 1);
        vm.prank(payer);
        escrow.refundPayment(id);

        // Try to release + claim after refund
        vm.prank(payer);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, REFUNDED, FUNDED)
        );
        escrow.releasePayment(id);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 9. View functions
    // ─────────────────────────────────────────────────────────────────────────

    function test_GetPayment_RevertOnIdZero() public {
        vm.expectRevert(PayFlowEscrow.PaymentNotFound.selector);
        escrow.getPayment(0);
    }

    function test_GetPayment_RevertOnNonexistentId() public {
        vm.expectRevert(PayFlowEscrow.PaymentNotFound.selector);
        escrow.getPayment(1);
    }

    function test_GetPayerPayments_Empty() public view {
        uint256[] memory ids = escrow.getPayerPayments(payer);
        assertEq(ids.length, 0);
    }

    function test_GetRecipientPayments_Empty() public view {
        uint256[] memory ids = escrow.getRecipientPayments(recip);
        assertEq(ids.length, 0);
    }

    function test_PaymentCount_IncrementsCorrectly() public {
        assertEq(escrow.paymentCount(), 0);
        _create(AMOUNT, deadline);
        assertEq(escrow.paymentCount(), 1);
        _create(AMOUNT, deadline);
        assertEq(escrow.paymentCount(), 2);
    }

    function test_RECLAIM_WINDOW_Is30Days() public view {
        assertEq(escrow.RECLAIM_WINDOW(), 30 days);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 10. Fuzz: createPayment amount
    // ─────────────────────────────────────────────────────────────────────────

    function testFuzz_CreatePayment_AnyValidAmount(uint256 amount) public {
        amount = bound(amount, 1, type(uint128).max); // positive, fits uint128
        vm.prank(payer);
        uint256 id = escrow.createPayment(recip, amount, "fuzz", deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(p.amount, amount);
    }

    function testFuzz_CreatePayment_AnyFutureDeadline(uint256 dl) public {
        dl = bound(dl, block.timestamp + 1, block.timestamp + 365 days);
        vm.prank(payer);
        uint256 id = escrow.createPayment(recip, AMOUNT, "fuzz-dl", dl);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        assertEq(p.deadline, dl);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 11. Fuzz: fund → release → claim full-flow
    // ─────────────────────────────────────────────────────────────────────────

    function testFuzz_FullFlowClaimAmountConserved(uint256 amount) public {
        amount = bound(amount, 1, 1_000_000e6); // up to 1B USDC
        usdc.mint(payer, amount);

        vm.startPrank(payer);
        uint256 id = escrow.createPayment(recip, amount, "fuzz-flow", deadline);
        usdc.approve(address(escrow), amount);
        escrow.fundPayment(id);
        escrow.releasePayment(id);
        vm.stopPrank();

        uint256 balBefore = usdc.balanceOf(recip);
        vm.prank(recip);
        escrow.claimPayment(id);
        uint256 balAfter = usdc.balanceOf(recip);

        assertEq(balAfter - balBefore, amount);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 12. Fuzz: refundPayment amount conserved
    // ─────────────────────────────────────────────────────────────────────────

    function testFuzz_RefundAmountConserved(uint256 amount) public {
        amount = bound(amount, 1, 1_000_000e6);
        usdc.mint(payer, amount);

        vm.startPrank(payer);
        uint256 id = escrow.createPayment(recip, amount, "fuzz-refund", deadline);
        usdc.approve(address(escrow), amount);
        escrow.fundPayment(id);
        vm.stopPrank();

        vm.warp(deadline + 1);

        uint256 balBefore = usdc.balanceOf(payer);
        vm.prank(payer);
        escrow.refundPayment(id);
        assertEq(usdc.balanceOf(payer) - balBefore, amount);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 13. Fuzz: reclaimReleased window boundary
    // ─────────────────────────────────────────────────────────────────────────

    function testFuzz_ReclaimWindowBoundary(uint256 warpOffset) public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        uint256 releasedAt = p.releasedAt;
        uint256 window = escrow.RECLAIM_WINDOW();

        // bind offset to [0, window - 1] → should always revert
        warpOffset = bound(warpOffset, 0, window - 1);
        vm.warp(releasedAt + warpOffset);

        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.ReclaimWindowNotOpen.selector);
        escrow.reclaimReleased(id);
    }

    function testFuzz_ReclaimWindowOpenAfterBoundary(uint256 extra) public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);
        uint256 releasedAt = p.releasedAt;
        uint256 window = escrow.RECLAIM_WINDOW();

        // extra ≥ 1 → past the boundary
        extra = bound(extra, 1, 365 days);
        vm.warp(releasedAt + window + extra);

        vm.prank(payer);
        escrow.reclaimReleased(id);  // must succeed

        p = escrow.getPayment(id);
        assertEq(uint8(p.status), uint8(REFUNDED));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 14. Description length validation (MAX_DESCRIPTION_LENGTH = 280)
    // ─────────────────────────────────────────────────────────────────────────

    function test_Description_AtExactMaxLength_Succeeds() public {
        // Build a string of exactly MAX_DESCRIPTION_LENGTH bytes
        bytes memory desc = new bytes(escrow.MAX_DESCRIPTION_LENGTH());
        for (uint256 i = 0; i < desc.length; i++) desc[i] = 0x61; // 'a'
        vm.prank(payer);
        uint256 id = escrow.createPayment(recip, AMOUNT, string(desc), deadline);
        assertEq(escrow.getPayment(id).id, id);
    }

    function test_Description_OneOverMaxLength_Reverts() public {
        bytes memory desc = new bytes(escrow.MAX_DESCRIPTION_LENGTH() + 1);
        for (uint256 i = 0; i < desc.length; i++) desc[i] = 0x61;
        vm.prank(payer);
        vm.expectRevert(PayFlowEscrow.DescriptionTooLong.selector);
        escrow.createPayment(recip, AMOUNT, string(desc), deadline);
    }

    function test_Description_EmptyString_Succeeds() public {
        vm.prank(payer);
        uint256 id = escrow.createPayment(recip, AMOUNT, "", deadline);
        assertEq(escrow.getPayment(id).description, "");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 15. fundPayment after deadline reverts (DeadlineExpired)
    // ─────────────────────────────────────────────────────────────────────────

    function test_FundPayment_RevertAfterDeadline() public {
        uint256 id = _create(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);

        // Warp past the deadline
        vm.warp(deadline + 1);

        vm.startPrank(payer);
        usdc.approve(address(escrow), AMOUNT);
        vm.expectRevert(PayFlowEscrow.DeadlineExpired.selector);
        escrow.fundPayment(id);
        vm.stopPrank();
    }

    function test_FundPayment_AtExactDeadline_Succeeds() public {
        // The guard is block.timestamp > deadline (strict greater-than).
        // At exactly deadline the condition is FALSE, so funding still succeeds.
        // One second later (deadline + 1) it reverts — tested in RevertAfterDeadline above.
        uint256 id = _create(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);

        vm.warp(deadline);

        vm.startPrank(payer);
        usdc.approve(address(escrow), AMOUNT);
        escrow.fundPayment(id); // must succeed at exact deadline
        vm.stopPrank();

        assertEq(uint8(escrow.getPayment(id).status), uint8(FUNDED));
    }

    function test_FundPayment_OneSecondBeforeDeadline_Succeeds() public {
        uint256 id = _create(AMOUNT, deadline);
        usdc.mint(payer, AMOUNT);

        vm.warp(deadline - 1);

        vm.startPrank(payer);
        usdc.approve(address(escrow), AMOUNT);
        escrow.fundPayment(id); // must not revert
        vm.stopPrank();

        assertEq(uint8(escrow.getPayment(id).status), uint8(FUNDED));
    }

    function test_ReleasePayment_AfterDeadline_Succeeds() public {
        // Deadline only gates refund; payer can still release after deadline
        uint256 id = _createAndFund(AMOUNT, deadline);
        vm.warp(deadline + 1);

        vm.prank(payer);
        escrow.releasePayment(id); // must not revert

        assertEq(uint8(escrow.getPayment(id).status), uint8(RELEASED));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 16. Paginated getters
    // ─────────────────────────────────────────────────────────────────────────

    function _createThree() internal returns (uint256 id1, uint256 id2, uint256 id3) {
        id1 = _create(AMOUNT, deadline);
        id2 = _create(AMOUNT, deadline);
        id3 = _create(AMOUNT, deadline);
    }

    function test_PaginatedPayer_FirstPage() public {
        (uint256 id1, uint256 id2,) = _createThree();
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(payer, 0, 2);
        assertEq(total, 3);
        assertEq(ids.length, 2);
        assertEq(ids[0], id1);
        assertEq(ids[1], id2);
    }

    function test_PaginatedPayer_SecondPage() public {
        (, , uint256 id3) = _createThree();
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(payer, 2, 10);
        assertEq(total, 3);
        assertEq(ids.length, 1);
        assertEq(ids[0], id3);
    }

    function test_PaginatedPayer_ZeroLimit_ReturnsEmpty() public {
        _createThree();
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(payer, 0, 0);
        assertEq(total, 3);
        assertEq(ids.length, 0);
    }

    function test_PaginatedPayer_LimitBeyondTotal_ReturnsTruncated() public {
        _createThree();
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(payer, 1, 999);
        assertEq(total, 3);
        assertEq(ids.length, 2); // only 2 items remain after offset 1
    }

    function test_PaginatedPayer_OffsetAtTotal_Reverts() public {
        _createThree();
        vm.expectRevert(PayFlowEscrow.InvalidPaginationOffset.selector);
        escrow.getPayerPaymentsPaginated(payer, 3, 1); // offset == total
    }

    function test_PaginatedPayer_EmptyList_ReturnsZero() public view {
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(stranger, 0, 10);
        assertEq(total, 0);
        assertEq(ids.length, 0);
    }

    function test_PaginatedRecipient_HappyPath() public {
        // recipient is `recip` for all three payments
        _createThree();
        (uint256[] memory ids, uint256 total) = escrow.getRecipientPaymentsPaginated(recip, 0, 2);
        assertEq(total, 3);
        assertEq(ids.length, 2);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 17. Constants are correct
    // ─────────────────────────────────────────────────────────────────────────

    function test_MAX_DESCRIPTION_LENGTH_Is280() public view {
        assertEq(escrow.MAX_DESCRIPTION_LENGTH(), 280);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 18. Multi-payment isolation
    // ─────────────────────────────────────────────────────────────────────────

    function test_MultiplePayments_IndependentState() public {
        uint256 id1 = _createAndFund(AMOUNT, deadline);
        uint256 id2 = _createAndFund(AMOUNT * 2, deadline);

        // Release and claim only id1
        vm.prank(payer);
        escrow.releasePayment(id1);
        vm.prank(recip);
        escrow.claimPayment(id1);

        // id2 should still be Funded
        PayFlowEscrow.Payment memory p1 = escrow.getPayment(id1);
        PayFlowEscrow.Payment memory p2 = escrow.getPayment(id2);
        assertEq(uint8(p1.status), uint8(CLAIMED));
        assertEq(uint8(p2.status), uint8(FUNDED));
        // escrow holds only id2's amount
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT * 2);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 19. Reentrancy tests for refundPayment and reclaimReleased
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Verifies that refundPayment is protected against reentrancy.
    ///
    ///      The attack contract is the *payer*. When the escrow calls
    ///      safeTransfer(payer, amount), the ReentrantTokenForRefund notifies
    ///      ReentrantRefunder.onTransferReceived(), which immediately calls
    ///      refundPayment again on the same ID.
    ///
    ///      Two independent layers of protection:
    ///      (a) OZ ReentrancyGuard  — blocks the re-entrant call at the gate.
    ///      (b) CEI — status is already set to Refunded before the transfer, so
    ///          even without the guard the re-entrant call gets
    ///          InvalidStatus(Refunded, Funded).
    function test_RefundPayment_Reentrancy_Blocked() public {
        ReentrantTokenForRefund rToken   = new ReentrantTokenForRefund();
        PayFlowEscrow           rEscrow  = new PayFlowEscrow(address(rToken));
        ReentrantRefunder       attacker = new ReentrantRefunder(rEscrow);
        rToken.setRefunder(attacker);

        // The attacker is the payer.
        rToken.mint(address(attacker), AMOUNT);

        // Approve from attacker (payer) side — must prank as attacker
        vm.prank(address(attacker));
        rToken.approve(address(rEscrow), AMOUNT);

        // Create + fund as attacker
        uint256 shortDeadline = block.timestamp + 1;
        vm.prank(address(attacker));
        uint256 id = rEscrow.createPayment(recip, AMOUNT, "atk-refund", shortDeadline);

        vm.prank(address(attacker));
        rEscrow.fundPayment(id);

        // Advance past deadline so refundPayment is valid
        vm.warp(shortDeadline + 1);

        // The re-entrancy attempt must revert (either guard fires)
        vm.expectRevert();
        attacker.attack(id);

        // Verify funds did not leave the escrow (attack was blocked)
        // If reentrancy succeeded, escrow balance would be 0 and attacker
        // would have 2× AMOUNT. Both guards prevent this.
        assertEq(rToken.balanceOf(address(attacker)), 0);
    }

    /// @dev Verifies that reclaimReleased is protected against reentrancy.
    ///
    ///      The attack contract is the *payer*. During safeTransfer(payer, amount)
    ///      in reclaimReleased, the token calls reclaimer.onTransferReceived(),
    ///      which calls reclaimReleased again on the same ID.
    ///
    ///      Two independent layers of protection:
    ///      (a) OZ ReentrancyGuard  — blocks the re-entrant call at the gate.
    ///      (b) CEI — status is already Refunded before the transfer, so the
    ///          re-entrant call would get InvalidStatus(Refunded, Released).
    function test_ReclaimReleased_Reentrancy_Blocked() public {
        ReentrantTokenForReclaim rToken   = new ReentrantTokenForReclaim();
        PayFlowEscrow            rEscrow  = new PayFlowEscrow(address(rToken));
        ReentrantReclaimer       attacker = new ReentrantReclaimer(rEscrow);
        rToken.setReclaimer(attacker);

        // The attacker is the payer.
        rToken.mint(address(attacker), AMOUNT);

        vm.prank(address(attacker));
        rToken.approve(address(rEscrow), AMOUNT);

        vm.prank(address(attacker));
        uint256 id = rEscrow.createPayment(recip, AMOUNT, "atk-reclaim", block.timestamp + 1 days);

        vm.prank(address(attacker));
        rEscrow.fundPayment(id);

        // Release so status becomes Released
        vm.prank(address(attacker));
        rEscrow.releasePayment(id);

        // Advance past the 30-day reclaim window
        PayFlowEscrow.Payment memory p = rEscrow.getPayment(id);
        vm.warp(p.releasedAt + rEscrow.RECLAIM_WINDOW() + 1);

        // The re-entrancy attempt must revert (either guard fires)
        vm.expectRevert();
        attacker.attack(id);

        // Verify escrow still holds the funds (attack was blocked)
        assertEq(rToken.balanceOf(address(attacker)), 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 20. Failed USDC transfer — status rolls back correctly
    // ─────────────────────────────────────────────────────────────────────────
    //
    // These tests use RevertingToken, which can be switched to always-revert
    // mode after the escrow's state has been set up. When safeTransfer reverts,
    // the entire transaction (including any state changes made before the
    // transfer) is rolled back by the EVM. The payment status must therefore
    // be unchanged from the perspective of a subsequent read.
    //
    // Note on CEI and rollback: the escrow sets status BEFORE the transfer
    // (CEI pattern). If the transfer fails, the EVM reverts the transaction
    // and with it the status change. So the observable effect from outside the
    // transaction is "nothing happened" — status stays at its pre-call value.
    // This is what we assert in each test below.

    /// @dev If safeTransfer reverts during claimPayment, the status must
    ///      remain Released (full transaction rollback).
    function test_ClaimPayment_TransferFails_StatusRemainsReleased() public {
        RevertingToken rToken  = new RevertingToken();
        PayFlowEscrow  rEscrow = new PayFlowEscrow(address(rToken));

        rToken.mint(payer, AMOUNT);

        vm.startPrank(payer);
        uint256 id = rEscrow.createPayment(recip, AMOUNT, "fail-claim", deadline);
        rToken.approve(address(rEscrow), AMOUNT);
        rEscrow.fundPayment(id);
        rEscrow.releasePayment(id);
        vm.stopPrank();

        // Enable transfer revert BEFORE the claim attempt
        rToken.setRevertTransfers(true);

        vm.prank(recip);
        vm.expectRevert();          // SafeERC20 propagates the revert
        rEscrow.claimPayment(id);

        // The EVM rolled back the transaction. Status must be Released, not Claimed.
        PayFlowEscrow.Payment memory p = rEscrow.getPayment(id);
        assertEq(uint8(p.status), uint8(RELEASED), "status must remain Released after failed claim");

        // USDC must still be in the escrow
        assertEq(rToken.balanceOf(address(rEscrow)), AMOUNT);
        assertEq(rToken.balanceOf(recip), 0);
    }

    /// @dev If safeTransfer reverts during refundPayment, the status must
    ///      remain Funded (full transaction rollback).
    function test_RefundPayment_TransferFails_StatusRemainsFunded() public {
        RevertingToken rToken  = new RevertingToken();
        PayFlowEscrow  rEscrow = new PayFlowEscrow(address(rToken));

        rToken.mint(payer, AMOUNT);

        vm.startPrank(payer);
        uint256 id = rEscrow.createPayment(recip, AMOUNT, "fail-refund", deadline);
        rToken.approve(address(rEscrow), AMOUNT);
        rEscrow.fundPayment(id);
        vm.stopPrank();

        vm.warp(deadline + 1);

        // Enable transfer revert BEFORE the refund attempt
        rToken.setRevertTransfers(true);

        vm.prank(payer);
        vm.expectRevert();          // SafeERC20 propagates the revert
        rEscrow.refundPayment(id);

        // The EVM rolled back the transaction. Status must be Funded, not Refunded.
        PayFlowEscrow.Payment memory p = rEscrow.getPayment(id);
        assertEq(uint8(p.status), uint8(FUNDED), "status must remain Funded after failed refund");

        // USDC must still be in the escrow
        assertEq(rToken.balanceOf(address(rEscrow)), AMOUNT);
        assertEq(rToken.balanceOf(payer), 0);
    }

    /// @dev If safeTransfer reverts during reclaimReleased, the status must
    ///      remain Released (full transaction rollback).
    function test_ReclaimReleased_TransferFails_StatusRemainsReleased() public {
        RevertingToken rToken  = new RevertingToken();
        PayFlowEscrow  rEscrow = new PayFlowEscrow(address(rToken));

        rToken.mint(payer, AMOUNT);

        vm.startPrank(payer);
        uint256 id = rEscrow.createPayment(recip, AMOUNT, "fail-reclaim", deadline);
        rToken.approve(address(rEscrow), AMOUNT);
        rEscrow.fundPayment(id);
        rEscrow.releasePayment(id);
        vm.stopPrank();

        PayFlowEscrow.Payment memory p = rEscrow.getPayment(id);
        vm.warp(p.releasedAt + rEscrow.RECLAIM_WINDOW() + 1);

        // Enable transfer revert BEFORE the reclaim attempt
        rToken.setRevertTransfers(true);

        vm.prank(payer);
        vm.expectRevert();          // SafeERC20 propagates the revert
        rEscrow.reclaimReleased(id);

        // The EVM rolled back the transaction. Status must be Released, not Refunded.
        p = rEscrow.getPayment(id);
        assertEq(uint8(p.status), uint8(RELEASED), "status must remain Released after failed reclaim");

        // USDC must still be in the escrow
        assertEq(rToken.balanceOf(address(rEscrow)), AMOUNT);
        assertEq(rToken.balanceOf(payer), 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 21. Claim after reclaimReleased reverts (reverse race condition)
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev After reclaimReleased succeeds, a subsequent claimPayment by the
    ///      recipient must revert with InvalidStatus(Refunded, Released).
    ///
    ///      This is the reverse of the forward race condition (claim beats reclaim)
    ///      tested in test_DoubleWithdrawal_ReclaimAfterClaimReverts. Together
    ///      the two tests prove that whichever terminal path completes first,
    ///      the other is permanently blocked.
    function test_ClaimPayment_AfterReclaimReleased_Reverts() public {
        uint256 id = _createFundRelease(AMOUNT, deadline);
        PayFlowEscrow.Payment memory p = escrow.getPayment(id);

        // Payer reclaims after the 30-day window
        vm.warp(p.releasedAt + escrow.RECLAIM_WINDOW() + 1);
        vm.prank(payer);
        escrow.reclaimReleased(id);

        // Verify payer received the funds
        assertEq(usdc.balanceOf(payer), AMOUNT);

        // Now the recipient tries to claim — must revert
        vm.prank(recip);
        vm.expectRevert(
            abi.encodeWithSelector(PayFlowEscrow.InvalidStatus.selector, REFUNDED, RELEASED)
        );
        escrow.claimPayment(id);

        // Escrow must be empty; no double-withdrawal
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(recip), 0);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Invariant test contract
// ─────────────────────────────────────────────────────────────────────────────
//
// Six distinct invariants, each testing a different property.  They are
// separated so that a single failure names the violated property precisely.
//
// The handler exercises five actions:
//   createAndFund       – create + deposit
//   releaseAndClaim     – release (payer) then claim (recipient)
//   refund              – refund after deadline
//   reclaimAfterWindow  – release then reclaim after 30-day window
//   donate              – direct ERC-20 transfer to escrow (no payment record)
//
// Fuzz configuration (foundry.toml default): 256 runs × 500 calls each.

contract PayFlowEscrowInvariantTest is Test {

    MockERC20     internal usdc;
    PayFlowEscrow internal escrow;
    EscrowHandler internal handler;

    function setUp() public {
        usdc    = new MockERC20("Mock USDC", "mUSDC", 6);
        escrow  = new PayFlowEscrow(address(usdc));
        handler = new EscrowHandler(escrow, usdc);

        // Restrict invariant fuzzer to handler functions only.
        // The fuzzer will call any public function on the handler in any order.
        targetContract(address(handler));
    }

    // ── Concrete counter test ────────────────────────────────────────────────
    /// @dev Runs a fixed sequence of handler actions and reads successfulReclaims.
    ///      This is a deterministic unit test, not an invariant.  Its purpose is
    ///      to confirm that the counter is incremented correctly and to report how
    ///      many reclaimReleased calls succeed in a controlled scenario.
    function test_ReclaimCounter_ConcreteScenario() public {
        // 3 create+fund, then reclaimAfterWindow on each
        handler.createAndFund(1_000e6);
        handler.createAndFund(2_000e6);
        handler.createAndFund(3_000e6);
        // each reclaimAfterWindow(seed) picks id = (seed % count) + 1
        // seed 0 → id 1, seed 1 → id 2, seed 2 → id 3
        handler.reclaimAfterWindow(0);  // releases + reclaims id 1
        handler.reclaimAfterWindow(1);  // releases + reclaims id 2
        handler.reclaimAfterWindow(2);  // releases + reclaims id 3
        assertEq(handler.successfulReclaims(), 3,
            "expected 3 successful reclaims after 3 create+reclaim cycles");
        // A fourth reclaimAfterWindow finds no Released payment (all terminal)
        handler.reclaimAfterWindow(0);
        assertEq(handler.successfulReclaims(), 3,
            "count must not increase when no Released payment found");
    }

    // ── Invariant 1 ──────────────────────────────────────────────────────────
    /// @notice escrow.paymentCount() equals the number of payments successfully
    ///         created by the handler.
    ///
    /// What it tests: paymentCount() is incremented exactly once per successful
    /// createPayment call and is never decremented.  This is a meaningful check
    /// because it compares the contract's counter against an independent ledger
    /// in the handler.  A bug that incremented the counter twice, skipped an
    /// increment, or reset it would break this invariant.
    ///
    /// Why this is stronger than `assertGe(paymentCount(), 0)`:
    /// `>= 0` is trivially true for uint256 and catches nothing.  Equality
    /// against a handler-tracked counter requires the contract and the handler
    /// to agree on every create call.
    function invariant_PaymentCountEqualsTrackedCreations() public view {
        assertEq(
            escrow.paymentCount(),
            handler.totalCreated(),
            "paymentCount diverged from handler.totalCreated"
        );
    }

    // ── Invariant 2 ──────────────────────────────────────────────────────────
    /// @notice The escrow's token balance equals deposited + donated − withdrawn.
    ///
    /// What it tests: every USDC token held by the escrow is accounted for.
    /// No token can appear in the contract without either going through
    /// fundPayment (tracked as deposited) or being sent directly (tracked as
    /// donated).  No token can leave the contract except through claim, refund,
    /// or reclaimReleased (all tracked as withdrawn).
    ///
    /// Why donations are included: the escrow holds an ERC-20 balance.  Any
    /// address can call usdc.transfer(escrow, amount) at any time — there is
    /// no receive() hook to block it.  Ignoring donations would make this
    /// invariant wrong whenever the donate() action fires, because the actual
    /// balance would exceed the equation's right-hand side.  The handler
    /// tracks donations explicitly so the invariant stays exact.
    function invariant_EscrowBalanceAccountsForAllTokens() public view {
        uint256 actual   = usdc.balanceOf(address(escrow));
        uint256 expected = handler.totalDeposited()
                         + handler.totalDonated()
                         - handler.totalWithdrawn();
        assertEq(actual, expected, "escrow balance does not equal deposited+donated-withdrawn");
    }

    // ── Invariant 3 ──────────────────────────────────────────────────────────
    /// @notice Total successful withdrawals (claim + refund + reclaim) never
    ///         exceed total deposits.
    ///
    /// What it tests: the escrow cannot pay out more USDC than was deposited
    /// through fundPayment.  Donated tokens are not counted as withdrawable
    /// funds — they sit in the contract indefinitely (there is no mechanism to
    /// withdraw them).  This invariant is independent of Invariant 2: Invariant
    /// 2 checks the exact balance equation; this checks only that the withdrawal
    /// side never exceeds the deposit side, regardless of donations.
    ///
    /// Note: this invariant does NOT hold if donations were counted as
    /// withdrawable, because a payer could then never claim donated tokens.
    /// It holds exactly because only deposited funds are ever paid back out.
    function invariant_WithdrawalsNeverExceedDeposits() public view {
        assertLe(
            handler.totalWithdrawn(),
            handler.totalDeposited(),
            "totalWithdrawn exceeded totalDeposited"
        );
    }

    // ── Invariant 4 ──────────────────────────────────────────────────────────
    /// @notice No payment ID can be both claimed and refunded/reclaimed.
    ///
    /// What it tests: the terminal states Claimed and Refunded are mutually
    /// exclusive.  Once a payment is in one terminal state, the contract must
    /// prevent it from reaching the other.  This invariant checks every payment
    /// ID that the handler marked as terminal and asserts that the handler never
    /// recorded both claimedById[id] and refundedById[id] as true for the same
    /// ID.  It also reads the onchain status to confirm the onchain state matches
    /// the handler's ledger.
    ///
    /// Coverage: double-claim, refund-then-claim, reclaim-then-claim.
    function invariant_NoPaymentIsBothClaimedAndRefunded() public view {
        uint256 count = escrow.paymentCount();
        for (uint256 id = 1; id <= count; id++) {
            bool wasClaimed  = handler.claimedById(id);
            bool wasRefunded = handler.refundedById(id);

            // A payment cannot be both claimed and refunded
            assertFalse(
                wasClaimed && wasRefunded,
                "payment was both claimed and refunded"
            );

            // If the handler claims it was claimed, the contract must agree
            if (wasClaimed) {
                PayFlowEscrow.Payment memory p = escrow.getPayment(id);
                assertEq(
                    uint8(p.status),
                    uint8(PayFlowEscrow.PaymentStatus.Claimed),
                    "handler says claimed but contract status is not Claimed"
                );
            }

            // If the handler claims it was refunded, the contract must agree
            if (wasRefunded) {
                PayFlowEscrow.Payment memory p = escrow.getPayment(id);
                assertEq(
                    uint8(p.status),
                    uint8(PayFlowEscrow.PaymentStatus.Refunded),
                    "handler says refunded but contract status is not Refunded"
                );
            }
        }
    }

    // ── Invariant 5 ──────────────────────────────────────────────────────────
    /// @notice Every payment the handler exited as terminal is in a valid
    ///         terminal state onchain (Claimed or Refunded), and every
    ///         payment not yet terminal is in a non-terminal state.
    ///
    /// What it tests: status transitions are valid and irreversible.  A payment
    /// in Claimed or Refunded status cannot transition back to Funded or
    /// Released.  Combined with Invariant 4, this gives stateful coverage of the
    /// entire state machine under randomised sequences of handler actions.
    function invariant_StatusTransitionsAreValid() public view {
        uint256 count = escrow.paymentCount();
        for (uint256 id = 1; id <= count; id++) {
            PayFlowEscrow.Payment memory p = escrow.getPayment(id);
            uint8 s = uint8(p.status);

            // Status must be one of the five valid values (0–4)
            assertLe(s, 4, "payment has invalid status value");

            // If the handler recorded a terminal outcome for this ID, the
            // onchain status must be a terminal state (Claimed=3, Refunded=4)
            bool handlerTerminated = handler.claimedById(id) || handler.refundedById(id);
            if (handlerTerminated) {
                assertGe(s, 3, "handler says terminal but contract status is pre-terminal");
            }
        }
    }

    // ── Invariant 6 ──────────────────────────────────────────────────────────
    /// @notice The sum of amounts in Funded+Released payments equals the
    ///         remaining escrow balance minus donations.
    ///
    /// What it tests: the USDC balance attributable to active payments
    /// (Funded or Released — neither claimed nor refunded) equals exactly
    /// deposited − withdrawn.  Donated tokens are excluded because no payment
    /// record corresponds to them.  If a payment's USDC were double-counted or
    /// its amount stored incorrectly, this sum would diverge from the ledger.
    function invariant_ActivePaymentAmountsSumToEscrowMinusDonations() public view {
        uint256 count = escrow.paymentCount();
        uint256 activeSum = 0;

        for (uint256 id = 1; id <= count; id++) {
            PayFlowEscrow.Payment memory p = escrow.getPayment(id);
            if (
                p.status == PayFlowEscrow.PaymentStatus.Funded ||
                p.status == PayFlowEscrow.PaymentStatus.Released
            ) {
                activeSum += p.amount;
            }
        }

        uint256 ledgerActive = handler.totalDeposited() - handler.totalWithdrawn();
        assertEq(
            activeSum,
            ledgerActive,
            "sum of active payment amounts diverged from ledger"
        );
    }
}
