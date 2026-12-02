// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BaseTest} from "../BaseTest.sol";
import {Handler} from "./Handler.sol";

/// @notice Properties that must hold after any sequence of approvals, freezes, subscriptions,
///         redemptions, transfers, forced transfers, NAV changes and the passing of time.
contract FundInvariantTest is BaseTest {
    Handler internal handler;
    address[] internal participants;

    function setUp() public override {
        super.setUp();
        handler = new Handler(registry, compliance, token, tusd, desk, issuer, complianceOfficer, agent, fundAdmin);
        participants = handler.participants();

        // The fuzzer calls only the handler, which acts as each role in turn.
        targetContract(address(handler));
    }

    /// @notice No wallet that was never approved ever holds shares.
    function invariant_neverApprovedWalletsHoldNoShares() public view {
        for (uint256 i = 0; i < participants.length; i++) {
            if (!handler.everApproved(participants[i])) {
                assertEq(token.balanceOf(participants[i]), 0, "never-approved wallet holds shares");
            }
        }
        // The contracts and role holders are not investors either.
        assertEq(token.balanceOf(address(desk)), 0, "desk holds shares");
        assertEq(token.balanceOf(address(token)), 0, "token holds shares");
        assertEq(token.balanceOf(issuer), 0, "issuer holds shares");
        assertEq(token.balanceOf(complianceOfficer), 0, "compliance officer holds shares");
        assertEq(token.balanceOf(agent), 0, "agent holds shares");
        assertEq(token.balanceOf(fundAdmin), 0, "fund admin holds shares");
        assertEq(handler.sharesSentOutside(), 0, "shares left the participant set");
    }

    /// @notice The token's totalSupply equals the sum of the balances tracked by the handler,
    ///         and every wallet's balance matches the handler's books.
    function invariant_totalSupplyEqualsTrackedBalances() public view {
        for (uint256 i = 0; i < participants.length; i++) {
            assertEq(
                token.balanceOf(participants[i]), handler.trackedBalance(participants[i]), "balance differs from books"
            );
        }
        assertEq(token.totalSupply(), handler.trackedTotal(), "totalSupply differs from books");
    }

    /// @notice Subscribing and then redeeming at the same NAV never returns more tUSD than was paid in.
    function invariant_roundTripNeverProfits() public view {
        assertEq(handler.roundTripProfit(), 0, "a round trip paid out more than was paid in");
    }

    /// @notice A frozen wallet's balance never decreases except through forcedTransfer.
    function invariant_frozenBalanceOnlyFallsByForcedTransfer() public view {
        for (uint256 i = 0; i < participants.length; i++) {
            if (handler.trackedFrozen(participants[i])) {
                assertGe(
                    token.balanceOf(participants[i]),
                    handler.frozenFloor(participants[i]),
                    "frozen wallet's balance fell without a forced transfer"
                );
            }
        }
    }

    /// @notice As long as interest is paid in whenever the NAV rises, the desk always holds enough
    ///         tUSD to redeem every share at the current NAV. Rounding in the fund's favour is
    ///         what keeps this true to the last unit.
    function invariant_deskCanRedeemEveryShare() public view {
        uint256 owed = token.totalSupply() * desk.nav() / 1e18;
        assertGe(tusd.balanceOf(address(desk)), owed, "desk cannot cover all shares at NAV");
    }
}
