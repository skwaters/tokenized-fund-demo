// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {DemoScript} from "../script/DemoScript.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Walkthrough} from "../script/Walkthrough.s.sol";
import {ReasonCodes} from "../src/ReasonCodes.sol";

/// @notice Runs the Deploy and Walkthrough scripts inside the test EVM (chain ID 31337) and checks
///         the wiring, the end state of the story and the testnet guard.
contract ScriptsTest is Test {
    Deploy internal deployScript;
    Walkthrough internal walkthrough;
    DemoScript.Wallets internal w;

    bytes32 internal constant ADMIN_ROLE = 0x00;

    function setUp() public {
        deployScript = new Deploy();
        walkthrough = new Walkthrough();
        w = deployScript.wallets();

        // Inside a forge test the Anvil accounts start empty. Give the deployer some ETH, as a
        // faucet would on Sepolia, so that step 0 of the walkthrough has something to hand out.
        vm.deal(w.issuer, 1 ether);
    }

    // ------------------------------------------------------------------
    // Deploy
    // ------------------------------------------------------------------

    function test_deploy_wiresTheContractsTogether() public {
        DemoScript.Deployment memory d = deployScript.deploy();

        assertEq(address(d.compliance.registry()), address(d.registry));
        assertEq(address(d.token.compliance()), address(d.compliance));
        assertEq(address(d.desk.shareToken()), address(d.token));
        assertEq(address(d.desk.cashToken()), address(d.tusd));
        assertEq(d.desk.nav(), 1_000_000);
        assertEq(d.token.totalSupply(), 0);
    }

    function test_deploy_grantsEachRoleToItsHolderAndNoOneElse() public {
        DemoScript.Deployment memory d = deployScript.deploy();

        // Issuer administers all four access-controlled contracts.
        assertTrue(d.registry.hasRole(ADMIN_ROLE, w.issuer));
        assertTrue(d.compliance.hasRole(ADMIN_ROLE, w.issuer));
        assertTrue(d.token.hasRole(ADMIN_ROLE, w.issuer));
        assertTrue(d.desk.hasRole(ADMIN_ROLE, w.issuer));

        // Operational roles.
        assertTrue(d.registry.hasRole(d.registry.COMPLIANCE_ROLE(), w.complianceOfficer));
        assertTrue(d.token.hasRole(d.token.AGENT_ROLE(), w.transferAgent));
        assertTrue(d.token.hasRole(d.token.MINTER_ROLE(), address(d.desk)));
        assertTrue(d.desk.hasRole(d.desk.FUND_ADMIN_ROLE(), w.fundAdmin));

        // The issuer holds no operational role itself.
        assertFalse(d.registry.hasRole(d.registry.COMPLIANCE_ROLE(), w.issuer));
        assertFalse(d.token.hasRole(d.token.AGENT_ROLE(), w.issuer));
        assertFalse(d.token.hasRole(d.token.MINTER_ROLE(), w.issuer));
        assertFalse(d.desk.hasRole(d.desk.FUND_ADMIN_ROLE(), w.issuer));
    }

    function test_deploy_usesEightDistinctWallets() public view {
        address[8] memory all = [
            w.issuer,
            w.complianceOfficer,
            w.transferAgent,
            w.fundAdmin,
            w.exampleBank,
            w.exampleAssetManager,
            w.exampleAssetManagerNewWallet,
            w.unapprovedWallet
        ];
        for (uint256 i = 0; i < all.length; i++) {
            assertTrue(all[i] != address(0));
            for (uint256 j = i + 1; j < all.length; j++) {
                assertTrue(all[i] != all[j]);
            }
        }
    }

    /// @dev On Sepolia the keys come from the environment. The keys set here are throwaway numbers.
    function test_deploy_onSepoliaReadsKeysFromTheEnvironment() public {
        vm.chainId(11_155_111);
        string[8] memory names = [
            "DEPLOYER_KEY",
            "COMPLIANCE_KEY",
            "AGENT_KEY",
            "FUND_ADMIN_KEY",
            "BANK_KEY",
            "ASSET_MANAGER_KEY",
            "ASSET_MANAGER_NEW_KEY",
            "UNAPPROVED_KEY"
        ];
        for (uint256 i = 0; i < names.length; i++) {
            vm.setEnv(names[i], vm.toString(bytes32(uint256(1001 + i))));
        }

        DemoScript.Wallets memory sepoliaWallets = deployScript.wallets();
        assertEq(sepoliaWallets.issuer, vm.addr(1001));
        assertEq(sepoliaWallets.unapprovedWallet, vm.addr(1008));

        DemoScript.Deployment memory d = deployScript.deploy();
        assertTrue(d.registry.hasRole(ADMIN_ROLE, vm.addr(1001)));
        assertTrue(d.registry.hasRole(d.registry.COMPLIANCE_ROLE(), vm.addr(1002)));
        assertTrue(d.token.hasRole(d.token.AGENT_ROLE(), vm.addr(1003)));
        assertTrue(d.desk.hasRole(d.desk.FUND_ADMIN_ROLE(), vm.addr(1004)));
    }

    // ------------------------------------------------------------------
    // Walkthrough
    // ------------------------------------------------------------------

    function test_walkthrough_endToEnd() public {
        DemoScript.Deployment memory d = deployScript.deploy();

        walkthrough.execute(d);

        // Step 0: every role and investor wallet was topped up for gas.
        assertEq(w.complianceOfficer.balance, 0.005 ether);
        assertEq(w.transferAgent.balance, 0.005 ether);
        assertEq(w.fundAdmin.balance, 0.005 ether);
        assertEq(w.exampleAssetManagerNewWallet.balance, 0.005 ether);
        assertEq(w.unapprovedWallet.balance, 0.005 ether);

        // Steps 2 and 6: who is approved and who is frozen.
        assertTrue(d.registry.isApproved(w.exampleBank));
        assertTrue(d.registry.isApproved(w.exampleAssetManager));
        assertTrue(d.registry.isFrozen(w.exampleAssetManager));
        assertTrue(d.registry.isApproved(w.exampleAssetManagerNewWallet));
        assertFalse(d.registry.isApproved(w.unapprovedWallet));
        assertEq(d.registry.walletCount(), 3);

        // Step 4: the unapproved wallet is still refused.
        (bool ok, uint8 code) = d.compliance.canTransfer(w.exampleBank, w.unapprovedWallet, 1e18);
        assertFalse(ok);
        assertEq(uint256(code), uint256(ReasonCodes.RECIPIENT_NOT_APPROVED));

        // Step 5: NAV.
        assertEq(d.desk.nav(), 1_000_400);

        // Shares: 1,000,000 issued, 250,000 moved to the asset manager and on to its new wallet,
        // 500,000 redeemed by the bank.
        assertEq(d.token.totalSupply(), 500_000e18);
        assertEq(d.token.balanceOf(w.exampleBank), 250_000e18);
        assertEq(d.token.balanceOf(w.exampleAssetManager), 0);
        assertEq(d.token.balanceOf(w.exampleAssetManagerNewWallet), 250_000e18);
        assertEq(d.token.balanceOf(w.unapprovedWallet), 0);

        // Cash: 1,000,000 in, 400 of simulated interest, 500,200 paid out at NAV 1.000400.
        assertEq(d.tusd.balanceOf(w.exampleBank), 500_200e6);
        assertEq(d.tusd.balanceOf(address(d.desk)), 500_200e6);
        // What is left covers the 500,000 shares outstanding exactly.
        assertEq(d.desk.previewRedeem(d.token.totalSupply()), d.tusd.balanceOf(address(d.desk)));
    }

    function test_walkthrough_skipsFundingForWalletsThatAlreadyHaveGas() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        vm.deal(w.complianceOfficer, 3 ether);
        uint256 issuerBefore = w.issuer.balance;

        walkthrough.execute(d);

        assertEq(w.complianceOfficer.balance, 3 ether);
        // Six wallets were topped up instead of seven.
        assertEq(issuerBefore - w.issuer.balance, 6 * 0.005 ether);
    }

    function test_walkthrough_revertsOnADeploymentThatHasAlreadyBeenUsed() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        walkthrough.execute(d);

        vm.expectRevert(Walkthrough.DeploymentNotFresh.selector);
        walkthrough.execute(d);
    }

    // ------------------------------------------------------------------
    // Testnet guard
    // ------------------------------------------------------------------

    function test_scripts_refuseToRunOnMainnet() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        vm.chainId(1);

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, 1));
        deployScript.run();

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, 1));
        deployScript.deploy();

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, 1));
        walkthrough.run();

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, 1));
        walkthrough.execute(d);
    }

    function testFuzz_scripts_refuseEveryChainExceptSepoliaAndAnvil(uint64 chainId) public {
        vm.assume(chainId != 11_155_111 && chainId != 31_337 && chainId != 0);
        vm.chainId(chainId);

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, uint256(chainId)));
        deployScript.deploy();
    }
}
