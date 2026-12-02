// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IdentityRegistry} from "../../src/IdentityRegistry.sol";
import {ComplianceRules} from "../../src/ComplianceRules.sol";
import {FundShareToken} from "../../src/FundShareToken.sol";
import {TestUSD} from "../../src/TestUSD.sol";
import {SubscriptionDesk} from "../../src/SubscriptionDesk.sol";

/// @notice Drives the fund with random actions for the invariant tests and keeps its own books
///         ("ghost" variables) for the invariants to compare against the contracts.
/// @dev The fuzzer calls the external functions below in random order with random arguments.
///      Every call that the contracts are allowed to reject is wrapped in try/catch, and the books
///      are only updated when the call succeeds.
///
///      The restricting actions (revoke, freeze, block a jurisdiction) take a dice argument and
///      only act on some of their calls. Left at equal odds with approvals they shut the fund
///      down within a few calls, and the invariants would then be checked against a fund with no
///      shares in it. Weighted this way, most of a run has shares in circulation while every
///      restricted state still occurs.
contract Handler is Test {
    IdentityRegistry internal immutable registry;
    ComplianceRules internal immutable compliance;
    FundShareToken internal immutable token;
    TestUSD internal immutable tusd;
    SubscriptionDesk internal immutable desk;

    address internal immutable issuer;
    address internal immutable complianceOfficer;
    address internal immutable agent;
    address internal immutable fundAdmin;

    /// @dev Every wallet that takes part. The first APPROVABLE of them can be approved by the
    ///      handler. The rest are never approved, so they must never hold shares.
    address[] internal _participants;
    uint256 internal constant APPROVABLE = 5;
    uint256 internal constant NEVER_APPROVED = 2;

    bytes2[] internal _jurisdictions;

    // ------------------------------------------------------------------
    // The handler's own books
    // ------------------------------------------------------------------

    /// @notice Share balance each wallet should have, from the successful calls the handler made.
    mapping(address => uint256) public trackedBalance;
    /// @notice True once the handler has approved the wallet at least once.
    mapping(address => bool) public everApproved;
    /// @notice True while the handler has the wallet frozen.
    mapping(address => bool) public trackedFrozen;
    /// @notice The balance a frozen wallet had when frozen, less anything force-transferred out since.
    mapping(address => uint256) public frozenFloor;
    /// @notice Shares that a call sent to a wallet outside the participant list. Must stay zero.
    uint256 public sharesSentOutside;
    /// @notice The most any subscribe-then-redeem round trip paid out above what was paid in. Must stay zero.
    uint256 public roundTripProfit;

    /// @notice How many times each action succeeded, to confirm the run exercised the contracts.
    mapping(bytes32 => uint256) public successes;

    constructor(
        IdentityRegistry registry_,
        ComplianceRules compliance_,
        FundShareToken token_,
        TestUSD tusd_,
        SubscriptionDesk desk_,
        address issuer_,
        address complianceOfficer_,
        address agent_,
        address fundAdmin_
    ) {
        registry = registry_;
        compliance = compliance_;
        token = token_;
        tusd = tusd_;
        desk = desk_;
        issuer = issuer_;
        complianceOfficer = complianceOfficer_;
        agent = agent_;
        fundAdmin = fundAdmin_;

        for (uint256 i = 0; i < APPROVABLE + NEVER_APPROVED; i++) {
            _participants.push(makeAddr(string.concat("participant", vm.toString(i))));
        }
        _jurisdictions.push("US");
        _jurisdictions.push("GB");
        _jurisdictions.push("SG");
        _jurisdictions.push("XX");
    }

    // ------------------------------------------------------------------
    // Compliance officer
    // ------------------------------------------------------------------

    function approveInvestor(uint256 walletSeed, uint256 jurisdictionSeed, uint256 validFor) external {
        address wallet = _participants[walletSeed % APPROVABLE];
        bytes2 jurisdiction = _jurisdictions[jurisdictionSeed % _jurisdictions.length];
        validFor = bound(validFor, 2 days, 180 days);

        vm.prank(complianceOfficer);
        registry.approveInvestor(wallet, jurisdiction, uint64(block.timestamp + validFor));

        everApproved[wallet] = true;
        successes["approveInvestor"]++;
    }

    function revokeInvestor(uint256 walletSeed, uint256 dice) external {
        if (dice % 3 != 0) return;
        address wallet = _participant(walletSeed);

        vm.prank(complianceOfficer);
        try registry.revokeInvestor(wallet) {
            successes["revokeInvestor"]++;
        } catch {}
    }

    function freeze(uint256 walletSeed, uint256 dice) external {
        if (dice % 4 != 0) return;
        address wallet = _participant(walletSeed);

        vm.prank(complianceOfficer);
        try registry.freeze(wallet) {
            trackedFrozen[wallet] = true;
            frozenFloor[wallet] = token.balanceOf(wallet);
            successes["freeze"]++;
        } catch {}
    }

    function unfreeze(uint256 walletSeed) external {
        address wallet = _participant(walletSeed);

        vm.prank(complianceOfficer);
        try registry.unfreeze(wallet) {
            trackedFrozen[wallet] = false;
            frozenFloor[wallet] = 0;
            successes["unfreeze"]++;
        } catch {}
    }

    // ------------------------------------------------------------------
    // Issuer
    // ------------------------------------------------------------------

    function blockJurisdiction(uint256 jurisdictionSeed, uint256 dice) external {
        if (dice % 5 != 0) return;
        bytes2 jurisdiction = _jurisdictions[jurisdictionSeed % _jurisdictions.length];

        vm.prank(issuer);
        try compliance.blockJurisdiction(jurisdiction) {
            successes["blockJurisdiction"]++;
        } catch {}
    }

    function unblockJurisdiction(uint256 jurisdictionSeed) external {
        bytes2 jurisdiction = _jurisdictions[jurisdictionSeed % _jurisdictions.length];

        vm.prank(issuer);
        try compliance.unblockJurisdiction(jurisdiction) {
            successes["unblockJurisdiction"]++;
        } catch {}
    }

    // ------------------------------------------------------------------
    // Investors
    // ------------------------------------------------------------------

    function subscribe(uint256 walletSeed, uint256 cash) external {
        address investor = _participant(walletSeed);
        cash = bound(cash, 1e6, tusd.MAX_MINT_PER_CALL());

        vm.startPrank(investor);
        tusd.mint(investor, cash);
        tusd.approve(address(desk), cash);
        try desk.subscribe(cash) returns (uint256 shares) {
            trackedBalance[investor] += shares;
            successes["subscribe"]++;
        } catch {}
        vm.stopPrank();
    }

    function redeem(uint256 walletSeed, uint256 shares) external {
        address investor = _participant(walletSeed);
        uint256 balance = token.balanceOf(investor);
        if (balance == 0) return;
        // From the smallest amount worth one cash unit, where the holding allows, up to everything.
        uint256 smallestPayable = Math.mulDiv(1e18, 1, desk.nav(), Math.Rounding.Ceil);
        shares = bound(shares, smallestPayable < balance ? smallestPayable : balance, balance);

        vm.prank(investor);
        try desk.redeem(shares) {
            trackedBalance[investor] -= shares;
            successes["redeem"]++;
        } catch {}
    }

    function redeemAll(uint256 walletSeed) external {
        address investor = _participant(walletSeed);
        uint256 balance = token.balanceOf(investor);
        if (balance == 0) return;

        vm.prank(investor);
        try desk.redeem(balance) {
            trackedBalance[investor] -= balance;
            successes["redeemAll"]++;
        } catch {}
    }

    /// @dev Subscribes and immediately redeems the same shares at the same NAV, and records
    ///      whether the investor came out ahead.
    function subscribeThenRedeem(uint256 walletSeed, uint256 cash) external {
        address investor = _participant(walletSeed);
        cash = bound(cash, 1, tusd.MAX_MINT_PER_CALL());

        vm.startPrank(investor);
        tusd.mint(investor, cash);
        tusd.approve(address(desk), cash);
        try desk.subscribe(cash) returns (uint256 shares) {
            trackedBalance[investor] += shares;
            try desk.redeem(shares) returns (uint256 cashBack) {
                trackedBalance[investor] -= shares;
                if (cashBack > cash && cashBack - cash > roundTripProfit) {
                    roundTripProfit = cashBack - cash;
                }
                successes["subscribeThenRedeem"]++;
            } catch {}
        } catch {}
        vm.stopPrank();
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = _participant(fromSeed);
        address to = _participant(toSeed);
        amount = _boundToBalance(amount, from);

        vm.prank(from);
        try token.transfer(to, amount) {
            trackedBalance[from] -= amount;
            trackedBalance[to] += amount;
            successes["transfer"]++;
            if (amount > 0) successes["transferOfShares"]++;
        } catch {}
    }

    /// @dev Tries to send shares to an arbitrary address. The rules should reject it unless the
    ///      address happens to be an approved participant.
    function transferToAnyAddress(uint256 fromSeed, address to, uint256 amount) external {
        address from = _participant(fromSeed);
        amount = _boundToBalance(amount, from);

        vm.prank(from);
        try token.transfer(to, amount) {
            trackedBalance[from] -= amount;
            if (_isParticipant(to)) {
                trackedBalance[to] += amount;
            } else {
                sharesSentOutside += amount;
            }
            successes["transferToAnyAddress"]++;
        } catch {}
    }

    // ------------------------------------------------------------------
    // Transfer agent
    // ------------------------------------------------------------------

    function forcedTransfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = _participant(fromSeed);
        address to = _participant(toSeed);
        amount = _boundToBalance(amount, from);

        vm.prank(agent);
        try token.forcedTransfer(from, to, amount) {
            trackedBalance[from] -= amount;
            trackedBalance[to] += amount;
            // The one way a frozen wallet's balance is allowed to fall.
            if (trackedFrozen[from]) {
                frozenFloor[from] -= amount;
                if (amount > 0) successes["forcedTransferFromFrozen"]++;
            }
            successes["forcedTransfer"]++;
        } catch {}
    }

    /// @dev The recovery case from the walkthrough: looks for a frozen wallet that holds shares
    ///      and has the agent move some or all of them out. A purely random forcedTransfer
    ///      rarely lands on one.
    function forcedTransferFromFrozenWallet(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = address(0);
        uint256 start = fromSeed % _participants.length;
        for (uint256 i = 0; i < _participants.length; i++) {
            address candidate = _participant(start + i);
            if (trackedFrozen[candidate] && token.balanceOf(candidate) > 0) {
                from = candidate;
                break;
            }
        }
        if (from == address(0)) return;
        address to = _participant(toSeed);
        amount = _boundToBalance(amount, from);

        vm.prank(agent);
        try token.forcedTransfer(from, to, amount) {
            trackedBalance[from] -= amount;
            trackedBalance[to] += amount;
            frozenFloor[from] -= amount;
            successes["forcedTransferFromFrozen"]++;
        } catch {}
    }

    // ------------------------------------------------------------------
    // Fund administrator
    // ------------------------------------------------------------------

    /// @dev Posts a NAV within the change limit. When the NAV rises, tops up the desk with the
    ///      matching tUSD first, standing in for the fund's interest as the walkthrough does.
    function setNav(uint256 navSeed) external {
        uint256 oldNav = desk.nav();
        uint256 maxChange = oldNav * desk.maxNavChangeBps() / 10_000;
        uint256 newNav = bound(navSeed, oldNav - maxChange, oldNav + maxChange);

        if (newNav > oldNav) {
            uint256 interest = Math.mulDiv(token.totalSupply(), newNav - oldNav, 1e18, Math.Rounding.Ceil);
            _faucet(address(desk), interest);
        }

        vm.prank(fundAdmin);
        desk.setNav(newNav);
        successes["setNav"]++;
    }

    // ------------------------------------------------------------------
    // Time
    // ------------------------------------------------------------------

    /// @dev Moves the clock forward so that approvals expire during a run.
    function warp(uint256 secondsForward) external {
        secondsForward = bound(secondsForward, 1 hours, 2 days);
        vm.warp(block.timestamp + secondsForward);
    }

    // ------------------------------------------------------------------
    // Views for the invariant test
    // ------------------------------------------------------------------

    function participants() external view returns (address[] memory) {
        return _participants;
    }

    function trackedTotal() external view returns (uint256 total) {
        for (uint256 i = 0; i < _participants.length; i++) {
            total += trackedBalance[_participants[i]];
        }
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    function _participant(uint256 seed) internal view returns (address) {
        return _participants[seed % _participants.length];
    }

    function _isParticipant(address wallet) internal view returns (bool) {
        for (uint256 i = 0; i < _participants.length; i++) {
            if (_participants[i] == wallet) return true;
        }
        return false;
    }

    /// @dev An amount the wallet can afford: at least one unit when it holds any shares, zero when
    ///      it holds none (a zero-amount movement is still checked by the rules).
    function _boundToBalance(uint256 amount, address wallet) internal view returns (uint256) {
        uint256 balance = token.balanceOf(wallet);
        return balance == 0 ? 0 : bound(amount, 1, balance);
    }

    /// @dev Mints tUSD in chunks that respect the faucet's per-call limit.
    function _faucet(address to, uint256 amount) internal {
        uint256 limit = tusd.MAX_MINT_PER_CALL();
        while (amount > 0) {
            uint256 chunk = amount > limit ? limit : amount;
            tusd.mint(to, chunk);
            amount -= chunk;
        }
    }
}
