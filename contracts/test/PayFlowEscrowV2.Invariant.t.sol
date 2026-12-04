// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console2} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PayFlowEscrowV2 as E} from "../PayFlowEscrowV2.sol";
import {V2Token} from "./PayFlowEscrowV2.Base.t.sol";

/// @dev Drives bounded random sequences of every escrow action and keeps ghost accounting.
contract V2Handler is Test {
    E public escrow;
    V2Token public usdc;

    address[3] public payers;
    address[3] public recips;
    address[4] public arbs;

    // ghost accounting (USDC units)
    uint256 public deposited;
    uint256 public withdrawn;
    uint256 public donated;
    mapping(uint256 => uint256) public paidOut; // claim / refund / reclaim per payment
    mapping(uint256 => uint256) public resolvedWithdrawn; // withdrawResolved per payment
    mapping(uint256 => bool) public everResolved;
    mapping(uint256 => E.PaymentStatus) public lastStatus;
    mapping(uint256 => mapping(uint256 => bool)) internal allowedMove; // from => to
    bool public badTransition;
    bool public badShare;

    // coverage counters
    mapping(bytes32 => uint256) public calls;

    constructor(E _escrow, V2Token _usdc) {
        escrow = _escrow;
        usdc = _usdc;
        for (uint256 i = 0; i < 3; i++) {
            payers[i] = makeAddr(string.concat("hPayer", vm.toString(i)));
            recips[i] = makeAddr(string.concat("hRecip", vm.toString(i)));
        }
        for (uint256 i = 0; i < 4; i++) {
            arbs[i] = makeAddr(string.concat("hArb", vm.toString(i)));
        }
        // Created, Funded, Released, Claimed, Refunded, Disputed, Resolved = 0..6
        _allow(0, 0); _allow(0, 1);
        _allow(1, 1); _allow(1, 2); _allow(1, 4); _allow(1, 5);
        _allow(2, 2); _allow(2, 3); _allow(2, 4);
        _allow(3, 3); _allow(4, 4);
        _allow(5, 5); _allow(5, 6);
        _allow(6, 6);
    }

    function _allow(uint256 a, uint256 b) internal {
        allowedMove[a][b] = true;
    }

    // ── helpers ──────────────────────────────────────────────────────────────
    function _pick(uint256 seed) internal view returns (uint256) {
        uint256 n = escrow.paymentCount();
        return n == 0 ? 0 : 1 + (seed % n);
    }

    function _find(uint256 seed, E.PaymentStatus st) internal view returns (uint256) {
        uint256 n = escrow.paymentCount();
        for (uint256 k = 0; k < n; k++) {
            uint256 id = 1 + ((seed + k) % n);
            if (escrow.getPayment(id).status == st) return id;
        }
        return 0;
    }

    /// @dev With probability 2/3 jump exactly to `t` (hits the boundary second), else leave time alone.
    function _maybeWarpTo(uint256 seed, uint256 t) internal {
        if (seed % 3 != 0 && t > block.timestamp) vm.warp(t);
    }

    function _sync() internal {
        uint256 n = escrow.paymentCount();
        for (uint256 i = 1; i <= n; i++) {
            E.PaymentStatus s = escrow.getPayment(i).status;
            E.PaymentStatus l = lastStatus[i];
            if (s != l && !allowedMove[uint256(l)][uint256(s)]) badTransition = true;
            lastStatus[i] = s;
            if (s == E.PaymentStatus.Resolved) everResolved[i] = true;
        }
    }

    function _count(bytes32 k) internal {
        calls[k] += 1;
    }

    function isActor(address a) external view returns (bool) {
        for (uint256 i = 0; i < 3; i++) if (a == payers[i] || a == recips[i]) return true;
        return false;
    }

    // ── actions ──────────────────────────────────────────────────────────────
    function create(uint256 s1, uint256 s2, uint256 amt, uint256 dl) external {
        address p = payers[s1 % 3];
        address r = recips[s2 % 3];
        uint256 sel = (s1 / 3) % 5;
        address arb = sel == 4 ? address(0) : arbs[sel];
        amt = bound(amt, 1, 1e12);
        dl = bound(dl, 1 hours, 45 days);
        vm.prank(p);
        escrow.createPayment(r, amt, "h", block.timestamp + dl, arb);
        _count(arb == address(0) ? bytes32("createNoArb") : bytes32("createArb"));
        _sync();
    }

    function setArbiter(uint256 idSeed, uint256 arbSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Created);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Created) return;
        if (arbSeed % 4 != 0) return;
        uint256 sel = (arbSeed / 4) % 5;
        vm.prank(p.payer);
        escrow.setArbiter(id, sel == 4 ? address(0) : arbs[sel]);
        _count("setArbiter");
        _sync();
    }

    function accept(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Created);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Created || p.arbiter == address(0)) return;
        vm.prank(p.recipient);
        escrow.acceptArbiter(id, p.arbiter);
        _count("accept");
        _sync();
    }

    function fund(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Created);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Created || block.timestamp > p.deadline) return;
        if (p.arbiter != address(0) && !p.arbiterAccepted) {
            vm.prank(p.recipient);
            escrow.acceptArbiter(id, p.arbiter);
        }
        usdc.mint(p.payer, p.amount);
        vm.prank(p.payer);
        usdc.approve(address(escrow), p.amount);
        vm.prank(p.payer);
        escrow.fundPayment(id);
        deposited += p.amount;
        _count(p.arbiter == address(0) ? bytes32("fundNoArb") : bytes32("fundArb"));
        _sync();
    }

    function release(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Funded);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Funded) return;
        vm.prank(p.payer);
        escrow.releasePayment(id);
        _count("release");
        _sync();
    }

    function claim(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Released);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Released) return;
        vm.prank(p.recipient);
        try escrow.claimPayment(id) {
            withdrawn += p.amount;
            paidOut[id] += p.amount;
            _count("claim");
        } catch {
            _count("claimBlocked");
        }
        _sync();
    }

    function refund(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Funded);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        _maybeWarpTo(idSeed, p.deadline + 1);
        if (p.status != E.PaymentStatus.Funded || block.timestamp <= p.deadline) return;
        vm.prank(p.payer);
        try escrow.refundPayment(id) {
            withdrawn += p.amount;
            paidOut[id] += p.amount;
            _count("refund");
        } catch {
            _count("refundBlocked");
        }
        _sync();
    }

    function reclaim(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Released);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        _maybeWarpTo(idSeed, p.releasedAt + 30 days);
        if (p.status != E.PaymentStatus.Released || block.timestamp < p.releasedAt + 30 days) return;
        vm.prank(p.payer);
        try escrow.reclaimReleased(id) {
            withdrawn += p.amount;
            paidOut[id] += p.amount;
            _count("reclaim");
        } catch {
            _count("reclaimBlocked");
        }
        _sync();
    }

    function dispute(uint256 idSeed, uint256 who) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Funded);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Funded || p.arbiter == address(0) || !p.arbiterAccepted) return;
        vm.prank(who % 2 == 0 ? p.payer : p.recipient);
        escrow.openDispute(id);
        _count("dispute");
        _sync();
    }

    function resolve(uint256 idSeed, uint256 bpsSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Disputed);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Disputed) return;
        uint256 m = bpsSeed % 4;
        uint256 bps = m == 0 ? 0 : m == 1 ? 10000 : bound(bpsSeed, 0, 10000);
        vm.prank(p.arbiter);
        escrow.resolve(id, bps);
        E.Payment memory q = escrow.getPayment(id);
        uint256 exp = Math.mulDiv(p.amount, bps, 10000);
        if (q.recipientOwed != exp || q.payerOwed != p.amount - exp) badShare = true;
        _count("resolve");
        _sync();
    }

    function propose(uint256 idSeed, uint256 who, uint256 arbSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Disputed);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        _maybeWarpTo(idSeed, p.arbiterSince + 14 days);
        if (p.status != E.PaymentStatus.Disputed || block.timestamp < p.arbiterSince + 14 days) return;
        address newArb = arbs[arbSeed % 4];
        if (newArb == p.arbiter) return;
        vm.prank(who % 2 == 0 ? p.payer : p.recipient);
        escrow.proposeReplacementArbiter(id, newArb);
        _count("propose");
        _sync();
    }

    function acceptReplacement(uint256 idSeed) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Disputed);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Disputed || p.pendingArbiter == address(0)) return;
        vm.prank(p.pendingProposer == p.payer ? p.recipient : p.payer);
        escrow.acceptReplacementArbiter(id, p.pendingArbiter);
        _count("acceptReplacement");
        _sync();
    }

    function fallbackSplit(uint256 idSeed, uint256 who) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Disputed);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        _maybeWarpTo(idSeed, p.arbiterSince + 28 days);
        if (p.status != E.PaymentStatus.Disputed || block.timestamp < p.arbiterSince + 28 days) return;
        vm.prank(who % 2 == 0 ? p.payer : p.recipient);
        escrow.fallbackSplit(id);
        E.Payment memory q = escrow.getPayment(id);
        if (q.recipientOwed != p.amount / 2 || q.payerOwed != p.amount - p.amount / 2) badShare = true;
        _count("fallback");
        _sync();
    }

    function withdraw(uint256 idSeed, uint256 who) external {
        uint256 id = _find(idSeed, E.PaymentStatus.Resolved);
        if (id == 0) return;
        E.Payment memory p = escrow.getPayment(id);
        if (p.status != E.PaymentStatus.Resolved) return;
        address caller = who % 2 == 0 ? p.payer : p.recipient;
        uint256 share = who % 2 == 0 ? p.payerOwed : p.recipientOwed;
        if (share == 0) return;
        vm.prank(caller);
        try escrow.withdrawResolved(id) {
            withdrawn += share;
            resolvedWithdrawn[id] += share;
            _count("withdraw");
        } catch {
            _count("withdrawBlocked");
        }
        _sync();
    }

    function setBlocked(uint256 seed, bool flag) external {
        address a = seed % 2 == 0 ? payers[(seed / 2) % 3] : recips[(seed / 2) % 3];
        usdc.setBlocked(a, flag);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1 hours, 15 days));
    }

    function donate(uint256 amt) external {
        amt = bound(amt, 1, 1e9);
        usdc.mint(address(escrow), amt);
        donated += amt;
    }
}

contract PayFlowEscrowV2InvariantTest is Test {
    E internal escrow;
    V2Token internal usdc;
    V2Handler internal handler;

    function setUp() public {
        vm.warp(1_700_000_000);
        usdc = new V2Token();
        escrow = new E(address(usdc));
        handler = new V2Handler(escrow, usdc);
        targetContract(address(handler));
    }

    function _status(uint256 id) internal view returns (E.PaymentStatus) {
        return escrow.getPayment(id).status;
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_BalanceEqualsDepositedMinusWithdrawnPlusDonated() public view {
        assertEq(
            usdc.balanceOf(address(escrow)),
            handler.deposited() - handler.withdrawn() + handler.donated(),
            "escrow balance mismatch"
        );
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_LiabilitiesEqualDepositedMinusWithdrawn() public view {
        uint256 liabilities;
        uint256 n = escrow.paymentCount();
        for (uint256 i = 1; i <= n; i++) {
            E.Payment memory p = escrow.getPayment(i);
            if (
                p.status == E.PaymentStatus.Funded || p.status == E.PaymentStatus.Released
                    || p.status == E.PaymentStatus.Disputed
            ) {
                liabilities += p.amount;
            }
            liabilities += p.payerOwed + p.recipientOwed; // unwithdrawn resolved shares
        }
        assertEq(liabilities, handler.deposited() - handler.withdrawn(), "liabilities mismatch");
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_WithdrawnNeverExceedsDeposited() public view {
        assertLe(handler.withdrawn(), handler.deposited());
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_ResolvedSharesPlusWithdrawnEqualAmount() public view {
        uint256 n = escrow.paymentCount();
        for (uint256 i = 1; i <= n; i++) {
            E.Payment memory p = escrow.getPayment(i);
            if (p.status == E.PaymentStatus.Resolved) {
                assertEq(p.payerOwed + p.recipientOwed + handler.resolvedWithdrawn(i), p.amount, "S2 violated");
            } else {
                assertEq(handler.resolvedWithdrawn(i), 0, "withdrawn from unresolved payment");
            }
        }
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_ArbitersNeverReceiveUsdc() public view {
        for (uint256 i = 0; i < 4; i++) {
            assertEq(usdc.balanceOf(handler.arbs(i)), 0, "S1 violated");
        }
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_NoPaymentBothPaidOutAndResolved() public view {
        uint256 n = escrow.paymentCount();
        for (uint256 i = 1; i <= n; i++) {
            E.Payment memory p = escrow.getPayment(i);
            bool paid = handler.paidOut(i) > 0;
            assertFalse(paid && handler.everResolved(i), "paid out and resolved");
            // a claim/refund/reclaim pays exactly the amount, exactly once, and only then
            bool terminalPayout = p.status == E.PaymentStatus.Claimed || p.status == E.PaymentStatus.Refunded;
            assertEq(handler.paidOut(i), terminalPayout ? p.amount : 0, "payout mismatch");
            assertLe(handler.paidOut(i) + handler.resolvedWithdrawn(i), p.amount, "paid more than amount");
        }
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_StatusTransitionsAndSharesValid() public view {
        assertFalse(handler.badTransition(), "invalid status transition");
        assertFalse(handler.badShare(), "share math mismatch");
    }

    /// forge-config: default.invariant.runs = 128
    /// forge-config: default.invariant.depth = 300
    function invariant_OnlyResolvedPaymentsHoldShares() public view {
        uint256 n = escrow.paymentCount();
        for (uint256 i = 1; i <= n; i++) {
            E.Payment memory p = escrow.getPayment(i);
            if (p.status != E.PaymentStatus.Resolved) {
                assertEq(p.payerOwed + p.recipientOwed, 0, "shares on non-resolved payment");
            }
            if (p.arbiter == address(0)) {
                assertTrue(
                    p.status != E.PaymentStatus.Disputed && p.status != E.PaymentStatus.Resolved,
                    "no-arbiter payment was disputed"
                );
            }
        }
    }

    function afterInvariant() public view {
        bytes32[17] memory keys = [
            bytes32("createNoArb"), "createArb", "setArbiter", "accept", "fundNoArb", "fundArb", "release",
            "claim", "refund", "reclaim", "dispute", "resolve", "propose", "acceptReplacement", "fallback",
            "withdraw", "withdrawBlocked"
        ];
        for (uint256 i = 0; i < keys.length; i++) {
            console2.log(string(abi.encodePacked(keys[i])), handler.calls(keys[i]));
        }
    }
}
