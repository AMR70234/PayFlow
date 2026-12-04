// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2TestBase} from "./PayFlowEscrowV2.Base.t.sol";

/// @notice openDispute, resolve and withdrawResolved.
contract PayFlowEscrowV2DisputeTest is V2TestBase {
    // ── openDispute ──────────────────────────────────────────────────────────
    function test_OpenDispute_ByPayer() public {
        uint256 id = _fundedArb();
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.DisputeOpened(id, payer);
        _dispute(id);
        E.Payment memory p = _p(id);
        assertTrue(p.status == DISPUTED);
        assertEq(p.disputedAt, block.timestamp);
        assertEq(p.arbiterSince, block.timestamp);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT, "funds stay locked");
    }

    function test_OpenDispute_ByRecipient() public {
        uint256 id = _fundedArb();
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.DisputeOpened(id, recipient);
        vm.prank(recipient);
        escrow.openDispute(id);
        assertTrue(_st(id) == DISPUTED);
    }

    function test_OpenDispute_RevertsForStrangersAndArbiter() public {
        uint256 id = _fundedArb();
        address[3] memory callers = [stranger, arbiter, arbiter2];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.openDispute(id);
        }
        assertTrue(_st(id) == FUNDED);
    }

    function test_OpenDispute_RevertsWhenCreated() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        vm.prank(payer);
        _xStatus(CREATED, FUNDED);
        escrow.openDispute(id);
    }

    function test_OpenDispute_RevertsWhenReleased() public {
        uint256 id = _fundedArb();
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.prank(recipient);
        _xStatus(RELEASED, FUNDED);
        escrow.openDispute(id);
    }

    function test_OpenDispute_RevertsWhenClaimed() public {
        uint256 id = _fundedArb();
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.prank(recipient);
        escrow.claimPayment(id);
        vm.prank(payer);
        _xStatus(CLAIMED, FUNDED);
        escrow.openDispute(id);
    }

    function test_OpenDispute_RevertsWhenRefunded() public {
        uint256 id = _fundedArb();
        vm.warp(_p(id).deadline + 1);
        vm.prank(payer);
        escrow.refundPayment(id);
        vm.prank(recipient);
        _xStatus(REFUNDED, FUNDED);
        escrow.openDispute(id);
    }

    function test_OpenDispute_RevertsWhenAlreadyDisputedOrResolved() public {
        uint256 id = _disputed();
        vm.prank(recipient);
        _xStatus(DISPUTED, FUNDED);
        escrow.openDispute(id);
        _resolve(id, 5000);
        vm.prank(payer);
        _xStatus(RESOLVED, FUNDED);
        escrow.openDispute(id);
    }

    function test_OpenDispute_RevertsForUnknownPayment() public {
        vm.prank(payer);
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.openDispute(42);
    }

    function test_Disputed_CannotBeRefundedReleasedClaimedOrReclaimed() public {
        uint256 id = _disputed();
        vm.warp(block.timestamp + 60 days); // past deadline and reclaim window
        vm.startPrank(payer);
        _xStatus(DISPUTED, FUNDED);
        escrow.refundPayment(id);
        _xStatus(DISPUTED, FUNDED);
        escrow.releasePayment(id);
        _xStatus(DISPUTED, RELEASED);
        escrow.reclaimReleased(id);
        vm.stopPrank();
        vm.startPrank(recipient);
        _xStatus(DISPUTED, RELEASED);
        escrow.claimPayment(id);
        vm.stopPrank();
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
    }

    function test_Disputed_CannotBeFundedOrRearbitrated() public {
        uint256 id = _disputed();
        vm.prank(payer);
        _xStatus(DISPUTED, CREATED);
        escrow.fundPayment(id);
        vm.prank(recipient);
        _xStatus(DISPUTED, CREATED);
        escrow.acceptArbiter(id, arbiter);
    }

    // ── resolve ──────────────────────────────────────────────────────────────
    function test_Resolve_SplitsAndEmitsAndMovesNoTokens() public {
        uint256 id = _disputed();
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.PaymentResolved(id, arbiter, 3000, 70e6, 30e6);
        _resolve(id, 3000);
        E.Payment memory p = _p(id);
        assertTrue(p.status == RESOLVED);
        assertEq(p.recipientOwed, 30e6);
        assertEq(p.payerOwed, 70e6);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        assertEq(usdc.balanceOf(arbiter), 0);
    }

    function test_Resolve_ZeroBps_AllToPayer() public {
        uint256 id = _resolved(0);
        assertEq(_p(id).recipientOwed, 0);
        assertEq(_p(id).payerOwed, AMOUNT);
    }

    function test_Resolve_FullBps_AllToRecipient() public {
        uint256 id = _resolved(10000);
        assertEq(_p(id).recipientOwed, AMOUNT);
        assertEq(_p(id).payerOwed, 0);
    }

    function test_Resolve_OddAmountRoundsRecipientDown() public {
        uint256 id = _disputedAmt(101);
        _resolve(id, 5000);
        assertEq(_p(id).recipientOwed, 50);
        assertEq(_p(id).payerOwed, 51);
        uint256 id2 = _disputedAmt(1);
        _resolve(id2, 9999);
        assertEq(_p(id2).recipientOwed, 0);
        assertEq(_p(id2).payerOwed, 1);
    }

    function test_Resolve_RevertsAboveBps() public {
        uint256 id = _disputed();
        vm.prank(arbiter);
        vm.expectRevert(E.InvalidBasisPoints.selector);
        escrow.resolve(id, 10001);
        vm.prank(arbiter);
        vm.expectRevert(E.InvalidBasisPoints.selector);
        escrow.resolve(id, type(uint256).max);
        assertTrue(_st(id) == DISPUTED);
    }

    function test_Resolve_OnlyCurrentArbiter() public {
        uint256 id = _disputed();
        address[4] memory callers = [payer, recipient, arbiter2, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.resolve(id, 5000);
        }
        assertTrue(_st(id) == DISPUTED);
    }

    function test_Resolve_RevertsWhenNotDisputed() public {
        uint256 id = _fundedArb();
        vm.prank(arbiter);
        _xStatus(FUNDED, DISPUTED);
        escrow.resolve(id, 5000);
    }

    function test_Resolve_RevertsOnSecondResolution() public {
        uint256 id = _resolved(5000);
        vm.prank(arbiter);
        _xStatus(RESOLVED, DISPUTED);
        escrow.resolve(id, 10000);
    }

    function test_Resolve_ArbiterOfOnePaymentCannotResolveAnother() public {
        uint256 idA = _disputed(); // arbiter
        vm.prank(payer);
        uint256 idB = escrow.createPayment(recipient, AMOUNT, "b", block.timestamp + 7 days, arbiter2);
        _accept(idB, arbiter2);
        _fund(idB);
        _dispute(idB);
        vm.prank(arbiter2);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.resolve(idA, 5000);
        vm.prank(arbiter);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.resolve(idB, 5000);
    }

    // ── withdrawResolved ─────────────────────────────────────────────────────
    function test_Withdraw_EachPartyIndependently() public {
        uint256 id = _resolved(3000);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.ResolvedWithdrawn(id, recipient, 30e6);
        vm.prank(recipient);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(recipient), 30e6);
        assertEq(_p(id).recipientOwed, 0);
        assertEq(_p(id).payerOwed, 70e6, "payer share untouched");

        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.ResolvedWithdrawn(id, payer, 70e6);
        vm.prank(payer);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(payer), START_BAL - AMOUNT + 70e6);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertTrue(_st(id) == RESOLVED);
    }

    function test_Withdraw_PayerFirstThenRecipient() public {
        uint256 id = _resolved(2500);
        vm.prank(payer);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(address(escrow)), 25e6);
        vm.prank(recipient);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(recipient), 25e6);
    }

    function test_Withdraw_NoDoubleWithdrawal() public {
        uint256 id = _resolved(3000);
        vm.prank(recipient);
        escrow.withdrawResolved(id);
        vm.prank(recipient);
        vm.expectRevert(E.NothingToWithdraw.selector);
        escrow.withdrawResolved(id);
        vm.prank(payer);
        escrow.withdrawResolved(id);
        vm.prank(payer);
        vm.expectRevert(E.NothingToWithdraw.selector);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(recipient), 30e6);
    }

    function test_Withdraw_ZeroShareReverts() public {
        uint256 idZeroRecipient = _resolved(0);
        vm.prank(recipient);
        vm.expectRevert(E.NothingToWithdraw.selector);
        escrow.withdrawResolved(idZeroRecipient);
        vm.prank(payer);
        escrow.withdrawResolved(idZeroRecipient);

        uint256 idZeroPayer = _resolved(10000);
        vm.prank(payer);
        vm.expectRevert(E.NothingToWithdraw.selector);
        escrow.withdrawResolved(idZeroPayer);
        vm.prank(recipient);
        escrow.withdrawResolved(idZeroPayer);
    }

    function test_Withdraw_OnlyParties() public {
        uint256 id = _resolved(5000);
        address[2] memory callers = [arbiter, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.withdrawResolved(id);
        }
        assertEq(usdc.balanceOf(arbiter), 0);
    }

    function test_Withdraw_RevertsWhenNotResolved() public {
        uint256 id = _disputed();
        vm.prank(payer);
        _xStatus(DISPUTED, RESOLVED);
        escrow.withdrawResolved(id);
        uint256 id2 = _create(address(0));
        vm.prank(payer);
        _xStatus(CREATED, RESOLVED);
        escrow.withdrawResolved(id2);
    }

    function test_Withdraw_BlockedRecipientDoesNotBlockPayer() public {
        uint256 id = _resolved(4000);
        usdc.setBlocked(recipient, true);
        vm.prank(recipient);
        vm.expectRevert(bytes("blocked"));
        escrow.withdrawResolved(id);
        assertEq(_p(id).recipientOwed, 40e6, "failed withdrawal leaves the share intact");

        vm.prank(payer);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(payer), START_BAL - AMOUNT + 60e6);
        assertEq(usdc.balanceOf(address(escrow)), 40e6);

        usdc.setBlocked(recipient, false); // later the recipient can still pull their share
        vm.prank(recipient);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(recipient), 40e6);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_Withdraw_BlockedPayerDoesNotBlockRecipient() public {
        uint256 id = _resolved(4000);
        usdc.setBlocked(payer, true);
        vm.prank(payer);
        vm.expectRevert(bytes("blocked"));
        escrow.withdrawResolved(id);
        assertEq(_p(id).payerOwed, 60e6);
        vm.prank(recipient);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(recipient), 40e6);
        assertEq(usdc.balanceOf(address(escrow)), 60e6);
    }

    function test_Resolved_CannotBeRefundedReleasedClaimedReclaimedOrDisputed() public {
        uint256 id = _resolved(5000);
        vm.warp(block.timestamp + 60 days);
        vm.startPrank(payer);
        _xStatus(RESOLVED, FUNDED);
        escrow.refundPayment(id);
        _xStatus(RESOLVED, FUNDED);
        escrow.releasePayment(id);
        _xStatus(RESOLVED, RELEASED);
        escrow.reclaimReleased(id);
        _xStatus(RESOLVED, DISPUTED);
        escrow.fallbackSplit(id);
        vm.stopPrank();
        vm.prank(recipient);
        _xStatus(RESOLVED, RELEASED);
        escrow.claimPayment(id);
    }
}
