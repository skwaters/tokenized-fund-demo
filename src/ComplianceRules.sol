// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControlEnumerable} from "@openzeppelin/contracts/access/extensions/AccessControlEnumerable.sol";
import {CountryCodes} from "./CountryCodes.sol";
import {IdentityRegistry} from "./IdentityRegistry.sol";
import {ReasonCodes} from "./ReasonCodes.sol";

/// @title Compliance rules
/// @notice Decides whether shares may move between two wallets, and says why not.
/// @dev The token calls canTransfer before every mint, burn and transfer. The rules read the
///      identity registry and a list of blocked jurisdictions kept here by the issuer.
///      ERC-3643 counterpart: ModularCompliance, with the rules written in directly instead of
///      plugged in as modules.
contract ComplianceRules is AccessControlEnumerable {
    /// @notice The registry of investor wallets these rules read.
    IdentityRegistry public immutable registry;

    mapping(bytes2 jurisdiction => bool) private _blocked;

    event JurisdictionBlocked(bytes2 indexed jurisdiction);
    event JurisdictionUnblocked(bytes2 indexed jurisdiction);

    error ZeroAddress();
    error InvalidJurisdiction();
    error JurisdictionAlreadyBlocked(bytes2 jurisdiction);
    error JurisdictionNotBlocked(bytes2 jurisdiction);

    /// @param issuer Receives DEFAULT_ADMIN_ROLE. In production this would be a multisig.
    /// @param registry_ The identity registry to read.
    constructor(address issuer, IdentityRegistry registry_) {
        if (issuer == address(0) || address(registry_) == address(0)) revert ZeroAddress();
        registry = registry_;
        _grantRole(DEFAULT_ADMIN_ROLE, issuer);
    }

    // ------------------------------------------------------------------
    // Issuer actions
    // ------------------------------------------------------------------

    /// @notice Stops investors in a jurisdiction from receiving shares.
    /// @param jurisdiction ISO 3166-1 alpha-2 country code in upper case, for example "US".
    function blockJurisdiction(bytes2 jurisdiction) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (!CountryCodes.isValid(jurisdiction)) revert InvalidJurisdiction();
        if (_blocked[jurisdiction]) revert JurisdictionAlreadyBlocked(jurisdiction);

        _blocked[jurisdiction] = true;

        emit JurisdictionBlocked(jurisdiction);
    }

    /// @notice Lifts a jurisdiction block.
    function unblockJurisdiction(bytes2 jurisdiction) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (!_blocked[jurisdiction]) revert JurisdictionNotBlocked(jurisdiction);

        _blocked[jurisdiction] = false;

        emit JurisdictionUnblocked(jurisdiction);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice Whether a jurisdiction is currently blocked.
    function isJurisdictionBlocked(bytes2 jurisdiction) external view returns (bool) {
        return _blocked[jurisdiction];
    }

    /// @notice Whether shares may move from one wallet to another.
    /// @dev The sender is checked first, then the recipient. Within each, the order is approval,
    ///      expiry, freeze and (recipient only) jurisdiction. The first failing check sets the code.
    ///      The amount is not used by today's rules. It is part of the signature so that a rule
    ///      such as a holding limit can be added without changing the token.
    ///      This answers the compliance question only. The token can still refuse a movement
    ///      that passes here, because it is paused or the sender's balance is too low.
    /// @param from The sender, or the zero address for a mint.
    /// @param to The recipient, or the zero address for a burn.
    /// @return ok True if the movement is allowed.
    /// @return code A value from ReasonCodes. Zero when ok is true.
    function canTransfer(
        address from,
        address to,
        uint256 /* amount */
    )
        external
        view
        returns (bool ok, uint8 code)
    {
        if (from == address(0)) {
            // Mint (subscription): only the recipient is checked.
            code = _recipientCode(to);
        } else if (to == address(0)) {
            // Burn (redemption): the only check is that the sender is not frozen. An investor whose
            // approval has expired or been revoked may still redeem, so that they can always exit
            // the fund for cash. Expiry and revocation stop an investor from acquiring or passing
            // on shares. A freeze is the tool for stopping everything, including redemption.
            code = registry.isFrozen(from) ? ReasonCodes.SENDER_FROZEN : ReasonCodes.OK;
        } else {
            // Transfer: both sides are checked.
            code = _senderCode(from);
            if (code == ReasonCodes.OK) code = _recipientCode(to);
        }
        ok = code == ReasonCodes.OK;
    }

    /// @notice Whether a wallet passes every recipient check.
    /// @dev Used by FundShareToken.forcedTransfer, which skips the sender checks but not these.
    function canReceive(address to) external view returns (bool ok, uint8 code) {
        code = _recipientCode(to);
        ok = code == ReasonCodes.OK;
    }

    function _senderCode(address from) private view returns (uint8) {
        IdentityRegistry.Investor memory sender = registry.getInvestor(from);
        if (!sender.approved) return ReasonCodes.SENDER_NOT_APPROVED;
        // Approvals run for months. A validator can shift a block's timestamp by seconds at most,
        // which cannot matter to an expiry check.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= sender.expiresAt) return ReasonCodes.SENDER_APPROVAL_EXPIRED;
        if (sender.frozen) return ReasonCodes.SENDER_FROZEN;
        return ReasonCodes.OK;
    }

    /// @dev The jurisdiction block applies to recipients only. An investor whose jurisdiction is
    ///      blocked after they bought can still transfer out to an eligible investor or redeem.
    function _recipientCode(address to) private view returns (uint8) {
        IdentityRegistry.Investor memory recipient = registry.getInvestor(to);
        if (!recipient.approved) return ReasonCodes.RECIPIENT_NOT_APPROVED;
        // Seconds of timestamp drift cannot matter to an expiry measured in months.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= recipient.expiresAt) return ReasonCodes.RECIPIENT_APPROVAL_EXPIRED;
        if (recipient.frozen) return ReasonCodes.RECIPIENT_FROZEN;
        if (_blocked[recipient.jurisdiction]) return ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED;
        return ReasonCodes.OK;
    }
}
