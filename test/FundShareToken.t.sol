// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {BaseTest} from "./BaseTest.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {ReasonCodes} from "../src/ReasonCodes.sol";

contract FundShareTokenTest is BaseTest {
    uint256 internal constant ONE_THOUSAND = 1_000e18;

    function setUp() public override {
        super.setUp();
        _approveInvestor(bank, US);
        _approveInvestor(assetManager, GB);
    }

    // ------------------------------------------------------------------
    // Constructor and metadata
    // ------------------------------------------------------------------

    function test_metadata() public view {
        assertEq(token.name(), "Sample Treasury Fund");
        assertEq(token.symbol(), "STF");
        assertEq(uint256(token.decimals()), 18);
        assertEq(token.totalSupply(), 0);
        assertEq(address(token.compliance()), address(compliance));
    }

    function test_constructor_grantsOnlyTheAdminRoleToIssuer() public view {
        assertTrue(token.hasRole(ADMIN_ROLE, issuer));
        assertFalse(token.hasRole(minterRole, issuer));
        assertFalse(token.hasRole(agentRole, issuer));
    }

    function test_constructor_revertsOnZeroAddress() public {
        vm.expectRevert(FundShareToken.ZeroAddress.selector);
        new FundShareToken(address(0), compliance);

        vm.expectRevert(FundShareToken.ZeroAddress.selector);
        new FundShareToken(issuer, ComplianceRules(address(0)));
    }

    function test_roles_deskIsTheOnlyMinterAndAgentIsTheOnlyAgent() public view {
        assertTrue(token.hasRole(minterRole, address(desk)));
        assertTrue(token.hasRole(agentRole, agent));
        assertFalse(token.hasRole(minterRole, agent));
        assertFalse(token.hasRole(agentRole, address(desk)));
    }

    // ------------------------------------------------------------------
    // mint
    // ------------------------------------------------------------------

    function test_mint_issuesSharesToAnApprovedInvestor() public {
        vm.expectEmit(address(token));
        emit IERC20.Transfer(address(0), bank, ONE_THOUSAND);
        vm.prank(address(desk));
        token.mint(bank, ONE_THOUSAND);

        assertEq(token.balanceOf(bank), ONE_THOUSAND);
        assertEq(token.totalSupply(), ONE_THOUSAND);
    }

    function test_mint_revertsForNonMinter() public {
        _expectMissingRole(outsider, minterRole);
        vm.prank(outsider);
        token.mint(bank, ONE_THOUSAND);

        // Not even the issuer can mint. Shares only come into existence through the desk.
        _expectMissingRole(issuer, minterRole);
        vm.prank(issuer);
        token.mint(bank, ONE_THOUSAND);
    }

    function test_mint_revertsToUnapprovedRecipient() public {
        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(address(desk));
        token.mint(outsider, ONE_THOUSAND);
    }

    function test_mint_revertsToExpiredRecipient() public {
        vm.warp(registry.getInvestor(bank).expiresAt);

        _expectNotCompliant(ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
        vm.prank(address(desk));
        token.mint(bank, ONE_THOUSAND);
    }

    function test_mint_revertsToFrozenRecipient() public {
        _freeze(bank);

        _expectNotCompliant(ReasonCodes.RECIPIENT_FROZEN);
        vm.prank(address(desk));
        token.mint(bank, ONE_THOUSAND);
    }

    function test_mint_revertsToRecipientInBlockedJurisdiction() public {
        _blockJurisdiction(US);

        _expectNotCompliant(ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);
        vm.prank(address(desk));
        token.mint(bank, ONE_THOUSAND);
    }

    // ------------------------------------------------------------------
    // burn
    // ------------------------------------------------------------------

    function test_burn_cancelsSharesWithoutAnAllowance() public {
        _mintShares(bank, ONE_THOUSAND);
        assertEq(token.allowance(bank, address(desk)), 0);

        vm.expectEmit(address(token));
        emit IERC20.Transfer(bank, address(0), 400e18);
        vm.prank(address(desk));
        token.burn(bank, 400e18);

        assertEq(token.balanceOf(bank), 600e18);
        assertEq(token.totalSupply(), 600e18);
    }

    function test_burn_revertsForNonMinter() public {
        _mintShares(bank, ONE_THOUSAND);

        _expectMissingRole(outsider, minterRole);
        vm.prank(outsider);
        token.burn(bank, ONE_THOUSAND);

        // A holder cannot burn their own shares directly either. Redemption goes through the desk.
        _expectMissingRole(bank, minterRole);
        vm.prank(bank);
        token.burn(bank, ONE_THOUSAND);
    }

    function test_burn_revertsForFrozenHolder() public {
        _mintShares(bank, ONE_THOUSAND);
        _freeze(bank);

        _expectNotCompliant(ReasonCodes.SENDER_FROZEN);
        vm.prank(address(desk));
        token.burn(bank, ONE_THOUSAND);
    }

    function test_burn_allowedForExpiredHolder() public {
        _mintShares(bank, ONE_THOUSAND);
        vm.warp(registry.getInvestor(bank).expiresAt);

        vm.prank(address(desk));
        token.burn(bank, ONE_THOUSAND);

        assertEq(token.balanceOf(bank), 0);
    }

    function test_burn_revertsWhenBalanceIsTooLow() public {
        _mintShares(bank, ONE_THOUSAND);

        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bank, ONE_THOUSAND, ONE_THOUSAND + 1)
        );
        vm.prank(address(desk));
        token.burn(bank, ONE_THOUSAND + 1);
    }

    // ------------------------------------------------------------------
    // transfer and transferFrom
    // ------------------------------------------------------------------

    function test_transfer_betweenApprovedInvestors() public {
        _mintShares(bank, ONE_THOUSAND);

        vm.expectEmit(address(token));
        emit IERC20.Transfer(bank, assetManager, 250e18);
        vm.prank(bank);
        assertTrue(token.transfer(assetManager, 250e18));

        assertEq(token.balanceOf(bank), 750e18);
        assertEq(token.balanceOf(assetManager), 250e18);
        assertEq(token.totalSupply(), ONE_THOUSAND);
    }

    function test_transfer_revertsToUnapprovedRecipient() public {
        _mintShares(bank, ONE_THOUSAND);

        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(bank);
        token.transfer(outsider, 1e18);
    }

    function test_transfer_revertsFromRevokedSender() public {
        _mintShares(bank, ONE_THOUSAND);
        _revoke(bank);

        _expectNotCompliant(ReasonCodes.SENDER_NOT_APPROVED);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);
    }

    function test_transfer_revertsFromExpiredSender() public {
        _mintShares(bank, ONE_THOUSAND);
        vm.prank(complianceOfficer);
        registry.setExpiry(assetManager, uint64(block.timestamp + 730 days));
        vm.warp(registry.getInvestor(bank).expiresAt);

        _expectNotCompliant(ReasonCodes.SENDER_APPROVAL_EXPIRED);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);
    }

    function test_transfer_revertsToExpiredRecipient() public {
        _mintShares(bank, ONE_THOUSAND);
        vm.prank(complianceOfficer);
        registry.setExpiry(bank, uint64(block.timestamp + 730 days));
        vm.warp(registry.getInvestor(assetManager).expiresAt);

        _expectNotCompliant(ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);
    }

    function test_transfer_revertsFromFrozenSender() public {
        _mintShares(bank, ONE_THOUSAND);
        _freeze(bank);

        _expectNotCompliant(ReasonCodes.SENDER_FROZEN);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);
    }

    function test_transfer_revertsToFrozenRecipient() public {
        _mintShares(bank, ONE_THOUSAND);
        _freeze(assetManager);

        _expectNotCompliant(ReasonCodes.RECIPIENT_FROZEN);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);
    }

    function test_transfer_revertsToRecipientInBlockedJurisdiction() public {
        _mintShares(bank, ONE_THOUSAND);
        _blockJurisdiction(GB);

        _expectNotCompliant(ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);
    }

    function test_transfer_ofZeroSharesIsStillChecked() public {
        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(bank);
        token.transfer(outsider, 0);
    }

    function test_transfer_toTheDeskIsRejectedBecauseTheDeskIsNotAnInvestor() public {
        _mintShares(bank, ONE_THOUSAND);

        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(bank);
        token.transfer(address(desk), 1e18);
    }

    function test_transferFrom_spendsAllowanceAndIsStillChecked() public {
        _mintShares(bank, ONE_THOUSAND);
        address spender = makeAddr("spender");
        vm.prank(bank);
        token.approve(spender, 300e18);

        // An unapproved spender can move shares between two approved investors. The rules are
        // about who holds shares, not who submits the transaction.
        vm.prank(spender);
        assertTrue(token.transferFrom(bank, assetManager, 100e18));
        assertEq(token.balanceOf(assetManager), 100e18);
        assertEq(token.allowance(bank, spender), 200e18);

        // But the spender cannot move them to itself.
        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(spender);
        token.transferFrom(bank, spender, 100e18);
    }

    // ------------------------------------------------------------------
    // pause
    // ------------------------------------------------------------------

    function test_pause_stopsEveryMovementOfShares() public {
        _mintShares(bank, ONE_THOUSAND);

        vm.expectEmit(address(token));
        emit Pausable.Paused(issuer);
        vm.prank(issuer);
        token.pause();
        assertTrue(token.paused());

        vm.expectRevert(Pausable.EnforcedPause.selector);
        vm.prank(bank);
        token.transfer(assetManager, 1e18);

        vm.expectRevert(Pausable.EnforcedPause.selector);
        vm.prank(address(desk));
        token.mint(bank, 1e18);

        vm.expectRevert(Pausable.EnforcedPause.selector);
        vm.prank(address(desk));
        token.burn(bank, 1e18);

        vm.expectRevert(Pausable.EnforcedPause.selector);
        vm.prank(agent);
        token.forcedTransfer(bank, assetManager, 1e18);
    }

    function test_unpause_resumesMovements() public {
        _mintShares(bank, ONE_THOUSAND);
        vm.prank(issuer);
        token.pause();

        vm.expectEmit(address(token));
        emit Pausable.Unpaused(issuer);
        vm.prank(issuer);
        token.unpause();
        assertFalse(token.paused());

        vm.prank(bank);
        token.transfer(assetManager, 1e18);
        assertEq(token.balanceOf(assetManager), 1e18);
    }

    function test_pause_revertsForNonIssuer() public {
        _expectMissingRole(outsider, ADMIN_ROLE);
        vm.prank(outsider);
        token.pause();

        _expectMissingRole(agent, ADMIN_ROLE);
        vm.prank(agent);
        token.pause();
    }

    function test_unpause_revertsForNonIssuer() public {
        vm.prank(issuer);
        token.pause();

        _expectMissingRole(outsider, ADMIN_ROLE);
        vm.prank(outsider);
        token.unpause();
    }

    // ------------------------------------------------------------------
    // forcedTransfer
    // ------------------------------------------------------------------

    function test_forcedTransfer_movesSharesOutOfAFrozenWallet() public {
        _mintShares(assetManager, ONE_THOUSAND);
        _freeze(assetManager);
        _approveInvestor(replacement, GB);

        vm.expectEmit(address(token));
        emit IERC20.Transfer(assetManager, replacement, ONE_THOUSAND);
        vm.expectEmit(address(token));
        emit FundShareToken.ForcedTransfer(agent, assetManager, replacement, ONE_THOUSAND);
        vm.prank(agent);
        token.forcedTransfer(assetManager, replacement, ONE_THOUSAND);

        assertEq(token.balanceOf(assetManager), 0);
        assertEq(token.balanceOf(replacement), ONE_THOUSAND);
        assertEq(token.totalSupply(), ONE_THOUSAND);
    }

    function test_forcedTransfer_needsNoAllowanceFromTheHolder() public {
        _mintShares(bank, ONE_THOUSAND);
        assertEq(token.allowance(bank, agent), 0);

        vm.prank(agent);
        token.forcedTransfer(bank, assetManager, 10e18);

        assertEq(token.balanceOf(assetManager), 10e18);
    }

    function test_forcedTransfer_skipsSenderChecksForRevokedAndExpiredSenders() public {
        _mintShares(bank, ONE_THOUSAND);
        _mintShares(assetManager, ONE_THOUSAND);
        _approveInvestor(replacement, GB);

        // Revoked sender.
        _revoke(bank);
        vm.prank(agent);
        token.forcedTransfer(bank, replacement, ONE_THOUSAND);

        // Expired sender. The replacement is renewed so that only the sender has expired.
        vm.prank(complianceOfficer);
        registry.setExpiry(replacement, uint64(block.timestamp + 730 days));
        vm.warp(registry.getInvestor(assetManager).expiresAt);
        vm.prank(agent);
        token.forcedTransfer(assetManager, replacement, ONE_THOUSAND);

        assertEq(token.balanceOf(replacement), 2 * ONE_THOUSAND);
    }

    function test_forcedTransfer_revertsForNonAgent() public {
        _mintShares(bank, ONE_THOUSAND);

        _expectMissingRole(outsider, agentRole);
        vm.prank(outsider);
        token.forcedTransfer(bank, assetManager, 1e18);

        // The issuer and the compliance officer cannot move shares either.
        _expectMissingRole(issuer, agentRole);
        vm.prank(issuer);
        token.forcedTransfer(bank, assetManager, 1e18);

        _expectMissingRole(complianceOfficer, agentRole);
        vm.prank(complianceOfficer);
        token.forcedTransfer(bank, assetManager, 1e18);
    }

    function test_forcedTransfer_revertsToUnapprovedRecipient() public {
        _mintShares(bank, ONE_THOUSAND);

        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(agent);
        token.forcedTransfer(bank, outsider, 1e18);
    }

    function test_forcedTransfer_revertsToTheAgentItself() public {
        _mintShares(bank, ONE_THOUSAND);

        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        vm.prank(agent);
        token.forcedTransfer(bank, agent, 1e18);
    }

    function test_forcedTransfer_revertsToExpiredRecipient() public {
        _mintShares(bank, ONE_THOUSAND);
        vm.warp(registry.getInvestor(assetManager).expiresAt);

        _expectNotCompliant(ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
        vm.prank(agent);
        token.forcedTransfer(bank, assetManager, 1e18);
    }

    function test_forcedTransfer_revertsToFrozenRecipient() public {
        _mintShares(bank, ONE_THOUSAND);
        _freeze(assetManager);

        _expectNotCompliant(ReasonCodes.RECIPIENT_FROZEN);
        vm.prank(agent);
        token.forcedTransfer(bank, assetManager, 1e18);
    }

    function test_forcedTransfer_revertsToRecipientInBlockedJurisdiction() public {
        _mintShares(bank, ONE_THOUSAND);
        _blockJurisdiction(GB);

        _expectNotCompliant(ReasonCodes.RECIPIENT_JURISDICTION_BLOCKED);
        vm.prank(agent);
        token.forcedTransfer(bank, assetManager, 1e18);
    }

    function test_forcedTransfer_revertsFromZeroAddress_soItCannotMint() public {
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InvalidSender.selector, address(0)));
        vm.prank(agent);
        token.forcedTransfer(address(0), bank, 1e18);

        assertEq(token.totalSupply(), 0);
    }

    function test_forcedTransfer_revertsToZeroAddress_soItCannotBurn() public {
        _mintShares(bank, ONE_THOUSAND);

        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InvalidReceiver.selector, address(0)));
        vm.prank(agent);
        token.forcedTransfer(bank, address(0), 1e18);

        assertEq(token.totalSupply(), ONE_THOUSAND);
    }

    function test_forcedTransfer_revertsWhenBalanceIsTooLow() public {
        _mintShares(bank, ONE_THOUSAND);

        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bank, ONE_THOUSAND, ONE_THOUSAND + 1)
        );
        vm.prank(agent);
        token.forcedTransfer(bank, assetManager, ONE_THOUSAND + 1);
    }
}
