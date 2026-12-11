// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "solady/tokens/ERC20.sol";

/// @notice TEST token standing in for a tokenized stock (such as Coinbase's TSLAc, which lives on Base mainnet) on Base Sepolia.
///         8 decimals like the real tokens, a public rate-limited faucet, no value. Real tokens could be wired in by address later.
contract TestStockToken is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 25e8; // 25 tokens
    uint256 public constant FAUCET_COOLDOWN = 1 days;
    mapping(address => uint256) public lastFaucet;
    address public immutable admin = msg.sender;
    string internal _n;
    string internal _s;

    constructor(string memory name_, string memory symbol_) { _n = name_; _s = symbol_; }

    function name() public view override returns (string memory) { return _n; }
    function symbol() public view override returns (string memory) { return _s; }
    function decimals() public pure override returns (uint8) { return 8; }
    function mint(address to, uint256 amt) external { require(msg.sender == admin, "admin"); _mint(to, amt); }

    error FaucetCooldown(uint256 availableAt);
    function faucet() external { _faucet(msg.sender); }
    function faucetTo(address to) external { _faucet(to); }
    function _faucet(address to) internal {
        uint256 at = lastFaucet[to] + FAUCET_COOLDOWN;
        if (lastFaucet[to] != 0 && block.timestamp < at) revert FaucetCooldown(at);
        lastFaucet[to] = block.timestamp;
        _mint(to, FAUCET_AMOUNT);
    }
}
