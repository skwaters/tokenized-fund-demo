// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {DemoScript} from "./DemoScript.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {SubscriptionDesk} from "../src/SubscriptionDesk.sol";

/// @notice Plays the demo story end to end against a fresh deployment, with each party signing
///         its own transactions.
/// @dev Run Deploy first. Then:
///      Local:   forge script script/Walkthrough.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
///      Sepolia: forge script script/Walkthrough.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --slow
///      --slow sends one transaction at a time, which matters because each step depends on the
///      one before and the steps are signed by different wallets.
contract Walkthrough is DemoScript {
    /// @notice ETH each role and investor wallet is topped up to in step 0, enough for its
    ///         handful of transactions. Override with WALLET_FUNDING_WEI.
    uint256 internal constant DEFAULT_WALLET_FUNDING = 0.005 ether;

    uint256 internal constant SUBSCRIPTION_CASH = 1_000_000e6; // 1,000,000.00 tUSD
    uint256 internal constant TRANSFER_SHARES = 250_000e18;
    uint256 internal constant REDEEM_SHARES = 500_000e18;
    uint256 internal constant NEW_NAV = 1_000_400; // $1.000400

    bytes2 internal constant BANK_JURISDICTION = "US";
    bytes2 internal constant ASSET_MANAGER_JURISDICTION = "GB";

    error DeploymentNotFresh();
    error UnexpectedLaunchNav(uint256 nav);
    error EthTransferFailed(address to);

    function run() external onlyTestnet {
        execute(_readDeployment());
    }

    /// @notice Runs the story against the given contracts. Tests call this directly.
    function execute(Deployment memory d) public onlyTestnet {
        Keys memory keys = _loadKeys();
        Wallets memory w = _walletsOf(keys);

        // The story assumes nothing has happened yet: no investors and no shares.
        if (d.registry.walletCount() != 0 || d.token.totalSupply() != 0) revert DeploymentNotFresh();

        _step0FundWallets(keys, w);
        _step1Launch(d);
        _step2ApproveInvestors(d, keys, w);
        _step3Subscribe(d, keys, w);
        _step4Transfer(d, keys, w);
        _step5PostNav(d, keys);
        _step6FreezeAndForceTransfer(d, keys, w);
        _step7Redeem(d, keys, w);
        _summary(d, w);
    }

    // ------------------------------------------------------------------
    // Steps
    // ------------------------------------------------------------------

    /// @dev Step 0. The deployer sends a little ETH to each role and investor wallet, so only
    ///      one wallet has to be funded from a faucet. Wallets that already hold enough are
    ///      skipped, which is always the case on Anvil.
    function _step0FundWallets(Keys memory keys, Wallets memory w) private {
        console2.log("Step 0: fund the role and investor wallets with gas money");
        uint256 target = vm.envOr("WALLET_FUNDING_WEI", DEFAULT_WALLET_FUNDING);

        address[7] memory recipients = [
            w.complianceOfficer,
            w.transferAgent,
            w.fundAdmin,
            w.exampleBank,
            w.exampleAssetManager,
            w.exampleAssetManagerNewWallet,
            w.unapprovedWallet
        ];

        vm.startBroadcast(keys.deployer);
        for (uint256 i = 0; i < recipients.length; i++) {
            uint256 balance = recipients[i].balance;
            if (balance >= target) continue;
            (bool sent,) = recipients[i].call{value: target - balance}("");
            if (!sent) revert EthTransferFailed(recipients[i]);
        }
        vm.stopBroadcast();
    }

    /// @dev Step 1. The fund launched at a NAV of $1.00 when the desk was deployed.
    function _step1Launch(Deployment memory d) private view {
        uint256 nav = d.desk.nav();
        if (nav != d.desk.INITIAL_NAV()) revert UnexpectedLaunchNav(nav);
        console2.log("Step 1: fund launched. NAV (6 decimals):", nav);
    }

    /// @dev Step 2. The compliance officer approves the two investors for one year. The third
    ///      wallet is left unapproved on purpose.
    function _step2ApproveInvestors(Deployment memory d, Keys memory keys, Wallets memory w) private {
        console2.log("Step 2: compliance officer approves Example Bank and Example Asset Manager");
        uint64 expiresAt = uint64(block.timestamp + 365 days);

        vm.startBroadcast(keys.compliance);
        d.registry.approveInvestor(w.exampleBank, BANK_JURISDICTION, expiresAt);
        d.registry.approveInvestor(w.exampleAssetManager, ASSET_MANAGER_JURISDICTION, expiresAt);
        vm.stopBroadcast();
    }

    /// @dev Step 3. Example Bank takes 1,000,000 tUSD from the faucet, approves the desk to
    ///      spend it and subscribes. At $1.00 that buys 1,000,000 shares.
    function _step3Subscribe(Deployment memory d, Keys memory keys, Wallets memory w) private {
        console2.log("Step 3: Example Bank subscribes with 1,000,000 tUSD");

        vm.startBroadcast(keys.bank);
        d.tusd.mint(w.exampleBank, SUBSCRIPTION_CASH);
        d.tusd.approve(address(d.desk), SUBSCRIPTION_CASH);
        uint256 shares = d.desk.subscribe(SUBSCRIPTION_CASH);
        vm.stopBroadcast();

        console2.log("  shares issued (whole):", shares / 1e18);
    }

    /// @dev Step 4. Example Bank transfers 250,000 shares to Example Asset Manager. Then the
    ///      script asks the rules whether a transfer to the unapproved wallet would be allowed
    ///      and logs the answer. That transaction is not sent: it would only revert.
    function _step4Transfer(Deployment memory d, Keys memory keys, Wallets memory w) private {
        console2.log("Step 4: Example Bank transfers 250,000 shares to Example Asset Manager");

        vm.startBroadcast(keys.bank);
        d.token.transfer(w.exampleAssetManager, TRANSFER_SHARES);
        vm.stopBroadcast();

        (bool ok, uint8 code) = d.compliance.canTransfer(w.exampleBank, w.unapprovedWallet, TRANSFER_SHARES);
        console2.log("  transfer to the unapproved wallet allowed?", ok);
        console2.log("  reason code (2 = recipient not approved):", code);
    }

    /// @dev Step 5. The fund administrator posts a small NAV increase, from $1.000000 to
    ///      $1.000400. Interest is simulated: nothing here earns any, so the script first mints
    ///      the matching tUSD to the desk to stand in for the fund's earnings. Rounded up, so the
    ///      desk can always cover every share at the new NAV.
    function _step5PostNav(Deployment memory d, Keys memory keys) private {
        console2.log("Step 5: fund administrator posts NAV 1.000400");
        uint256 oldNav = d.desk.nav();
        uint256 interest = Math.mulDiv(d.token.totalSupply(), NEW_NAV - oldNav, 1e18, Math.Rounding.Ceil);

        vm.startBroadcast(keys.fundAdmin);
        d.tusd.mint(address(d.desk), interest);
        d.desk.setNav(NEW_NAV);
        vm.stopBroadcast();

        console2.log("  simulated interest paid to the desk (whole tUSD):", interest / 1e6);
    }

    /// @dev Step 6. Example Asset Manager reports its wallet lost. The compliance officer
    ///      freezes it and approves the replacement wallet. The transfer agent then moves the
    ///      shares across. The replacement had to be approved first: a forced transfer still
    ///      checks the recipient.
    function _step6FreezeAndForceTransfer(Deployment memory d, Keys memory keys, Wallets memory w) private {
        console2.log("Step 6: freeze Example Asset Manager and force-transfer to its new wallet");
        uint64 expiresAt = uint64(block.timestamp + 365 days);

        vm.startBroadcast(keys.compliance);
        d.registry.freeze(w.exampleAssetManager);
        d.registry.approveInvestor(w.exampleAssetManagerNewWallet, ASSET_MANAGER_JURISDICTION, expiresAt);
        vm.stopBroadcast();

        uint256 shares = d.token.balanceOf(w.exampleAssetManager);
        vm.startBroadcast(keys.agent);
        d.token.forcedTransfer(w.exampleAssetManager, w.exampleAssetManagerNewWallet, shares);
        vm.stopBroadcast();

        console2.log("  shares moved (whole):", shares / 1e18);
    }

    /// @dev Step 7. Example Bank redeems 500,000 shares at the new NAV and receives 500,200 tUSD.
    function _step7Redeem(Deployment memory d, Keys memory keys, Wallets memory w) private {
        console2.log("Step 7: Example Bank redeems 500,000 shares");

        vm.startBroadcast(keys.bank);
        uint256 cash = d.desk.redeem(REDEEM_SHARES);
        vm.stopBroadcast();

        console2.log("  tUSD paid to", w.exampleBank);
        console2.log("  amount (whole tUSD):", cash / 1e6);
    }

    function _summary(Deployment memory d, Wallets memory w) private view {
        console2.log("Done. Final state:");
        console2.log("  NAV (6 decimals):                    ", d.desk.nav());
        console2.log("  shares outstanding (whole):          ", d.token.totalSupply() / 1e18);
        console2.log("  desk cash (whole tUSD):              ", d.tusd.balanceOf(address(d.desk)) / 1e6);
        console2.log("  Example Bank shares:                 ", d.token.balanceOf(w.exampleBank) / 1e18);
        console2.log("  Example Bank tUSD:                   ", d.tusd.balanceOf(w.exampleBank) / 1e6);
        console2.log("  Example Asset Manager shares (old):  ", d.token.balanceOf(w.exampleAssetManager) / 1e18);
        console2.log(
            "  Example Asset Manager shares (new):  ", d.token.balanceOf(w.exampleAssetManagerNewWallet) / 1e18
        );
    }

    // ------------------------------------------------------------------
    // Deployment file
    // ------------------------------------------------------------------

    function _readDeployment() private view returns (Deployment memory d) {
        string memory json = vm.readFile(_deploymentPath());
        d.registry = IdentityRegistry(vm.parseJsonAddress(json, ".identityRegistry"));
        d.compliance = ComplianceRules(vm.parseJsonAddress(json, ".complianceRules"));
        d.token = FundShareToken(vm.parseJsonAddress(json, ".fundShareToken"));
        d.tusd = TestUSD(vm.parseJsonAddress(json, ".testUSD"));
        d.desk = SubscriptionDesk(vm.parseJsonAddress(json, ".subscriptionDesk"));
    }
}
