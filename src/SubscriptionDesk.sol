// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControlEnumerable} from "@openzeppelin/contracts/access/extensions/AccessControlEnumerable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {FundShareToken} from "./FundShareToken.sol";

/// @title Subscription desk
/// @notice Where investors buy and sell fund shares for Test USD at the fund's net asset value (NAV).
///         The desk holds the fund's cash and is the only minter and burner of shares.
/// @dev Units, because this is where the classic bug lives:
///        - cash (tUSD) has 6 decimals:   1 tUSD  = 1e6 units
///        - shares (STF) have 18 decimals: 1 share = 1e18 units
///        - nav has 6 decimals: tUSD units per one whole share, so $1.00 is 1_000_000
///      shares = cash * 1e18 / nav   and   cash = shares * nav / 1e18
///      Both divisions round down, which is always in the fund's favour: a subscriber never gets
///      a fraction of a share they did not pay for, and a redeemer is never paid a fraction of a
///      cent the fund does not owe. Rounding the other way would let the remaining holders be
///      drained a unit at a time.
///
///      Pricing is simplified, and this is the simplification a reviewer should know about.
///      An order is priced at the NAV already posted when it arrives. A real money-market fund
///      prices each order at the next NAV worked out after it arrives (forward pricing).
///      Pricing at a NAV that is already known lets an investor subscribe just before a post
///      and redeem just after it, and so collect a day's interest for a few seconds of holding.
///      That interest comes out of the cash that backs the other holders. Here the gain is
///      limited to approved investors and to maxNavChangeBps per post, but it is not prevented.
///      A production desk would hold subscriptions and redemptions as orders and settle them
///      at the next NAV.
///
///      ERC-3643 has no counterpart for this contract. It covers the token and its permissions,
///      not the primary market.
contract SubscriptionDesk is AccessControlEnumerable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Held by the fund administrator, who posts the NAV.
    bytes32 public constant FUND_ADMIN_ROLE = keccak256("FUND_ADMIN_ROLE");

    /// @notice One whole share, in share units.
    uint256 public constant SHARE_UNIT = 1e18;

    /// @notice The NAV at launch: $1.00.
    uint256 public constant INITIAL_NAV = 1_000_000;

    /// @notice The NAV change limit at launch: 100 basis points, which is 1%.
    uint256 public constant INITIAL_MAX_NAV_CHANGE_BPS = 100;

    uint256 private constant BPS_DENOMINATOR = 10_000;

    /// @notice The fund's share token.
    FundShareToken public immutable shareToken;

    /// @notice The cash token investors pay with and are paid in (Test USD).
    IERC20 public immutable cashToken;

    /// @notice Price of one whole share in cash units (6 decimals). 1_000_000 is $1.00.
    /// @dev Interest is simulated. A real fund's NAV rises because its Treasury bills earn
    ///      interest. Nothing earns interest here, so when the NAV is raised the walkthrough
    ///      script mints the matching amount of tUSD to this contract to stand in for the fund's
    ///      earnings. Without that top-up the desk could not pay every holder at the new NAV.
    ///      The top-up and setNav are two transactions and setNav does not check the cash held,
    ///      so a subscription that lands between them leaves the desk short by that
    ///      subscription's share of the interest. In the walkthrough every investor wallet
    ///      belongs to the script, so nothing can land between them.
    uint256 public nav;

    /// @notice When the NAV was last posted (Unix time).
    uint256 public navUpdatedAt;

    /// @notice The largest change one setNav call may make, in basis points of the current NAV.
    uint256 public maxNavChangeBps;

    event Subscribed(address indexed investor, uint256 cash, uint256 shares, uint256 nav);
    event Redeemed(address indexed investor, uint256 shares, uint256 cash, uint256 nav);
    event NavUpdated(uint256 oldNav, uint256 newNav);
    event MaxNavChangeUpdated(uint256 oldMaxNavChangeBps, uint256 newMaxNavChangeBps);

    error ZeroAddress();
    error ZeroAmount();
    error AmountTooSmall();
    error InvalidNav();
    error NavChangeTooLarge(uint256 currentNav, uint256 newNav, uint256 maxNavChangeBps);
    error InvalidMaxNavChange(uint256 maxNavChangeBps);
    error InsufficientLiquidity(uint256 required, uint256 available);

    /// @param issuer Receives DEFAULT_ADMIN_ROLE. In production this would be a multisig.
    /// @param shareToken_ The fund share token. The issuer must grant this desk MINTER_ROLE on it.
    /// @param cashToken_ The cash token. The math assumes the NAV is quoted in its units.
    constructor(address issuer, FundShareToken shareToken_, IERC20 cashToken_) {
        if (issuer == address(0) || address(shareToken_) == address(0) || address(cashToken_) == address(0)) {
            revert ZeroAddress();
        }
        shareToken = shareToken_;
        cashToken = cashToken_;
        nav = INITIAL_NAV;
        navUpdatedAt = block.timestamp;
        maxNavChangeBps = INITIAL_MAX_NAV_CHANGE_BPS;
        _grantRole(DEFAULT_ADMIN_ROLE, issuer);

        emit NavUpdated(0, INITIAL_NAV);
    }

    // ------------------------------------------------------------------
    // Fund administrator actions
    // ------------------------------------------------------------------

    /// @notice Posts a new NAV.
    /// @dev Rejects a change larger than maxNavChangeBps from the current NAV. A money-market
    ///      fund's NAV moves by a few hundredths of a percent a day, so a larger jump is almost
    ///      certainly a typing mistake, for example 10.0004 instead of 1.0004, and every
    ///      subscription and redemption after it would be priced wrongly. A genuine larger move
    ///      needs the limit raised first, which is a separate, visible transaction.
    function setNav(uint256 newNav) external onlyRole(FUND_ADMIN_ROLE) {
        if (newNav == 0) revert InvalidNav();

        uint256 oldNav = nav;
        uint256 change = newNav > oldNav ? newNav - oldNav : oldNav - newNav;
        uint256 maxChange = Math.mulDiv(oldNav, maxNavChangeBps, BPS_DENOMINATOR);
        if (change > maxChange) revert NavChangeTooLarge(oldNav, newNav, maxNavChangeBps);

        nav = newNav;
        navUpdatedAt = block.timestamp;

        emit NavUpdated(oldNav, newNav);
    }

    /// @notice Changes the NAV change limit.
    /// @dev The limit guards against a typing mistake by the fund administrator. It is not a
    ///      control over the fund administrator: the same role sets it, and it applies to each
    ///      post, not to a period, so several posts in a row can move the NAV further. In
    ///      production the limit would be set by a different party, for example the issuer's
    ///      multisig, and paired with a limit per day.
    /// @param newMaxNavChangeBps Basis points of the current NAV, from 1 (0.01%) to 10_000 (100%).
    function setMaxNavChangeBps(uint256 newMaxNavChangeBps) external onlyRole(FUND_ADMIN_ROLE) {
        if (newMaxNavChangeBps == 0 || newMaxNavChangeBps > BPS_DENOMINATOR) {
            revert InvalidMaxNavChange(newMaxNavChangeBps);
        }

        uint256 oldMaxNavChangeBps = maxNavChangeBps;
        maxNavChangeBps = newMaxNavChangeBps;

        emit MaxNavChangeUpdated(oldMaxNavChangeBps, newMaxNavChangeBps);
    }

    // ------------------------------------------------------------------
    // Investor actions
    // ------------------------------------------------------------------

    /// @notice Buys shares at the current NAV. The investor must first approve this contract to
    ///         spend cashAmount of the cash token.
    /// @dev Delivery versus payment: the cash leg and the share leg happen in this one
    ///      transaction. If the mint fails, for example because the investor is not approved, the
    ///      whole call reverts and the cash never leaves the investor's wallet.
    /// @param cashAmount Cash to pay, in cash units (6 decimals).
    /// @return shares Shares issued, in share units (18 decimals).
    function subscribe(uint256 cashAmount) external nonReentrant returns (uint256 shares) {
        // Checks
        if (cashAmount == 0) revert ZeroAmount();
        uint256 currentNav = nav;
        shares = _toShares(cashAmount, currentNav);
        if (shares == 0) revert AmountTooSmall();

        // Effects: the desk has no balances of its own to update, so the event is the only one.
        emit Subscribed(msg.sender, cashAmount, shares, currentNav);

        // Interactions
        cashToken.safeTransferFrom(msg.sender, address(this), cashAmount);
        shareToken.mint(msg.sender, shares);
    }

    /// @notice Sells shares back to the fund at the current NAV.
    /// @dev The shares are burned before the cash is paid, and the call is nonReentrant, so a cash
    ///      token with transfer hooks could not re-enter and redeem the same shares twice.
    /// @param shares Shares to redeem, in share units (18 decimals).
    /// @return cash Cash paid, in cash units (6 decimals).
    function redeem(uint256 shares) external nonReentrant returns (uint256 cash) {
        // Checks
        if (shares == 0) revert ZeroAmount();
        uint256 currentNav = nav;
        cash = _toCash(shares, currentNav);
        // Reverting here protects the investor from burning dust for a zero payment.
        if (cash == 0) revert AmountTooSmall();
        uint256 available = cashToken.balanceOf(address(this));
        if (cash > available) revert InsufficientLiquidity(cash, available);

        // Effects
        emit Redeemed(msg.sender, shares, cash, currentNav);

        // Interactions
        shareToken.burn(msg.sender, shares);
        cashToken.safeTransfer(msg.sender, cash);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice The shares that subscribe(cashAmount) would issue at the current NAV.
    function previewSubscribe(uint256 cashAmount) external view returns (uint256 shares) {
        return _toShares(cashAmount, nav);
    }

    /// @notice The cash that redeem(shares) would pay at the current NAV.
    function previewRedeem(uint256 shares) external view returns (uint256 cash) {
        return _toCash(shares, nav);
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    /// @dev cash (6 decimals) to shares (18 decimals), rounded down.
    ///      Example: 1,000,000.00 tUSD at NAV 1.000400 is
    ///      1_000_000_000_000 * 1e18 / 1_000_400 = 999,600.159936025589764094 shares.
    function _toShares(uint256 cashAmount, uint256 nav_) private pure returns (uint256) {
        return Math.mulDiv(cashAmount, SHARE_UNIT, nav_);
    }

    /// @dev shares (18 decimals) to cash (6 decimals), rounded down.
    ///      Example: 500,000 shares at NAV 1.000400 is
    ///      500_000e18 * 1_000_400 / 1e18 = 500,200.000000 tUSD.
    function _toCash(uint256 shares, uint256 nav_) private pure returns (uint256) {
        return Math.mulDiv(shares, nav_, SHARE_UNIT);
    }
}
