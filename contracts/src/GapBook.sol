// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC1155} from "solady/tokens/ERC1155.sol";
import {Ownable} from "solady/auth/Ownable.sol";
import {ReentrancyGuard} from "solady/utils/ReentrancyGuard.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";

interface IBookOracle {
    function key(bytes32 stockId, uint40 ts, uint8 kind) external pure returns (bytes32);
    function finalPrice(bytes32 k) external view returns (bool ok, uint64 price);
    function isVoid(bytes32 k) external view returns (bool);
}

/// @title GapBook: peer-to-peer gap markets (makers and takers, no vault)
/// @notice 21 opening-gap buckets per market, each a YES/NO pair backed by exactly $1 USDC. Makers post limit orders,
///         takers fill them. Dynamic pricing comes from the orders themselves; there is no pooled counterparty.
///         Token ids: YES_i = (mid << 8) | i, NO_i = (mid << 8) | (32 + i). Prices are in 1/10000 of $1.
contract GapBook is ERC1155, Ownable, ReentrancyGuard {
    using SafeTransferLib for address;

    uint256 public constant FREEZE = 60;
    uint256 public constant LOT = 10_000;      // 0.01 share, keeps all price maths exact
    uint8 public constant NB = 21;
    uint16[12] internal EDGE = [50, 100, 200, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 5000];

    uint8 internal constant TRADING = 0;
    uint8 internal constant SETTLED = 1;
    uint8 internal constant VOID = 2;

    struct Market {
        bytes32 stock;
        uint8 kind;       // 0 weekend, 1 holiday, 2 earnings, 3 macro, 4 overnight
        uint8 state;
        uint8 winner;
        uint40 closeTime;
        uint40 openTime;
        uint32 scalePpm;
        uint64 lastClose;
        uint64 openPrice;
        uint128 volume;   // 6dp notional of fills
        uint32 fills;
    }
    struct Order {
        address maker;
        uint40 mid;
        uint8 outcome;
        bool isBid;       // bid = buy YES, ask = sell YES (collateral backed)
        uint16 price;     // 1..9999
        uint128 remaining; // shares (6dp)
        uint128 escrow;   // USDC held for this order (6dp)
    }

    IBookOracle public immutable oracle;
    address public immutable usdc;
    address public keeper;
    address public guardian;
    bool public paused;
    uint16 public takerFeeBps = 50;
    uint256 public protocolFees;
    uint256 public nextMarket = 1;
    uint256 public nextOrder = 1;
    mapping(uint256 => Market) internal markets;
    mapping(uint256 => Order) public orders;
    mapping(uint256 => mapping(uint8 => uint16)) public lastPx; // last traded YES price per outcome
    mapping(address => uint256) public attestedAt;
    mapping(address => bool) public blocked;

    event Attested(address indexed user, bytes32 termsHash);
    event MarketCreated(uint256 indexed mid, bytes32 indexed stock, uint8 kind, uint40 closeTime, uint40 openTime, uint64 lastClose);
    event OrderPosted(uint256 indexed id, uint256 indexed mid, address indexed maker, uint8 outcome, bool isBid, uint16 price, uint256 size);
    event OrderCancelled(uint256 indexed id, uint256 refund);
    event Filled(uint256 indexed id, uint256 indexed mid, address indexed taker, address maker, uint8 outcome, bool takerBuysYes, uint16 price, uint256 shares, uint256 fee);
    event Merged(uint256 indexed mid, address indexed user, uint8 outcome, uint256 shares);
    event Settled(uint256 indexed mid, uint8 winner, uint64 openPrice);
    event Voided(uint256 indexed mid);
    event Claimed(uint256 indexed mid, address indexed user, uint256 amount);

    error NotKeeper(); error Paused(); error NotAttested(); error Blocked(); error NotTrading();
    error BadParams(); error Slippage(); error NotMaker(); error WrongOrder();

    modifier onlyKeeper() { if (msg.sender != keeper && msg.sender != owner()) revert NotKeeper(); _; }
    modifier gate() {
        if (paused) revert Paused();
        if (attestedAt[msg.sender] == 0) revert NotAttested();
        if (blocked[msg.sender]) revert Blocked();
        _;
    }

    constructor(address usdc_, address oracle_) {
        _initializeOwner(msg.sender);
        usdc = usdc_;
        oracle = IBookOracle(oracle_);
        keeper = msg.sender;
        guardian = msg.sender;
    }

    function uri(uint256) public pure override returns (string memory) { return ""; }
    function setKeeper(address k) external onlyOwner { keeper = k; }
    function setBlocked(address a, bool v) external onlyKeeper { blocked[a] = v; }
    function setFee(uint16 bps) external onlyOwner { require(bps <= 200, "fee"); takerFeeBps = bps; }
    function pause(bool p) external { require(msg.sender == guardian || msg.sender == owner(), "auth"); paused = p; }
    function withdrawFees(address to) external onlyOwner { uint256 a = protocolFees; protocolFees = 0; usdc.safeTransfer(to, a); }
    function attest(bytes32 termsHash) external { attestedAt[msg.sender] = block.timestamp; emit Attested(msg.sender, termsHash); }

    function yesId(uint256 mid, uint8 o) public pure returns (uint256) { return (mid << 8) | o; }
    function noId(uint256 mid, uint8 o) public pure returns (uint256) { return (mid << 8) | (32 + o); }

    // ------------------------------------------------------------------ markets
    function createMarket(bytes32 stock, uint8 kind, uint40 closeTime, uint40 openTime, uint32 scalePpm) external onlyKeeper returns (uint256 id) {
        if (paused) revert Paused();
        if (openTime <= closeTime + FREEZE || scalePpm < 500_000 || scalePpm > 2_000_000) revert BadParams();
        (bool ok, uint64 lastClose) = oracle.finalPrice(oracle.key(stock, closeTime, 0));
        if (!ok) revert BadParams();
        id = nextMarket++;
        Market storage m = markets[id];
        m.stock = stock; m.kind = kind; m.closeTime = closeTime; m.openTime = openTime; m.scalePpm = scalePpm; m.lastClose = lastClose;
        for (uint8 i; i < NB; i++) lastPx[id][i] = 476; // ~1/21 until the first trade
        emit MarketCreated(id, stock, kind, closeTime, openTime, lastClose);
    }

    function _requireTrading(Market storage m) internal view {
        if (m.state != TRADING || block.timestamp < m.closeTime || block.timestamp + FREEZE >= m.openTime) revert NotTrading();
    }

    // ------------------------------------------------------------------ makers
    /// @notice post a limit order. BID buys YES at `price` (escrows price*size). ASK bets against the bucket: sells YES at `price`
    ///         and escrows the rest of the $1 (collateral backed, minted into a pair when filled).
    function post(uint256 mid, uint8 outcome, bool isBid, uint16 price, uint256 size) external nonReentrant gate returns (uint256 id) {
        Market storage m = markets[mid];
        _requireTrading(m);
        if (outcome >= NB || price == 0 || price >= 10_000 || size == 0 || size % LOT != 0) revert BadParams();
        uint256 pay = (size * price) / 10_000;
        uint256 escrow = isBid ? pay : size - pay;
        usdc.safeTransferFrom(msg.sender, address(this), escrow);
        id = nextOrder++;
        orders[id] = Order(msg.sender, uint40(mid), outcome, isBid, price, uint128(size), uint128(escrow));
        emit OrderPosted(id, mid, msg.sender, outcome, isBid, price, size);
    }

    function cancel(uint256 id) external nonReentrant {
        Order storage o = orders[id];
        if (o.maker != msg.sender) revert NotMaker();
        uint256 refund = o.escrow;
        delete orders[id];
        if (refund > 0) usdc.safeTransfer(msg.sender, refund);
        emit OrderCancelled(id, refund);
    }

    // ------------------------------------------------------------------ takers
    /// @notice buy YES by filling resting ASKs. One USDC pull. `minEach`: every outcome touched must receive at least this many shares.
    function buy(uint256 mid, uint256[] calldata ids, uint256[] calldata sizes, uint256 maxCost6, uint256 minEach) external nonReentrant gate returns (uint256 total) {
        Market storage m = markets[mid];
        _requireTrading(m);
        if (ids.length == 0 || ids.length != sizes.length) revert BadParams();
        uint256[21] memory got; uint256 touched; uint256 notional;
        for (uint256 i; i < ids.length; i++) {
            Order storage o = orders[ids[i]];
            if (o.mid != mid || o.isBid || o.maker == address(0)) revert WrongOrder();
            uint256 f = _fill(o, sizes[i]);
            if (f == 0) continue;
            uint256 c = (f * o.price) / 10_000;
            o.escrow -= uint128(f - c);
            total += c; notional += c;
            got[o.outcome] += f; touched |= 1 << o.outcome;
            _mint(msg.sender, yesId(mid, o.outcome), f, "");
            _mint(o.maker, noId(mid, o.outcome), f, "");
            _after(mid, ids[i], o, true, f, 0);
        }
        _checkEach(got, touched, minEach);
        uint256 fee = (notional * takerFeeBps) / 10_000;
        total += fee; protocolFees += fee; m.volume += uint128(notional);
        if (total > maxCost6) revert Slippage();
        usdc.safeTransferFrom(msg.sender, address(this), total);
    }

    /// @notice sell YES you hold into resting BIDs. `minProceeds6` bounds net proceeds.
    function sell(uint256 mid, uint256[] calldata ids, uint256[] calldata sizes, uint256 minProceeds6) external nonReentrant gate returns (uint256 net) {
        Market storage m = markets[mid];
        _requireTrading(m);
        if (ids.length == 0 || ids.length != sizes.length) revert BadParams();
        uint256 gross;
        for (uint256 i; i < ids.length; i++) {
            Order storage o = orders[ids[i]];
            if (o.mid != mid || !o.isBid || o.maker == address(0)) revert WrongOrder();
            uint256 f = _fill(o, sizes[i]);
            if (f == 0) continue;
            uint256 c = (f * o.price) / 10_000;
            o.escrow -= uint128(c);
            gross += c;
            _burn(msg.sender, yesId(mid, o.outcome), f);
            _mint(o.maker, yesId(mid, o.outcome), f, "");
            _after(mid, ids[i], o, false, f, 0);
        }
        uint256 fee = (gross * takerFeeBps) / 10_000;
        protocolFees += fee; m.volume += uint128(gross);
        net = gross - fee;
        if (net < minProceeds6) revert Slippage();
        usdc.safeTransfer(msg.sender, net);
    }

    /// @notice bet AGAINST buckets: fill resting BIDs by paying the rest of the $1; you receive NO tokens, the bidder receives YES.
    function short(uint256 mid, uint256[] calldata ids, uint256[] calldata sizes, uint256 maxCost6, uint256 minEach) external nonReentrant gate returns (uint256 total) {
        Market storage m = markets[mid];
        _requireTrading(m);
        if (ids.length == 0 || ids.length != sizes.length) revert BadParams();
        uint256[21] memory got; uint256 touched; uint256 notional;
        for (uint256 i; i < ids.length; i++) {
            Order storage o = orders[ids[i]];
            if (o.mid != mid || !o.isBid || o.maker == address(0)) revert WrongOrder();
            uint256 f = _fill(o, sizes[i]);
            if (f == 0) continue;
            uint256 c = (f * o.price) / 10_000;
            o.escrow -= uint128(c);
            total += f - c; notional += f - c;
            got[o.outcome] += f; touched |= 1 << o.outcome;
            _mint(o.maker, yesId(mid, o.outcome), f, "");
            _mint(msg.sender, noId(mid, o.outcome), f, "");
            _after(mid, ids[i], o, false, f, 0);
        }
        _checkEach(got, touched, minEach);
        uint256 fee = (notional * takerFeeBps) / 10_000;
        total += fee; protocolFees += fee; m.volume += uint128(notional);
        if (total > maxCost6) revert Slippage();
        usdc.safeTransferFrom(msg.sender, address(this), total);
    }

    function _fill(Order storage o, uint256 want) internal returns (uint256 f) {
        if (want % LOT != 0) revert BadParams();
        f = want > o.remaining ? o.remaining : want;
        o.remaining -= uint128(f);
    }

    function _after(uint256 mid, uint256 id, Order storage o, bool takerBuysYes, uint256 f, uint256 fee) internal {
        lastPx[mid][o.outcome] = o.price;
        markets[mid].fills++;
        emit Filled(id, mid, msg.sender, o.maker, o.outcome, takerBuysYes, o.price, f, fee);
        if (o.remaining == 0) {
            uint256 left = o.escrow;
            address mk = o.maker;
            delete orders[id];
            if (left > 0) usdc.safeTransfer(mk, left);
        }
    }

    function _checkEach(uint256[21] memory got, uint256 touched, uint256 minEach) internal pure {
        for (uint8 i; i < NB; i++) if ((touched >> i) & 1 == 1 && got[i] < minEach) revert Slippage();
    }

    /// @notice burn a full pair (YES_i + NO_i) for $1 per share. Lets anyone exit a hedged position without a counterparty.
    function merge(uint256 mid, uint8 outcome, uint256 shares) external nonReentrant {
        _burn(msg.sender, yesId(mid, outcome), shares);
        _burn(msg.sender, noId(mid, outcome), shares);
        usdc.safeTransfer(msg.sender, shares);
        emit Merged(mid, msg.sender, outcome, shares);
    }

    // ------------------------------------------------------------------ settlement
    function openKey(uint256 mid) public view returns (bytes32) { Market storage m = markets[mid]; return oracle.key(m.stock, m.openTime, 1); }

    function settle(uint256 mid) external nonReentrant {
        Market storage m = markets[mid];
        if (m.state != TRADING) revert NotTrading();
        (bool ok, uint64 openPx) = oracle.finalPrice(openKey(mid));
        require(ok, "no final open");
        m.openPrice = openPx;
        m.winner = bucketOf(mid, openPx);
        m.state = SETTLED;
        emit Settled(mid, m.winner, openPx);
    }

    function voidMarket(uint256 mid) external nonReentrant {
        Market storage m = markets[mid];
        if (m.state != TRADING) revert NotTrading();
        bool oracleVoid = oracle.isVoid(openKey(mid));
        (bool ok,) = oracle.finalPrice(openKey(mid));
        require(oracleVoid || (!ok && block.timestamp > uint256(m.openTime) + 1 days), "not void");
        m.state = VOID;
        emit Voided(mid);
    }

    /// @notice settled: YES of the winning bucket and NO of every other bucket pay $1. void: YES_i pays its last traded price, NO_i the rest.
    function claim(uint256 mid) external nonReentrant returns (uint256 amount) {
        Market storage m = markets[mid];
        for (uint8 i; i < NB; i++) {
            uint256 y = balanceOf(msg.sender, yesId(mid, i));
            uint256 n = balanceOf(msg.sender, noId(mid, i));
            if (y > 0) _burn(msg.sender, yesId(mid, i), y);
            if (n > 0) _burn(msg.sender, noId(mid, i), n);
            if (m.state == SETTLED) amount += i == m.winner ? y : n;
            else if (m.state == VOID) amount += (y * lastPx[mid][i]) / 10_000 + (n * (10_000 - lastPx[mid][i])) / 10_000;
            else revert NotTrading();
        }
        require(amount > 0, "nothing");
        usdc.safeTransfer(msg.sender, amount);
        emit Claimed(mid, msg.sender, amount);
    }

    function _edge(uint8 k, uint256 scalePpm) internal view returns (uint256) { return (uint256(EDGE[k]) * 100 * scalePpm) / 1e6; }

    /// @notice winning bucket for an open print. A gap exactly on an edge belongs to the less severe bucket. Tail buckets (0 and 20) take everything beyond +-20%.
    function bucketOf(uint256 mid, uint64 openPx) public view returns (uint8 bucket) {
        Market storage m = markets[mid];
        int256 g = (int256(uint256(openPx)) - int256(uint256(m.lastClose))) * 1e6;
        bool down = g < 0;
        uint256 mag = uint256(down ? -g : g);
        uint256 c = m.lastClose;
        uint256 k;
        for (k = 0; k <= 9; k++) if (mag <= _edge(uint8(k), m.scalePpm) * c) break;
        if (k == 0) return 10;
        if (k <= 9) return down ? uint8(10 - k) : uint8(10 + k);
        return down ? 0 : 20;
    }

    function marketInfo(uint256 mid) external view returns (Market memory) { return markets[mid]; }
    function edgePpm(uint256 mid, uint8 k) external view returns (uint256) { return _edge(k, markets[mid].scalePpm); }
}
