// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {IAccessControlEnumerable} from "@openzeppelin/contracts/access/extensions/IAccessControlEnumerable.sol";
import {DemoScript} from "./DemoScript.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {SubscriptionDesk} from "../src/SubscriptionDesk.sol";

/// @notice Read-only check of a live deployment. Confirms that the addresses recorded in
///         deployments/<chainid>.json hold the contracts built from this source, wired together,
///         and that each role is held by the right wallet and by no other.
/// @dev It sends no transactions and needs no private keys, only an RPC endpoint:
///      forge script script/Check.s.sol --rpc-url $SEPOLIA_RPC_URL
///      Run it after every deploy, and any time later to confirm that the code, the wiring and
///      the role holders are still what the deployment file says. It does not look at investor
///      records or balances: those change in normal use and are shown by the dashboard.
contract Check is DemoScript {
    error ChainIdMismatch(uint256 recorded, uint256 actual);
    error ChecksFailed(uint256 failures);

    bytes32 private constant ADMIN_ROLE = 0x00;

    uint256 private _failures;

    function run() external onlyTestnet {
        // The file must have been written for the chain this RPC endpoint is serving.
        uint256 recorded = vm.parseJsonUint(vm.readFile(_deploymentPath()), ".chainId");
        if (recorded != block.chainid) revert ChainIdMismatch(recorded, block.chainid);

        check(_readDeployment(), _readWallets());
    }

    /// @notice Runs every check, logs each result and reverts at the end if any failed.
    function check(Deployment memory d, Wallets memory w) public onlyTestnet {
        _failures = 0;
        console2.log("Checking the deployment on chain", block.chainid);

        // 1. There is a contract at every recorded address. Nothing else can be read otherwise.
        _expect(address(d.registry).code.length > 0, "IdentityRegistry: contract exists at the recorded address");
        _expect(address(d.compliance).code.length > 0, "ComplianceRules: contract exists at the recorded address");
        _expect(address(d.token).code.length > 0, "FundShareToken: contract exists at the recorded address");
        _expect(address(d.tusd).code.length > 0, "TestUSD: contract exists at the recorded address");
        _expect(address(d.desk).code.length > 0, "SubscriptionDesk: contract exists at the recorded address");
        if (_failures > 0) revert ChecksFailed(_failures);

        // 2. The contracts point at each other.
        _expect(address(d.compliance.registry()) == address(d.registry), "ComplianceRules reads this IdentityRegistry");
        _expect(address(d.token.compliance()) == address(d.compliance), "FundShareToken asks this ComplianceRules");
        _expect(address(d.desk.shareToken()) == address(d.token), "SubscriptionDesk issues this FundShareToken");
        _expect(address(d.desk.cashToken()) == address(d.tusd), "SubscriptionDesk settles in this TestUSD");

        // 3. Each role is held by its wallet and by no other. A second minter or a second
        //    administrator would pass a check that only asked about the expected wallet.
        _expectOnlyHolder(
            address(d.registry), ADMIN_ROLE, w.issuer, "IdentityRegistry: the issuer is the only administrator"
        );
        _expectOnlyHolder(
            address(d.compliance), ADMIN_ROLE, w.issuer, "ComplianceRules: the issuer is the only administrator"
        );
        _expectOnlyHolder(
            address(d.token), ADMIN_ROLE, w.issuer, "FundShareToken: the issuer is the only administrator"
        );
        _expectOnlyHolder(
            address(d.desk), ADMIN_ROLE, w.issuer, "SubscriptionDesk: the issuer is the only administrator"
        );
        _expectOnlyHolder(
            address(d.registry),
            d.registry.COMPLIANCE_ROLE(),
            w.complianceOfficer,
            "COMPLIANCE_ROLE: held by the compliance officer and no one else"
        );
        _expectOnlyHolder(
            address(d.token),
            d.token.AGENT_ROLE(),
            w.transferAgent,
            "AGENT_ROLE: held by the transfer agent and no one else"
        );
        _expectOnlyHolder(
            address(d.token),
            d.token.MINTER_ROLE(),
            address(d.desk),
            "MINTER_ROLE: held by the SubscriptionDesk and no one else"
        );
        _expectOnlyHolder(
            address(d.desk),
            d.desk.FUND_ADMIN_ROLE(),
            w.fundAdmin,
            "FUND_ADMIN_ROLE: held by the fund administrator and no one else"
        );

        // 4. Separation of duties: the issuer grants roles but holds none of the operating ones.
        //    Check 3 already covers this when every wallet is different. These catch the case
        //    where one key was used for two wallets.
        _expect(!d.registry.hasRole(d.registry.COMPLIANCE_ROLE(), w.issuer), "Issuer does not hold COMPLIANCE_ROLE");
        _expect(!d.token.hasRole(d.token.AGENT_ROLE(), w.issuer), "Issuer does not hold AGENT_ROLE");
        _expect(!d.token.hasRole(d.token.MINTER_ROLE(), w.issuer), "Issuer does not hold MINTER_ROLE");
        _expect(!d.desk.hasRole(d.desk.FUND_ADMIN_ROLE(), w.issuer), "Issuer does not hold FUND_ADMIN_ROLE");

        // 5. The code on chain is the code this source builds. Each contract is built again here,
        //    in memory only, with the same constructor arguments, and its bytecode compared with
        //    what the chain holds. The bytecode ends with a hash of the source and compiler
        //    settings, so any difference at all in either shows up.
        _expect(
            _sameCode(address(d.registry), address(new IdentityRegistry(w.issuer))),
            "IdentityRegistry: bytecode on chain matches this build"
        );
        _expect(
            _sameCode(address(d.compliance), address(new ComplianceRules(w.issuer, d.registry))),
            "ComplianceRules: bytecode on chain matches this build"
        );
        _expect(
            _sameCode(address(d.token), address(new FundShareToken(w.issuer, d.compliance))),
            "FundShareToken: bytecode on chain matches this build"
        );
        _expect(_sameCode(address(d.tusd), address(new TestUSD())), "TestUSD: bytecode on chain matches this build");
        _expect(
            _sameCode(address(d.desk), address(new SubscriptionDesk(w.issuer, d.token, d.tusd))),
            "SubscriptionDesk: bytecode on chain matches this build"
        );

        if (_failures > 0) revert ChecksFailed(_failures);
        console2.log("All checks passed.");

        // Current state, for information only.
        console2.log("State now:");
        console2.log("  NAV (6 decimals):            ", d.desk.nav());
        console2.log("  NAV change limit (bps):      ", d.desk.maxNavChangeBps());
        console2.log("  shares outstanding (whole):  ", d.token.totalSupply() / 1e18);
        console2.log("  desk cash (whole tUSD):      ", d.tusd.balanceOf(address(d.desk)) / 1e6);
        console2.log("  wallets in the registry:     ", d.registry.walletCount());
        console2.log("  token paused:                ", d.token.paused());
    }

    function _expect(bool ok, string memory what) private {
        if (ok) {
            console2.log("  ok   ", what);
        } else {
            console2.log("  FAIL ", what);
            _failures++;
        }
    }

    /// @dev Passes when the role has exactly one holder and it is the expected one. On a failure
    ///      it lists who does hold the role, which is the first thing the operator needs to know.
    function _expectOnlyHolder(address target, bytes32 role, address holder, string memory what) private {
        IAccessControlEnumerable roles = IAccessControlEnumerable(target);
        uint256 count = roles.getRoleMemberCount(role);
        bool ok = count == 1 && roles.getRoleMember(role, 0) == holder;
        _expect(ok, what);
        if (!ok) {
            console2.log("        expected only:", holder);
            if (count == 0) console2.log("        held by: no one");
            for (uint256 i = 0; i < count; i++) {
                console2.log("        held by:      ", roles.getRoleMember(role, i));
            }
        }
    }

    function _sameCode(address onChain, address builtHere) private view returns (bool) {
        return keccak256(onChain.code) == keccak256(builtHere.code);
    }
}
