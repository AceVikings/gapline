// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {Ownable} from "solady/auth/Ownable.sol";

interface IPyth {
    struct Price { int64 price; uint64 conf; int32 expo; uint256 publishTime; }
    struct PriceFeed { bytes32 id; Price price; Price emaPrice; }
    function getUpdateFee(bytes[] calldata updateData) external view returns (uint256);
    function parsePriceFeedUpdates(bytes[] calldata updateData, bytes32[] calldata priceIds, uint64 minPublishTime, uint64 maxPublishTime)
        external payable returns (PriceFeed[] memory);
}

/// @title GapOracle — official close/open print oracle (spec §3 "Settlement oracle")
/// @notice Median of independent valid sources (one onchain data network + bonded resolvers), quorum >= 3,
///         sources deviating > 0.5% from the median are excluded, 20-minute dispute window before an open print is final.
contract GapOracle is Ownable {
    using SafeTransferLib for address;

    uint8 public constant KIND_CLOSE = 0;
    uint8 public constant KIND_OPEN = 1;
    /// @notice minimum valid sources before a round can be proposed. Default 3 (spec); the owner may lower it to 2 for a testnet demo.
    uint256 public quorum = 3;
    uint256 public constant MAX_DEVIATION_BPS = 50; // 0.5%
    uint256 public constant DISPUTE_WINDOW = 20 minutes;
    uint256 public constant PYTH_WINDOW = 120;
    uint256 public constant SLASH_BPS = 2000;

    enum Status { Open, Proposed, Disputed, Final, Void }

    struct Round {
        Status status;
        uint64 price; // 8 decimals
        uint40 windowEnds;
        address challenger;
        uint64 challengedPrice;
        address[] sources;
        uint64[] prices;
    }

    address public immutable usdc;
    IPyth public immutable pyth;
    uint256 public resolverBond;
    uint256 public challengerBond;

    mapping(address => uint256) public bonded;
    mapping(address => bool) public isResolver;
    address[] public resolverList;
    mapping(bytes32 => bytes32) public pythFeed;
    mapping(bytes32 => Round) internal rounds;
    mapping(bytes32 => mapping(address => bool)) public reported;
    uint256 public treasury;

    event ResolverAdded(address indexed r);
    event ResolverRemoved(address indexed r);
    event Bonded(address indexed r, uint256 amount);
    event Reported(bytes32 indexed key, address indexed source, uint64 price);
    event Proposed(bytes32 indexed key, uint64 price, uint256 validSources, uint40 windowEnds);
    event Challenged(bytes32 indexed key, address indexed challenger, uint64 claimed);
    event Finalized(bytes32 indexed key, uint64 price);
    event Voided(bytes32 indexed key);
    event Slashed(address indexed resolver, uint256 amount);

    error NotResolver();
    error AlreadyReported();
    error TooEarly();
    error BadStatus();
    error NoQuorum();
    error WindowOpen();
    error WindowClosed();
    error NoFeed();
    error BadPythPrice();

    constructor(address usdc_, address pyth_, uint256 resolverBond_, uint256 challengerBond_) {
        _initializeOwner(msg.sender);
        usdc = usdc_;
        pyth = IPyth(pyth_);
        resolverBond = resolverBond_;
        challengerBond = challengerBond_;
    }

    function key(bytes32 stockId, uint40 ts, uint8 kind) public pure returns (bytes32) {
        return keccak256(abi.encode(stockId, ts, kind));
    }

    function setPythFeed(bytes32 stockId, bytes32 feedId) external onlyOwner { pythFeed[stockId] = feedId; }
    function setQuorum(uint256 q) external onlyOwner { if (q < 2 || q > 7) revert NoQuorum(); quorum = q; }
    function setBonds(uint256 r, uint256 c) external onlyOwner { resolverBond = r; challengerBond = c; }

    function addResolver(address r) external onlyOwner {
        require(!isResolver[r] && bonded[r] >= resolverBond, "bond");
        isResolver[r] = true;
        resolverList.push(r);
        emit ResolverAdded(r);
    }

    function removeResolver(address r) external onlyOwner {
        isResolver[r] = false;
        emit ResolverRemoved(r);
    }

    function resolverCount() external view returns (uint256 n) {
        for (uint256 i; i < resolverList.length; i++) if (isResolver[resolverList[i]]) n++;
    }

    function postBond(uint256 amount) external {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        bonded[msg.sender] += amount;
        emit Bonded(msg.sender, amount);
    }

    function withdrawBond(uint256 amount) external {
        require(!isResolver[msg.sender], "active");
        bonded[msg.sender] -= amount;
        usdc.safeTransfer(msg.sender, amount);
    }

    function report(bytes32 stockId, uint40 ts, uint8 kind, uint64 price) external {
        if (!isResolver[msg.sender] || bonded[msg.sender] < resolverBond) revert NotResolver();
        if (block.timestamp < ts) revert TooEarly();
        _add(key(stockId, ts, kind), msg.sender, price);
    }

    /// @notice Verified Pyth print published in [ts, ts+120s]; counts as one independent source.
    function reportPyth(bytes32 stockId, uint40 ts, uint8 kind, bytes[] calldata updateData) external payable {
        bytes32 feed = pythFeed[stockId];
        if (feed == bytes32(0)) revert NoFeed();
        uint64 p = _pythPrice(feed, updateData, ts, ts + uint64(PYTH_WINDOW));
        _add(key(stockId, ts, kind), address(pyth), p);
    }

    function _pythPrice(bytes32 feed, bytes[] calldata updateData, uint64 minT, uint64 maxT) internal returns (uint64) {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = feed;
        uint256 fee = pyth.getUpdateFee(updateData);
        IPyth.PriceFeed[] memory feeds = pyth.parsePriceFeedUpdates{value: fee}(updateData, ids, minT, maxT);
        IPyth.Price memory pr = feeds[0].price;
        if (pr.price <= 0) revert BadPythPrice();
        int256 e = int256(pr.expo) + 8;
        uint256 v = uint256(uint64(pr.price));
        v = e >= 0 ? v * (10 ** uint256(e)) : v / (10 ** uint256(-e));
        if (msg.value > fee) { (bool ok,) = msg.sender.call{value: msg.value - fee}(""); ok; }
        return uint64(v);
    }

    function _add(bytes32 k, address src, uint64 price) internal {
        Round storage r = rounds[k];
        if (r.status != Status.Open) revert BadStatus();
        if (reported[k][src]) revert AlreadyReported();
        reported[k][src] = true;
        r.sources.push(src);
        r.prices.push(price);
        emit Reported(k, src, price);
    }

    function aggregate(bytes32 k) public view returns (uint64 price, uint256 valid) {
        Round storage r = rounds[k];
        uint256 n = r.prices.length;
        if (n < quorum) return (0, 0);
        uint64[] memory a = new uint64[](n);
        for (uint256 i; i < n; i++) a[i] = r.prices[i];
        uint64 med = _median(a, n);
        uint64[] memory b = new uint64[](n);
        uint256 m;
        for (uint256 i; i < n; i++) {
            uint256 d = a[i] > med ? a[i] - med : med - a[i];
            if (d * 10_000 <= uint256(med) * MAX_DEVIATION_BPS) b[m++] = a[i];
        }
        if (m < quorum) return (0, m);
        return (_median(b, m), m);
    }

    function _median(uint64[] memory a, uint256 n) internal pure returns (uint64) {
        for (uint256 i = 1; i < n; i++) {
            uint64 x = a[i];
            uint256 j = i;
            while (j > 0 && a[j - 1] > x) { a[j] = a[j - 1]; j--; }
            a[j] = x;
        }
        return n % 2 == 1 ? a[n / 2] : uint64((uint256(a[n / 2 - 1]) + a[n / 2]) / 2);
    }

    function propose(bytes32 stockId, uint40 ts, uint8 kind) external {
        bytes32 k = key(stockId, ts, kind);
        Round storage r = rounds[k];
        if (r.status != Status.Open) revert BadStatus();
        (uint64 p, uint256 valid) = aggregate(k);
        if (valid < quorum) revert NoQuorum();
        r.price = p;
        if (kind == KIND_CLOSE) {
            r.status = Status.Final;
            emit Proposed(k, p, valid, uint40(block.timestamp));
            emit Finalized(k, p);
        } else {
            r.status = Status.Proposed;
            r.windowEnds = uint40(block.timestamp + DISPUTE_WINDOW);
            emit Proposed(k, p, valid, r.windowEnds);
        }
    }

    function finalize(bytes32 stockId, uint40 ts) external {
        bytes32 k = key(stockId, ts, KIND_OPEN);
        Round storage r = rounds[k];
        if (r.status != Status.Proposed) revert BadStatus();
        if (block.timestamp < r.windowEnds) revert WindowOpen();
        r.status = Status.Final;
        emit Finalized(k, r.price);
    }

    function challengeWithPyth(bytes32 stockId, uint40 ts, bytes[] calldata updateData) external payable {
        bytes32 k = key(stockId, ts, KIND_OPEN);
        Round storage r = rounds[k];
        if (r.status != Status.Proposed) revert BadStatus();
        if (block.timestamp >= r.windowEnds) revert WindowClosed();
        uint64 p = _pythPrice(pythFeed[stockId], updateData, ts, ts + uint64(PYTH_WINDOW));
        uint256 d = p > r.price ? p - r.price : r.price - p;
        require(d * 10_000 > uint256(r.price) * MAX_DEVIATION_BPS, "no deviation");
        emit Challenged(k, msg.sender, p);
        _reopen(k);
    }

    function challenge(bytes32 stockId, uint40 ts, uint64 claimed) external {
        bytes32 k = key(stockId, ts, KIND_OPEN);
        Round storage r = rounds[k];
        if (r.status != Status.Proposed) revert BadStatus();
        if (block.timestamp >= r.windowEnds) revert WindowClosed();
        usdc.safeTransferFrom(msg.sender, address(this), challengerBond);
        r.status = Status.Disputed;
        r.challenger = msg.sender;
        r.challengedPrice = claimed;
        emit Challenged(k, msg.sender, claimed);
    }

    function resolveDispute(bytes32 stockId, uint40 ts, bool uphold, address[] calldata bad) external onlyOwner {
        bytes32 k = key(stockId, ts, KIND_OPEN);
        Round storage r = rounds[k];
        if (r.status != Status.Disputed) revert BadStatus();
        address ch = r.challenger;
        if (uphold) {
            uint256 reward;
            for (uint256 i; i < bad.length; i++) {
                uint256 cut = (bonded[bad[i]] * SLASH_BPS) / 10_000;
                bonded[bad[i]] -= cut;
                reward += cut;
                if (bonded[bad[i]] < resolverBond) isResolver[bad[i]] = false;
                emit Slashed(bad[i], cut);
            }
            usdc.safeTransfer(ch, challengerBond + reward);
            _reopen(k);
        } else {
            treasury += challengerBond;
            r.status = Status.Proposed;
            r.windowEnds = uint40(block.timestamp + 1 minutes);
        }
    }

    function _reopen(bytes32 k) internal {
        Round storage r = rounds[k];
        for (uint256 i; i < r.sources.length; i++) reported[k][r.sources[i]] = false;
        delete r.sources;
        delete r.prices;
        r.status = Status.Open;
        r.price = 0;
    }

    function voidRound(bytes32 stockId, uint40 ts, uint8 kind) external onlyOwner {
        bytes32 k = key(stockId, ts, kind);
        Round storage r = rounds[k];
        require(r.status != Status.Final, "final");
        r.status = Status.Void;
        emit Voided(k);
    }

    function finalPrice(bytes32 k) external view returns (bool ok, uint64 price) {
        Round storage r = rounds[k];
        return (r.status == Status.Final, r.price);
    }

    function isVoid(bytes32 k) external view returns (bool) { return rounds[k].status == Status.Void; }

    function roundInfo(bytes32 k) external view returns (Status status, uint64 price, uint40 windowEnds, address[] memory sources, uint64[] memory prices) {
        Round storage r = rounds[k];
        return (r.status, r.price, r.windowEnds, r.sources, r.prices);
    }

    function withdrawTreasury(address to) external onlyOwner {
        uint256 t = treasury;
        treasury = 0;
        usdc.safeTransfer(to, t);
    }

    receive() external payable {}
}
