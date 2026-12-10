// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Gapline} from "./Gapline.sol";

/// @title ShadowPrice — Value-at-Open oracle (spec §4, §5b), computed from the live bucket prices every block.
/// @dev gap values are signed ppm of the last close (1e6 = +100%). ES99 is a positive loss severity and a lower bound.
contract ShadowPrice {
    Gapline public immutable core;

    struct Shadow {
        uint256 marketId;
        uint64 lastClose; // 8dp
        uint64 expected; // 8dp price
        uint64 low80; // 8dp price
        uint64 high80;
        int256 expectedGap; // ppm
        int256 vao95; // ppm (negative = loss)
        int256 vao99;
        uint256 es99; // ppm loss severity, lower bound
        uint8 confidence; // 0..100
        bool censored; // P(gap <= -50%) >= 1%
        bool esIsLowerBound;
        bool ladderMode;
        uint40 lastUpdated;
        uint8 state; // 0 trading, 1 settled, 2 void
    }

    constructor(address core_) { core = Gapline(core_); }

    uint16[10] internal MAG = [50, 100, 200, 300, 400, 500, 700, 1000, 1500, 2000];

    struct Atom { int256 lo; int256 hi; uint256 mass; }

    function _atoms(uint256 mid, uint256 sc) internal view returns (Atom[25] memory a) {
        uint256[] memory p = core.bucketPrices(mid);
        uint256[6] memory lp = core.leafPrices(mid);
        int256 e30 = int256(core.edgePpm(mid, 10));
        int256 e50 = int256(core.edgePpm(mid, 11));
        int256 e20 = int256((uint256(MAG[9]) * 100 * sc) / 1e6);
        uint256 n;
        a[n++] = Atom(-1_000_000, -e50, lp[2]);
        a[n++] = Atom(-e50, -e30, lp[1]);
        a[n++] = Atom(-e30, -e20, lp[0]);
        for (uint256 k = 9; k >= 1; k--) { // buckets 1..9 (negative)
            // bucket 10-k spans (-e_k, -e_{k-1})
            a[n++] = Atom(-int256((uint256(MAG[k]) * 100 * sc) / 1e6), -int256((uint256(MAG[k - 1]) * 100 * sc) / 1e6), p[10 - k]);
        }
        a[n++] = Atom(-int256((uint256(MAG[0]) * 100 * sc) / 1e6), int256((uint256(MAG[0]) * 100 * sc) / 1e6), p[10]);
        for (uint256 k = 1; k <= 9; k++) {
            a[n++] = Atom(int256((uint256(MAG[k - 1]) * 100 * sc) / 1e6), int256((uint256(MAG[k]) * 100 * sc) / 1e6), p[10 + k]);
        }
        a[n++] = Atom(e20, e30, lp[3]);
        a[n++] = Atom(e30, e50, lp[4]);
        a[n++] = Atom(e50, 1_000_000, lp[5]);
    }

    function _quantile(Atom[25] memory a, uint256 alpha) internal pure returns (int256) {
        uint256 cum;
        for (uint256 i; i < 25; i++) {
            if (a[i].mass > 0 && cum + a[i].mass >= alpha) {
                uint256 within = alpha - cum;
                return a[i].lo + int256(((uint256(a[i].hi - a[i].lo)) * within) / a[i].mass);
            }
            cum += a[i].mass;
        }
        return a[24].hi;
    }

    function shadow(uint256 mid) public view returns (Shadow memory s) {
        Gapline.Market memory m = core.marketInfo(mid);
        s.marketId = mid;
        s.lastClose = m.lastClose;
        s.state = m.state;
        s.lastUpdated = m.lastTrade == 0 ? m.closeTime : m.lastTrade;
        s.ladderMode = true;
        s.esIsLowerBound = true;
        Atom[25] memory a = _atoms(mid, m.scalePpm);

        int256 mean;
        // tails treated as +/-25% (spec §3)
        mean = _meanSpec(a, m.scalePpm);
        s.expectedGap = mean;
        s.expected = uint64(uint256((int256(uint256(m.lastClose)) * (1_000_000 + mean)) / 1_000_000));
        int256 l = _quantile(a, 1e17);
        int256 h = _quantile(a, 9e17);
        s.low80 = uint64(uint256((int256(uint256(m.lastClose)) * (1_000_000 + l)) / 1_000_000));
        s.high80 = uint64(uint256((int256(uint256(m.lastClose)) * (1_000_000 + h)) / 1_000_000));
        s.vao95 = _quantile(a, 5e16);
        s.vao99 = _quantile(a, 1e16);
        // ES99 lower bound: mass of the lowest 1% valued at each atom's least severe (upper) edge
        uint256 remaining = 1e16;
        uint256 acc;
        for (uint256 i; i < 25 && remaining > 0; i++) {
            uint256 mass = a[i].mass > remaining ? remaining : a[i].mass;
            int256 hi = a[i].hi > 0 ? int256(0) : a[i].hi;
            acc += mass * uint256(-hi);
            remaining -= mass;
        }
        s.es99 = acc / 1e16;
        s.censored = a[0].mass >= 1e16;
        s.confidence = _confidence(mid, m);
        if (m.state == 2) s.confidence = 0;
    }

    function _meanSpec(Atom[25] memory a, uint256 sc) internal pure returns (int256 mean) {
        int256 t = int256((uint256(2000) * 100 * sc) / 1e6);
        int256 tail = (t * 125) / 100; // 25% for the unscaled tail
        uint256 downTail = a[0].mass + a[1].mass + a[2].mass;
        uint256 upTail = a[22].mass + a[23].mass + a[24].mass;
        mean = (-tail * int256(downTail)) / 1e18 + (tail * int256(upTail)) / 1e18;
        for (uint256 i = 3; i < 22; i++) mean += (((a[i].lo + a[i].hi) / 2) * int256(a[i].mass)) / 1e18;
    }

    function _confidence(uint256 mid, Gapline.Market memory m) internal view returns (uint8) {
        uint256 bEff = core.bEff6(mid);
        uint256 d = (40 * bEff) / 5000e6; if (d > 40) d = 40;
        uint256 v = (25 * uint256(m.volume)) / 20_000e6; if (v > 25) v = 25;
        uint256 t = m.traders; if (t > 20) t = 20;
        uint256 r;
        if (m.lastTrade != 0) {
            uint256 age = block.timestamp - m.lastTrade;
            r = age >= 6 hours ? 0 : 15 - (15 * age) / 6 hours;
        }
        return uint8(d + v + t + r);
    }

    /// @notice latest market for a stock.
    function shadowPrice(bytes32 stock) external view returns (Shadow memory) {
        uint256 mid = core.activeMarket(stock);
        require(mid != 0, "no market");
        return shadow(mid);
    }
}
