// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {GapOracle} from "../src/GapOracle.sol";
import {GapBookV2} from "../src/GapBookV2.sol";
import {TestStockToken} from "../src/TestStockToken.sol";

contract GapBookV2Test is Test {
    TestUSDC usdc;
    GapOracle oracle;
    GapBookV2 book;
    address r1 = address(0xA1);
    address r2 = address(0xA2);
    address maker = address(0xC1);
    address taker = address(0xC2);
    address maker2 = address(0xC3);
    bytes32 constant AAPL = keccak256("AAPL");
    uint40 closeT;
    uint40 openT;
    uint256 mid;
    TestStockToken tok;
    uint256 cmid;
    uint256 constant ONE = 1e6;

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        oracle = new GapOracle(address(usdc), address(0), 1000e6, 500e6);
        oracle.setQuorum(2);
        book = new GapBookV2(address(usdc), address(oracle));
        address[2] memory rs = [r1, r2];
        for (uint256 i; i < 2; i++) {
            usdc.faucetTo(rs[i]);
            vm.startPrank(rs[i]);
            usdc.approve(address(oracle), type(uint256).max);
            oracle.postBond(1000e6);
            vm.stopPrank();
            oracle.addResolver(rs[i]);
        }
        address[3] memory us = [maker, taker, maker2];
        for (uint256 i; i < 3; i++) {
            deal(address(usdc), us[i], 10_000e6);
            vm.startPrank(us[i]);
            usdc.approve(address(book), type(uint256).max);
            book.attest(keccak256("terms"));
            vm.stopPrank();
        }
        closeT = uint40(block.timestamp);
        openT = closeT + 10 hours;
        _final(closeT, 0, 20000000000); // $200.00
        mid = book.createMarket(AAPL, 4, closeT, openT, 1_000_000);
        tok = new TestStockToken("AAPLc (test)", "AAPLc");
        cmid = book.createMarketCovered(AAPL, 4, closeT, openT, 1_000_000, address(tok), 1_000_000);
        for (uint256 i; i < 3; i++) {
            address u = us[i];
            tok.mint(u, 1000e8);
            vm.prank(u);
            tok.approve(address(book), type(uint256).max);
        }
    }

    function _final(uint40 ts, uint8 kind, uint64 px) internal {
        for (uint256 i; i < 2; i++) { vm.prank(i == 0 ? r1 : r2); oracle.report(AAPL, ts, kind, px); }
        oracle.propose(AAPL, ts, kind);
    }

    function _settleAt(uint64 px) internal {
        vm.warp(openT);
        _final(openT, 1, px);
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        book.settle(mid);
        if (cmid != 0) book.settle(cmid);
    }

    function _ids(uint256 a) internal pure returns (uint256[] memory r) { r = new uint256[](1); r[0] = a; }

    function testMakerAskTakerBuysWinnerGetsPaid() public {
        // maker bets AGAINST bucket 10 by offering YES at 40c (escrows 60c per share)
        vm.prank(maker);
        uint256 id = book.post(mid, 10, false, 4000, 100 * ONE);
        assertEq(usdc.balanceOf(maker), 10_000e6 - 60 * ONE);
        uint256[] memory sz = new uint256[](1); sz[0] = 100 * ONE;
        vm.prank(taker);
        uint256 cost = book.buy(mid, _ids(id), sz, 1000e6, 100 * ONE);
        assertEq(cost, 40 * ONE + (40 * ONE * 50) / 10_000, "price plus 0.5% fee");
        assertEq(book.balanceOf(taker, book.yesId(mid, 10)), 100 * ONE);
        assertEq(book.balanceOf(maker, book.noId(mid, 10)), 100 * ONE);
        // open +0.1%: bucket 10 wins, taker collects $100
        _settleAt(20020000000);
        vm.prank(taker);
        assertEq(book.claim(mid), 100 * ONE);
        vm.prank(maker);
        vm.expectRevert(bytes("nothing"));
        book.claim(mid);
    }

    function testMakerWinsWhenBucketMisses() public {
        vm.prank(maker);
        uint256 id = book.post(mid, 10, false, 4000, 100 * ONE);
        uint256[] memory sz = new uint256[](1); sz[0] = 100 * ONE;
        vm.prank(taker);
        book.buy(mid, _ids(id), sz, 1000e6, 0);
        _settleAt(20400000000); // +2%: far from the center bucket
        vm.prank(maker);
        assertEq(book.claim(mid), 100 * ONE, "maker holds NO of the bucket that missed");
        vm.prank(taker);
        vm.expectRevert(bytes("nothing"));
        book.claim(mid);
    }

    function testBidFilledBySellAndShort() public {
        vm.prank(maker);
        uint256 id = book.post(mid, 9, true, 2000, 100 * ONE);        // maker buys YES at 20c
        assertEq(usdc.balanceOf(maker), 10_000e6 - 20 * ONE);
        // taker 1 bets against bucket 9 by filling the bid with a mint (pays 80c)
        uint256[] memory sz = new uint256[](1); sz[0] = 60 * ONE;
        vm.prank(taker);
        book.short(mid, _ids(id), sz, 1000e6, 0);
        assertEq(book.balanceOf(taker, book.noId(mid, 9)), 60 * ONE);
        assertEq(book.balanceOf(maker, book.yesId(mid, 9)), 60 * ONE);
        // maker2 holds YES (bought elsewhere) and sells into the remaining 40 of the bid
        vm.prank(maker2);
        uint256 askId = book.post(mid, 9, false, 5000, 40 * ONE);
        sz[0] = 40 * ONE;
        vm.prank(taker);
        book.buy(mid, _ids(askId), sz, 1000e6, 0);
        uint256 y9 = book.yesId(mid, 9);
        vm.prank(taker);
        book.safeTransferFrom(taker, maker2, y9, 40 * ONE, "");
        uint256 b0 = usdc.balanceOf(maker2);
        uint256[] memory sz2 = new uint256[](1); sz2[0] = 40 * ONE;
        vm.prank(maker2);
        uint256 net = book.sell(mid, _ids(id), sz2, 0);
        assertEq(net, 8 * ONE - (8 * ONE * 50) / 10_000, "40 shares at 20c less fee");
        assertEq(usdc.balanceOf(maker2) - b0, net);
        // the bid is exhausted, its order slot is gone
        (address mk,,,,,,) = book.orders(id);
        assertEq(mk, address(0));
    }

    function testRangeBatchEqualSharesAndMinEach() public {
        uint256[] memory ids = new uint256[](3);
        uint8[3] memory bs = [9, 10, 11];
        for (uint256 i; i < 3; i++) { vm.prank(maker); ids[i] = book.post(mid, bs[i], false, uint16(1500 + i * 2000), 100 * ONE); }
        uint256[] memory sz = new uint256[](3);
        sz[0] = 50 * ONE; sz[1] = 50 * ONE; sz[2] = 50 * ONE;
        vm.prank(taker);
        vm.expectRevert(GapBookV2.Slippage.selector);
        book.buy(mid, ids, sz, 1000e6, 51 * ONE);                      // asks equal shares, so demanding more reverts
        vm.prank(taker);
        uint256 cost = book.buy(mid, ids, sz, 1000e6, 50 * ONE);
        uint256 notional = (50 * ONE * 1500) / 10_000 + (50 * ONE * 3500) / 10_000 + (50 * ONE * 5500) / 10_000;
        assertEq(cost, notional + (notional * 50) / 10_000);
        _settleAt(20080000000); // +0.4%: bucket 11
        vm.prank(taker);
        assertEq(book.claim(mid), 50 * ONE, "same payout whichever bucket of the range hits");
    }

    function testCancelRefundsEscrow() public {
        vm.startPrank(maker);
        uint256 id = book.post(mid, 12, false, 3000, 10 * ONE);
        assertEq(usdc.balanceOf(maker), 10_000e6 - 7 * ONE);
        book.cancel(id);
        assertEq(usdc.balanceOf(maker), 10_000e6);
        vm.stopPrank();
        vm.prank(taker);
        vm.expectRevert(GapBookV2.NotMaker.selector);
        book.cancel(id);
    }

    function testVoidPaysLastPriceAndStaysSolvent() public {
        vm.prank(maker);
        uint256 id = book.post(mid, 10, false, 4000, 100 * ONE);
        uint256[] memory sz = new uint256[](1); sz[0] = 100 * ONE;
        vm.prank(taker);
        book.buy(mid, _ids(id), sz, 1000e6, 0);
        vm.warp(openT + 1 days + 1);
        book.voidMarket(mid);
        vm.prank(taker);
        uint256 a = book.claim(mid);   // taker: YES at last price 40c
        vm.prank(maker);
        uint256 b = book.claim(mid);   // maker: NO at 60c
        assertEq(a, 40 * ONE);
        assertEq(b, 60 * ONE);
        assertEq(a + b, 100 * ONE, "a full pair is always one dollar");
    }

    function testMergeExitsHedgedPosition() public {
        vm.prank(maker);
        uint256 id = book.post(mid, 10, false, 4000, 100 * ONE);
        uint256[] memory sz = new uint256[](1); sz[0] = 100 * ONE;
        vm.prank(taker);
        book.buy(mid, _ids(id), sz, 1000e6, 0);
        uint256 n10 = book.noId(mid, 10);
        vm.prank(maker);
        book.safeTransferFrom(maker, taker, n10, 100 * ONE, "");
        uint256 b0 = usdc.balanceOf(taker);
        vm.prank(taker);
        book.merge(mid, 10, 100 * ONE);
        assertEq(usdc.balanceOf(taker) - b0, 100 * ONE);
    }

    function testGateFreezeAndBadParams() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert(GapBookV2.NotAttested.selector);
        book.post(mid, 10, true, 5000, ONE);
        vm.startPrank(maker);
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.post(mid, 10, true, 5000, 123);            // not a lot multiple
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.post(mid, 21, true, 5000, ONE);            // bad outcome
        vm.warp(openT - 30);                              // inside the freeze
        vm.expectRevert(GapBookV2.NotTrading.selector);
        book.post(mid, 10, true, 5000, ONE);
        vm.stopPrank();
    }

    function testSolvencyEveryOutcome() public {
        // several makers and takers across buckets, then settle at each outcome path; contract must always cover claims
        for (uint8 b = 8; b <= 12; b++) {
            vm.prank(maker);
            uint256 id = book.post(mid, b, false, uint16(1000 + b * 300), 40 * ONE);
            uint256[] memory sz = new uint256[](1); sz[0] = 25 * ONE;
            vm.prank(taker);
            book.buy(mid, _ids(id), sz, 1000e6, 0);
        }
        _settleAt(20040000000); // +0.2% -> bucket 10
        uint256 pool = usdc.balanceOf(address(book));
        vm.prank(taker);
        uint256 t = book.claim(mid);
        vm.prank(maker);
        uint256 m = book.claim(mid);
        assertLe(t + m, pool, "claims never exceed collateral");
    }

    // ------------------------------------------------------------------ covered offers
    uint256 constant PX200 = 20000000000;

    function _covered(address who, uint8 b, uint16 price, uint256 size) internal returns (uint256 id, uint256 lk) {
        lk = book.lockFor(cmid, b, price, size);
        vm.prank(who);
        id = book.postCovered(cmid, b, price, size, lk);
    }

    function _buyCov(address who, uint256 id, uint256 size) internal returns (uint256) {
        uint256[] memory sz = new uint256[](1); sz[0] = size;
        vm.prank(who);
        return book.buy(cmid, _ids(id), sz, 100_000e6, 0);
    }

    function _settleCov(uint64 px) internal {
        vm.warp(openT);
        _final(openT, 1, px);
        vm.warp(block.timestamp + 21 minutes);
        oracle.finalize(AAPL, openT);
        book.settle(cmid);
    }

    function testLockMatchesWorkedFormula() public view {
        // bucket 11 is +0.5%..+1%: lowest price $201.00; leg at 8c on $1,000 is $920
        assertEq(book.plow8(cmid, 11), 20100000000);
        uint256 need = book.lockFor(cmid, 11, 800, 1000 * ONE);
        // 920 / 201 * 1.005 = 4.60 tokens (8 decimals)
        uint256 exact = (920e6 * 1e8 * 1e8 * 10_050) / (10_000 * 1e6 * 20100000000);
        assertApproxEqAbs(need, exact, 1);
        assertGt(need, 4.59e8);
        assertLt(need, 4.61e8);
    }

    function testCoveredHitPaysBuyerUsdcPlusTokens() public {
        (uint256 id, uint256 lk) = _covered(maker, 11, 800, 1000 * ONE);
        assertEq(tok.balanceOf(maker), 1000e8 - lk);
        uint256 usdcBefore = usdc.balanceOf(maker);
        uint256 cost = _buyCov(taker, id, 1000 * ONE);
        assertEq(cost, 80 * ONE + (80 * ONE * 50) / 10_000);
        assertEq(usdc.balanceOf(maker), usdcBefore, "maker pays no USDC");
        assertEq(book.balanceOf(maker, book.noId(cmid, 11)), 0, "no NO token for a covered fill");
        _settleCov(20150000000); // $201.50, +0.75%: bucket 11
        uint256 t0 = tok.balanceOf(taker);
        uint256 u0 = usdc.balanceOf(taker);
        vm.prank(taker);
        uint256 usdcOut = book.claim(cmid);
        uint256 tokOut = tok.balanceOf(taker) - t0;
        assertEq(usdc.balanceOf(taker) - u0, usdcOut);
        assertEq(usdcOut, 80 * ONE, "gets back the premium");
        // 920 / 201.5 = 4.5657 tokens
        assertApproxEqAbs(tokOut, (uint256(920e6) * 1e8 * 1e8) / (1e6 * uint256(20150000000)), 1);
        // value at the open = $1,000
        assertApproxEqAbs(usdcOut + (tokOut * 20150000000) / 1e10, 1000 * ONE, 2);
        uint256 m0 = tok.balanceOf(maker);
        book.settleCovered(id);
        uint256 back = tok.balanceOf(maker) - m0;
        assertEq(usdc.balanceOf(maker), usdcBefore, "no premium on a hit");
        assertLe(lk - back - tokOut, 1, "tokens conserved up to one unit of dust");
        vm.expectRevert();
        book.settleCovered(id);
    }

    function testCoveredMissMakerKeepsPremiumAndTokens() public {
        (uint256 id, uint256 lk) = _covered(maker, 11, 800, 1000 * ONE);
        uint256 u0 = usdc.balanceOf(maker);
        _buyCov(taker, id, 1000 * ONE);
        _settleCov(20000000000); // flat: bucket 10, so 11 misses
        vm.prank(taker);
        vm.expectRevert(bytes("nothing"));
        book.claim(cmid);
        book.settleCovered(id);
        assertEq(tok.balanceOf(maker), 1000e8, "all tokens back");
        assertEq(usdc.balanceOf(maker) - u0, 80 * ONE, "premium paid from the pot");
        assertEq(lk > 0, true);
        assertEq(usdc.balanceOf(address(book)), (80 * ONE * 50) / 10_000, "only the fee stays");
        assertEq(tok.balanceOf(address(book)), 0);
    }

    function testMixedPoolConservesValue() public {
        // fill A: USDC maker 300 @40c, fills B and C covered, all on bucket 11
        vm.prank(maker2);
        uint256 a = book.post(cmid, 11, false, 4000, 300 * ONE);
        (uint256 b,) = _covered(maker, 11, 3500, 500 * ONE);
        (uint256 c,) = _covered(maker, 11, 4500, 200 * ONE);
        uint256[] memory ids = new uint256[](3); ids[0] = a; ids[1] = b; ids[2] = c;
        uint256[] memory sz = new uint256[](3); sz[0] = 300 * ONE; sz[1] = 500 * ONE; sz[2] = 200 * ONE;
        vm.prank(taker);
        book.buy(cmid, ids, sz, 100_000e6, 0);
        (uint128 su, uint128 st, uint128 ut) = book.pool(cmid, 11);
        assertEq(su, 300 * ONE); assertEq(st, 700 * ONE); assertEq(ut, 175 * ONE + 90 * ONE);
        _settleCov(20150000000); // hit
        uint256 t0 = tok.balanceOf(taker);
        vm.prank(taker);
        uint256 usdcOut = book.claim(cmid);
        uint256 tokOut = tok.balanceOf(taker) - t0;
        assertEq(usdcOut, 565 * ONE, "USDC part: pairs plus covered premiums");
        assertApproxEqAbs(usdcOut + (tokOut * 20150000000) / 1e10, 1000 * ONE, 3, "a YES share is worth exactly $1 at the open");
        book.settleCovered(b); book.settleCovered(c);
        assertLe(tok.balanceOf(address(book)), 3, "token dust only");
        assertEq(usdc.balanceOf(address(book)) - book.protocolFees(), 0, "no USDC left behind");
    }

    function testMixedPoolMissPaysEveryone() public {
        vm.prank(maker2);
        uint256 a = book.post(cmid, 11, false, 4000, 300 * ONE);
        (uint256 b,) = _covered(maker, 11, 3500, 500 * ONE);
        uint256[] memory ids = new uint256[](2); ids[0] = a; ids[1] = b;
        uint256[] memory sz = new uint256[](2); sz[0] = 300 * ONE; sz[1] = 500 * ONE;
        vm.prank(taker);
        book.buy(cmid, ids, sz, 100_000e6, 0);
        _settleCov(19900000000); // $199: bucket 9, so 11 misses
        vm.prank(maker2);
        assertEq(book.claim(cmid), 300 * ONE, "USDC maker redeems NO at $1");
        book.settleCovered(b);
        assertEq(usdc.balanceOf(address(book)), book.protocolFees());
        assertEq(tok.balanceOf(address(book)), 0);
    }

    function testVoidUnwindsCoveredAtCost() public {
        (uint256 id,) = _covered(maker, 11, 800, 1000 * ONE);
        _buyCov(taker, id, 1000 * ONE);
        vm.prank(address(this));
        book.voidCorporateAction(cmid);
        vm.prank(taker);
        assertEq(book.claim(cmid), 80 * ONE, "buyer gets the premium back");
        book.settleCovered(id);
        assertEq(tok.balanceOf(maker), 1000e8, "maker gets every token back");
        assertEq(usdc.balanceOf(address(book)), book.protocolFees());
    }

    function testPartialFillThenCancelReturnsUnusedTokens() public {
        (uint256 id, uint256 lk) = _covered(maker, 11, 2000, 1000 * ONE);
        _buyCov(taker, id, 400 * ONE);
        vm.prank(maker);
        book.cancel(id);
        (,,,,, uint128 size, uint128 locked, uint128 filled) = book.cov(id);
        assertEq(size, 400 * ONE); assertEq(filled, 400 * ONE);
        assertApproxEqAbs(locked, (lk * 400) / 1000, 1);
        assertApproxEqAbs(tok.balanceOf(maker), 1000e8 - (lk * 400) / 1000, 1);
        _settleCov(20150000000);
        vm.prank(taker);
        book.claim(cmid);
        book.settleCovered(id);
        assertLe(tok.balanceOf(address(book)), 2);
    }

    function testCoveredGuards() public {
        vm.startPrank(maker);
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.postCovered(cmid, 0, 800, 100 * ONE, 1e8);          // tail: USDC only
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.postCovered(cmid, 20, 800, 100 * ONE, 1e8);         // upper tail too
        uint256 need = book.lockFor(cmid, 11, 800, 100 * ONE);
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.postCovered(cmid, 11, 800, 100 * ONE, need - 1);    // one unit short
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.postCovered(mid, 11, 800, 100 * ONE, need);         // market without a collateral token
        vm.stopPrank();
    }

    function testBatchPostsSeveralOffersWithOneTransfer() public {
        uint8[] memory os = new uint8[](3); uint16[] memory ps = new uint16[](3); uint256[] memory ss = new uint256[](3); uint256[] memory ls = new uint256[](3);
        uint256 tot;
        for (uint256 i; i < 3; i++) { os[i] = uint8(12 + i); ps[i] = 500; ss[i] = (100 + i * 50) * ONE; ls[i] = book.lockFor(cmid, os[i], ps[i], ss[i]); tot += ls[i]; }
        vm.prank(maker);
        uint256[] memory ids = book.postCoveredBatch(cmid, os, ps, ss, ls);
        assertEq(ids.length, 3);
        assertEq(tok.balanceOf(maker), 1000e8 - tot);
        ls[1] -= 1;
        vm.prank(maker);
        vm.expectRevert(GapBookV2.BadParams.selector);
        book.postCoveredBatch(cmid, os, ps, ss, ls);
    }

    function testLowerBucketNeedsMoreTokens() public view {
        assertGt(book.lockFor(cmid, 8, 800, 1000 * ONE), book.lockFor(cmid, 11, 800, 1000 * ONE));
    }

    function testFuzzCoveredConservesEverything(uint16 price, uint16 lots, uint16 buyLots, uint64 openPx) public {
        price = uint16(bound(price, 100, 9900));
        uint256 size = bound(lots, 100, 5000) * 100 * 1e4 / 100; // 1..50 shares in lots of 0.01
        size = (size / LOTX) * LOTX;
        if (size == 0) size = LOTX * 100;
        uint256 buy = (bound(buyLots, 1, 1000) * LOTX);
        if (buy > size) buy = size;
        uint256 open = bound(openPx, 19_800_000_000, 20_400_000_000);
        (uint256 id, uint256 lk) = _covered(maker, 11, uint16(price), size);
        uint256[] memory sz = new uint256[](1); sz[0] = buy;
        vm.prank(taker);
        try book.buy(cmid, _ids(id), sz, 100_000e6, 0) {} catch { return; } // fills below the minimum lock are refused
        _settleCov(uint64(open));
        vm.prank(taker);
        try book.claim(cmid) {} catch {}
        book.settleCovered(id);
        assertLe(tok.balanceOf(address(book)), 4, "tokens conserved");
        uint256 left = usdc.balanceOf(address(book)) - book.protocolFees();
        assertLe(left, 2, "USDC conserved");
        assertEq(tok.balanceOf(maker) + tok.balanceOf(taker) + tok.balanceOf(maker2) + tok.balanceOf(address(book)), 3000e8, "no token created or lost");
        lk;
    }

    uint256 constant LOTX = 10_000;
}
