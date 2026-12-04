// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Vm} from "forge-std/Vm.sol";
import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2TestBase} from "./PayFlowEscrowV2.Base.t.sol";

/// @notice v1 behaviour of PayFlowEscrowV2 for payments WITHOUT an arbiter.
contract PayFlowEscrowV2Test is V2TestBase {
    // ── constructor ──────────────────────────────────────────────────────────
    function test_Constructor_StoresUsdcAndConstants() public view {
        assertEq(address(escrow.usdc()), address(usdc));
        assertEq(escrow.RECLAIM_WINDOW(), 30 days);
        assertEq(escrow.MAX_DESCRIPTION_LENGTH(), 280);
        assertEq(escrow.DECISION_PERIOD(), 14 days);
        assertEq(escrow.FALLBACK_PERIOD(), 28 days);
        assertEq(escrow.BPS(), 10000);
        assertEq(escrow.paymentCount(), 0);
    }

    function test_Constructor_RevertsOnZeroAddress() public {
        vm.expectRevert(E.InvalidUsdcAddress.selector);
        new E(address(0));
    }

    function test_Constructor_RevertsOnAddressWithoutCode() public {
        address eoa = makeAddr("eoa");
        vm.expectRevert(E.InvalidUsdcAddress.selector);
        new E(eoa);
    }

    // ── createPayment ────────────────────────────────────────────────────────
    function test_Create_StoresPaymentAndEmitsOnlyCreated() public {
        vm.expectEmit(true, true, true, true, address(escrow));
        emit E.PaymentCreated(1, payer, recipient, AMOUNT, "invoice", block.timestamp + 7 days);
        vm.recordLogs();
        uint256 id = _create(address(0));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1, "no ArbiterProposed for zero arbiter");

        assertEq(id, 1);
        E.Payment memory p = _p(id);
        assertEq(p.id, 1);
        assertEq(p.payer, payer);
        assertEq(p.recipient, recipient);
        assertEq(p.amount, AMOUNT);
        assertEq(p.description, "invoice");
        assertEq(p.deadline, block.timestamp + 7 days);
        assertTrue(p.status == CREATED);
        assertEq(p.createdAt, block.timestamp);
        assertEq(p.releasedAt, 0);
        assertEq(p.arbiter, address(0));
        assertFalse(p.arbiterAccepted);
        assertEq(p.arbiterSince, 0);
        assertEq(p.disputedAt, 0);
        assertEq(p.pendingArbiter, address(0));
        assertEq(p.payerOwed, 0);
        assertEq(p.recipientOwed, 0);
        assertEq(escrow.paymentCount(), 1);
    }

    function test_Create_IdsIncrement() public {
        assertEq(_create(address(0)), 1);
        assertEq(_create(address(0)), 2);
        assertEq(_create(address(0)), 3);
        assertEq(escrow.paymentCount(), 3);
    }

    function test_Create_RevertsOnZeroRecipient() public {
        vm.prank(payer);
        vm.expectRevert(E.InvalidRecipient.selector);
        escrow.createPayment(address(0), AMOUNT, "x", block.timestamp + 1, address(0));
    }

    function test_Create_RevertsWhenRecipientIsPayer() public {
        vm.prank(payer);
        vm.expectRevert(E.InvalidRecipient.selector);
        escrow.createPayment(payer, AMOUNT, "x", block.timestamp + 1, address(0));
    }

    function test_Create_RevertsOnZeroAmount() public {
        vm.prank(payer);
        vm.expectRevert(E.ZeroAmount.selector);
        escrow.createPayment(recipient, 0, "x", block.timestamp + 1, address(0));
    }

    function test_Create_RevertsWhenDeadlineNotInFuture() public {
        vm.startPrank(payer);
        vm.expectRevert(E.InvalidDeadline.selector);
        escrow.createPayment(recipient, AMOUNT, "x", block.timestamp, address(0));
        vm.expectRevert(E.InvalidDeadline.selector);
        escrow.createPayment(recipient, AMOUNT, "x", block.timestamp - 1, address(0));
        vm.stopPrank();
    }

    function test_Create_DescriptionLimit() public {
        vm.startPrank(payer);
        uint256 id = escrow.createPayment(recipient, AMOUNT, _desc(280), block.timestamp + 1, address(0));
        assertEq(bytes(escrow.getPayment(id).description).length, 280);
        escrow.createPayment(recipient, AMOUNT, "", block.timestamp + 1, address(0)); // empty is fine
        vm.expectRevert(E.DescriptionTooLong.selector);
        escrow.createPayment(recipient, AMOUNT, _desc(281), block.timestamp + 1, address(0));
        vm.stopPrank();
    }

    // ── fundPayment ──────────────────────────────────────────────────────────
    function test_Fund_PullsUsdcAndEmits() public {
        uint256 id = _create(address(0));
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.PaymentFunded(id, payer, AMOUNT);
        _fund(id);
        assertTrue(_st(id) == FUNDED);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        assertEq(usdc.balanceOf(payer), START_BAL - AMOUNT);
    }

    function test_Fund_RevertsForNonPayer() public {
        uint256 id = _create(address(0));
        vm.prank(recipient);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.fundPayment(id);
        vm.prank(stranger);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.fundPayment(id);
    }

    function test_Fund_RevertsWhenAlreadyFunded() public {
        uint256 id = _funded();
        _xStatus(FUNDED, CREATED);
        vm.prank(payer);
        escrow.fundPayment(id);
    }

    function test_Fund_DeadlineBoundary() public {
        uint256 id = _create(address(0));
        uint256 dl = _p(id).deadline;
        vm.warp(dl + 1);
        vm.prank(payer);
        vm.expectRevert(E.DeadlineExpired.selector);
        escrow.fundPayment(id);
        // exactly at the deadline funding is still allowed
        vm.warp(dl);
        _fund(id);
        assertTrue(_st(id) == FUNDED);
    }

    function test_Fund_RevertsOnNonexistentPayment() public {
        vm.startPrank(payer);
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.fundPayment(0);
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.fundPayment(1);
        vm.stopPrank();
    }

    // ── releasePayment / claimPayment ────────────────────────────────────────
    function test_Release_SetsStatusAndEmits() public {
        uint256 id = _funded();
        vm.expectEmit(true, true, true, true, address(escrow));
        emit E.PaymentReleased(id, payer, recipient);
        vm.prank(payer);
        escrow.releasePayment(id);
        assertTrue(_st(id) == RELEASED);
        assertEq(_p(id).releasedAt, block.timestamp);
    }

    function test_Release_WorksAfterDeadline() public {
        uint256 id = _funded();
        vm.warp(_p(id).deadline + 5 days);
        vm.prank(payer);
        escrow.releasePayment(id);
        assertTrue(_st(id) == RELEASED);
    }

    function test_Release_RevertsForNonPayerAndWrongStatus() public {
        uint256 id = _create(address(0));
        vm.prank(payer);
        _xStatus(CREATED, FUNDED);
        escrow.releasePayment(id);
        _fund(id);
        vm.prank(recipient);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.releasePayment(id);
    }

    function test_Claim_PaysRecipientAndEmits() public {
        uint256 id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.PaymentClaimed(id, recipient, AMOUNT);
        vm.prank(recipient);
        escrow.claimPayment(id);
        assertTrue(_st(id) == CLAIMED);
        assertEq(usdc.balanceOf(recipient), AMOUNT);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_Claim_Reverts() public {
        uint256 id = _funded();
        vm.prank(recipient);
        _xStatus(FUNDED, RELEASED);
        escrow.claimPayment(id);
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.prank(payer);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.claimPayment(id);
        vm.prank(stranger);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.claimPayment(id);
        vm.prank(recipient);
        escrow.claimPayment(id);
        vm.prank(recipient);
        _xStatus(CLAIMED, RELEASED);
        escrow.claimPayment(id); // no double claim
    }

    // ── refundPayment ────────────────────────────────────────────────────────
    function test_Refund_AfterDeadlineReturnsFundsAndEmits() public {
        uint256 id = _funded();
        vm.warp(_p(id).deadline + 1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.PaymentRefunded(id, payer, AMOUNT);
        vm.prank(payer);
        escrow.refundPayment(id);
        assertTrue(_st(id) == REFUNDED);
        assertEq(usdc.balanceOf(payer), START_BAL);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_Refund_RevertsAtOrBeforeDeadline() public {
        uint256 id = _funded();
        vm.prank(payer);
        vm.expectRevert(E.DeadlineNotPassed.selector);
        escrow.refundPayment(id);
        vm.warp(_p(id).deadline); // exactly at the deadline: still not refundable
        vm.prank(payer);
        vm.expectRevert(E.DeadlineNotPassed.selector);
        escrow.refundPayment(id);
    }

    function test_Refund_RevertsForNonPayerWrongStatusAndTwice() public {
        uint256 id = _create(address(0));
        vm.prank(payer);
        _xStatus(CREATED, FUNDED);
        escrow.refundPayment(id);
        _fund(id);
        vm.warp(_p(id).deadline + 1);
        vm.prank(recipient);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.refundPayment(id);
        vm.prank(payer);
        escrow.refundPayment(id);
        vm.prank(payer);
        _xStatus(REFUNDED, FUNDED);
        escrow.refundPayment(id);
    }

    function test_Refund_RevertsOnReleasedPayment() public {
        uint256 id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.warp(_p(id).deadline + 1);
        vm.prank(payer);
        _xStatus(RELEASED, FUNDED);
        escrow.refundPayment(id);
    }

    // ── reclaimReleased ──────────────────────────────────────────────────────
    function _released() internal returns (uint256 id) {
        id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
    }

    function test_Reclaim_After30DaysReturnsFundsAndEmits() public {
        uint256 id = _released();
        vm.warp(_p(id).releasedAt + 30 days); // exactly 30 days works
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.PaymentReclaimed(id, payer, AMOUNT);
        vm.prank(payer);
        escrow.reclaimReleased(id);
        assertTrue(_st(id) == REFUNDED);
        assertEq(usdc.balanceOf(payer), START_BAL);
        vm.prank(recipient);
        _xStatus(REFUNDED, RELEASED);
        escrow.claimPayment(id);
    }

    function test_Reclaim_RevertsBeforeWindow() public {
        uint256 id = _released();
        vm.warp(_p(id).releasedAt + 30 days - 1);
        vm.prank(payer);
        vm.expectRevert(E.ReclaimWindowNotOpen.selector);
        escrow.reclaimReleased(id);
    }

    function test_Reclaim_RevertsForNonPayerWrongStatusAndAfterClaim() public {
        uint256 id = _funded();
        vm.warp(block.timestamp + 40 days);
        vm.prank(payer);
        _xStatus(FUNDED, RELEASED);
        escrow.reclaimReleased(id);
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.warp(block.timestamp + 30 days);
        vm.prank(recipient);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.reclaimReleased(id);
        vm.prank(recipient);
        escrow.claimPayment(id);
        vm.prank(payer);
        _xStatus(CLAIMED, RELEASED);
        escrow.reclaimReleased(id);
    }

    // ── pagination / views ───────────────────────────────────────────────────
    function test_Pagination() public {
        for (uint256 i = 0; i < 5; i++) _create(address(0));
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(payer, 1, 2);
        assertEq(total, 5);
        assertEq(ids.length, 2);
        assertEq(ids[0], 2);
        assertEq(ids[1], 3);
        (ids, total) = escrow.getRecipientPaymentsPaginated(recipient, 3, 10); // shorter slice
        assertEq(total, 5);
        assertEq(ids.length, 2);
        assertEq(ids[1], 5);
        (ids,) = escrow.getPayerPaymentsPaginated(payer, 0, 0);
        assertEq(ids.length, 0);
        uint256[] memory all = escrow.getPayerPayments(payer);
        assertEq(all.length, 5);
        assertEq(escrow.getRecipientPayments(recipient).length, 5);
        assertEq(escrow.getPayerPayments(stranger).length, 0);
    }

    function test_Pagination_OffsetOutOfRangeReverts() public {
        _create(address(0));
        vm.expectRevert(E.InvalidPaginationOffset.selector);
        escrow.getPayerPaymentsPaginated(payer, 1, 1);
        vm.expectRevert(E.InvalidPaginationOffset.selector);
        escrow.getRecipientPaymentsPaginated(recipient, 7, 1);
    }

    function test_Pagination_EmptyListReturnsEmpty() public view {
        (uint256[] memory ids, uint256 total) = escrow.getPayerPaymentsPaginated(stranger, 0, 5);
        assertEq(ids.length, 0);
        assertEq(total, 0);
        (ids, total) = escrow.getRecipientPaymentsPaginated(stranger, 9, 5); // empty list never reverts
        assertEq(total, 0);
    }

    function test_GetPayment_RevertsOnUnknownId() public {
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.getPayment(1);
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.decisionDeadline(0);
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.fallbackAvailableAt(3);
    }

    // ── no arbiter: never disputable ─────────────────────────────────────────
    function test_NoArbiter_CannotBeDisputed() public {
        uint256 id = _funded();
        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.openDispute(id);
        vm.prank(recipient);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.openDispute(id);
        assertTrue(_st(id) == FUNDED);
    }

    function test_NoArbiter_NoDisputeEntryPointsWork() public {
        uint256 id = _funded();
        // address(0) "is" the arbiter of a no-arbiter payment, but the status guard still blocks it
        vm.prank(address(0));
        _xStatus(FUNDED, DISPUTED);
        escrow.resolve(id, 5000);
        vm.prank(payer);
        _xStatus(FUNDED, DISPUTED);
        escrow.fallbackSplit(id);
        vm.prank(payer);
        _xStatus(FUNDED, DISPUTED);
        escrow.proposeReplacementArbiter(id, arbiter);
        vm.prank(payer);
        _xStatus(FUNDED, RESOLVED);
        escrow.withdrawResolved(id);
    }

    function test_NoArbiter_AcceptArbiterReverts() public {
        uint256 id = _create(address(0));
        vm.prank(recipient);
        vm.expectRevert(E.NoArbiterProposed.selector);
        escrow.acceptArbiter(id, address(0));
    }

    function test_NoArbiter_FullLifecycleLeavesNoShares() public {
        uint256 id = _released();
        vm.prank(recipient);
        escrow.claimPayment(id);
        E.Payment memory p = _p(id);
        assertEq(p.payerOwed, 0);
        assertEq(p.recipientOwed, 0);
        assertEq(p.disputedAt, 0);
        assertEq(escrow.decisionDeadline(id), 0);
        assertEq(escrow.fallbackAvailableAt(id), 0);
    }
}
