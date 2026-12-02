// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControlEnumerable} from "@openzeppelin/contracts/access/extensions/AccessControlEnumerable.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {CountryCodes} from "./CountryCodes.sol";

/// @title Identity registry
/// @notice The fund's list of investor wallets. For each wallet it records whether the investor is
///         approved, their jurisdiction, when the approval expires and whether the wallet is frozen.
/// @dev No personal data is stored on chain: only a wallet address, a country code, a date and two
///      flags. ComplianceRules reads this registry before any shares move.
///      ERC-3643 counterpart: IdentityRegistry with IdentityRegistryStorage. The README lists what
///      was simplified.
///      Roles use OpenZeppelin AccessControl with its Enumerable extension, so the current holders
///      of every role can be read from the contract (getRoleMemberCount, getRoleMember) instead
///      of being pieced together from the event history. Check.s.sol relies on this to confirm
///      that each role has exactly one holder.
contract IdentityRegistry is AccessControlEnumerable {
    using EnumerableSet for EnumerableSet.AddressSet;

    /// @notice Held by the compliance officer. The issuer (DEFAULT_ADMIN_ROLE) grants and revokes it.
    bytes32 public constant COMPLIANCE_ROLE = keccak256("COMPLIANCE_ROLE");

    /// @notice One wallet's record. Packs into a single storage slot.
    /// @param approved True once the investor has passed onboarding and until revoked.
    /// @param frozen True while the compliance officer has frozen the wallet.
    /// @param jurisdiction ISO 3166-1 alpha-2 country code in upper case, for example "US".
    /// @param expiresAt Unix time at which the approval lapses. The approval is valid before this time.
    struct Investor {
        bool approved;
        bool frozen;
        bytes2 jurisdiction;
        uint64 expiresAt;
    }

    mapping(address wallet => Investor) private _investors;

    /// @dev Every wallet that has ever been approved or frozen. It lets the dashboard list
    ///      investors with a few view calls instead of scanning the chain's event history.
    EnumerableSet.AddressSet private _wallets;

    event InvestorApproved(address indexed wallet, bytes2 jurisdiction, uint64 expiresAt);
    event InvestorRevoked(address indexed wallet);
    event JurisdictionSet(address indexed wallet, bytes2 oldJurisdiction, bytes2 newJurisdiction);
    event ExpirySet(address indexed wallet, uint64 oldExpiresAt, uint64 newExpiresAt);
    event WalletFrozen(address indexed wallet);
    event WalletUnfrozen(address indexed wallet);

    error ZeroAddress();
    error InvalidJurisdiction();
    error ExpiryNotInFuture(uint64 expiresAt);
    error InvestorNotApproved(address wallet);
    error WalletAlreadyFrozen(address wallet);
    error WalletNotFrozen(address wallet);

    /// @param issuer Receives DEFAULT_ADMIN_ROLE. In production this would be a multisig.
    constructor(address issuer) {
        if (issuer == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, issuer);
    }

    // ------------------------------------------------------------------
    // Compliance officer actions
    // ------------------------------------------------------------------

    /// @notice Approves an investor wallet, or renews an existing approval with new details.
    /// @dev Does not change the frozen flag. A frozen wallet stays frozen until unfreeze is called.
    /// @param jurisdiction ISO 3166-1 alpha-2 country code in upper case, for example "US".
    function approveInvestor(address wallet, bytes2 jurisdiction, uint64 expiresAt) external onlyRole(COMPLIANCE_ROLE) {
        if (wallet == address(0)) revert ZeroAddress();
        if (!CountryCodes.isValid(jurisdiction)) revert InvalidJurisdiction();
        // Seconds of timestamp drift cannot matter to an expiry measured in months.
        // forge-lint: disable-next-line(block-timestamp)
        if (expiresAt <= block.timestamp) revert ExpiryNotInFuture(expiresAt);

        Investor storage record = _investors[wallet];
        record.approved = true;
        record.jurisdiction = jurisdiction;
        record.expiresAt = expiresAt;
        _wallets.add(wallet);

        emit InvestorApproved(wallet, jurisdiction, expiresAt);
    }

    /// @notice Withdraws an investor's approval. Jurisdiction and expiry stay on record.
    /// @dev A revoked investor can no longer subscribe or transfer, but can still redeem.
    ///      See ComplianceRules.canTransfer.
    function revokeInvestor(address wallet) external onlyRole(COMPLIANCE_ROLE) {
        Investor storage record = _investors[wallet];
        if (!record.approved) revert InvestorNotApproved(wallet);

        record.approved = false;

        emit InvestorRevoked(wallet);
    }

    /// @notice Changes the jurisdiction of an approved investor.
    /// @param jurisdiction ISO 3166-1 alpha-2 country code in upper case, for example "US".
    function setJurisdiction(address wallet, bytes2 jurisdiction) external onlyRole(COMPLIANCE_ROLE) {
        if (!CountryCodes.isValid(jurisdiction)) revert InvalidJurisdiction();
        Investor storage record = _investors[wallet];
        if (!record.approved) revert InvestorNotApproved(wallet);

        bytes2 oldJurisdiction = record.jurisdiction;
        record.jurisdiction = jurisdiction;

        emit JurisdictionSet(wallet, oldJurisdiction, jurisdiction);
    }

    /// @notice Changes the expiry of an approved investor. To end an approval now, use revokeInvestor.
    function setExpiry(address wallet, uint64 expiresAt) external onlyRole(COMPLIANCE_ROLE) {
        // Seconds of timestamp drift cannot matter to an expiry measured in months.
        // forge-lint: disable-next-line(block-timestamp)
        if (expiresAt <= block.timestamp) revert ExpiryNotInFuture(expiresAt);
        Investor storage record = _investors[wallet];
        if (!record.approved) revert InvestorNotApproved(wallet);

        uint64 oldExpiresAt = record.expiresAt;
        record.expiresAt = expiresAt;

        emit ExpirySet(wallet, oldExpiresAt, expiresAt);
    }

    /// @notice Freezes a wallet. A frozen wallet cannot send, receive, subscribe or redeem.
    /// @dev Any wallet can be frozen, including one that was never approved, so a wallet reported
    ///      lost or compromised can be blocked before it is used.
    function freeze(address wallet) external onlyRole(COMPLIANCE_ROLE) {
        if (wallet == address(0)) revert ZeroAddress();
        Investor storage record = _investors[wallet];
        if (record.frozen) revert WalletAlreadyFrozen(wallet);

        record.frozen = true;
        _wallets.add(wallet);

        emit WalletFrozen(wallet);
    }

    /// @notice Lifts a freeze.
    function unfreeze(address wallet) external onlyRole(COMPLIANCE_ROLE) {
        Investor storage record = _investors[wallet];
        if (!record.frozen) revert WalletNotFrozen(wallet);

        record.frozen = false;

        emit WalletUnfrozen(wallet);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice The full record for a wallet. An unknown wallet returns an all-zero record.
    function getInvestor(address wallet) external view returns (Investor memory) {
        return _investors[wallet];
    }

    /// @notice Whether the wallet is currently marked approved. Does not consider expiry.
    function isApproved(address wallet) external view returns (bool) {
        return _investors[wallet].approved;
    }

    /// @notice Whether the wallet is currently frozen.
    function isFrozen(address wallet) external view returns (bool) {
        return _investors[wallet].frozen;
    }

    /// @notice How many wallets the registry has a record for.
    function walletCount() external view returns (uint256) {
        return _wallets.length();
    }

    /// @notice The wallet at a position in the registry's list, from 0 to walletCount() - 1.
    function walletAt(uint256 index) external view returns (address) {
        return _wallets.at(index);
    }
}
