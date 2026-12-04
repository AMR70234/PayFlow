// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2TestBase} from "./PayFlowEscrowV2.Base.t.sol";

/// @notice Fuzzing of the share math and of the time boundaries.
contract PayFlowEscrowV2FuzzTest is V2TestBase {
    function _checkSplit(uint256 id, uint256 amount, uint256 expRecipient) internal {
        E.Payment memory p = _p(id);
        assertEq(p.recipientOwed, expRecipient, "recipient share");
        assertEq(p.payerOwed, amount - expRecipient, "payer share is the remainder");
        assertEq(p.recipientOwed + p.payerOwed, amount, "shares sum to amount");
        assertTrue(p.status == RESOLVED);
        assertEq(usdc.balanceOf(address(escrow)), amount, "resolve moves no tokens");
    }

    function _withdrawBoth(uint256 id, uint256 amount, uint256 expRecipient) internal {
        uint256 payerShare = amount - expRecipient;
        if (expRecipient > 0) {
            vm.prank(recipient);
            escrow.withdrawResolved(id);
        }
        if (payerShare > 0) {
            vm.prank(payer);
            escrow.withdrawResolved(id);
        }
        assertEq(usdc.balanceOf(recipient), expRecipient);
        assertEq(usdc.balanceOf(payer), payerShare);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    // amount in [1, 2^128], bps in [0, 10000]
    function testFuzz_Resolve_ShareMathMatchesFullPrecision(uint256 amount, uint256 bps) public {
        amount = bound(amount, 1, uint256(1) << 128);
        bps = bound(bps, 0, 10000);
        uint256 id = _disputedAmt(amount);
        _resolve(id, bps);
        uint256 expected = Math.mulDiv(amount, bps, 10000);
        _checkSplit(id, amount, expected);
        _withdrawBoth(id, amount, expected);
    }

    // The contract avoids overflow of amount * bps: check it over the entire uint256 range.
    function testFuzz_Resolve_ShareMathFullUint256Range(uint256 amount, uint256 bps) public {
        amount = bound(amount, 1, type(uint256).max);
        bps = bound(bps, 0, 10000);
        uint256 id = _disputedAmt(amount);
        _resolve(id, bps);
        _checkSplit(id, amount, Math.mulDiv(amount, bps, 10000));
    }

    function testFuzz_Resolve_RevertsForBpsAbove10000(uint256 bps) public {
        bps = bound(bps, 10001, type(uint256).max);
        uint256 id = _disputed();
        vm.prank(arbiter);
        vm.expectRevert(E.InvalidBasisPoints.selector);
        escrow.resolve(id, bps);
        assertTrue(_st(id) == DISPUTED);
    }

    function testFuzz_Resolve_RecipientShareMonotonicInBps(uint256 amount, uint256 bpsA, uint256 bpsB) public {
        amount = bound(amount, 1, uint256(1) << 128);
        bpsA = bound(bpsA, 0, 10000);
        bpsB = bound(bpsB, bpsA, 10000);
        uint256 a = _disputedAmt(amount);
        _resolve(a, bpsA);
        uint256 b = _disputedAmt(amount);
        _resolve(b, bpsB);
        assertLe(_p(a).recipientOwed, _p(b).recipientOwed);
        assertGe(_p(a).payerOwed, _p(b).payerOwed);
    }

    function testFuzz_Fallback_FiftyFiftyWithPayerRemainder(uint256 amount) public {
        amount = bound(amount, 1, type(uint256).max);
        uint256 id = _disputedAmt(amount);
        skip(28 days);
        vm.prank(recipient);
        escrow.fallbackSplit(id);
        _checkSplit(id, amount, amount / 2);
        assertGe(_p(id).payerOwed, _p(id).recipientOwed);
        assertLe(_p(id).payerOwed - _p(id).recipientOwed, 1);
    }

    function testFuzz_Timing_ReplacementProposalBoundary(uint256 dt) public {
        dt = bound(dt, 0, 100 days);
        uint256 id = _disputed();
        uint256 t0 = block.timestamp;
        skip(dt);
        vm.prank(payer);
        if (dt < 14 days) {
            vm.expectRevert(abi.encodeWithSelector(E.DecisionPeriodNotOver.selector, t0 + 14 days));
            escrow.proposeReplacementArbiter(id, arbiter2);
            assertEq(_p(id).pendingArbiter, address(0));
        } else {
            escrow.proposeReplacementArbiter(id, arbiter2);
            assertEq(_p(id).pendingArbiter, arbiter2);
        }
    }

    function testFuzz_Timing_FallbackBoundary(uint256 dt) public {
        dt = bound(dt, 0, 100 days);
        uint256 id = _disputed();
        uint256 t0 = block.timestamp;
        skip(dt);
        vm.prank(recipient);
        if (dt < 28 days) {
            vm.expectRevert(abi.encodeWithSelector(E.FallbackNotAvailable.selector, t0 + 28 days));
            escrow.fallbackSplit(id);
            assertTrue(_st(id) == DISPUTED);
        } else {
            escrow.fallbackSplit(id);
            assertTrue(_st(id) == RESOLVED);
        }
    }

    function testFuzz_Timing_ArbiterCanResolveAtAnyTimeUntilReplaced(uint256 dt, uint256 bps) public {
        dt = bound(dt, 0, 3650 days);
        bps = bound(bps, 0, 10000);
        uint256 id = _disputed();
        skip(dt);
        _resolve(id, bps);
        assertTrue(_st(id) == RESOLVED);
        assertEq(_p(id).recipientOwed, Math.mulDiv(AMOUNT, bps, 10000));
    }

    function testFuzz_Timing_RefundOnlyAfterDeadline(uint256 dt) public {
        dt = bound(dt, 0, 30 days);
        uint256 id = _funded();
        uint256 dl = _p(id).deadline;
        vm.warp(block.timestamp + dt);
        vm.prank(payer);
        if (block.timestamp <= dl) {
            vm.expectRevert(E.DeadlineNotPassed.selector);
            escrow.refundPayment(id);
        } else {
            escrow.refundPayment(id);
            assertTrue(_st(id) == REFUNDED);
        }
    }

    function testFuzz_Timing_ReclaimOnlyAfterWindow(uint256 dt) public {
        dt = bound(dt, 0, 90 days);
        uint256 id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
        skip(dt);
        vm.prank(payer);
        if (dt < 30 days) {
            vm.expectRevert(E.ReclaimWindowNotOpen.selector);
            escrow.reclaimReleased(id);
        } else {
            escrow.reclaimReleased(id);
            assertTrue(_st(id) == REFUNDED);
        }
    }

    function testFuzz_V1_ClaimPaysExactAmount(uint256 amount) public {
        amount = bound(amount, 1, START_BAL);
        uint256 id = _createAmt(amount, address(0));
        _fund(id);
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.prank(recipient);
        escrow.claimPayment(id);
        assertEq(usdc.balanceOf(recipient), amount);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }
}
