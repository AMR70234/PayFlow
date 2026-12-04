// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2TestBase} from "./PayFlowEscrowV2.Base.t.sol";

/// @notice Replacement-arbiter and fallback-split timing and authorization.
contract PayFlowEscrowV2TimingTest is V2TestBase {
    uint256 internal id;
    uint256 internal t0; // dispute opening time

    function setUp() public override {
        super.setUp();
        id = _disputed();
        t0 = block.timestamp;
    }

    // ── views ────────────────────────────────────────────────────────────────
    function test_Views_DeadlinesAfterDispute() public {
        assertEq(escrow.decisionDeadline(id), t0 + 14 days);
        assertEq(escrow.fallbackAvailableAt(id), t0 + 28 days);
        uint256 pre = _fundedArb();
        assertEq(escrow.decisionDeadline(pre), 0);
        assertEq(escrow.fallbackAvailableAt(pre), 0);
        _resolve(id, 5000);
        assertEq(escrow.decisionDeadline(id), t0 + 14 days, "retained after resolution");
        assertEq(escrow.fallbackAvailableAt(id), t0 + 28 days);
    }

    // ── proposeReplacementArbiter ────────────────────────────────────────────
    function test_Propose_RevertsBeforeDecisionPeriod() public {
        vm.warp(t0 + 14 days - 1);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(E.DecisionPeriodNotOver.selector, t0 + 14 days));
        escrow.proposeReplacementArbiter(id, arbiter2);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.DecisionPeriodNotOver.selector, t0 + 14 days));
        escrow.proposeReplacementArbiter(id, arbiter2);
    }

    function test_Propose_WorksAtExactly14DaysAndEmits() public {
        vm.warp(t0 + 14 days);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit E.ReplacementProposed(id, payer, arbiter2);
        _propose(id, payer, arbiter2);
        assertEq(_p(id).pendingArbiter, arbiter2);
        assertEq(_p(id).pendingProposer, payer);
        assertEq(_p(id).arbiter, arbiter, "proposal does not revoke the current arbiter");
        assertEq(_p(id).arbiterSince, t0, "proposal does not reset the clock");
    }

    function test_Propose_ByRecipient() public {
        vm.warp(t0 + 14 days);
        _propose(id, recipient, arbiter2);
        assertEq(_p(id).pendingProposer, recipient);
    }

    function test_Propose_OnlyParties() public {
        vm.warp(t0 + 14 days);
        address[3] memory callers = [arbiter, arbiter2, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.proposeReplacementArbiter(id, arbiter2);
        }
    }

    function test_Propose_RevertsOnInvalidAddresses() public {
        vm.warp(t0 + 14 days);
        address[4] memory bad = [address(0), payer, recipient, arbiter];
        for (uint256 i = 0; i < bad.length; i++) {
            vm.prank(payer);
            vm.expectRevert(E.InvalidArbiter.selector);
            escrow.proposeReplacementArbiter(id, bad[i]);
        }
    }

    function test_Propose_RevertsWhenNotDisputed() public {
        uint256 funded = _fundedArb();
        vm.warp(t0 + 20 days);
        vm.prank(payer);
        _xStatus(FUNDED, DISPUTED);
        escrow.proposeReplacementArbiter(funded, arbiter2);
        _resolve(id, 5000);
        vm.prank(payer);
        _xStatus(RESOLVED, DISPUTED);
        escrow.proposeReplacementArbiter(id, arbiter2);
    }

    function test_Propose_NewProposalOverwritesPending() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        address arbiter3 = makeAddr("arbiter3");
        _propose(id, recipient, arbiter3);
        assertEq(_p(id).pendingArbiter, arbiter3);
        assertEq(_p(id).pendingProposer, recipient);
        // the stale proposal can no longer be accepted
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(E.ReplacementArbiterMismatch.selector, arbiter3, arbiter2));
        escrow.acceptReplacementArbiter(id, arbiter2);
    }

    // ── acceptReplacementArbiter ─────────────────────────────────────────────
    function test_AcceptReplacement_ByOtherPartyReplacesAndRestartsClocks() public {
        vm.warp(t0 + 15 days);
        _propose(id, payer, arbiter2);
        vm.warp(t0 + 16 days);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit E.ArbiterReplaced(id, arbiter, arbiter2);
        _acceptRepl(id, recipient, arbiter2);

        E.Payment memory p = _p(id);
        assertEq(p.arbiter, arbiter2);
        assertTrue(p.arbiterAccepted);
        assertEq(p.arbiterSince, t0 + 16 days);
        assertEq(p.disputedAt, t0, "original opening time preserved");
        assertEq(p.pendingArbiter, address(0));
        assertEq(p.pendingProposer, address(0));
        assertTrue(p.status == DISPUTED);
        assertEq(escrow.decisionDeadline(id), t0 + 16 days + 14 days);
        assertEq(escrow.fallbackAvailableAt(id), t0 + 16 days + 28 days);
    }

    function test_AcceptReplacement_RecipientProposesPayerAccepts() public {
        vm.warp(t0 + 14 days);
        _propose(id, recipient, arbiter2);
        _acceptRepl(id, payer, arbiter2);
        assertEq(_p(id).arbiter, arbiter2);
    }

    function test_AcceptReplacement_ProposerCannotAcceptOwnProposal() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        vm.prank(payer);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.acceptReplacementArbiter(id, arbiter2);
        _propose(id, recipient, arbiter2);
        vm.prank(recipient);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.acceptReplacementArbiter(id, arbiter2);
    }

    function test_AcceptReplacement_OnlyParties() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        address[3] memory callers = [arbiter, arbiter2, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.acceptReplacementArbiter(id, arbiter2);
        }
    }

    function test_AcceptReplacement_RevertsWithoutProposal() public {
        vm.prank(recipient);
        vm.expectRevert(E.NoReplacementProposed.selector);
        escrow.acceptReplacementArbiter(id, arbiter2);
    }

    function test_AcceptReplacement_RevertsOnAddressMismatch() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.ReplacementArbiterMismatch.selector, arbiter2, stranger));
        escrow.acceptReplacementArbiter(id, stranger);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.ReplacementArbiterMismatch.selector, arbiter2, address(0)));
        escrow.acceptReplacementArbiter(id, address(0));
    }

    function test_AcceptReplacement_RevertsWhenNotDisputed() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        _resolve(id, 5000);
        vm.prank(recipient);
        _xStatus(RESOLVED, DISPUTED);
        escrow.acceptReplacementArbiter(id, arbiter2);
    }

    function test_AfterReplacement_OldArbiterCannotResolveNewCan() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        _acceptRepl(id, recipient, arbiter2);
        vm.prank(arbiter);
        vm.expectRevert(E.Unauthorized.selector);
        escrow.resolve(id, 7000);
        vm.prank(arbiter2);
        escrow.resolve(id, 7000);
        assertTrue(_st(id) == RESOLVED);
        assertEq(_p(id).recipientOwed, 70e6);
    }

    function test_AfterReplacement_ClocksRestart() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        _acceptRepl(id, recipient, arbiter2);
        uint256 tr = block.timestamp;
        // a new replacement proposal must wait another 14 days
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(E.DecisionPeriodNotOver.selector, tr + 14 days));
        escrow.proposeReplacementArbiter(id, arbiter);
        // the fallback measured from the original dispute (t0 + 28d) is NOT available
        vm.warp(t0 + 28 days);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(E.FallbackNotAvailable.selector, tr + 28 days));
        escrow.fallbackSplit(id);
        // but works 28 days after the replacement
        vm.warp(tr + 28 days);
        vm.prank(payer);
        escrow.fallbackSplit(id);
        assertTrue(_st(id) == RESOLVED);
    }

    function test_AfterReplacement_ProposalAllowedAt14DaysAfterReplacement() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        _acceptRepl(id, recipient, arbiter2);
        vm.warp(block.timestamp + 14 days);
        _propose(id, recipient, arbiter); // the original arbiter is allowed again once replaced
        assertEq(_p(id).pendingArbiter, arbiter);
    }

    // ── late decision remains valid ──────────────────────────────────────────
    function test_LateArbiterDecisionValidUntilReplacementOrFallback() public {
        vm.warp(t0 + 27 days);
        _propose(id, payer, arbiter2); // pending but not accepted
        vm.warp(t0 + 200 days);
        _resolve(id, 6000); // still valid, no fallback executed
        assertTrue(_st(id) == RESOLVED);
        assertEq(_p(id).recipientOwed, 60e6);
        assertEq(_p(id).pendingArbiter, address(0), "pending proposal cleared on resolution");
        assertEq(_p(id).pendingProposer, address(0));
    }

    function test_ArbiterCannotResolveAfterFallbackExecuted() public {
        vm.warp(t0 + 28 days);
        vm.prank(recipient);
        escrow.fallbackSplit(id);
        vm.prank(arbiter);
        _xStatus(RESOLVED, DISPUTED);
        escrow.resolve(id, 10000);
        assertEq(_p(id).recipientOwed, 50e6);
    }

    // ── fallbackSplit ────────────────────────────────────────────────────────
    function test_Fallback_RevertsBefore28Days() public {
        vm.warp(t0 + 28 days - 1);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(E.FallbackNotAvailable.selector, t0 + 28 days));
        escrow.fallbackSplit(id);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(E.FallbackNotAvailable.selector, t0 + 28 days));
        escrow.fallbackSplit(id);
    }

    function test_Fallback_WorksAt28DaysByEitherParty() public {
        vm.warp(t0 + 28 days);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit E.FallbackSplit(id, 50e6, 50e6);
        vm.prank(payer);
        escrow.fallbackSplit(id);
        assertTrue(_st(id) == RESOLVED);
        assertEq(_p(id).payerOwed, 50e6);
        assertEq(_p(id).recipientOwed, 50e6);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT, "no transfer at fallback");

        uint256 id2 = _disputed();
        vm.warp(block.timestamp + 28 days);
        vm.prank(recipient);
        escrow.fallbackSplit(id2);
        assertTrue(_st(id2) == RESOLVED);
    }

    function test_Fallback_OddAmountRecipientFloorPayerRemainder() public {
        uint256 odd = _disputedAmt(101);
        vm.warp(block.timestamp + 28 days);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit E.FallbackSplit(odd, 51, 50);
        vm.prank(payer);
        escrow.fallbackSplit(odd);
        assertEq(_p(odd).recipientOwed, 50);
        assertEq(_p(odd).payerOwed, 51);
        vm.prank(recipient);
        escrow.withdrawResolved(odd);
        vm.prank(payer);
        escrow.withdrawResolved(odd);
        assertEq(usdc.balanceOf(recipient), 50);
    }

    function test_Fallback_AmountOneGoesEntirelyToPayer() public {
        uint256 one = _disputedAmt(1);
        vm.warp(block.timestamp + 28 days);
        vm.prank(recipient);
        escrow.fallbackSplit(one);
        assertEq(_p(one).recipientOwed, 0);
        assertEq(_p(one).payerOwed, 1);
        vm.prank(recipient);
        vm.expectRevert(E.NothingToWithdraw.selector);
        escrow.withdrawResolved(one);
    }

    function test_Fallback_PendingReplacementDoesNotBlockAndIsCleared() public {
        vm.warp(t0 + 14 days);
        _propose(id, payer, arbiter2);
        vm.warp(t0 + 28 days);
        vm.prank(payer);
        escrow.fallbackSplit(id);
        assertEq(_p(id).pendingArbiter, address(0));
        assertEq(_p(id).pendingProposer, address(0));
        vm.prank(recipient);
        _xStatus(RESOLVED, DISPUTED);
        escrow.acceptReplacementArbiter(id, arbiter2);
    }

    function test_Fallback_OnlyParties() public {
        vm.warp(t0 + 28 days);
        address[3] memory callers = [arbiter, arbiter2, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.prank(callers[i]);
            vm.expectRevert(E.Unauthorized.selector);
            escrow.fallbackSplit(id);
        }
    }

    function test_Fallback_RevertsWhenNotDisputedOrTwice() public {
        uint256 funded = _fundedArb();
        vm.warp(t0 + 40 days);
        vm.prank(payer);
        _xStatus(FUNDED, DISPUTED);
        escrow.fallbackSplit(funded);
        vm.prank(payer);
        escrow.fallbackSplit(id);
        vm.prank(payer);
        _xStatus(RESOLVED, DISPUTED);
        escrow.fallbackSplit(id);
    }

    function test_Fallback_BothPartiesCanWithdrawAfterwards() public {
        vm.warp(t0 + 28 days);
        vm.prank(payer);
        escrow.fallbackSplit(id);
        vm.prank(payer);
        escrow.withdrawResolved(id);
        vm.prank(recipient);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(recipient), 50e6);
    }
}
