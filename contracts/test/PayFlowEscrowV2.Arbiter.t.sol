// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2TestBase} from "./PayFlowEscrowV2.Base.t.sol";

/// @notice Arbiter proposal / acceptance flow before funding.
contract PayFlowEscrowV2ArbiterTest is V2TestBase {
    // ── createPayment with arbiter ───────────────────────────────────────────
    function test_Create_WithArbiterStoresProposalAndEmits() public {
        vm.expectEmit(true, true, true, true, address(escrow));
        emit E.PaymentCreated(1, payer, recipient, AMOUNT, "invoice", block.timestamp + 7 days);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.ArbiterProposed(1, arbiter);
        uint256 id = _create(arbiter);
        E.Payment memory p = _p(id);
        assertEq(p.arbiter, arbiter);
        assertFalse(p.arbiterAccepted);
    }

    function test_Create_RevertsWhenArbiterIsPayer() public {
        vm.prank(payer);
        vm.expectRevert(E.InvalidArbiter.selector);
        escrow.createPayment(recipient, AMOUNT, "x", block.timestamp + 1, payer);
    }

    function test_Create_RevertsWhenArbiterIsRecipient() public {
        vm.prank(payer);
        vm.expectRevert(E.InvalidArbiter.selector);
        escrow.createPayment(recipient, AMOUNT, "x", block.timestamp + 1, recipient);
    }

    // ── setArbiter ───────────────────────────────────────────────────────────
    function test_SetArbiter_ByPayerChangesProposalAndEmits() public {
        uint256 id = _create(arbiter);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.ArbiterProposed(id, arbiter2);
        vm.prank(payer);
        escrow.setArbiter(id, arbiter2);
        assertEq(_p(id).arbiter, arbiter2);
        assertFalse(_p(id).arbiterAccepted);
    }

    function test_SetArbiter_ClearsAcceptance() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        assertTrue(_p(id).arbiterAccepted);
        vm.prank(payer);
        escrow.setArbiter(id, arbiter2);
        assertFalse(_p(id).arbiterAccepted);
    }

    function test_SetArbiter_SameAddressStillClearsAcceptance() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        vm.prank(payer);
        escrow.setArbiter(id, arbiter);
        assertFalse(_p(id).arbiterAccepted);
        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.fundPayment(id);
    }

    function test_SetArbiter_ZeroRemovesArbiterAndAllowsFunding() public {
        uint256 id = _create(arbiter);
        vm.prank(payer);
        escrow.setArbiter(id, address(0));
        assertEq(_p(id).arbiter, address(0));
        _fund(id);
        assertTrue(_st(id) == FUNDED);
        // and the funded payment can never be disputed
        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.openDispute(id);
    }

    function test_SetArbiter_CanAddArbiterToPaymentCreatedWithout() public {
        uint256 id = _create(address(0));
        vm.prank(payer);
        escrow.setArbiter(id, arbiter);
        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.fundPayment(id);
    }

    function test_SetArbiter_OnlyPayer() public {
        uint256 id = _create(arbiter);
        address[4] memory callers = [recipient, arbiter, arbiter2, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.setArbiter(id, arbiter2);
        }
    }

    function test_SetArbiter_OnlyWhileCreated() public {
        uint256 id = _fundedArb();
        vm.prank(payer);
        _xStatus(FUNDED, CREATED);
        escrow.setArbiter(id, arbiter2);

        _dispute(id);
        vm.prank(payer);
        _xStatus(DISPUTED, CREATED);
        escrow.setArbiter(id, arbiter2);
        assertEq(_p(id).arbiter, arbiter);
    }

    function test_SetArbiter_RevertsForPartiesAsArbiter() public {
        uint256 id = _create(arbiter);
        vm.startPrank(payer);
        vm.expectRevert(E.InvalidArbiter.selector);
        escrow.setArbiter(id, payer);
        vm.expectRevert(E.InvalidArbiter.selector);
        escrow.setArbiter(id, recipient);
        vm.stopPrank();
    }

    function test_SetArbiter_RevertsOnUnknownPayment() public {
        vm.prank(payer);
        vm.expectRevert(E.PaymentNotFound.selector);
        escrow.setArbiter(1, arbiter);
    }

    // ── acceptArbiter ────────────────────────────────────────────────────────
    function test_Accept_ByRecipientEmitsAndAllowsFunding() public {
        uint256 id = _create(arbiter);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit E.ArbiterAccepted(id, arbiter);
        _accept(id, arbiter);
        assertTrue(_p(id).arbiterAccepted);
        _fund(id);
        assertTrue(_st(id) == FUNDED);
    }

    function test_Accept_OnlyRecipient() public {
        uint256 id = _create(arbiter);
        address[4] memory callers = [payer, arbiter, arbiter2, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.acceptArbiter(id, arbiter);
        }
        assertFalse(_p(id).arbiterAccepted);
    }

    function test_Accept_RevertsWhenNotCreated() public {
        uint256 id = _fundedArb();
        vm.prank(recipient);
        _xStatus(FUNDED, CREATED);
        escrow.acceptArbiter(id, arbiter);
    }

    function test_Accept_RevertsWhenNoArbiterProposed() public {
        uint256 id = _create(address(0));
        vm.prank(recipient);
        vm.expectRevert(E.NoArbiterProposed.selector);
        escrow.acceptArbiter(id, arbiter);
    }

    function test_Accept_RevertsWithStoredAndSuppliedOnMismatch() public {
        uint256 id = _create(arbiter);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.ArbiterMismatch.selector, arbiter, arbiter2));
        escrow.acceptArbiter(id, arbiter2);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.ArbiterMismatch.selector, arbiter, address(0)));
        escrow.acceptArbiter(id, address(0));
        assertFalse(_p(id).arbiterAccepted);
    }

    function test_Accept_IsIdempotentForSameArbiter() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        _accept(id, arbiter);
        assertTrue(_p(id).arbiterAccepted);
    }

    // ── front-run: payer swaps arbiter before the recipient's acceptance ─────
    function test_FrontRun_StaleAcceptanceRevertsAndFundingStaysBlocked() public {
        uint256 id = _create(arbiter);
        // payer front-runs the recipient's pending acceptance of `arbiter`
        vm.prank(payer);
        escrow.setArbiter(id, arbiter2);

        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.ArbiterMismatch.selector, arbiter2, arbiter));
        escrow.acceptArbiter(id, arbiter);
        assertFalse(_p(id).arbiterAccepted);

        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.fundPayment(id);

        // once the recipient reviews and accepts the new arbiter, funding works
        _accept(id, arbiter2);
        _fund(id);
        assertEq(_p(id).arbiter, arbiter2);
        assertTrue(_st(id) == FUNDED);
    }

    function test_FrontRun_SwapAfterAcceptanceBlocksFunding() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        vm.prank(payer);
        escrow.setArbiter(id, arbiter2);
        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.fundPayment(id);
        // a stale re-acceptance of the old arbiter also fails
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.ArbiterMismatch.selector, arbiter2, arbiter));
        escrow.acceptArbiter(id, arbiter);
    }

    // ── fundPayment gating ───────────────────────────────────────────────────
    function test_Fund_RevertsUntilRecipientAccepted() public {
        uint256 id = _create(arbiter);
        vm.prank(payer);
        vm.expectRevert(E.ArbiterNotAccepted.selector);
        escrow.fundPayment(id);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertTrue(_st(id) == CREATED);
        _accept(id, arbiter);
        _fund(id);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
    }

    function test_Fund_DeadlineGuardStillAppliesWithArbiter() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        vm.warp(_p(id).deadline + 1);
        vm.prank(payer);
        vm.expectRevert(E.DeadlineExpired.selector);
        escrow.fundPayment(id);
    }

    function test_FundedPaymentWithArbiter_StillSupportsV1Release() public {
        uint256 id = _fundedArb();
        vm.prank(payer);
        escrow.releasePayment(id);
        vm.prank(recipient);
        escrow.claimPayment(id);
        assertTrue(_st(id) == CLAIMED);
        assertEq(usdc.balanceOf(recipient), AMOUNT);
    }

    function test_FundedPaymentWithArbiter_StillSupportsV1Refund() public {
        uint256 id = _fundedArb();
        vm.warp(_p(id).deadline + 1);
        vm.prank(payer);
        escrow.refundPayment(id);
        assertTrue(_st(id) == REFUNDED);
        assertEq(usdc.balanceOf(payer), START_BAL);
    }
}
