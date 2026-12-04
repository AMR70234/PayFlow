// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2TestBase} from "./PayFlowEscrowV2.Base.t.sol";

/// @dev ERC-20 with ERC-777 style hooks: notifies a contract sender in transferFrom (before the
///      balance moves) and a contract receiver in transfer (after the balance moves).
contract V2HookToken {
    string public constant name = "Hook USDC";
    string public constant symbol = "hUSDC";
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
        totalSupply += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        _move(msg.sender, to, a);
        _hook(to);
        return true;
    }

    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        require(allowance[from][msg.sender] >= a, "allowance");
        allowance[from][msg.sender] -= a;
        _hook(from);
        _move(from, to, a);
        return true;
    }

    function _move(address from, address to, uint256 a) internal {
        require(balanceOf[from] >= a, "balance");
        balanceOf[from] -= a;
        balanceOf[to] += a;
    }

    function _hook(address who) internal {
        if (who.code.length > 0) {
            (bool ok,) = who.call(abi.encodeWithSignature("onHook()"));
            ok;
        }
    }
}

/// @dev Contract party that tries exactly once to re-enter the escrow from the token hook.
contract V2Attacker {
    address public target;
    bytes public payload;
    bool public attempted;
    bool public reentered;
    bytes public reentryRevert;

    function setPayload(address t, bytes calldata p) external {
        target = t;
        payload = p;
        attempted = false;
        reentered = false;
        delete reentryRevert;
    }

    function onHook() external {
        if (attempted || payload.length == 0) return;
        attempted = true;
        (bool ok, bytes memory r) = target.call(payload);
        reentered = ok;
        reentryRevert = r;
    }

    function callTarget(address t, bytes calldata d) external returns (bytes memory) {
        (bool ok, bytes memory r) = t.call(d);
        if (!ok) {
            assembly {
                revert(add(r, 32), mload(r))
            }
        }
        return r;
    }
}

/// @notice Reentrancy via a hostile token and failed-transfer rollback behaviour.
contract PayFlowEscrowV2SecurityTest is V2TestBase {
    uint256 internal constant DECOY = 1_000e6;

    V2HookToken internal hook;
    E internal hEscrow;
    V2Attacker internal atk;

    function setUp() public override {
        super.setUp();
        hook = new V2HookToken();
        hEscrow = new E(address(hook));
        atk = new V2Attacker();
        hook.mint(payer, START_BAL);
        vm.prank(payer);
        hook.approve(address(hEscrow), type(uint256).max);
        // A decoy payment makes the escrow hold extra tokens, so a double payout would be visible.
        vm.startPrank(payer);
        uint256 d = hEscrow.createPayment(recipient, DECOY, "decoy", block.timestamp + 365 days, address(0));
        hEscrow.fundPayment(d);
        vm.stopPrank();
    }

    // ── helpers ──────────────────────────────────────────────────────────────
    function _atkCall(address t, bytes memory data) internal returns (bytes memory) {
        return atk.callTarget(t, data);
    }

    function _atkEscrow(bytes memory data) internal returns (bytes memory) {
        return atk.callTarget(address(hEscrow), data);
    }

    function _atkFund(uint256 amount) internal {
        hook.mint(address(atk), amount);
        _atkCall(address(hook), abi.encodeCall(hook.approve, (address(hEscrow), type(uint256).max)));
    }

    function _atkCreate(address rcp, uint256 amount, address arb) internal returns (uint256) {
        bytes memory ret =
            _atkEscrow(abi.encodeCall(hEscrow.createPayment, (rcp, amount, "x", block.timestamp + 7 days, arb)));
        return abi.decode(ret, (uint256));
    }

    function _payerCreate(address rcp, uint256 amount, address arb) internal returns (uint256) {
        vm.prank(payer);
        return hEscrow.createPayment(rcp, amount, "x", block.timestamp + 7 days, arb);
    }

    function _arm(bytes memory data) internal {
        atk.setPayload(address(hEscrow), data);
    }

    function _assertReentryBlocked() internal view {
        assertTrue(atk.attempted(), "hook never fired");
        assertFalse(atk.reentered(), "re-entrant call succeeded");
        assertEq(bytes4(atk.reentryRevert()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }

    // ── reentrancy ───────────────────────────────────────────────────────────
    function test_Reentrancy_FundPayment() public {
        _atkFund(2 * AMOUNT); // enough for a second pull
        uint256 id = _atkCreate(recipient, AMOUNT, address(0));
        _arm(abi.encodeCall(hEscrow.fundPayment, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.fundPayment, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), AMOUNT, "pulled exactly once");
        assertEq(hook.balanceOf(address(hEscrow)), DECOY + AMOUNT);
        assertTrue(hEscrow.getPayment(id).status == FUNDED);
    }

    function test_Reentrancy_ClaimPayment() public {
        uint256 id = _payerCreate(address(atk), AMOUNT, address(0));
        vm.startPrank(payer);
        hEscrow.fundPayment(id);
        hEscrow.releasePayment(id);
        vm.stopPrank();
        _arm(abi.encodeCall(hEscrow.claimPayment, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.claimPayment, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), AMOUNT, "paid exactly once");
        assertEq(hook.balanceOf(address(hEscrow)), DECOY);
        assertTrue(hEscrow.getPayment(id).status == CLAIMED);
    }

    function test_Reentrancy_RefundPayment() public {
        _atkFund(AMOUNT);
        uint256 id = _atkCreate(recipient, AMOUNT, address(0));
        _atkEscrow(abi.encodeCall(hEscrow.fundPayment, (id)));
        skip(8 days);
        _arm(abi.encodeCall(hEscrow.refundPayment, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.refundPayment, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), AMOUNT, "refunded exactly once");
        assertEq(hook.balanceOf(address(hEscrow)), DECOY);
        assertTrue(hEscrow.getPayment(id).status == REFUNDED);
    }

    function test_Reentrancy_ReclaimReleased() public {
        _atkFund(AMOUNT);
        uint256 id = _atkCreate(recipient, AMOUNT, address(0));
        _atkEscrow(abi.encodeCall(hEscrow.fundPayment, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.releasePayment, (id)));
        skip(30 days);
        _arm(abi.encodeCall(hEscrow.reclaimReleased, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.reclaimReleased, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), AMOUNT, "reclaimed exactly once");
        assertEq(hook.balanceOf(address(hEscrow)), DECOY);
        assertTrue(hEscrow.getPayment(id).status == REFUNDED);
    }

    function _resolvedForRecipientAtk(uint256 bps) internal returns (uint256 id) {
        id = _payerCreate(address(atk), AMOUNT, arbiter);
        _atkEscrow(abi.encodeCall(hEscrow.acceptArbiter, (id, arbiter)));
        vm.startPrank(payer);
        hEscrow.fundPayment(id);
        hEscrow.openDispute(id);
        vm.stopPrank();
        vm.prank(arbiter);
        hEscrow.resolve(id, bps);
    }

    function test_Reentrancy_WithdrawResolved_AsRecipient() public {
        uint256 id = _resolvedForRecipientAtk(5000);
        _arm(abi.encodeCall(hEscrow.withdrawResolved, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.withdrawResolved, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), AMOUNT / 2, "paid exactly once");
        assertEq(hook.balanceOf(address(hEscrow)), DECOY + AMOUNT / 2);
        assertEq(hEscrow.getPayment(id).recipientOwed, 0);
        assertEq(hEscrow.getPayment(id).payerOwed, AMOUNT / 2, "payer share untouched");
    }

    function test_Reentrancy_WithdrawResolved_AsPayer() public {
        _atkFund(AMOUNT);
        uint256 id = _atkCreate(recipient, AMOUNT, arbiter);
        vm.prank(recipient);
        hEscrow.acceptArbiter(id, arbiter);
        _atkEscrow(abi.encodeCall(hEscrow.fundPayment, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.openDispute, (id)));
        vm.prank(arbiter);
        hEscrow.resolve(id, 3000);
        _arm(abi.encodeCall(hEscrow.withdrawResolved, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.withdrawResolved, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), 70e6, "paid exactly once");
        assertEq(hook.balanceOf(address(hEscrow)), DECOY + 30e6);
        assertEq(hEscrow.getPayment(id).payerOwed, 0);
    }

    function test_Reentrancy_CrossFunctionDuringWithdrawIsBlocked() public {
        uint256 id = _resolvedForRecipientAtk(5000);
        // try to pull the payer's share / claim / dispute from inside the callback
        _arm(abi.encodeCall(hEscrow.claimPayment, (id)));
        _atkEscrow(abi.encodeCall(hEscrow.withdrawResolved, (id)));
        _assertReentryBlocked();
        assertEq(hook.balanceOf(address(atk)), AMOUNT / 2);
    }

    // ── failed transfers roll back the whole call ────────────────────────────
    function test_FailedTransfer_ClaimRollsBack() public {
        uint256 id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
        usdc.setBlocked(recipient, true);
        vm.prank(recipient);
        vm.expectRevert(bytes("blocked"));
        escrow.claimPayment(id);
        assertTrue(_st(id) == RELEASED);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        usdc.setBlocked(recipient, false);
        vm.prank(recipient);
        escrow.claimPayment(id);
        assertEq(usdc.balanceOf(recipient), AMOUNT);
    }

    function test_FailedTransfer_ReturnFalseTokenRevertsClaim() public {
        uint256 id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
        usdc.setBlocked(recipient, true);
        usdc.setReturnFalse(true);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(usdc)));
        escrow.claimPayment(id);
        assertTrue(_st(id) == RELEASED);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
    }

    function test_FailedTransfer_RefundRollsBack() public {
        uint256 id = _funded();
        skip(8 days);
        usdc.setBlocked(payer, true);
        vm.prank(payer);
        vm.expectRevert(bytes("blocked"));
        escrow.refundPayment(id);
        assertTrue(_st(id) == FUNDED);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        usdc.setBlocked(payer, false);
        vm.prank(payer);
        escrow.refundPayment(id);
        assertTrue(_st(id) == REFUNDED);
    }

    function test_FailedTransfer_ReclaimRollsBack() public {
        uint256 id = _funded();
        vm.prank(payer);
        escrow.releasePayment(id);
        skip(30 days);
        usdc.setBlocked(payer, true);
        vm.prank(payer);
        vm.expectRevert(bytes("blocked"));
        escrow.reclaimReleased(id);
        assertTrue(_st(id) == RELEASED);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
    }

    function test_FailedTransfer_FundRollsBackWithoutAllowance() public {
        uint256 id = _create(address(0));
        vm.prank(payer);
        usdc.approve(address(escrow), AMOUNT - 1);
        vm.prank(payer);
        vm.expectRevert();
        escrow.fundPayment(id);
        assertTrue(_st(id) == CREATED);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        // fix the allowance, funding now works: nothing was left half-done
        vm.prank(payer);
        usdc.approve(address(escrow), AMOUNT);
        _fund(id);
        assertTrue(_st(id) == FUNDED);
    }

    function test_FailedTransfer_FundRollsBackWithoutBalance() public {
        uint256 id = _create(arbiter);
        _accept(id, arbiter);
        usdc.burn(payer, usdc.balanceOf(payer));
        vm.prank(payer);
        vm.expectRevert();
        escrow.fundPayment(id);
        assertTrue(_st(id) == CREATED);
    }

    function test_FailedTransfer_WithdrawRollsBackShareAndStatus() public {
        uint256 id = _resolved(3000);
        usdc.setBlocked(recipient, true);
        usdc.setReturnFalse(true);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(usdc)));
        escrow.withdrawResolved(id);
        assertEq(_p(id).recipientOwed, 30e6);
        assertEq(_p(id).payerOwed, 70e6);
        assertTrue(_st(id) == RESOLVED);
        assertEq(usdc.balanceOf(address(escrow)), AMOUNT);
        // the payer is unaffected by the recipient's failure
        vm.prank(payer);
        escrow.withdrawResolved(id);
        assertEq(usdc.balanceOf(address(escrow)), 30e6);
    }
}
