// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

/// @dev 6-decimal USDC mock whose transfers TO a blocked address revert (or return false).
contract V2Token is MockERC20 {
    mapping(address => bool) public blocked;
    bool public returnFalse;

    constructor() MockERC20("Mock USDC", "mUSDC", 6) {}

    function setBlocked(address a, bool b) external {
        blocked[a] = b;
    }

    function setReturnFalse(bool b) external {
        returnFalse = b;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        if (blocked[to]) {
            if (returnFalse) return false;
            revert("blocked");
        }
        _transfer(msg.sender, to, amount);
        return true;
    }
}

/// @dev Shared fixture for all PayFlowEscrowV2 test files. Holds no test functions.
abstract contract V2TestBase is Test {
    E internal escrow;
    V2Token internal usdc;

    address internal payer = makeAddr("payer");
    address internal recipient = makeAddr("recipient");
    address internal arbiter = makeAddr("arbiter");
    address internal arbiter2 = makeAddr("arbiter2");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant AMOUNT = 100e6;
    uint256 internal constant T0 = 1_700_000_000;
    uint256 internal constant START_BAL = 1_000_000e6;

    E.PaymentStatus internal constant CREATED = E.PaymentStatus.Created;
    E.PaymentStatus internal constant FUNDED = E.PaymentStatus.Funded;
    E.PaymentStatus internal constant RELEASED = E.PaymentStatus.Released;
    E.PaymentStatus internal constant CLAIMED = E.PaymentStatus.Claimed;
    E.PaymentStatus internal constant REFUNDED = E.PaymentStatus.Refunded;
    E.PaymentStatus internal constant DISPUTED = E.PaymentStatus.Disputed;
    E.PaymentStatus internal constant RESOLVED = E.PaymentStatus.Resolved;

    function setUp() public virtual {
        vm.warp(T0);
        usdc = new V2Token();
        escrow = new E(address(usdc));
        usdc.mint(payer, START_BAL);
        vm.prank(payer);
        usdc.approve(address(escrow), type(uint256).max);
    }

    // ── creation / funding helpers ───────────────────────────────────────────
    function _create(address arb) internal returns (uint256) {
        return _createAmt(AMOUNT, arb);
    }

    function _createAmt(uint256 amt, address arb) internal returns (uint256) {
        vm.prank(payer);
        return escrow.createPayment(recipient, amt, "invoice", block.timestamp + 7 days, arb);
    }

    function _accept(uint256 id, address arb) internal {
        vm.prank(recipient);
        escrow.acceptArbiter(id, arb);
    }

    function _fund(uint256 id) internal {
        vm.prank(payer);
        escrow.fundPayment(id);
    }

    /// @dev Funded payment with no arbiter.
    function _funded() internal returns (uint256 id) {
        id = _create(address(0));
        _fund(id);
    }

    /// @dev Funded payment with an accepted arbiter, amount `amt`. Replaces the payer's balance.
    function _fundedArbAmt(uint256 amt) internal returns (uint256 id) {
        usdc.burn(payer, usdc.balanceOf(payer));
        usdc.mint(payer, amt);
        id = _createAmt(amt, arbiter);
        _accept(id, arbiter);
        _fund(id);
    }

    function _fundedArb() internal returns (uint256 id) {
        id = _create(arbiter);
        _accept(id, arbiter);
        _fund(id);
    }

    function _dispute(uint256 id) internal {
        vm.prank(payer);
        escrow.openDispute(id);
    }

    function _disputed() internal returns (uint256 id) {
        id = _fundedArb();
        _dispute(id);
    }

    function _disputedAmt(uint256 amt) internal returns (uint256 id) {
        id = _fundedArbAmt(amt);
        _dispute(id);
    }

    function _resolve(uint256 id, uint256 bps) internal {
        vm.prank(arbiter);
        escrow.resolve(id, bps);
    }

    function _resolved(uint256 bps) internal returns (uint256 id) {
        id = _disputed();
        _resolve(id, bps);
    }

    function _propose(uint256 id, address by, address newArb) internal {
        vm.prank(by);
        escrow.proposeReplacementArbiter(id, newArb);
    }

    function _acceptRepl(uint256 id, address by, address newArb) internal {
        vm.prank(by);
        escrow.acceptReplacementArbiter(id, newArb);
    }

    // ── views / expectations ─────────────────────────────────────────────────
    function _p(uint256 id) internal view returns (E.Payment memory) {
        return escrow.getPayment(id);
    }

    function _st(uint256 id) internal view returns (E.PaymentStatus) {
        return escrow.getPayment(id).status;
    }

    function _xStatus(E.PaymentStatus cur, E.PaymentStatus req) internal {
        vm.expectRevert(abi.encodeWithSelector(E.InvalidStatus.selector, cur, req));
    }

    function _desc(uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i = 0; i < n; i++) b[i] = "a";
        return string(b);
    }
}
