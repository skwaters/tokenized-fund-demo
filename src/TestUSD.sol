// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title Test USD
/// @notice A stand-in stablecoin for the demo. It has no value. Anyone can mint it.
/// @dev This is a faucet, not a model of a real stablecoin. It has 6 decimals like USDC so that the
///      fund's decimal conversions are exercised the way they would be with a real one.
contract TestUSD is ERC20 {
    /// @notice The most that one mint call can create: 10,000,000 tUSD.
    uint256 public constant MAX_MINT_PER_CALL = 10_000_000e6;

    error MintExceedsFaucetLimit(uint256 requested, uint256 limit);

    constructor() ERC20("Test USD", "tUSD") {}

    /// @notice tUSD has 6 decimals, so 1 tUSD is 1_000_000 units.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Faucet. Mints test dollars to any address, up to MAX_MINT_PER_CALL per call.
    function mint(address to, uint256 amount) external {
        if (amount > MAX_MINT_PER_CALL) revert MintExceedsFaucetLimit(amount, MAX_MINT_PER_CALL);
        _mint(to, amount);
    }
}
