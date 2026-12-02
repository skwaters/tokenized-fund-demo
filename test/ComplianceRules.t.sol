// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BaseTest} from "./BaseTest.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {ReasonCodes} from "../src/ReasonCodes.sol";

contract ComplianceRulesTest is BaseTest {
    uint256 internal constant AMOUNT = 100e18;

    function setUp() public override {
        super.setUp();
        _approveInvestor(bank, US);
        _approveInvestor(assetManager, GB);
    }

    function _assertCode(address from, address to, uint8 expected) internal view {
        (bool ok, uint8 code) = compliance.canTransfer(from, to, AMOUNT);
        assertEq(code, expected, "reason code");
        assertEq(ok, expected == ReasonCodes.OK, "ok flag");
    }

    function _expire(address wallet) internal {
        vm.warp(registry.getInvestor(wallet).expiresAt);
    }

    // ------------------------------------------------------------------
    // Reason codes are fixed numbers that the dashboard mirrors
    // ------------------------------------------------------------------

    function test_reasonCodes_matchTheDocumentedValues() public pure {
        assertEq(ReasonCodes.OK, 0);
        assertEq(ReasonCodes.SENDER_NOT_APPROVED, 1);
        assertEq(ReasonCodes.RECIPIENT_NOT_APPROVED, 2);
        assertEq(ReasonCodes.SENDER_APPROVAL_EXPIRED, 3);
        assertEq(ReasonCodes.RECIPIENT_APPROVAL_EXPIRED, 4);
        assertEq(ReasonCodes.SENDER_FROZEN, 5);
        assertEq(ReasonCodes.RECIPIENT_FROZEN, 6);
        assertEq(ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED, 7);
    }

    // ------------------------------------------------------------------
    // Constructor
    // ------------------------------------------------------------------

    function test_constructor_setsRegistryAndAdmin() public view {
        assertEq(address(compliance.registry()), address(registry));
        assertTrue(compliance.hasRole(ADMIN_ROLE, issuer));
    }

    function test_constructor_revertsOnZeroAddress() public {
        vm.expectRevert(ComplianceRules.ZeroAddress.selector);
        new ComplianceRules(address(0), registry);

        vm.expectRevert(ComplianceRules.ZeroAddress.selector);
        new ComplianceRules(issuer, IdentityRegistry(address(0)));
    }

    // ------------------------------------------------------------------
    // Blocked jurisdictions
    // ------------------------------------------------------------------

    function test_blockJurisdiction_setsFlagAndEmits() public {
        assertFalse(compliance.isJurisdictionBlocked(XX));

        vm.expectEmit(address(compliance));
        emit ComplianceRules.JurisdictionBlocked(XX);
        vm.prank(issuer);
        compliance.blockJurisdiction(XX);

        assertTrue(compliance.isJurisdictionBlocked(XX));
    }

    function test_blockJurisdiction_revertsIfAlreadyBlocked() public {
        _blockJurisdiction(XX);

        vm.expectRevert(abi.encodeWithSelector(ComplianceRules.JurisdictionAlreadyBlocked.selector, XX));
        vm.prank(issuer);
        compliance.blockJurisdiction(XX);
    }

    function test_blockJurisdiction_revertsOnEmptyJurisdiction() public {
        vm.expectRevert(ComplianceRules.InvalidJurisdiction.selector);
        vm.prank(issuer);
        compliance.blockJurisdiction(bytes2(0));
    }

    function test_blockJurisdiction_revertsOnACodeThatIsNotTwoUpperCaseLetters() public {
        bytes2[5] memory malformed = [bytes2("xx"), "Xx", "X1", bytes2(0x5800), bytes2(0x0058)];

        for (uint256 i = 0; i < malformed.length; i++) {
            vm.expectRevert(ComplianceRules.InvalidJurisdiction.selector);
            vm.prank(issuer);
            compliance.blockJurisdiction(malformed[i]);
            assertFalse(compliance.isJurisdictionBlocked(malformed[i]));
        }
    }

    /// @dev Found by the security review. The block list and the registry are written by two
    ///      different roles and compared byte for byte. While both accepted any two bytes, an
    ///      investor recorded as "xx" was not stopped by a block on "XX". Now neither side can
    ///      hold anything but the upper-case form, so the two always agree.
    function test_block_cannotBeSidesteppedByRecordingTheCodeInLowerCase() public {
        _blockJurisdiction(XX);

        vm.expectRevert(IdentityRegistry.InvalidJurisdiction.selector);
        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, "xx", _oneYearFromNow());

        _approveInvestor(bank, US);
        vm.expectRevert(IdentityRegistry.InvalidJurisdiction.selector);
        vm.prank(complianceOfficer);
        registry.setJurisdiction(bank, "xx");

        // Recorded in the one accepted form, the block applies.
        vm.prank(complianceOfficer);
        registry.setJurisdiction(bank, XX);
        (bool ok, uint8 code) = compliance.canReceive(bank);
        assertFalse(ok);
        assertEq(code, ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);
    }

    function test_blockJurisdiction_revertsForNonIssuer() public {
        _expectMissingRole(outsider, ADMIN_ROLE);
        vm.prank(outsider);
        compliance.blockJurisdiction(XX);

        // The compliance officer manages investors, not the jurisdiction list.
        _expectMissingRole(complianceOfficer, ADMIN_ROLE);
        vm.prank(complianceOfficer);
        compliance.blockJurisdiction(XX);
    }

    function test_unblockJurisdiction_clearsFlagAndEmits() public {
        _blockJurisdiction(XX);

        vm.expectEmit(address(compliance));
        emit ComplianceRules.JurisdictionUnblocked(XX);
        vm.prank(issuer);
        compliance.unblockJurisdiction(XX);

        assertFalse(compliance.isJurisdictionBlocked(XX));
    }

    function test_unblockJurisdiction_revertsIfNotBlocked() public {
        vm.expectRevert(abi.encodeWithSelector(ComplianceRules.JurisdictionNotBlocked.selector, XX));
        vm.prank(issuer);
        compliance.unblockJurisdiction(XX);
    }

    function test_unblockJurisdiction_revertsForNonIssuer() public {
        _blockJurisdiction(XX);

        _expectMissingRole(outsider, ADMIN_ROLE);
        vm.prank(outsider);
        compliance.unblockJurisdiction(XX);
    }

    // ------------------------------------------------------------------
    // canTransfer: mint (from is the zero address). Recipient checks only.
    // ------------------------------------------------------------------

    function test_mint_okForApprovedRecipient() public view {
        _assertCode(address(0), bank, ReasonCodes.OK);
    }

    function test_mint_recipientNotApproved() public view {
        _assertCode(address(0), outsider, ReasonCodes.RECIPIENT_NOT_APPROVED);
    }

    function test_mint_recipientRevoked() public {
        _revoke(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_NOT_APPROVED);
    }

    function test_mint_recipientExpired() public {
        _expire(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
    }

    function test_mint_recipientFrozen() public {
        _freeze(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_FROZEN);
    }

    function test_mint_recipientJurisdictionBlocked() public {
        _blockJurisdiction(US);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);
    }

    // ------------------------------------------------------------------
    // canTransfer: burn (to is the zero address). Only a freeze stops it.
    // ------------------------------------------------------------------

    function test_burn_okForApprovedSender() public view {
        _assertCode(bank, address(0), ReasonCodes.OK);
    }

    function test_burn_okForExpiredSender_soInvestorsCanAlwaysExit() public {
        _expire(bank);
        _assertCode(bank, address(0), ReasonCodes.OK);
    }

    function test_burn_okForRevokedSender_soInvestorsCanAlwaysExit() public {
        _revoke(bank);
        _assertCode(bank, address(0), ReasonCodes.OK);
    }

    function test_burn_okForSenderInBlockedJurisdiction() public {
        _blockJurisdiction(US);
        _assertCode(bank, address(0), ReasonCodes.OK);
    }

    function test_burn_senderFrozen() public {
        _freeze(bank);
        _assertCode(bank, address(0), ReasonCodes.SENDER_FROZEN);
    }

    // ------------------------------------------------------------------
    // canTransfer: transfer. Both sides are checked.
    // ------------------------------------------------------------------

    function test_transfer_okBetweenApprovedInvestors() public view {
        _assertCode(bank, assetManager, ReasonCodes.OK);
    }

    function test_transfer_senderNotApproved() public view {
        _assertCode(outsider, bank, ReasonCodes.SENDER_NOT_APPROVED);
    }

    function test_transfer_recipientNotApproved() public view {
        _assertCode(bank, outsider, ReasonCodes.RECIPIENT_NOT_APPROVED);
    }

    function test_transfer_senderExpired() public {
        // Renew the recipient so that only the sender has expired.
        vm.prank(complianceOfficer);
        registry.setExpiry(assetManager, uint64(block.timestamp + 730 days));
        _expire(bank);

        _assertCode(bank, assetManager, ReasonCodes.SENDER_APPROVAL_EXPIRED);
    }

    function test_transfer_recipientExpired() public {
        vm.prank(complianceOfficer);
        registry.setExpiry(bank, uint64(block.timestamp + 730 days));
        _expire(assetManager);

        _assertCode(bank, assetManager, ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
    }

    function test_transfer_senderFrozen() public {
        _freeze(bank);
        _assertCode(bank, assetManager, ReasonCodes.SENDER_FROZEN);
    }

    function test_transfer_recipientFrozen() public {
        _freeze(assetManager);
        _assertCode(bank, assetManager, ReasonCodes.RECIPIENT_FROZEN);
    }

    function test_transfer_recipientJurisdictionBlocked() public {
        _blockJurisdiction(GB);
        _assertCode(bank, assetManager, ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);
    }

    function test_transfer_senderInBlockedJurisdictionCanStillSend() public {
        _blockJurisdiction(US);
        _assertCode(bank, assetManager, ReasonCodes.OK);
    }

    function test_transfer_okAgainAfterJurisdictionIsUnblocked() public {
        _blockJurisdiction(GB);
        vm.prank(issuer);
        compliance.unblockJurisdiction(GB);

        _assertCode(bank, assetManager, ReasonCodes.OK);
    }

    function test_transfer_okAgainAfterUnfreeze() public {
        _freeze(bank);
        vm.prank(complianceOfficer);
        registry.unfreeze(bank);

        _assertCode(bank, assetManager, ReasonCodes.OK);
    }

    // ------------------------------------------------------------------
    // Order of checks
    // ------------------------------------------------------------------

    function test_order_senderIsCheckedBeforeRecipient() public {
        _freeze(bank);
        _assertCode(bank, outsider, ReasonCodes.SENDER_FROZEN);
    }

    function test_order_senderApprovalThenExpiryThenFreeze() public {
        _freeze(bank);
        _expire(bank);
        _assertCode(bank, assetManager, ReasonCodes.SENDER_APPROVAL_EXPIRED);

        _revoke(bank);
        _assertCode(bank, assetManager, ReasonCodes.SENDER_NOT_APPROVED);
    }

    function test_order_recipientApprovalThenExpiryThenFreezeThenJurisdiction() public {
        _blockJurisdiction(US);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);

        _freeze(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_FROZEN);

        _expire(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);

        _revoke(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_NOT_APPROVED);
    }

    // ------------------------------------------------------------------
    // Expiry boundary
    // ------------------------------------------------------------------

    function test_expiry_validUntilTheSecondBeforeExpiresAt() public {
        uint64 expiresAt = registry.getInvestor(bank).expiresAt;

        vm.warp(expiresAt - 1);
        _assertCode(address(0), bank, ReasonCodes.OK);

        vm.warp(expiresAt);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
    }

    function test_expiry_renewalRestoresEligibility() public {
        _expire(bank);
        _assertCode(address(0), bank, ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);

        _approveInvestor(bank, US);
        _assertCode(address(0), bank, ReasonCodes.OK);
    }

    // ------------------------------------------------------------------
    // canReceive
    // ------------------------------------------------------------------

    function test_canReceive_matchesTheRecipientChecks() public {
        (bool ok, uint8 code) = compliance.canReceive(bank);
        assertTrue(ok);
        assertEq(code, ReasonCodes.OK);

        (ok, code) = compliance.canReceive(outsider);
        assertFalse(ok);
        assertEq(code, ReasonCodes.RECIPIENT_NOT_APPROVED);

        _freeze(bank);
        (ok, code) = compliance.canReceive(bank);
        assertFalse(ok);
        assertEq(code, ReasonCodes.RECIPIENT_FROZEN);
    }

    function test_canTransfer_ignoresTheAmount(uint256 amount) public view {
        (bool ok, uint8 code) = compliance.canTransfer(bank, assetManager, amount);
        assertTrue(ok);
        assertEq(code, ReasonCodes.OK);
    }
}
