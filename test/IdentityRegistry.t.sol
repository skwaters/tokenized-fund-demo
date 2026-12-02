// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BaseTest} from "./BaseTest.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";

contract IdentityRegistryTest is BaseTest {
    // ------------------------------------------------------------------
    // Constructor and roles
    // ------------------------------------------------------------------

    function test_constructor_grantsAdminToIssuer() public view {
        assertTrue(registry.hasRole(ADMIN_ROLE, issuer));
        assertFalse(registry.hasRole(complianceRole, issuer));
        assertEq(registry.walletCount(), 0);
    }

    function test_constructor_revertsOnZeroIssuer() public {
        vm.expectRevert(IdentityRegistry.ZeroAddress.selector);
        new IdentityRegistry(address(0));
    }

    function test_issuer_canGrantAndRevokeComplianceRole() public {
        address newOfficer = makeAddr("newOfficer");

        vm.prank(issuer);
        registry.grantRole(complianceRole, newOfficer);
        assertTrue(registry.hasRole(complianceRole, newOfficer));

        vm.prank(issuer);
        registry.revokeRole(complianceRole, complianceOfficer);
        assertFalse(registry.hasRole(complianceRole, complianceOfficer));

        _expectMissingRole(complianceOfficer, complianceRole);
        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, US, _oneYearFromNow());

        vm.prank(newOfficer);
        registry.approveInvestor(bank, US, _oneYearFromNow());
        assertTrue(registry.isApproved(bank));
    }

    function test_complianceOfficer_cannotGrantRoles() public {
        _expectMissingRole(complianceOfficer, ADMIN_ROLE);
        vm.prank(complianceOfficer);
        registry.grantRole(complianceRole, outsider);
    }

    // ------------------------------------------------------------------
    // approveInvestor
    // ------------------------------------------------------------------

    function test_approveInvestor_storesRecordAndEmits() public {
        uint64 expiresAt = _oneYearFromNow();

        vm.expectEmit(address(registry));
        emit IdentityRegistry.InvestorApproved(bank, US, expiresAt);
        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, US, expiresAt);

        IdentityRegistry.Investor memory record = registry.getInvestor(bank);
        assertTrue(record.approved);
        assertFalse(record.frozen);
        assertEq(record.jurisdiction, US);
        assertEq(record.expiresAt, expiresAt);
        assertTrue(registry.isApproved(bank));
        assertEq(registry.walletCount(), 1);
        assertEq(registry.walletAt(0), bank);
    }

    function test_approveInvestor_againRenewsWithoutDuplicatingTheWallet() public {
        _approveInvestor(bank, US);
        uint64 later = uint64(block.timestamp + 730 days);

        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, GB, later);

        IdentityRegistry.Investor memory record = registry.getInvestor(bank);
        assertEq(record.jurisdiction, GB);
        assertEq(record.expiresAt, later);
        assertEq(registry.walletCount(), 1);
    }

    function test_approveInvestor_doesNotLiftAFreeze() public {
        _freeze(bank);
        _approveInvestor(bank, US);

        assertTrue(registry.isApproved(bank));
        assertTrue(registry.isFrozen(bank));
    }

    function test_approveInvestor_revertsForNonComplianceCaller() public {
        _expectMissingRole(outsider, complianceRole);
        vm.prank(outsider);
        registry.approveInvestor(bank, US, _oneYearFromNow());

        // The issuer administers roles but does not hold the compliance role itself.
        _expectMissingRole(issuer, complianceRole);
        vm.prank(issuer);
        registry.approveInvestor(bank, US, _oneYearFromNow());
    }

    function test_approveInvestor_revertsOnZeroWallet() public {
        vm.expectRevert(IdentityRegistry.ZeroAddress.selector);
        vm.prank(complianceOfficer);
        registry.approveInvestor(address(0), US, _oneYearFromNow());
    }

    function test_approveInvestor_revertsOnEmptyJurisdiction() public {
        vm.expectRevert(IdentityRegistry.InvalidJurisdiction.selector);
        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, bytes2(0), _oneYearFromNow());
    }

    /// @dev The rules compare jurisdictions byte for byte, so the registry accepts one spelling
    ///      only: two upper-case letters.
    function test_approveInvestor_revertsOnAJurisdictionThatIsNotTwoUpperCaseLetters() public {
        bytes2[5] memory malformed = [bytes2("us"), "Us", "U1", bytes2(0x5500), bytes2(0x0055)];

        for (uint256 i = 0; i < malformed.length; i++) {
            vm.expectRevert(IdentityRegistry.InvalidJurisdiction.selector);
            vm.prank(complianceOfficer);
            registry.approveInvestor(bank, malformed[i], _oneYearFromNow());
        }
        assertFalse(registry.isApproved(bank));
    }

    function test_approveInvestor_revertsWhenExpiryIsNotInTheFuture() public {
        uint64 nowTs = uint64(block.timestamp);

        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.ExpiryNotInFuture.selector, nowTs));
        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, US, nowTs);

        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.ExpiryNotInFuture.selector, nowTs - 1));
        vm.prank(complianceOfficer);
        registry.approveInvestor(bank, US, nowTs - 1);
    }

    // ------------------------------------------------------------------
    // revokeInvestor
    // ------------------------------------------------------------------

    function test_revokeInvestor_clearsApprovalKeepsDetailsAndEmits() public {
        uint64 expiresAt = _oneYearFromNow();
        _approveInvestor(bank, US);

        vm.expectEmit(address(registry));
        emit IdentityRegistry.InvestorRevoked(bank);
        vm.prank(complianceOfficer);
        registry.revokeInvestor(bank);

        IdentityRegistry.Investor memory record = registry.getInvestor(bank);
        assertFalse(record.approved);
        assertEq(record.jurisdiction, US);
        assertEq(record.expiresAt, expiresAt);
        // The wallet stays on the list so the dashboard can show it as revoked.
        assertEq(registry.walletCount(), 1);
    }

    function test_revokeInvestor_revertsIfNotApproved() public {
        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.InvestorNotApproved.selector, bank));
        vm.prank(complianceOfficer);
        registry.revokeInvestor(bank);
    }

    function test_revokeInvestor_revertsForNonComplianceCaller() public {
        _approveInvestor(bank, US);

        _expectMissingRole(outsider, complianceRole);
        vm.prank(outsider);
        registry.revokeInvestor(bank);
    }

    // ------------------------------------------------------------------
    // setJurisdiction
    // ------------------------------------------------------------------

    function test_setJurisdiction_updatesAndEmits() public {
        _approveInvestor(bank, US);

        vm.expectEmit(address(registry));
        emit IdentityRegistry.JurisdictionSet(bank, US, GB);
        vm.prank(complianceOfficer);
        registry.setJurisdiction(bank, GB);

        assertEq(registry.getInvestor(bank).jurisdiction, GB);
    }

    function test_setJurisdiction_revertsIfNotApproved() public {
        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.InvestorNotApproved.selector, bank));
        vm.prank(complianceOfficer);
        registry.setJurisdiction(bank, GB);
    }

    function test_setJurisdiction_revertsOnEmptyJurisdiction() public {
        _approveInvestor(bank, US);

        vm.expectRevert(IdentityRegistry.InvalidJurisdiction.selector);
        vm.prank(complianceOfficer);
        registry.setJurisdiction(bank, bytes2(0));
    }

    function test_setJurisdiction_revertsOnAJurisdictionThatIsNotTwoUpperCaseLetters() public {
        _approveInvestor(bank, US);
        bytes2[5] memory malformed = [bytes2("gb"), "Gb", "G1", bytes2(0x4700), bytes2(0x0047)];

        for (uint256 i = 0; i < malformed.length; i++) {
            vm.expectRevert(IdentityRegistry.InvalidJurisdiction.selector);
            vm.prank(complianceOfficer);
            registry.setJurisdiction(bank, malformed[i]);
        }
        assertEq(registry.getInvestor(bank).jurisdiction, US);
    }

    function test_setJurisdiction_revertsForNonComplianceCaller() public {
        _approveInvestor(bank, US);

        _expectMissingRole(outsider, complianceRole);
        vm.prank(outsider);
        registry.setJurisdiction(bank, GB);
    }

    // ------------------------------------------------------------------
    // setExpiry
    // ------------------------------------------------------------------

    function test_setExpiry_updatesAndEmits() public {
        uint64 oldExpiry = _oneYearFromNow();
        uint64 newExpiry = uint64(block.timestamp + 30 days);
        _approveInvestor(bank, US);

        vm.expectEmit(address(registry));
        emit IdentityRegistry.ExpirySet(bank, oldExpiry, newExpiry);
        vm.prank(complianceOfficer);
        registry.setExpiry(bank, newExpiry);

        assertEq(registry.getInvestor(bank).expiresAt, newExpiry);
    }

    function test_setExpiry_revertsIfNotApproved() public {
        uint64 expiresAt = _oneYearFromNow();
        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.InvestorNotApproved.selector, bank));
        vm.prank(complianceOfficer);
        registry.setExpiry(bank, expiresAt);
    }

    function test_setExpiry_revertsWhenNotInTheFuture() public {
        _approveInvestor(bank, US);
        uint64 nowTs = uint64(block.timestamp);

        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.ExpiryNotInFuture.selector, nowTs));
        vm.prank(complianceOfficer);
        registry.setExpiry(bank, nowTs);
    }

    function test_setExpiry_revertsForNonComplianceCaller() public {
        _approveInvestor(bank, US);
        uint64 expiresAt = _oneYearFromNow();

        _expectMissingRole(outsider, complianceRole);
        vm.prank(outsider);
        registry.setExpiry(bank, expiresAt);
    }

    // ------------------------------------------------------------------
    // freeze and unfreeze
    // ------------------------------------------------------------------

    function test_freeze_setsFlagAndEmits() public {
        _approveInvestor(bank, US);

        vm.expectEmit(address(registry));
        emit IdentityRegistry.WalletFrozen(bank);
        vm.prank(complianceOfficer);
        registry.freeze(bank);

        assertTrue(registry.isFrozen(bank));
        // Freezing does not change the approval.
        assertTrue(registry.isApproved(bank));
    }

    function test_freeze_worksOnAWalletThatWasNeverApproved() public {
        _freeze(outsider);

        assertTrue(registry.isFrozen(outsider));
        assertFalse(registry.isApproved(outsider));
        assertEq(registry.walletCount(), 1);
        assertEq(registry.walletAt(0), outsider);
    }

    function test_freeze_revertsIfAlreadyFrozen() public {
        _freeze(bank);

        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.WalletAlreadyFrozen.selector, bank));
        vm.prank(complianceOfficer);
        registry.freeze(bank);
    }

    function test_freeze_revertsOnZeroWallet() public {
        vm.expectRevert(IdentityRegistry.ZeroAddress.selector);
        vm.prank(complianceOfficer);
        registry.freeze(address(0));
    }

    function test_freeze_revertsForNonComplianceCaller() public {
        _expectMissingRole(outsider, complianceRole);
        vm.prank(outsider);
        registry.freeze(bank);
    }

    function test_unfreeze_clearsFlagAndEmits() public {
        _freeze(bank);

        vm.expectEmit(address(registry));
        emit IdentityRegistry.WalletUnfrozen(bank);
        vm.prank(complianceOfficer);
        registry.unfreeze(bank);

        assertFalse(registry.isFrozen(bank));
    }

    function test_unfreeze_revertsIfNotFrozen() public {
        vm.expectRevert(abi.encodeWithSelector(IdentityRegistry.WalletNotFrozen.selector, bank));
        vm.prank(complianceOfficer);
        registry.unfreeze(bank);
    }

    function test_unfreeze_revertsForNonComplianceCaller() public {
        _freeze(bank);

        _expectMissingRole(outsider, complianceRole);
        vm.prank(outsider);
        registry.unfreeze(bank);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function test_getInvestor_returnsEmptyRecordForUnknownWallet() public view {
        IdentityRegistry.Investor memory record = registry.getInvestor(outsider);
        assertFalse(record.approved);
        assertFalse(record.frozen);
        assertEq(record.jurisdiction, bytes2(0));
        assertEq(record.expiresAt, 0);
    }

    function test_walletList_enumeratesEveryKnownWallet() public {
        _approveInvestor(bank, US);
        _approveInvestor(assetManager, GB);
        _freeze(outsider);

        assertEq(registry.walletCount(), 3);
        assertEq(registry.walletAt(0), bank);
        assertEq(registry.walletAt(1), assetManager);
        assertEq(registry.walletAt(2), outsider);
    }
}
