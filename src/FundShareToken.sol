// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControlEnumerable} from "@openzeppelin/contracts/access/extensions/AccessControlEnumerable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Pausable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";
import {ComplianceRules} from "./ComplianceRules.sol";

/// @title Sample Treasury Fund share token
/// @notice Shares in a fictional tokenized money-market fund. Every movement of shares is checked
///         against the fund's compliance rules first.
/// @dev An ERC-20 with 18 decimals. Shares are minted and burned only by the subscription desk.
///      ERC-3643 counterpart: Token. The README lists what was simplified.
contract FundShareToken is ERC20, ERC20Pausable, AccessControlEnumerable {
    /// @notice Held only by the SubscriptionDesk contract, which mints on subscribe and burns on redeem.
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");

    /// @notice Held by the transfer agent, who can force a transfer out of a lost or frozen wallet.
    bytes32 public constant AGENT_ROLE = keccak256("AGENT_ROLE");

    /// @notice The rules consulted before any shares move.
    ComplianceRules public immutable compliance;

    event ForcedTransfer(address indexed agent, address indexed from, address indexed to, uint256 amount);

    /// @param code A value from ReasonCodes saying which check failed.
    error TransferNotCompliant(uint8 code);
    error ZeroAddress();

    /// @param issuer Receives DEFAULT_ADMIN_ROLE. In production this would be a multisig.
    /// @param compliance_ The compliance rules to consult.
    constructor(address issuer, ComplianceRules compliance_) ERC20("Sample Treasury Fund", "STF") {
        if (issuer == address(0) || address(compliance_) == address(0)) revert ZeroAddress();
        compliance = compliance_;
        _grantRole(DEFAULT_ADMIN_ROLE, issuer);
    }

    // ------------------------------------------------------------------
    // Issuer actions
    // ------------------------------------------------------------------

    /// @notice Stops every movement of shares: transfers, subscriptions, redemptions and forced transfers.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    /// @notice Resumes movements of shares.
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ------------------------------------------------------------------
    // Subscription desk actions
    // ------------------------------------------------------------------

    /// @notice Issues new shares to an investor. The recipient must pass the compliance rules.
    function mint(address to, uint256 amount) external onlyRole(MINTER_ROLE) {
        _mint(to, amount);
    }

    /// @notice Cancels an investor's shares on redemption.
    /// @dev No allowance is needed. Only the desk can call this, and it does so inside the
    ///      investor's own redeem transaction. It is not called burnFrom because in OpenZeppelin's
    ///      ERC20Burnable that name means a burn that spends an allowance.
    function burn(address holder, uint256 amount) external onlyRole(MINTER_ROLE) {
        _burn(holder, amount);
    }

    // ------------------------------------------------------------------
    // Transfer agent actions
    // ------------------------------------------------------------------

    /// @notice Moves shares out of a wallet without its holder's signature, for example when the
    ///         wallet is lost or has been frozen.
    /// @dev The sender checks are skipped. That is the point: the wallet being emptied is usually
    ///      frozen, expired or revoked. The recipient must still pass every recipient check.
    ///
    ///      This is a deliberate difference from the ERC-3643 reference token, whose forcedTransfer
    ///      checks only that the recipient is verified in the identity registry and skips the
    ///      compliance module. Here even the transfer agent cannot move shares to a wallet that is
    ///      frozen, expired or in a blocked jurisdiction, so the rule "only eligible investors ever
    ///      hold shares" has no exception to explain to an auditor.
    ///
    ///      As in the reference token, the sender does not have to be frozen first, so the shares
    ///      in a lost wallet can be moved without another step. It follows that the transfer agent alone can move any
    ///      investor's shares to another eligible wallet. Every use emits ForcedTransfer with the
    ///      agent's address. In production this role would need a second approval.
    ///
    ///      It respects pause like every other movement.
    function forcedTransfer(address from, address to, uint256 amount) external onlyRole(AGENT_ROLE) {
        // Without these two checks the low-level _update below would treat a zero sender as a
        // mint and a zero recipient as a burn.
        if (from == address(0)) revert ERC20InvalidSender(address(0));
        if (to == address(0)) revert ERC20InvalidReceiver(address(0));

        (bool ok, uint8 code) = compliance.canReceive(to);
        if (!ok) revert TransferNotCompliant(code);

        // Calls the parent implementation directly, which bypasses the canTransfer check in this
        // contract's _update but keeps the pause check and the balance accounting.
        super._update(from, to, amount);

        emit ForcedTransfer(msg.sender, from, to, amount);
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    /// @dev OpenZeppelin v5 routes every mint, burn and transfer through _update, so this one
    ///      override puts the compliance check in front of all of them.
    ///      The check covers the two wallets the shares move between. With transferFrom, the
    ///      caller that spends an allowance is not checked: it never holds the shares, and the
    ///      holder chose to give it the allowance. The ERC-3643 reference token does the same.
    function _update(address from, address to, uint256 value) internal override(ERC20, ERC20Pausable) {
        (bool ok, uint8 code) = compliance.canTransfer(from, to, value);
        if (!ok) revert TransferNotCompliant(code);
        super._update(from, to, value);
    }
}
