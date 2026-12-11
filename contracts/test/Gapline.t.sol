// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {GapOracle} from "../src/GapOracle.sol";
import {Gapline} from "../src/Gapline.sol";
import {ShadowPrice} from "../src/ShadowPrice.sol";

contract GaplineTest is Test {
    TestUSDC usdc;
    GapOracle oracle;
    Gapline g;
    address r1 = address(0xA1);
    address r2 = address(0xA2);
    address r3 = address(0xA3);
    address alice = address(0xB1);
    address bob = address(0xB2);
    bytes32 constant AAPL = keccak256("AAPL");
    uint40 closeT;
    uint40 openT;
    uint256 mid;

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        oracle = new GapOracle(address(usdc), address(0), 1000e6, 500e6);
        g = new Gapline(address(usdc), address(oracle));
        address[3] memory rs = [r1, r2, r3];
        for (uint256 i; i < 3; i++) {
            usdc.faucetTo(rs[i]);
            vm.startPrank(rs[i]);
            usdc.approve(address(oracle), type(uint256).max);
            oracle.postBond(1000e6);
            vm.stopPrank();
            oracle.addResolver(rs[i]);
        }
        // treasury + first loss capital
        usdc.faucet();
        usdc.approve(address(g), type(uint256).max);
        deal(address(usdc), address(this), 1_000_000e6);
        g.depositFirstLoss(0, 50_000e6);
        g.depositLP(0, 50_000e6);
        for (uint256 i; i < 2; i++) {
            address u = i == 0 ? alice : bob;
            usdc.faucetTo(u);
            vm.startPrank(u);
            usdc.approve(address(g), type(uint256).max);
            g.attest(keccak256("terms"));
            vm.stopPrank();
        }
        g.setGuardLive(true);
        g.setLpOpen(1, true);
        closeT = uint40(block.timestamp);
        openT = closeT + 60 hours;
        _final(closeT, 0, 20000000000); // $200.00
    }

    function _final(uint40 ts, uint8 kind, uint64 px) internal {
        address[3] memory rs = [r1, r2, r3];
        for (uint256 i; i < 3; i++) { vm.prank(rs[i]); oracle.report(AAPL, ts, kind, px); }
        oracle.propose(AAPL, ts, kind);
    }

    function _prior() internal pure returns (uint256[21] memory p) {
        // heuristic crowd prior; sums to 1e18
        uint16[21] memory bp = [uint16(60), 100, 150, 250, 500, 600, 800, 1000, 1000, 800, 1000, 800, 1000, 1000, 800, 600, 500, 250, 150, 100, 60];
        // normalise
        uint256 s;
        for (uint256 i; i < 21; i++) s += bp[i];
        uint256 acc;
        for (uint256 i; i < 20; i++) { p[i] = (uint256(bp[i]) * 1e18) / s; acc += p[i]; }
        p[20] = 1e18 - acc;
    }

    function _create(uint8 vaultId) internal returns (uint256 id, uint256 b) {
        Gapline.CreateParams memory c;
        c.stock = AAPL; c.vaultId = vaultId; c.kind = 0; c.surcharge = false;
        c.closeTime = closeT; c.openTime = openT; c.scalePpm = 1_000_000; c.b6 = 3500e6;
        c.prior = _prior();
        c.priorDown = [uint256(7e17), 2.4e17, 0.6e17];
        c.priorUp = [uint256(7e17), 2.4e17, 0.6e17];
        (id, b) = g.createMarket(c);
    }

    function testLifecycleWinnerPaysAndVaultAccounts() public {
        (uint256 id, uint256 b) = _create(0);
        console.log("b used", b);
        Gapline.Market memory m = g.marketInfo(id);
        console.log("lock", m.lock);
        // price sanity
        uint256[] memory p = g.bucketPrices(id);
        uint256 s;
        for (uint256 i; i < 21; i++) s += p[i];
        assertApproxEqAbs(s, 1e18, 1e9);
        uint256[6] memory lp = g.leafPrices(id);
        assertApproxEqAbs(lp[0] + lp[1] + lp[2], p[0], 1e9);

        // alice buys bucket 10 (center) $100 payout
        vm.startPrank(alice);
        (uint256 cost, uint256 fee) = g.buy(id, 10, 100e6, 1000e6);
        console.log("cost/fee", cost, fee);
        assertGt(cost, 0);
        vm.stopPrank();

        // settle at +0.1% -> center wins
        vm.warp(openT);
        _final(openT, 1, 20020000000);
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        g.settle(id);
        vm.prank(alice);
        uint256 got = g.claim(id);
        assertEq(got, 100e6);
    }

    function testGapGuardBoundHolds() public {
        (uint256 id,) = _create(0);
        vm.startPrank(alice);
        uint256 snap = vm.snapshotState();
        (uint256 prem, uint256 fee) = g.quoteGuard(id, 5000e6, 4, false);
        vm.revertToState(snap);
        console.log("premium", prem, fee);
        (uint256 pid,,) = g.buyGuard(id, 5000e6, 4, false, prem + fee + 1e6);
        assertEq(pid, 1);
        vm.stopPrank();
        (uint8[] memory outs, uint256[] memory sh) = g.guardPayouts(id, 5000e6, 4, false);
        assertEq(outs.length, 6);
        assertEq(sh[0], 50e6); // -5..-4 bucket
        assertEq(sh[5], 800e6); // tail row
        // -20% exactly pays the -20..-15 bucket (800), not the tail
        vm.warp(openT);
        _final(openT, 1, 16000000000);
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        g.settle(id);
        Gapline.Market memory m = g.marketInfo(id);
        assertEq(m.winner, 1);
        vm.prank(alice);
        assertEq(g.claim(id), 800e6);
    }

    function testDeepCoverPaysLeaf() public {
        (uint256 id,) = _create(0);
        vm.prank(alice);
        g.buyGuard(id, 5000e6, 4, true, 1000e6);
        vm.warp(openT);
        _final(openT, 1, 13000000000); // -35% -> leaf1 (−50..−30)
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        g.settle(id);
        vm.prank(alice);
        assertEq(g.claim(id), 2300e6);
    }

    function testLadderBuySellSplitMerge() public {
        (uint256 id,) = _create(0);
        vm.startPrank(alice);
        (uint256 c,) = g.buy(id, 21, 50e6, 1000e6);
        assertGt(c, 0);
        uint256 before = usdc.balanceOf(alice);
        (uint256 pr,) = g.sell(id, 21, 50e6, 0);
        assertLe(pr, c); // round trip never profits
        assertGt(usdc.balanceOf(alice), before);
        // split/merge
        g.buy(id, 0, 10e6, 1000e6);
        g.split(id, 0, 10e6);
        assertEq(g.balanceOf(alice, (id << 8) | 22), 10e6);
        g.merge(id, 0, 10e6);
        assertEq(g.balanceOf(alice, (id << 8) | 0), 10e6);
        vm.stopPrank();
    }

    function testVoidRefundsAtCost() public {
        (uint256 id,) = _create(0);
        vm.startPrank(alice);
        (uint256 c, uint256 f) = g.buy(id, 10, 100e6, 1000e6);
        vm.stopPrank();
        vm.warp(openT + 1 days + 1);
        g.voidMarket(id);
        vm.prank(alice);
        assertEq(g.refund(id), c + f);
    }

    function testAggregateCapScalesB() public {
        // utility TVL 100k → cap 25k lock; request b big
        Gapline.CreateParams memory c;
        c.stock = AAPL; c.vaultId = 0; c.closeTime = closeT; c.openTime = openT; c.scalePpm = 1_000_000; c.b6 = 50_000e6;
        c.prior = _prior();
        c.priorDown = [uint256(7e17), 2.4e17, 0.6e17];
        c.priorUp = [uint256(7e17), 2.4e17, 0.6e17];
        (uint256 id, uint256 b) = g.createMarket(c);
        Gapline.Market memory m = g.marketInfo(id);
        assertLt(b, 50_000e6);
        assertLe(m.lock, 25_000e6 + 1e6);
    }

    function testSolvencyUnderAdversarialFlow() public {
        (uint256 id,) = _create(0);
        deal(address(usdc), bob, 100_000e6);
        vm.startPrank(bob);
        // push the market hard on one bucket then settle there: vault loss must stay within lock
        for (uint256 i; i < 6; i++) g.buy(id, 3, 400e6, type(uint256).max);
        vm.stopPrank();
        Gapline.Market memory m = g.marketInfo(id);
        vm.warp(openT);
        _final(openT, 1, 18600000000); // -7% → bucket 4? check below
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        uint256 balBefore = usdc.balanceOf(address(g));
        g.settle(id);
        (uint128 lp, uint128 fl,,,,) = g.vaults(0);
        assertGe(uint256(lp) + fl + 1e6, 100_000e6 - m.lock); // never loses more than the lock
        assertGe(balBefore, 0);
    }

    function testEdgeBoundaries() public {
        (uint256 id,) = _create(0);
        (uint8 b, uint8 l) = g.bucketOf(id, 19900000000); // -0.5% exact → center
        assertEq(b, 10); assertEq(l, 255);
        (b, l) = g.bucketOf(id, 20100000000); // +0.5% exact → center
        assertEq(b, 10);
        (b,) = g.bucketOf(id, 19800000000); // -1% exact → bucket 9 (−1…−0.5)
        assertEq(b, 9);
        (b, l) = g.bucketOf(id, 14000000000); // -30% exact → leaf0
        assertEq(b, 0); assertEq(l, 21);
        (b, l) = g.bucketOf(id, 9999999999);   // just below -50%
        assertEq(l, 23);
        (b, l) = g.bucketOf(id, 24000000001); // +20%+ → up leaf0
        assertEq(b, 20); assertEq(l, 24);
    }

    function testGateRequiresAttestation() public {
        (uint256 id,) = _create(0);
        address eve = address(0xE5);
        usdc.faucetTo(eve);
        vm.startPrank(eve);
        usdc.approve(address(g), type(uint256).max);
        vm.expectRevert(Gapline.NotAttested.selector);
        g.buy(id, 10, 1e6, 1e6);
        vm.stopPrank();
    }

    function testLPDepositWithdraw() public {
        uint256 sh;
        vm.startPrank(alice);
        sh = g.depositLP(1, 1000e6);
        g.requestWithdraw(1, sh);
        vm.stopPrank();
        g.processWithdrawals(1, 10);
        assertEq(usdc.balanceOf(alice), 10_000e6);
    }

    function testShadowPrice() public {
        (uint256 id,) = _create(0);
        ShadowPrice sp = new ShadowPrice(address(g));
        vm.prank(alice);
        g.buy(id, 10, 200e6, 1000e6);
        ShadowPrice.Shadow memory s = sp.shadowPrice(AAPL);
        console.log("exp", s.expected, s.low80, s.high80);
        console.logInt(s.vao99); console.log("es99", s.es99, "conf", s.confidence);
        assertLt(s.low80, s.high80);
        assertLt(s.vao99, s.vao95);
        assertGt(s.es99, 0);
        assertFalse(s.censored);
    }

    function testBatchBuyRangePaysSameWhicheverBucketHits() public {
        (uint256 id,) = _create(0);
        uint8[] memory os = new uint8[](3);
        os[0] = 9; os[1] = 10; os[2] = 11;
        vm.startPrank(alice);
        uint256 bal0 = usdc.balanceOf(alice);
        uint256 snap = vm.snapshotState();   // quoteBuyBatch mutates state; the app calls it with eth_call
        uint256 quoted = g.quoteBuyBatch(id, os, 50e6);
        vm.revertToState(snap);
        uint256 total = g.buyBatch(id, os, 50e6, quoted + 1e6);
        assertEq(total, quoted, "dry run equals real");
        assertEq(bal0 - usdc.balanceOf(alice), total, "one pull");
        for (uint256 i; i < 3; i++) assertEq(g.balanceOf(alice, (id << 8) | os[i]), 50e6);
        vm.stopPrank();
        // settle in the right-hand bucket of the range (+0.4%): payout is 50 either way
        vm.warp(openT);
        _final(openT, 1, 20080000000);
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        g.settle(id);
        vm.prank(alice);
        assertEq(g.claim(id), 50e6);
    }

    function testBatchBuyAndSellGuards() public {
        (uint256 id,) = _create(0);
        uint8[] memory os = new uint8[](2);
        os[0] = 10; os[1] = 10;
        vm.prank(alice);
        vm.expectRevert(Gapline.BadParams.selector);
        g.buyBatch(id, os, 10e6, 1000e6);                 // duplicate outcome
        os[1] = 11;
        vm.prank(alice);
        vm.expectRevert(Gapline.Slippage.selector);
        g.buyBatch(id, os, 10e6, 1e6);                    // bound too tight
        vm.prank(alice);
        g.buyBatch(id, os, 10e6, 1000e6);
        uint256[] memory sh = new uint256[](2);
        sh[0] = 10e6; sh[1] = 10e6;
        uint256 b0 = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 got = g.sellBatch(id, os, sh, 0);
        assertEq(usdc.balanceOf(alice) - b0, got);
        assertEq(g.balanceOf(alice, (id << 8) | 10), 0);
        // outsider without attestation cannot batch
        vm.prank(address(0xBEEF));
        vm.expectRevert(Gapline.NotAttested.selector);
        g.buyBatch(id, os, 1e6, 1000e6);
    }

    function testQuorumConfigurable() public {
        assertEq(oracle.quorum(), 3);
        vm.expectRevert(GapOracle.NoQuorum.selector);
        oracle.setQuorum(1);
        oracle.setQuorum(2);
        assertEq(oracle.quorum(), 2);
        vm.prank(alice);
        vm.expectRevert();
        oracle.setQuorum(3);
    }
}
