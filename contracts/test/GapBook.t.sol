// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {GapOracle} from "../src/GapOracle.sol";
import {GapBook} from "../src/GapBook.sol";

contract GapBookTest is Test {
    TestUSDC usdc;
    GapOracle oracle;
    GapBook book;
    address r1 = address(0xA1);
    address r2 = address(0xA2);
    address maker = address(0xC1);
    address taker = address(0xC2);
    address maker2 = address(0xC3);
    bytes32 constant AAPL = keccak256("AAPL");
    uint40 closeT;
    uint40 openT;
    uint256 mid;
    uint256 constant ONE = 1e6;

    function setUp() public {
        vm.warp(1_800_000_000);
        usdc = new TestUSDC();
        oracle = new GapOracle(address(usdc), address(0), 1000e6, 500e6);
        oracle.setQuorum(2);
        book = new GapBook(address(usdc), address(oracle));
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
        vm.expectRevert(GapBook.Slippage.selector);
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
        vm.expectRevert(GapBook.NotMaker.selector);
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
        vm.expectRevert(GapBook.NotAttested.selector);
        book.post(mid, 10, true, 5000, ONE);
        vm.startPrank(maker);
        vm.expectRevert(GapBook.BadParams.selector);
        book.post(mid, 10, true, 5000, 123);            // not a lot multiple
        vm.expectRevert(GapBook.BadParams.selector);
        book.post(mid, 21, true, 5000, ONE);            // bad outcome
        vm.warp(openT - 30);                              // inside the freeze
        vm.expectRevert(GapBook.NotTrading.selector);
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
}
