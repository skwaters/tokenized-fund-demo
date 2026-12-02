// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BaseTest} from "./BaseTest.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {SubscriptionDesk} from "../src/SubscriptionDesk.sol";
import {ReasonCodes} from "../src/ReasonCodes.sol";
import {ReentrantCash} from "./mocks/ReentrantCash.sol";

contract SubscriptionDeskTest is BaseTest {
    uint256 internal constant ONE_DOLLAR_NAV = 1_000_000;
    uint256 internal constant NAV_1_0004 = 1_000_400;
    uint256 internal constant ONE_MILLION_TUSD = 1_000_000e6;

    function setUp() public override {
        super.setUp();
        _approveInvestor(bank, US);
        _approveInvestor(assetManager, GB);
    }

    function _postNav(uint256 newNav) internal {
        vm.prank(fundAdmin);
        desk.setNav(newNav);
    }

    // ------------------------------------------------------------------
    // Constructor
    // ------------------------------------------------------------------

    function test_constructor_setsLaunchState() public view {
        assertEq(address(desk.shareToken()), address(token));
        assertEq(address(desk.cashToken()), address(tusd));
        assertEq(desk.nav(), ONE_DOLLAR_NAV);
        assertEq(desk.navUpdatedAt(), START_TIME);
        assertEq(desk.maxNavChangeBps(), 100);
        assertEq(desk.SHARE_UNIT(), 1e18);
        assertTrue(desk.hasRole(ADMIN_ROLE, issuer));
        assertTrue(desk.hasRole(fundAdminRole, fundAdmin));
        assertFalse(desk.hasRole(fundAdminRole, issuer));
    }

    function test_constructor_emitsTheLaunchNav() public {
        vm.expectEmit();
        emit SubscriptionDesk.NavUpdated(0, ONE_DOLLAR_NAV);
        new SubscriptionDesk(issuer, token, tusd);
    }

    function test_constructor_revertsOnZeroAddress() public {
        vm.expectRevert(SubscriptionDesk.ZeroAddress.selector);
        new SubscriptionDesk(address(0), token, tusd);

        vm.expectRevert(SubscriptionDesk.ZeroAddress.selector);
        new SubscriptionDesk(issuer, FundShareToken(address(0)), tusd);

        vm.expectRevert(SubscriptionDesk.ZeroAddress.selector);
        new SubscriptionDesk(issuer, token, IERC20(address(0)));
    }

    // ------------------------------------------------------------------
    // setNav
    // ------------------------------------------------------------------

    function test_setNav_updatesNavAndTimestampAndEmits() public {
        vm.warp(START_TIME + 1 days);

        vm.expectEmit(address(desk));
        emit SubscriptionDesk.NavUpdated(ONE_DOLLAR_NAV, NAV_1_0004);
        vm.prank(fundAdmin);
        desk.setNav(NAV_1_0004);

        assertEq(desk.nav(), NAV_1_0004);
        assertEq(desk.navUpdatedAt(), START_TIME + 1 days);
    }

    function test_setNav_allowsExactlyOnePercentUp() public {
        _postNav(1_010_000);
        assertEq(desk.nav(), 1_010_000);
    }

    function test_setNav_revertsJustOverOnePercentUp() public {
        vm.expectRevert(
            abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, ONE_DOLLAR_NAV, 1_010_001, 100)
        );
        vm.prank(fundAdmin);
        desk.setNav(1_010_001);
    }

    function test_setNav_allowsExactlyOnePercentDown() public {
        _postNav(990_000);
        assertEq(desk.nav(), 990_000);
    }

    function test_setNav_revertsJustOverOnePercentDown() public {
        vm.expectRevert(
            abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, ONE_DOLLAR_NAV, 989_999, 100)
        );
        vm.prank(fundAdmin);
        desk.setNav(989_999);
    }

    /// @dev The talking point: 10.0004 typed instead of 1.0004 is caught on chain.
    function test_setNav_rejectsAFatFingeredNav() public {
        vm.expectRevert(
            abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, ONE_DOLLAR_NAV, 10_000_400, 100)
        );
        vm.prank(fundAdmin);
        desk.setNav(10_000_400);

        assertEq(desk.nav(), ONE_DOLLAR_NAV);
    }

    function test_setNav_limitIsMeasuredFromTheCurrentNav() public {
        _postNav(1_010_000);
        // 1% of 1.010000 is 0.010100, so 1.020100 is allowed and 1.020101 is not.
        _postNav(1_020_100);

        vm.expectRevert(abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, 1_020_100, 1_030_302, 100));
        vm.prank(fundAdmin);
        desk.setNav(1_030_302);
    }

    function test_setNav_sameValueIsAllowedAndRefreshesTheTimestamp() public {
        vm.warp(START_TIME + 1 days);
        _postNav(ONE_DOLLAR_NAV);

        assertEq(desk.nav(), ONE_DOLLAR_NAV);
        assertEq(desk.navUpdatedAt(), START_TIME + 1 days);
    }

    function test_setNav_revertsOnZero() public {
        vm.expectRevert(SubscriptionDesk.InvalidNav.selector);
        vm.prank(fundAdmin);
        desk.setNav(0);
    }

    function test_setNav_revertsOnAHugeValueWithoutOverflowing() public {
        vm.expectRevert(
            abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, ONE_DOLLAR_NAV, type(uint256).max, 100)
        );
        vm.prank(fundAdmin);
        desk.setNav(type(uint256).max);
    }

    function test_setNav_revertsForNonFundAdmin() public {
        _expectMissingRole(outsider, fundAdminRole);
        vm.prank(outsider);
        desk.setNav(NAV_1_0004);

        // The issuer administers roles but does not post the NAV.
        _expectMissingRole(issuer, fundAdminRole);
        vm.prank(issuer);
        desk.setNav(NAV_1_0004);
    }

    // ------------------------------------------------------------------
    // setMaxNavChangeBps
    // ------------------------------------------------------------------

    function test_setMaxNavChangeBps_updatesAndEmits() public {
        vm.expectEmit(address(desk));
        emit SubscriptionDesk.MaxNavChangeUpdated(100, 250);
        vm.prank(fundAdmin);
        desk.setMaxNavChangeBps(250);

        assertEq(desk.maxNavChangeBps(), 250);

        // A 2.5% move is now allowed.
        _postNav(1_025_000);
        assertEq(desk.nav(), 1_025_000);
    }

    function test_setMaxNavChangeBps_tighterLimitIsEnforced() public {
        vm.prank(fundAdmin);
        desk.setMaxNavChangeBps(1);

        // 0.01% of 1.000000 is 0.000100.
        _postNav(1_000_100);

        vm.expectRevert(abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, 1_000_100, 1_000_300, 1));
        vm.prank(fundAdmin);
        desk.setNav(1_000_300);
    }

    function test_setMaxNavChangeBps_revertsOnZeroOrAboveOneHundredPercent() public {
        vm.expectRevert(abi.encodeWithSelector(SubscriptionDesk.InvalidMaxNavChange.selector, 0));
        vm.prank(fundAdmin);
        desk.setMaxNavChangeBps(0);

        vm.expectRevert(abi.encodeWithSelector(SubscriptionDesk.InvalidMaxNavChange.selector, 10_001));
        vm.prank(fundAdmin);
        desk.setMaxNavChangeBps(10_001);

        vm.prank(fundAdmin);
        desk.setMaxNavChangeBps(10_000);
        assertEq(desk.maxNavChangeBps(), 10_000);
    }

    function test_setMaxNavChangeBps_revertsForNonFundAdmin() public {
        _expectMissingRole(outsider, fundAdminRole);
        vm.prank(outsider);
        desk.setMaxNavChangeBps(500);
    }

    // ------------------------------------------------------------------
    // subscribe
    // ------------------------------------------------------------------

    function test_subscribe_atOneDollar_oneMillionCashBuysOneMillionShares() public {
        vm.startPrank(bank);
        tusd.mint(bank, ONE_MILLION_TUSD);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        vm.expectEmit(address(desk));
        emit SubscriptionDesk.Subscribed(bank, ONE_MILLION_TUSD, 1_000_000e18, ONE_DOLLAR_NAV);
        uint256 shares = desk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();

        assertEq(shares, 1_000_000e18);
        assertEq(token.balanceOf(bank), 1_000_000e18);
        assertEq(token.totalSupply(), 1_000_000e18);
        assertEq(tusd.balanceOf(bank), 0);
        assertEq(tusd.balanceOf(address(desk)), ONE_MILLION_TUSD);
    }

    /// @dev 1,000,000.00 tUSD at NAV 1.000400.
    ///      1_000_000_000_000 * 1e18 / 1_000_400 = 999,600.159936025589764094 shares (rounded down).
    function test_subscribe_atNav1_0004_decimalsWithRealNumbers() public {
        _postNav(NAV_1_0004);

        uint256 shares = _subscribe(bank, ONE_MILLION_TUSD);

        assertEq(shares, 999_600_159936025589764094);
        assertEq(token.balanceOf(bank), 999_600_159936025589764094);
        assertEq(tusd.balanceOf(address(desk)), ONE_MILLION_TUSD);
    }

    /// @dev 123,456.789012 tUSD at NAV 1.000400 = 123,407.426041583366653338 shares.
    function test_subscribe_oddAmountAtNav1_0004() public {
        _postNav(NAV_1_0004);

        uint256 shares = _subscribe(bank, 123_456_789012);

        assertEq(shares, 123_407_426041583366653338);
    }

    /// @dev Below a dollar: 1,000,000.00 tUSD at NAV 0.999600 = 1,000,400.160064025610244097 shares.
    function test_subscribe_belowOneDollarNav() public {
        _postNav(999_600);

        uint256 shares = _subscribe(bank, ONE_MILLION_TUSD);

        assertEq(shares, 1_000_400_160064025610244097);
    }

    /// @dev The smallest unit of cash, 0.000001 tUSD, at NAV 1.000400 buys 0.000000999600159936 shares.
    function test_subscribe_smallestCashUnit() public {
        _postNav(NAV_1_0004);

        uint256 shares = _subscribe(bank, 1);

        assertEq(shares, 999_600_159_936);
    }

    function test_subscribe_roundsDownInTheFundsFavour() public {
        _postNav(NAV_1_0004);

        uint256 shares = _subscribe(bank, ONE_MILLION_TUSD);

        // The shares issued are worth no more than the cash paid, and one more share unit
        // would not change that by a full cash unit: the shortfall is under one cash unit.
        assertEq(shares * NAV_1_0004 / 1e18, ONE_MILLION_TUSD - 1);
        assertLe(shares * NAV_1_0004, ONE_MILLION_TUSD * 1e18);
        assertGt((shares + 1) * NAV_1_0004, ONE_MILLION_TUSD * 1e18);
    }

    function test_subscribe_revertsOnZero() public {
        vm.expectRevert(SubscriptionDesk.ZeroAmount.selector);
        vm.prank(bank);
        desk.subscribe(0);
    }

    function test_subscribe_revertsWithoutAllowance() public {
        tusd.mint(bank, ONE_MILLION_TUSD);

        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(desk), 0, ONE_MILLION_TUSD)
        );
        vm.prank(bank);
        desk.subscribe(ONE_MILLION_TUSD);
    }

    function test_subscribe_revertsWithoutEnoughCash() public {
        tusd.mint(bank, 100e6);
        vm.prank(bank);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bank, 100e6, ONE_MILLION_TUSD)
        );
        vm.prank(bank);
        desk.subscribe(ONE_MILLION_TUSD);
    }

    /// @dev Delivery versus payment: when the share leg fails, the cash leg is undone with it.
    function test_subscribe_unapprovedInvestorRevertsAndKeepsTheirCash() public {
        vm.startPrank(outsider);
        tusd.mint(outsider, ONE_MILLION_TUSD);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        _expectNotCompliant(ReasonCodes.RECIPIENT_NOT_APPROVED);
        desk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();

        assertEq(tusd.balanceOf(outsider), ONE_MILLION_TUSD);
        assertEq(tusd.balanceOf(address(desk)), 0);
        assertEq(token.totalSupply(), 0);
    }

    function test_subscribe_revertsForFrozenInvestor() public {
        _freeze(bank);
        vm.startPrank(bank);
        tusd.mint(bank, ONE_MILLION_TUSD);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        _expectNotCompliant(ReasonCodes.RECIPIENT_FROZEN);
        desk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();
    }

    function test_subscribe_revertsForExpiredInvestor() public {
        vm.warp(registry.getInvestor(bank).expiresAt);
        vm.startPrank(bank);
        tusd.mint(bank, ONE_MILLION_TUSD);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        _expectNotCompliant(ReasonCodes.RECIPIENT_APPROVAL_EXPIRED);
        desk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();
    }

    function test_subscribe_revertsWhenTokenIsPaused() public {
        vm.prank(issuer);
        token.pause();
        vm.startPrank(bank);
        tusd.mint(bank, ONE_MILLION_TUSD);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        vm.expectRevert(Pausable.EnforcedPause.selector);
        desk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();

        assertEq(tusd.balanceOf(bank), ONE_MILLION_TUSD);
    }

    function test_subscribe_revertsIfDeskLosesTheMinterRole() public {
        vm.prank(issuer);
        token.revokeRole(minterRole, address(desk));
        vm.startPrank(bank);
        tusd.mint(bank, ONE_MILLION_TUSD);
        tusd.approve(address(desk), ONE_MILLION_TUSD);

        _expectMissingRole(address(desk), minterRole);
        desk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();
    }

    /// @dev Only reachable at an absurd NAV (above $1 trillion a share), but the guard is there.
    function test_subscribe_revertsWhenCashIsTooSmallToBuyAnyShares() public {
        _setNavTo(2e18);
        vm.startPrank(bank);
        tusd.mint(bank, 1);
        tusd.approve(address(desk), 1);

        vm.expectRevert(SubscriptionDesk.AmountTooSmall.selector);
        desk.subscribe(1);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------
    // redeem
    // ------------------------------------------------------------------

    function test_redeem_atOneDollar_paysCashAndBurnsShares() public {
        _subscribe(bank, ONE_MILLION_TUSD);

        vm.expectEmit(address(desk));
        emit SubscriptionDesk.Redeemed(bank, 400_000e18, 400_000e6, ONE_DOLLAR_NAV);
        vm.prank(bank);
        uint256 cash = desk.redeem(400_000e18);

        assertEq(cash, 400_000e6);
        assertEq(token.balanceOf(bank), 600_000e18);
        assertEq(token.totalSupply(), 600_000e18);
        assertEq(tusd.balanceOf(bank), 400_000e6);
        assertEq(tusd.balanceOf(address(desk)), 600_000e6);
    }

    /// @dev 500,000 shares at NAV 1.000400 = 500_000e18 * 1_000_400 / 1e18 = 500,200.000000 tUSD.
    ///      This is step 7 of the walkthrough.
    function test_redeem_atNav1_0004_decimalsWithRealNumbers() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        _postNav(NAV_1_0004);
        // Simulated interest: 1,000,000 shares * 0.0004 = 400 tUSD.
        tusd.mint(address(desk), 400e6);

        vm.prank(bank);
        uint256 cash = desk.redeem(500_000e18);

        assertEq(cash, 500_200e6);
        assertEq(tusd.balanceOf(bank), 500_200e6);
        assertEq(tusd.balanceOf(address(desk)), 500_200e6);
        assertEq(token.balanceOf(bank), 500_000e18);
    }

    /// @dev Subscribing 1,000,000.00 tUSD at 1.000400 and redeeming straight away pays back
    ///      999,999.999999 tUSD. The fund keeps the rounding, one millionth of a dollar.
    function test_redeem_roundTripAtNav1_0004LosesOneCashUnitToRounding() public {
        _postNav(NAV_1_0004);
        uint256 shares = _subscribe(bank, ONE_MILLION_TUSD);

        vm.prank(bank);
        uint256 cash = desk.redeem(shares);

        assertEq(cash, 999_999_999999);
        assertEq(tusd.balanceOf(address(desk)), 1);
        assertEq(token.totalSupply(), 0);
    }

    function test_redeem_revertsOnZero() public {
        vm.expectRevert(SubscriptionDesk.ZeroAmount.selector);
        vm.prank(bank);
        desk.redeem(0);
    }

    /// @dev At NAV 1.000400, 999_600_159_936 share units are worth just under one cash unit, so
    ///      redeeming them would burn shares for nothing. One more share unit pays 0.000001 tUSD.
    function test_redeem_revertsWhenSharesAreTooSmallToPayAnyCash() public {
        _postNav(NAV_1_0004);
        _subscribe(bank, ONE_MILLION_TUSD);

        vm.expectRevert(SubscriptionDesk.AmountTooSmall.selector);
        vm.prank(bank);
        desk.redeem(999_600_159_936);

        vm.prank(bank);
        uint256 cash = desk.redeem(999_600_159_937);
        assertEq(cash, 1);
    }

    function test_redeem_revertsWithInsufficientLiquidity() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        // NAV rises but no interest arrives, so the desk is 400 tUSD short of paying everyone.
        _postNav(NAV_1_0004);

        vm.expectRevert(
            abi.encodeWithSelector(SubscriptionDesk.InsufficientLiquidity.selector, 1_000_400e6, ONE_MILLION_TUSD)
        );
        vm.prank(bank);
        desk.redeem(1_000_000e18);

        // A redemption the desk can cover still goes through.
        vm.prank(bank);
        desk.redeem(500_000e18);
        assertEq(tusd.balanceOf(bank), 500_200e6);
    }

    function test_redeem_revertsWhenInvestorHasTooFewShares() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        _subscribe(assetManager, ONE_MILLION_TUSD);

        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bank, 1_000_000e18, 1_000_001e18)
        );
        vm.prank(bank);
        desk.redeem(1_000_001e18);
    }

    function test_redeem_revertsForFrozenInvestor() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        _freeze(bank);

        _expectNotCompliant(ReasonCodes.SENDER_FROZEN);
        vm.prank(bank);
        desk.redeem(1_000_000e18);

        assertEq(token.balanceOf(bank), 1_000_000e18);
        assertEq(tusd.balanceOf(address(desk)), ONE_MILLION_TUSD);
    }

    function test_redeem_expiredInvestorCanStillExit() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        vm.warp(registry.getInvestor(bank).expiresAt + 30 days);

        vm.prank(bank);
        uint256 cash = desk.redeem(1_000_000e18);

        assertEq(cash, ONE_MILLION_TUSD);
        assertEq(token.balanceOf(bank), 0);
    }

    function test_redeem_revokedInvestorCanStillExit() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        _revoke(bank);

        vm.prank(bank);
        uint256 cash = desk.redeem(1_000_000e18);

        assertEq(cash, ONE_MILLION_TUSD);
    }

    function test_redeem_revertsWhenTokenIsPaused() public {
        _subscribe(bank, ONE_MILLION_TUSD);
        vm.prank(issuer);
        token.pause();

        vm.expectRevert(Pausable.EnforcedPause.selector);
        vm.prank(bank);
        desk.redeem(1_000_000e18);
    }

    // ------------------------------------------------------------------
    // Previews
    // ------------------------------------------------------------------

    function test_previews_matchWhatSubscribeAndRedeemDo() public {
        _postNav(NAV_1_0004);

        uint256 expectedShares = desk.previewSubscribe(ONE_MILLION_TUSD);
        uint256 shares = _subscribe(bank, ONE_MILLION_TUSD);
        assertEq(shares, expectedShares);

        uint256 expectedCash = desk.previewRedeem(shares);
        vm.prank(bank);
        uint256 cash = desk.redeem(shares);
        assertEq(cash, expectedCash);
    }

    // ------------------------------------------------------------------
    // Reentrancy
    // ------------------------------------------------------------------

    /// @dev Swaps in a cash token that calls back into the desk mid-transfer, as a token with
    ///      transfer hooks could. The guard stops the nested call.
    function _deskWithReentrantCash() internal returns (SubscriptionDesk hookedDesk, ReentrantCash cash) {
        cash = new ReentrantCash();
        hookedDesk = new SubscriptionDesk(issuer, token, cash);
        vm.prank(issuer);
        token.grantRole(minterRole, address(hookedDesk));

        cash.mint(bank, ONE_MILLION_TUSD);
        vm.startPrank(bank);
        cash.approve(address(hookedDesk), ONE_MILLION_TUSD);
        hookedDesk.subscribe(ONE_MILLION_TUSD);
        vm.stopPrank();
    }

    function test_redeem_cannotBeReenteredDuringTheCashPayment() public {
        (SubscriptionDesk hookedDesk, ReentrantCash cash) = _deskWithReentrantCash();
        cash.arm(address(hookedDesk), abi.encodeCall(SubscriptionDesk.redeem, (1e18)));

        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vm.prank(bank);
        hookedDesk.redeem(500_000e18);

        // Nothing moved.
        assertEq(token.balanceOf(bank), 1_000_000e18);
        assertEq(cash.balanceOf(address(hookedDesk)), ONE_MILLION_TUSD);
    }

    function test_subscribe_cannotBeReenteredDuringTheCashPull() public {
        (SubscriptionDesk hookedDesk, ReentrantCash cash) = _deskWithReentrantCash();
        cash.mint(bank, 1_000e6);
        vm.prank(bank);
        cash.approve(address(hookedDesk), 1_000e6);
        cash.arm(address(hookedDesk), abi.encodeCall(SubscriptionDesk.redeem, (1e18)));

        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vm.prank(bank);
        hookedDesk.subscribe(1_000e6);
    }

    // ------------------------------------------------------------------
    // Fuzz: subscribe and redeem math across NAV values and amounts
    // ------------------------------------------------------------------

    // NAV from $0.01 to $1,000 a share. Cash from one unit to the faucet limit.
    uint256 internal constant MIN_FUZZ_NAV = 10_000;
    uint256 internal constant MAX_FUZZ_NAV = 1_000_000_000;
    uint256 internal constant MAX_FUZZ_CASH = 10_000_000e6;

    function testFuzz_subscribe_math(uint256 cash, uint256 fuzzNav) public {
        cash = bound(cash, 1, MAX_FUZZ_CASH);
        fuzzNav = bound(fuzzNav, MIN_FUZZ_NAV, MAX_FUZZ_NAV);
        _setNavTo(fuzzNav);

        uint256 shares = _subscribe(bank, cash);

        // Exact formula, rounded down.
        assertEq(shares, cash * 1e18 / fuzzNav);
        // Never more shares than the cash paid for, and never short by a whole share unit.
        assertLe(shares * fuzzNav, cash * 1e18);
        assertGt((shares + 1) * fuzzNav, cash * 1e18);
        // Both legs settled.
        assertEq(token.balanceOf(bank), shares);
        assertEq(token.totalSupply(), shares);
        assertEq(tusd.balanceOf(bank), 0);
        assertEq(tusd.balanceOf(address(desk)), cash);
    }

    function testFuzz_redeem_math(uint256 cash, uint256 fuzzNav, uint256 redeemShares) public {
        cash = bound(cash, 1e6, MAX_FUZZ_CASH);
        fuzzNav = bound(fuzzNav, MIN_FUZZ_NAV, MAX_FUZZ_NAV);
        _setNavTo(fuzzNav);
        uint256 shares = _subscribe(bank, cash);
        // At least enough shares to be worth one cash unit, at most everything held.
        uint256 minShares = (1e18 + fuzzNav - 1) / fuzzNav;
        redeemShares = bound(redeemShares, minShares, shares);

        vm.prank(bank);
        uint256 paid = desk.redeem(redeemShares);

        // Exact formula, rounded down.
        assertEq(paid, redeemShares * fuzzNav / 1e18);
        // Both legs settled.
        assertEq(token.balanceOf(bank), shares - redeemShares);
        assertEq(tusd.balanceOf(bank), paid);
        assertEq(tusd.balanceOf(address(desk)), cash - paid);
        // The desk can still pay for every share that remains.
        assertGe(tusd.balanceOf(address(desk)), token.totalSupply() * fuzzNav / 1e18);
    }

    /// @dev Subscribing and redeeming at the same NAV never pays out more than was paid in, and
    ///      the investor loses at most one cash unit (0.000001 tUSD) to rounding.
    function testFuzz_roundTrip_neverProfitsAndLosesAtMostOneUnit(uint256 cash, uint256 fuzzNav) public {
        cash = bound(cash, 1e6, MAX_FUZZ_CASH);
        fuzzNav = bound(fuzzNav, MIN_FUZZ_NAV, MAX_FUZZ_NAV);
        _setNavTo(fuzzNav);

        uint256 shares = _subscribe(bank, cash);
        vm.prank(bank);
        uint256 paid = desk.redeem(shares);

        assertLe(paid, cash);
        assertLe(cash - paid, 1);
    }

    /// @dev Splitting a redemption into two parts never pays more than redeeming in one go.
    function testFuzz_redeem_splittingNeverPaysMore(uint256 cash, uint256 fuzzNav, uint256 split) public {
        cash = bound(cash, 1e6, MAX_FUZZ_CASH);
        fuzzNav = bound(fuzzNav, MIN_FUZZ_NAV, MAX_FUZZ_NAV);
        _setNavTo(fuzzNav);
        uint256 shares = _subscribe(bank, cash);
        uint256 minShares = (1e18 + fuzzNav - 1) / fuzzNav;
        vm.assume(shares >= 2 * minShares);
        split = bound(split, minShares, shares - minShares);

        uint256 inOneGo = desk.previewRedeem(shares);
        vm.startPrank(bank);
        uint256 inTwoParts = desk.redeem(split) + desk.redeem(shares - split);
        vm.stopPrank();

        assertLe(inTwoParts, inOneGo);
    }

    function testFuzz_setNav_enforcesTheLimit(uint256 newNav, uint256 limitBps) public {
        limitBps = bound(limitBps, 1, 10_000);
        newNav = bound(newNav, 1, 3_000_000);
        vm.prank(fundAdmin);
        desk.setMaxNavChangeBps(limitBps);

        uint256 change = newNav > ONE_DOLLAR_NAV ? newNav - ONE_DOLLAR_NAV : ONE_DOLLAR_NAV - newNav;
        bool withinLimit = change * 10_000 <= ONE_DOLLAR_NAV * limitBps;

        if (!withinLimit) {
            vm.expectRevert(
                abi.encodeWithSelector(SubscriptionDesk.NavChangeTooLarge.selector, ONE_DOLLAR_NAV, newNav, limitBps)
            );
        }
        vm.prank(fundAdmin);
        desk.setNav(newNav);

        assertEq(desk.nav(), withinLimit ? newNav : ONE_DOLLAR_NAV);
    }
}
