// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {SubscriptionDesk} from "../src/SubscriptionDesk.sol";

/// @notice Shared fixture: deploys the five contracts and wires the roles the same way
///         script/Deploy.s.sol does.
abstract contract BaseTest is Test {
    // Role holders
    address internal issuer = makeAddr("issuer");
    address internal complianceOfficer = makeAddr("complianceOfficer");
    address internal agent = makeAddr("transferAgent");
    address internal fundAdmin = makeAddr("fundAdmin");

    // Investors
    address internal bank = makeAddr("exampleBank");
    address internal assetManager = makeAddr("exampleAssetManager");
    address internal replacement = makeAddr("exampleAssetManagerNewWallet");
    address internal outsider = makeAddr("unapprovedWallet");

    IdentityRegistry internal registry;
    ComplianceRules internal compliance;
    FundShareToken internal token;
    TestUSD internal tusd;
    SubscriptionDesk internal desk;

    bytes32 internal constant ADMIN_ROLE = 0x00;
    bytes32 internal complianceRole;
    bytes32 internal minterRole;
    bytes32 internal agentRole;
    bytes32 internal fundAdminRole;

    bytes2 internal constant US = "US";
    bytes2 internal constant GB = "GB";
    // "XX" is a user-assigned ISO 3166 code. The tests use it as the jurisdiction that gets blocked.
    bytes2 internal constant XX = "XX";

    // A realistic clock, so expiry arithmetic is not happening near zero.
    uint256 internal constant START_TIME = 1_780_000_000;

    function setUp() public virtual {
        vm.warp(START_TIME);

        vm.startPrank(issuer);
        registry = new IdentityRegistry(issuer);
        compliance = new ComplianceRules(issuer, registry);
        token = new FundShareToken(issuer, compliance);
        tusd = new TestUSD();
        desk = new SubscriptionDesk(issuer, token, tusd);

        complianceRole = registry.COMPLIANCE_ROLE();
        minterRole = token.MINTER_ROLE();
        agentRole = token.AGENT_ROLE();
        fundAdminRole = desk.FUND_ADMIN_ROLE();

        registry.grantRole(complianceRole, complianceOfficer);
        token.grantRole(agentRole, agent);
        token.grantRole(minterRole, address(desk));
        desk.grantRole(fundAdminRole, fundAdmin);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _oneYearFromNow() internal view returns (uint64) {
        return uint64(block.timestamp + 365 days);
    }

    function _approveInvestor(address wallet, bytes2 jurisdiction) internal {
        vm.prank(complianceOfficer);
        registry.approveInvestor(wallet, jurisdiction, _oneYearFromNow());
    }

    function _freeze(address wallet) internal {
        vm.prank(complianceOfficer);
        registry.freeze(wallet);
    }

    function _revoke(address wallet) internal {
        vm.prank(complianceOfficer);
        registry.revokeInvestor(wallet);
    }

    function _blockJurisdiction(bytes2 jurisdiction) internal {
        vm.prank(issuer);
        compliance.blockJurisdiction(jurisdiction);
    }

    /// @dev Mints shares directly, acting as the desk. For token tests that do not need the cash leg.
    function _mintShares(address to, uint256 amount) internal {
        vm.prank(address(desk));
        token.mint(to, amount);
    }

    /// @dev Takes tUSD from the faucet, approves the desk and subscribes.
    function _subscribe(address investor, uint256 cash) internal returns (uint256 shares) {
        vm.startPrank(investor);
        tusd.mint(investor, cash);
        tusd.approve(address(desk), cash);
        shares = desk.subscribe(cash);
        vm.stopPrank();
    }

    /// @dev Moves the NAV to any target by raising the change limit to 100% and stepping.
    ///      Only for tests that need a NAV far from $1.00.
    function _setNavTo(uint256 target) internal {
        vm.startPrank(fundAdmin);
        desk.setMaxNavChangeBps(10_000);
        while (desk.nav() * 2 < target) {
            desk.setNav(desk.nav() * 2);
        }
        desk.setNav(target);
        vm.stopPrank();
    }

    function _expectMissingRole(address account, bytes32 role) internal {
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, account, role));
    }

    function _expectNotCompliant(uint8 code) internal {
        vm.expectRevert(abi.encodeWithSelector(FundShareToken.TransferNotCompliant.selector, code));
    }
}
