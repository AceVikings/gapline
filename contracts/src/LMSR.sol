// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {FixedPointMathLib as F} from "solady/utils/FixedPointMathLib.sol";

/// @notice Logarithmic market scoring rule over a vector of outcome shares (all values WAD, signed).
library LMSR {
    /// @dev C(q) = m + b * ln(sum exp((q_i - m)/b)), stable for any q.
    function cost(int256[] memory q, uint256 b) internal pure returns (int256) {
        int256 m = q[0];
        uint256 n = q.length;
        for (uint256 i = 1; i < n; i++) if (q[i] > m) m = q[i];
        int256 sum;
        for (uint256 i; i < n; i++) sum += F.expWad(F.sDivWad(q[i] - m, int256(b)));
        return m + F.sMulWad(int256(b), F.lnWad(sum));
    }

    /// @dev prices (WAD, sum ~ 1e18).
    function prices(int256[] memory q, uint256 b) internal pure returns (uint256[] memory p) {
        uint256 n = q.length;
        p = new uint256[](n);
        int256 m = q[0];
        for (uint256 i = 1; i < n; i++) if (q[i] > m) m = q[i];
        uint256 sum;
        for (uint256 i; i < n; i++) {
            p[i] = uint256(F.expWad(F.sDivWad(q[i] - m, int256(b))));
            sum += p[i];
        }
        for (uint256 i; i < n; i++) p[i] = (p[i] * 1e18) / sum;
    }

    /// @dev q_i = b ln(p_i) so that initial prices equal the prior and C(q0) = 0.
    function seed(uint256[] memory prior, uint256 b) internal pure returns (int256[] memory q) {
        q = new int256[](prior.length);
        for (uint256 i; i < prior.length; i++) q[i] = F.sMulWad(int256(b), F.lnWad(int256(prior[i])));
    }

    /// @dev worst-case loss of the maker seeded at `prior`: b * ln(1/p_min).
    function maxLoss(uint256[] memory prior, uint256 b) internal pure returns (uint256) {
        uint256 pmin = prior[0];
        for (uint256 i = 1; i < prior.length; i++) if (prior[i] < pmin) pmin = prior[i];
        return uint256(F.sMulWad(int256(b), -F.lnWad(int256(pmin))));
    }
}
