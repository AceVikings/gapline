// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC1155} from "solady/tokens/ERC1155.sol";
import {Ownable} from "solady/auth/Ownable.sol";
import {ReentrancyGuard} from "solady/utils/ReentrancyGuard.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {FixedPointMathLib as F} from "solady/utils/FixedPointMathLib.sol";
import {LMSR} from "./LMSR.sol";

interface IGapOracle {
    function key(bytes32 stockId, uint40 ts, uint8 kind) external pure returns (bytes32);
    function finalPrice(bytes32 k) external view returns (bool ok, uint64 price);
    function isVoid(bytes32 k) external view returns (bool);
}

/// @title Gapline core — Gap Markets, Tail Ladder, Gap Guard, vaults (spec §3, §5, §6)
/// @notice One LMSR market per stock per closed session over 21 non-uniform gap buckets. The two tail buckets
///         carry a Tail Ladder (three leaves each) priced by a conditional LMSR denominated in tail tokens.
///         Outcome ids: 0..20 buckets, 21..23 downside leaves (-30..-20, -50..-30, <=-50), 24..26 upside leaves.
contract Gapline is ERC1155, Ownable, ReentrancyGuard {
    using SafeTransferLib for address;

    // ------------------------------------------------------------------ constants
    uint256 internal constant NB = 21;
    uint8 internal constant UTILITY = 0;
    uint8 internal constant EVENT = 1;
    uint8 internal constant TRADING = 0;
    uint8 internal constant SETTLED = 1;
    uint8 internal constant VOID = 2;
    uint256 internal constant BASE_FEE_BPS = 50; // 0.5%
    uint256 internal constant SURCHARGE_BPS = 150; // +1.5% at full imbalance
    uint256 internal constant HALF_LIFE = 12 hours;
    uint256 public constant PARENT_DEPTH_BPS = 8500; // b' = 0.85 b
    uint256 public constant TAIL_DEPTH_BPS = 2500; // b_tail = 0.25 b'
    uint256 public constant CAP_BPS = 2500; // aggregate cap 25% of vault TVL
    uint256 public constant FREEZE = 60; // seconds before the open
    uint256 public constant MIN_B = 500e6;
    uint256 public constant MIN_QUOTE_B = 3000e6; // Gap Guard depth floor (b_eff)
    uint256 public constant EVENT_PROTOCOL_BPS = 2000;
    // edge magnitudes in bps: 0.5,1,2,3,4,5,7,10,15,20 then ladder 30,50
    uint16[12] internal EDGE = [50, 100, 200, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 5000];

    // ------------------------------------------------------------------ storage
    struct Vault {
        uint128 lp; // LP assets (share value = lp / shares)
        uint128 fl; // first-loss tranche (alongside, not inside, LP capital)
        uint128 locked; // sum of market locks
        uint128 shares;
        uint40 lastSettled;
        bool lpOpen;
    }

    struct Market {
        bytes32 stock;
        uint8 vaultId;
        uint8 kind; // 0 weekend, 1 holiday, 2 earnings, 3 macro
        bool surcharge;
        uint8 state;
        uint8 winner; // bucket index
        uint8 leaf; // 255 if none
        uint40 closeTime;
        uint40 openTime;
        uint40 settledAt;
        uint32 scalePpm;
        uint64 lastClose;
        uint64 openPrice;
        uint128 b; // WAD parent depth b'
        uint128 bTail; // WAD
        uint128 lock; // 6dp
        int128 collected; // 6dp net trade cash
        uint128 fees; // 6dp
        uint128 volume; // 6dp
        uint32 traders;
        uint40 lastTrade;
        int128 flow; // 6dp decayed directional flow
        uint40 flowAt;
    }

    IERC20Like public immutable usdc;
    IGapOracle public immutable oracle;
    address public keeper;
    address public guardian;
    bool public paused;
    /// @notice Gap Guard sales are enabled only after the pre-registered shadow window passes (spec §6.5b).
    bool public guardLive;
    uint256 public protocolFees;
    uint256 public marketCount;
    uint256 public policyCount;

    Vault[2] public vaults;
    mapping(uint256 => Market) public markets;
    mapping(uint256 => int256[21]) internal q;
    mapping(uint256 => int256[3][2]) internal sub;
    mapping(uint256 => uint256) public supply;
    mapping(bytes32 => uint256) public activeMarket;
    mapping(uint256 => mapping(address => int256)) public netCash;
    mapping(uint256 => mapping(address => uint256)) public feesPaid;
    mapping(uint256 => mapping(address => bool)) internal seen;
    mapping(address => uint256) public attestedAt;
    mapping(address => bool) public blocked;
    mapping(address => mapping(uint8 => uint256)) public lpShares;
    struct Withdrawal { address owner; uint128 shares; uint40 requestedAt; bool done; }
    mapping(uint8 => Withdrawal[]) public queue;
    mapping(uint8 => uint256) public queueHead;

    // ------------------------------------------------------------------ events / errors
    event MarketCreated(uint256 indexed id, bytes32 indexed stock, uint8 vaultId, uint8 kind, uint40 closeTime, uint40 openTime, uint64 lastClose, uint256 b6, uint256 lock);
    event Traded(uint256 indexed id, address indexed user, uint8 outcome, int256 shares6, int256 cash6, uint256 fee6);
    event GuardOpened(uint256 indexed id, uint256 indexed policyId, address indexed user, uint256 notional6, uint8 thresholdEdge, bool deep, uint256 premium6, uint256 fee6);
    event Settled(uint256 indexed id, uint64 openPrice, uint8 winner, uint8 leaf, int256 vaultDelta);
    event Voided(uint256 indexed id);
    event Claimed(uint256 indexed id, address indexed user, uint256 amount);
    event Refunded(uint256 indexed id, address indexed user, uint256 amount);
    event Attested(address indexed user, bytes32 termsHash);
    event Deposited(uint8 indexed vaultId, address indexed lp, uint256 amount, uint256 shares);
    event WithdrawRequested(uint8 indexed vaultId, address indexed lp, uint256 shares, uint256 index);
    event Withdrawn(uint8 indexed vaultId, address indexed lp, uint256 amount, uint256 shares);

    error NotKeeper();
    error Paused();
    error NotAttested();
    error Blocked();
    error NotTrading();
    error Slippage();
    error BadParams();
    error DepthTooLow();

    modifier onlyKeeper() { if (msg.sender != keeper && msg.sender != owner()) revert NotKeeper(); _; }
    modifier gate() {
        if (paused) revert Paused();
        if (attestedAt[msg.sender] == 0) revert NotAttested();
        if (blocked[msg.sender]) revert Blocked();
        _;
    }

    constructor(address usdc_, address oracle_) {
        _initializeOwner(msg.sender);
        usdc = IERC20Like(usdc_);
        oracle = IGapOracle(oracle_);
        keeper = msg.sender;
        guardian = msg.sender;
    }

    function uri(uint256) public pure override returns (string memory) { return "https://gapline.app/api/token/{id}.json"; }

    // ------------------------------------------------------------------ admin
    function setKeeper(address k) external onlyOwner { keeper = k; }
    function setGuardian(address g) external onlyOwner { guardian = g; }
    function setBlocked(address a, bool v) external onlyKeeper { blocked[a] = v; }
    function setLpOpen(uint8 v, bool open) external onlyOwner { vaults[v].lpOpen = open; }
    function setGuardLive(bool v) external onlyOwner { guardLive = v; }
    function pause(bool p) external { require(msg.sender == guardian || msg.sender == owner(), "auth"); paused = p; }
    function withdrawProtocolFees(address to) external onlyOwner { uint256 a = protocolFees; protocolFees = 0; address(usdc).safeTransfer(to, a); }

    function attest(bytes32 termsHash) external { attestedAt[msg.sender] = block.timestamp; emit Attested(msg.sender, termsHash); }

    // ------------------------------------------------------------------ vaults
    function depositFirstLoss(uint8 v, uint256 amt) external onlyOwner {
        address(usdc).safeTransferFrom(msg.sender, address(this), amt);
        vaults[v].fl += uint128(amt);
    }

    function depositLP(uint8 v, uint256 amt) external nonReentrant returns (uint256 sh) {
        Vault storage vt = vaults[v];
        if (!vt.lpOpen && msg.sender != owner()) revert BadParams();
        if (paused || blocked[msg.sender]) revert Paused();
        address(usdc).safeTransferFrom(msg.sender, address(this), amt);
        sh = (vt.shares == 0 || vt.lp == 0) ? amt : (amt * vt.shares) / vt.lp;
        vt.lp += uint128(amt);
        vt.shares += uint128(sh);
        lpShares[msg.sender][v] += sh;
        emit Deposited(v, msg.sender, amt, sh);
    }

    function requestWithdraw(uint8 v, uint256 sh) external returns (uint256 idx) {
        lpShares[msg.sender][v] -= sh;
        queue[v].push(Withdrawal(msg.sender, uint128(sh), uint40(block.timestamp), false));
        idx = queue[v].length - 1;
        emit WithdrawRequested(v, msg.sender, sh, idx);
    }

    /// @notice Withdrawals are processed FIFO only between settlements (a settlement must have happened after the request)
    ///         and only out of unlocked assets.
    function processWithdrawals(uint8 v, uint256 maxN) external nonReentrant {
        Vault storage vt = vaults[v];
        uint256 h = queueHead[v];
        uint256 n = queue[v].length;
        for (uint256 i; i < maxN && h < n; i++) {
            Withdrawal storage w = queue[v][h];
            if (!w.done) {
                if (vt.lastSettled <= w.requestedAt && vt.locked != 0) break;
                uint256 amt = (uint256(w.shares) * vt.lp) / vt.shares;
                uint256 free = uint256(vt.lp) + vt.fl - vt.locked;
                if (amt > free || amt > vt.lp) break;
                vt.lp -= uint128(amt);
                vt.shares -= w.shares;
                w.done = true;
                address(usdc).safeTransfer(w.owner, amt);
                emit Withdrawn(v, w.owner, amt, w.shares);
            }
            h++;
        }
        queueHead[v] = h;
    }

    function vaultTVL(uint8 v) public view returns (uint256) { return uint256(vaults[v].lp) + vaults[v].fl; }
    function shareValue(uint8 v) external view returns (uint256) { Vault storage vt = vaults[v]; return vt.shares == 0 ? 1e6 : (uint256(vt.lp) * 1e6) / vt.shares; }

    // ------------------------------------------------------------------ market creation
    struct CreateParams {
        bytes32 stock;
        uint8 vaultId;
        uint8 kind;
        bool surcharge;
        uint40 closeTime;
        uint40 openTime;
        uint32 scalePpm; // volatility class: 750000 low, 1000000 mid, 1500000 high
        uint256 b6; // requested depth b (6dp); parent runs at 0.85 b
        uint256[21] prior;
        uint256[3] priorDown;
        uint256[3] priorUp;
    }

    function createMarket(CreateParams calldata p) external onlyKeeper returns (uint256 id, uint256 bUsed6) {
        if (paused) revert Paused();
        if (p.vaultId > 1 || p.openTime <= p.closeTime + FREEZE || p.scalePpm < 500_000 || p.scalePpm > 2_000_000) revert BadParams();
        (bool ok, uint64 lastClose) = oracle.finalPrice(oracle.key(p.stock, p.closeTime, 0));
        if (!ok) revert BadParams();

        uint256[] memory pr = _arr21(p.prior);
        _checkPrior(pr);
        _checkPrior(_arr3(p.priorDown));
        _checkPrior(_arr3(p.priorUp));

        // lock scales linearly in b; size b down if the aggregate cap (25% of vault TVL) would be breached
        uint256 lockReq = _lockFor(pr, p.priorDown, p.priorUp, p.b6);
        Vault storage vt = vaults[p.vaultId];
        uint256 allowed = (vaultTVL(p.vaultId) * CAP_BPS) / 10_000;
        allowed = allowed > vt.locked ? allowed - vt.locked : 0;
        bUsed6 = p.b6;
        uint256 lock = lockReq;
        if (lockReq > allowed) {
            bUsed6 = (p.b6 * allowed) / lockReq;
            lock = _lockFor(pr, p.priorDown, p.priorUp, bUsed6);
        }
        if (bUsed6 < MIN_B) revert DepthTooLow();
        vt.locked += uint128(lock);

        id = ++marketCount;
        Market storage m = markets[id];
        m.stock = p.stock;
        m.vaultId = p.vaultId;
        m.kind = p.kind;
        m.surcharge = p.surcharge;
        m.leaf = 255;
        m.closeTime = p.closeTime;
        m.openTime = p.openTime;
        m.scalePpm = p.scalePpm;
        m.lastClose = lastClose;
        uint256 bw = (bUsed6 * 1e12 * PARENT_DEPTH_BPS) / 10_000;
        m.b = uint128(bw);
        m.bTail = uint128((bw * TAIL_DEPTH_BPS) / 10_000);
        m.lock = uint128(lock);
        int256[] memory q0 = LMSR.seed(pr, bw);
        for (uint256 i; i < NB; i++) q[id][i] = q0[i];
        int256[] memory d0 = LMSR.seed(_arr3(p.priorDown), m.bTail);
        int256[] memory u0 = LMSR.seed(_arr3(p.priorUp), m.bTail);
        for (uint256 j; j < 3; j++) { sub[id][0][j] = d0[j]; sub[id][1][j] = u0[j]; }
        activeMarket[p.stock] = id;
        emit MarketCreated(id, p.stock, p.vaultId, p.kind, p.closeTime, p.openTime, lastClose, bUsed6, lock);
    }

    function _lockFor(uint256[] memory pr, uint256[3] calldata dn, uint256[3] calldata up, uint256 b6) internal pure returns (uint256) {
        uint256 bp = (b6 * 1e12 * PARENT_DEPTH_BPS) / 10_000;
        uint256 bt = (bp * TAIL_DEPTH_BPS) / 10_000;
        uint256 w = LMSR.maxLoss(pr, bp) + LMSR.maxLoss(_arr3(dn), bt) + LMSR.maxLoss(_arr3(up), bt);
        return (w + 1e12 - 1) / 1e12;
    }

    function _checkPrior(uint256[] memory p) internal pure {
        uint256 s;
        for (uint256 i; i < p.length; i++) { if (p[i] < 2e15) revert BadParams(); s += p[i]; }
        if (s > 1e18 + 1e12 || s + 1e12 < 1e18) revert BadParams();
    }
    function _arr21(uint256[21] calldata a) internal pure returns (uint256[] memory r) { r = new uint256[](21); for (uint256 i; i < 21; i++) r[i] = a[i]; }
    function _arr3(uint256[3] calldata a) internal pure returns (uint256[] memory r) { r = new uint256[](3); for (uint256 i; i < 3; i++) r[i] = a[i]; }

    // ------------------------------------------------------------------ pricing helpers
    function _qParent(uint256 id) internal view returns (int256[] memory r) {
        r = new int256[](NB);
        int256[21] storage s = q[id];
        for (uint256 i; i < NB; i++) r[i] = s[i];
    }

    function _qSub(uint256 id, uint8 side) internal view returns (int256[] memory r) {
        r = new int256[](3);
        for (uint256 j; j < 3; j++) r[j] = sub[id][side][j];
    }

    function bucketPrices(uint256 id) public view returns (uint256[] memory) { return LMSR.prices(_qParent(id), markets[id].b); }

    /// @dev conditional leaf prices given the tail occurs, side 0 = downside, 1 = upside
    function leafConditional(uint256 id, uint8 side) public view returns (uint256[] memory) { return LMSR.prices(_qSub(id, side), markets[id].bTail); }

    /// @dev absolute probabilities of the six leaves (down j=0..2 then up j=0..2); they sum to the tail prices
    function leafPrices(uint256 id) public view returns (uint256[6] memory out) {
        uint256[] memory p = bucketPrices(id);
        for (uint8 s; s < 2; s++) {
            uint256[] memory c = leafConditional(id, s);
            uint256 tail = s == 0 ? p[0] : p[20];
            for (uint256 j; j < 3; j++) out[s * 3 + j] = (tail * c[j]) / 1e18;
        }
    }

    function _toCostCeil(int256 w) internal pure returns (uint256) { return w <= 0 ? 0 : (uint256(w) + 1e12 - 1) / 1e12; }
    function _toProceedsFloor(int256 w) internal pure returns (uint256) { return w >= 0 ? 0 : uint256(-w) / 1e12; }

    function _dir(uint8 o) internal pure returns (int256) {
        if (o == 10) return 0;
        if (o < 10 || (o >= 21 && o <= 23)) return -1;
        return 1;
    }

    function _decayedFlow(Market storage m) internal view returns (int256) {
        if (m.flow == 0) return 0;
        uint256 dt = block.timestamp - m.flowAt;
        int256 k = F.expWad(-int256((693147180559945309 * dt) / HALF_LIFE));
        return (int256(m.flow) * k) / 1e18;
    }

    function feeFor(uint256 id, uint8 outcome, uint256 amount6, bool buying) public view returns (uint256) {
        Market storage m = markets[id];
        uint256 bps = BASE_FEE_BPS;
        if (m.surcharge) {
            int256 f = _decayedFlow(m);
            int256 d = buying ? _dir(outcome) : -_dir(outcome);
            if (d != 0 && f != 0 && (f > 0) == (d > 0)) {
                uint256 af = uint256(f > 0 ? f : -f);
                uint256 ref = (uint256(m.b) / 1e12) / 4;
                uint256 x = af >= ref ? 1e18 : (af * 1e18) / ref;
                bps += (SURCHARGE_BPS * x) / 1e18;
            }
        }
        return (amount6 * bps + 9_999) / 10_000;
    }

    function _bumpFlow(Market storage m, uint8 o, uint256 amount6, bool buying) internal {
        int256 d = buying ? _dir(o) : -_dir(o);
        if (d == 0 || !m.surcharge) return;
        int256 f = _decayedFlow(m) + d * int256(amount6);
        m.flow = int128(f);
        m.flowAt = uint40(block.timestamp);
    }

    // ------------------------------------------------------------------ trading internals
    function _id(uint256 mid, uint8 o) internal pure returns (uint256) { return (mid << 8) | o; }

    function _requireTrading(Market storage m) internal view {
        if (m.state != TRADING || block.timestamp < m.closeTime || block.timestamp + FREEZE >= m.openTime) revert NotTrading();
    }

    /// @dev parent LMSR move of `d` WAD shares on bucket `o` (no tokens minted). returns signed WAD cost.
    function _moveParent(uint256 mid, uint8 o, int256 d) internal returns (int256) {
        int256[] memory qm = _qParent(mid);
        uint256 b = markets[mid].b;
        int256 c0 = LMSR.cost(qm, b);
        qm[o] += d;
        int256 c1 = LMSR.cost(qm, b);
        q[mid][o] += d;
        return c1 - c0;
    }

    function _moveSub(uint256 mid, uint8 side, uint8 leaf, int256 d) internal returns (int256) {
        int256[] memory qm = _qSub(mid, side);
        uint256 b = markets[mid].bTail;
        int256 c0 = LMSR.cost(qm, b);
        qm[leaf] += d;
        int256 c1 = LMSR.cost(qm, b);
        sub[mid][side][leaf] += d;
        return c1 - c0;
    }

    function _record(uint256 mid, uint8 o, int256 shares6, int256 cash6, uint256 fee6) internal {
        Market storage m = markets[mid];
        m.collected += int128(cash6);
        m.fees += uint128(fee6);
        uint256 abs = uint256(cash6 >= 0 ? cash6 : -cash6);
        m.volume += uint128(abs);
        m.lastTrade = uint40(block.timestamp);
        netCash[mid][msg.sender] += cash6;
        feesPaid[mid][msg.sender] += fee6;
        if (!seen[mid][msg.sender]) { seen[mid][msg.sender] = true; m.traders++; }
        emit Traded(mid, msg.sender, o, shares6, cash6, fee6);
    }

    /// @dev buys `shares6` of outcome `o` (bucket or ladder leaf). returns (cost, fee). Mints tokens to msg.sender.
    function _buy(uint256 mid, uint8 o, uint256 shares6) internal returns (uint256 cost, uint256 fee) {
        Market storage m = markets[mid];
        _requireTrading(m);
        int256 s = int256(shares6 * 1e12);
        if (o < NB) {
            cost = _toCostCeil(_moveParent(mid, o, s));
        } else {
            (uint8 side, uint8 leaf) = _leafOf(o);
            int256 ct = _moveSub(mid, side, leaf, s); // tail tokens paid, WAD
            if (ct < 0) ct = 0;
            cost = _toCostCeil(_moveParent(mid, side == 0 ? 0 : 20, ct));
        }
        fee = feeFor(mid, o, cost, true);
        _bumpFlow(m, o, cost, true);
        _record(mid, o, int256(shares6), int256(cost), fee);
        _mint(msg.sender, _id(mid, o), shares6, "");
        supply[_id(mid, o)] += shares6;
    }

    function _sell(uint256 mid, uint8 o, uint256 shares6) internal returns (uint256 proceeds, uint256 fee) {
        Market storage m = markets[mid];
        _requireTrading(m);
        int256 s = int256(shares6 * 1e12);
        if (o < NB) {
            proceeds = _toProceedsFloor(_moveParent(mid, o, -s));
        } else {
            (uint8 side, uint8 leaf) = _leafOf(o);
            int256 ct = -_moveSub(mid, side, leaf, -s); // tail tokens received, WAD
            if (ct < 0) ct = 0;
            proceeds = _toProceedsFloor(_moveParent(mid, side == 0 ? 0 : 20, -ct));
        }
        fee = feeFor(mid, o, proceeds, false);
        _bumpFlow(m, o, proceeds, false);
        _record(mid, o, -int256(shares6), -int256(proceeds), fee);
        _burn(msg.sender, _id(mid, o), shares6);
        supply[_id(mid, o)] -= shares6;
    }

    function _leafOf(uint8 o) internal pure returns (uint8 side, uint8 leaf) {
        if (o < 21 || o > 26) revert BadParams();
        uint8 k = o - 21;
        return (k / 3, k % 3);
    }

    // ------------------------------------------------------------------ public trading
    function buy(uint256 mid, uint8 outcome, uint256 shares6, uint256 maxCost6) external nonReentrant gate returns (uint256 cost, uint256 fee) {
        (cost, fee) = _buy(mid, outcome, shares6);
        if (cost + fee > maxCost6) revert Slippage();
        address(usdc).safeTransferFrom(msg.sender, address(this), cost + fee);
    }

    function sell(uint256 mid, uint8 outcome, uint256 shares6, uint256 minProceeds6) external nonReentrant gate returns (uint256 proceeds, uint256 fee) {
        (proceeds, fee) = _sell(mid, outcome, shares6);
        if (proceeds < fee || proceeds - fee < minProceeds6) revert Slippage();
        address(usdc).safeTransfer(msg.sender, proceeds - fee);
    }

    uint256 internal constant MAX_BATCH = 27;

    /// @notice buy `shares6` of each listed outcome in one transaction (a price range = a run of adjacent buckets).
    ///         Exactly one outcome wins, so the payout is `shares6` whichever listed outcome hits. One USDC pull, one slippage bound.
    function buyBatch(uint256 mid, uint8[] calldata outcomes, uint256 shares6, uint256 maxTotal6) external nonReentrant gate returns (uint256 total) {
        uint256 n = outcomes.length;
        if (n == 0 || n > MAX_BATCH) revert BadParams();
        for (uint256 i; i < n; i++) {
            for (uint256 j; j < i; j++) if (outcomes[j] == outcomes[i]) revert BadParams();
            (uint256 cost, uint256 fee) = _buy(mid, outcomes[i], shares6);
            total += cost + fee;
        }
        if (total > maxTotal6) revert Slippage();
        address(usdc).safeTransferFrom(msg.sender, address(this), total);
    }

    /// @notice sell several positions in one transaction. `minTotal6` bounds the combined net proceeds.
    function sellBatch(uint256 mid, uint8[] calldata outcomes, uint256[] calldata shares6, uint256 minTotal6) external nonReentrant gate returns (uint256 total) {
        uint256 n = outcomes.length;
        if (n == 0 || n > MAX_BATCH || shares6.length != n) revert BadParams();
        for (uint256 i; i < n; i++) {
            for (uint256 j; j < i; j++) if (outcomes[j] == outcomes[i]) revert BadParams();
            (uint256 proceeds, uint256 fee) = _sell(mid, outcomes[i], shares6[i]);
            if (proceeds < fee) revert Slippage();
            total += proceeds - fee;
        }
        if (total < minTotal6) revert Slippage();
        address(usdc).safeTransfer(msg.sender, total);
    }

    /// @notice dry run of buyBatch for the app (eth_call): total cost including fees, with price impact between legs.
    function quoteBuyBatch(uint256 mid, uint8[] calldata outcomes, uint256 shares6) external returns (uint256 total) {
        uint256 n = outcomes.length;
        if (n == 0 || n > MAX_BATCH) revert BadParams();
        for (uint256 i; i < n; i++) { (uint256 c, uint256 f) = _buyDry(mid, outcomes[i], shares6); total += c + f; }
    }

    /// @notice dry run for the app: same maths, nothing is pulled; call with eth_call.
    function quoteBuy(uint256 mid, uint8 outcome, uint256 shares6) external returns (uint256 cost, uint256 fee) {
        (cost, fee) = _buyDry(mid, outcome, shares6);
    }

    function _buyDry(uint256 mid, uint8 o, uint256 shares6) internal returns (uint256 cost, uint256 fee) {
        // executes against state; only meaningful under eth_call
        return _buy(mid, o, shares6);
    }

    /// @notice split a tail token 1:1 into its three ladder leaves, or merge them back (fully collateralised).
    function split(uint256 mid, uint8 side, uint256 shares6) external nonReentrant gate {
        _requireTrading(markets[mid]);
        uint8 tail = side == 0 ? 0 : 20;
        _burn(msg.sender, _id(mid, tail), shares6);
        supply[_id(mid, tail)] -= shares6;
        for (uint8 j; j < 3; j++) {
            uint8 o = 21 + side * 3 + j;
            _mint(msg.sender, _id(mid, o), shares6, "");
            supply[_id(mid, o)] += shares6;
        }
    }

    function merge(uint256 mid, uint8 side, uint256 shares6) external nonReentrant gate {
        _requireTrading(markets[mid]);
        uint8 tail = side == 0 ? 0 : 20;
        for (uint8 j; j < 3; j++) {
            uint8 o = 21 + side * 3 + j;
            _burn(msg.sender, _id(mid, o), shares6);
            supply[_id(mid, o)] -= shares6;
        }
        _mint(msg.sender, _id(mid, tail), shares6, "");
        supply[_id(mid, tail)] += shares6;
    }

    // ------------------------------------------------------------------ Gap Guard (spec §5)
    /// @param edgeIdx threshold edge index into [0.5,1,2,3,4,5,7,10,15,20]%: allowed 2..8 (-2% … -15%)
    /// @param deep    true → cover floor -50% via ladder leaves in place of the tail row
    function buyGuard(uint256 mid, uint256 notional6, uint8 edgeIdx, bool deep, uint256 maxPremium6)
        external nonReentrant gate returns (uint256 policyId, uint256 premium, uint256 fee)
    {
        require(guardLive, "guard not live");
        (premium, fee) = _guard(mid, notional6, edgeIdx, deep);
        policyId = ++policyCount;
        if (premium + fee > maxPremium6) revert Slippage();
        address(usdc).safeTransferFrom(msg.sender, address(this), premium + fee);
        emit GuardOpened(mid, policyId, msg.sender, notional6, edgeIdx, deep, premium, fee);
    }

    /// @notice dry-run quote (call with eth_call): returns the executable LMSR cost and fee at current prices.
    function quoteGuard(uint256 mid, uint256 notional6, uint8 edgeIdx, bool deep) external returns (uint256 premium, uint256 fee) {
        return _guard(mid, notional6, edgeIdx, deep);
    }

    function guardPayouts(uint256 mid, uint256 notional6, uint8 edgeIdx, bool deep) public view returns (uint8[] memory outs, uint256[] memory shares) {
        if (edgeIdx < 2 || edgeIdx > 8) revert BadParams();
        uint256 sc = markets[mid].scalePpm;
        uint256 t = _edge(edgeIdx, sc); // ppm
        uint256 n = 9 - edgeIdx; // buckets 9-edgeIdx .. 1
        uint256 cnt = n + (deep ? 3 : 1);
        outs = new uint8[](cnt);
        shares = new uint256[](cnt);
        uint256 c;
        for (uint256 k = uint256(edgeIdx) + 1; k <= 9; k++) {
            outs[c] = uint8(10 - k);
            shares[c++] = (notional6 * (_edge(uint8(k), sc) - t)) / 1e6;
        }
        if (!deep) {
            outs[c] = 0;
            shares[c++] = (notional6 * (_edge(9, sc) - t)) / 1e6;
        } else {
            outs[c] = 21; shares[c++] = (notional6 * (_edge(10, sc) - t)) / 1e6;
            outs[c] = 22; shares[c++] = (notional6 * (_edge(11, sc) - t)) / 1e6;
            outs[c] = 23; shares[c++] = (notional6 * (_edge(11, sc) - t)) / 1e6;
        }
    }

    function _guard(uint256 mid, uint256 notional6, uint8 edgeIdx, bool deep) internal returns (uint256 premium, uint256 fee) {
        Market storage m = markets[mid];
        if ((uint256(m.b) / 1e12) * 10_000 / PARENT_DEPTH_BPS < MIN_QUOTE_B) revert DepthTooLow();
        (uint8[] memory outs, uint256[] memory sh) = guardPayouts(mid, notional6, edgeIdx, deep);
        for (uint256 i; i < outs.length; i++) {
            if (sh[i] == 0) continue;
            (uint256 c, uint256 f) = _buy(mid, outs[i], sh[i]);
            premium += c;
            fee += f;
        }
    }

    function _edge(uint8 k, uint256 scalePpm) internal view returns (uint256) { return (uint256(EDGE[k]) * 100 * scalePpm) / 1e6; } // ppm of close

    // ------------------------------------------------------------------ settlement
    function openKey(uint256 mid) public view returns (bytes32) { Market storage m = markets[mid]; return oracle.key(m.stock, m.openTime, 1); }

    function settle(uint256 mid) external nonReentrant {
        Market storage m = markets[mid];
        if (m.state != TRADING) revert NotTrading();
        (bool ok, uint64 openPx) = oracle.finalPrice(openKey(mid));
        require(ok, "no final open");
        m.openPrice = openPx;
        (uint8 w, uint8 leaf) = bucketOf(mid, openPx);
        m.winner = w;
        m.leaf = leaf;
        m.state = SETTLED;
        m.settledAt = uint40(block.timestamp);

        uint256 payout = supply[_id(mid, w)] + (leaf != 255 ? supply[_id(mid, leaf)] : 0);
        Vault storage vt = vaults[m.vaultId];
        vt.locked -= m.lock;
        vt.lastSettled = uint40(block.timestamp);
        uint256 fees = m.fees;
        uint256 vaultFees = fees;
        if (m.vaultId == EVENT) {
            uint256 pf = (fees * EVENT_PROTOCOL_BPS) / 10_000;
            protocolFees += pf;
            vaultFees = fees - pf;
        }
        int256 delta = int256(m.collected) - int256(payout) + int256(vaultFees);
        if (delta >= 0) {
            vt.lp += uint128(uint256(delta));
        } else {
            uint256 loss = uint256(-delta);
            uint256 fromFl = loss > vt.fl ? vt.fl : loss;
            vt.fl -= uint128(fromFl);
            uint256 rest = loss - fromFl;
            vt.lp = rest > vt.lp ? 0 : vt.lp - uint128(rest);
        }
        claimPool[mid] = payout;
        emit Settled(mid, openPx, w, leaf, delta);
    }

    mapping(uint256 => uint256) public claimPool;

    /// @notice void when the oracle declares total failure, or the stock was still not open one trading day after the open time.
    function voidMarket(uint256 mid) external nonReentrant {
        Market storage m = markets[mid];
        if (m.state != TRADING) revert NotTrading();
        bool oracleVoid = oracle.isVoid(openKey(mid));
        (bool ok,) = oracle.finalPrice(openKey(mid));
        require(oracleVoid || (!ok && block.timestamp > uint256(m.openTime) + 1 days), "not void");
        m.state = VOID;
        m.settledAt = uint40(block.timestamp);
        Vault storage vt = vaults[m.vaultId];
        vt.locked -= m.lock;
        vt.lastSettled = uint40(block.timestamp);
        refundPool[mid] = uint256(int256(m.collected)) + m.fees;
        emit Voided(mid);
    }

    mapping(uint256 => uint256) public refundPool;

    function claim(uint256 mid) external nonReentrant returns (uint256 amount) {
        Market storage m = markets[mid];
        require(m.state == SETTLED, "not settled");
        uint256 a = balanceOf(msg.sender, _id(mid, m.winner));
        if (a > 0) { _burn(msg.sender, _id(mid, m.winner), a); amount += a; }
        if (m.leaf != 255) {
            uint256 l = balanceOf(msg.sender, _id(mid, m.leaf));
            if (l > 0) { _burn(msg.sender, _id(mid, m.leaf), l); amount += l; }
        }
        require(amount > 0, "nothing");
        address(usdc).safeTransfer(msg.sender, amount);
        emit Claimed(mid, msg.sender, amount);
    }

    function refund(uint256 mid) external nonReentrant returns (uint256 amount) {
        Market storage m = markets[mid];
        require(m.state == VOID, "not void");
        int256 n = netCash[mid][msg.sender];
        amount = (n > 0 ? uint256(n) : 0) + feesPaid[mid][msg.sender];
        netCash[mid][msg.sender] = 0;
        feesPaid[mid][msg.sender] = 0;
        require(amount > 0, "nothing");
        address(usdc).safeTransfer(msg.sender, amount);
        emit Refunded(mid, msg.sender, amount);
    }

    /// @notice winning bucket (and ladder leaf if in a tail) for an open print. Boundary: a gap exactly on an edge belongs to the less severe bucket.
    function bucketOf(uint256 mid, uint64 openPx) public view returns (uint8 bucket, uint8 leaf) {
        Market storage m = markets[mid];
        int256 g = (int256(uint256(openPx)) - int256(uint256(m.lastClose))) * 1e6; // gap * close, in ppm units
        bool down = g < 0;
        uint256 mag = uint256(down ? -g : g);
        uint256 c = m.lastClose;
        leaf = 255;
        uint256 k;
        for (k = 0; k <= 9; k++) if (mag <= _edge(uint8(k), m.scalePpm) * c) break;
        if (k == 0) return (10, 255);
        if (k <= 9) return (down ? uint8(10 - k) : uint8(10 + k), 255);
        // tail → leaf
        uint8 j = mag <= _edge(10, m.scalePpm) * c ? 0 : (mag <= _edge(11, m.scalePpm) * c ? 1 : 2);
        bucket = down ? 0 : 20;
        leaf = (down ? 21 : 24) + j;
    }

    // ------------------------------------------------------------------ views for oracle / lens / app
    function marketInfo(uint256 mid) external view returns (Market memory) { return markets[mid]; }
    function edgePpm(uint256 mid, uint8 k) external view returns (uint256) { return _edge(k, markets[mid].scalePpm); }
    function bEff6(uint256 mid) external view returns (uint256) { return (uint256(markets[mid].b) / 1e12) * 10_000 / PARENT_DEPTH_BPS; }
}

interface IERC20Like {
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}
