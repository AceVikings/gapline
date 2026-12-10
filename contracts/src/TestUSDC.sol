// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "solady/tokens/ERC20.sol";

/// @notice Testnet USDC with a rate-limited public faucet (10,000 USDC per address per day).
contract TestUSDC is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 10_000e6;
    uint256 public constant FAUCET_COOLDOWN = 1 days;
    mapping(address => uint256) public lastFaucet;
    address public immutable admin = msg.sender;

    /// @dev testnet capitalisation of vault/resolver accounts by the deployer.
    function mint(address to, uint256 amt) external { require(msg.sender == admin, "admin"); _mint(to, amt); }

    function name() public pure override returns (string memory) { return "USD Coin (Gapline testnet)"; }
    function symbol() public pure override returns (string memory) { return "USDC"; }
    function decimals() public pure override returns (uint8) { return 6; }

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
