// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {DemoScript} from "../script/DemoScript.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Walkthrough} from "../script/Walkthrough.s.sol";
import {Check} from "../script/Check.s.sol";
import {ReasonCodes} from "../src/ReasonCodes.sol";
import {TestUSD} from "../src/TestUSD.sol";

/// @dev Script variants that use a temporary file under deployments/ in place of the real
///      deployments/<chainid>.json, so a test can never read or replace a real deployment record.
contract DeployAtTempPath is Deploy {
    string private _name;

    constructor(string memory name_) {
        _name = name_;
    }

    function _deploymentPath() internal view override returns (string memory) {
        return string.concat(vm.projectRoot(), "/deployments/test-", _name, ".json");
    }

    function path() external view returns (string memory) {
        return _deploymentPath();
    }

    function writeDeployment(Deployment memory d, uint256 deploymentBlock) external {
        _writeDeployment(d, deploymentBlock);
    }
}

contract WalkthroughAtTempPath is Walkthrough {
    string private _name;

    constructor(string memory name_) {
        _name = name_;
    }

    function _deploymentPath() internal view override returns (string memory) {
        return string.concat(vm.projectRoot(), "/deployments/test-", _name, ".json");
    }
}

contract CheckAtTempPath is Check {
    string private _name;

    constructor(string memory name_) {
        _name = name_;
    }

    function _deploymentPath() internal view override returns (string memory) {
        return string.concat(vm.projectRoot(), "/deployments/test-", _name, ".json");
    }
}

/// @dev Stands in for an RPC endpoint. A forge test has none, so without this the scripts see
///      "not connected" and only the first half of the testnet guard runs.
abstract contract FakeEndpoint is DemoScript {
    bool private _connected;
    uint256 private _chainId;

    function connectEndpoint(uint256 chainId_) external {
        _connected = true;
        _chainId = chainId_;
    }

    function _endpointChainId() internal view virtual override returns (bool, uint256) {
        return (_connected, _chainId);
    }
}

contract DeployWithEndpoint is Deploy, FakeEndpoint {
    function _endpointChainId() internal view override(DemoScript, FakeEndpoint) returns (bool, uint256) {
        return FakeEndpoint._endpointChainId();
    }
}

contract WalkthroughWithEndpoint is Walkthrough, FakeEndpoint {
    function _endpointChainId() internal view override(DemoScript, FakeEndpoint) returns (bool, uint256) {
        return FakeEndpoint._endpointChainId();
    }
}

contract CheckWithEndpoint is Check, FakeEndpoint {
    function _endpointChainId() internal view override(DemoScript, FakeEndpoint) returns (bool, uint256) {
        return FakeEndpoint._endpointChainId();
    }
}

/// @notice Runs the Deploy, Walkthrough and Check scripts inside the test EVM (chain ID 31337) and
///         checks the wiring, the end state of the story, the deployment file and the guards.
contract ScriptsTest is Test {
    Deploy internal deployScript;
    Walkthrough internal walkthrough;
    Check internal checkScript;
    DemoScript.Wallets internal w;

    bytes32 internal constant ADMIN_ROLE = 0x00;

    function setUp() public {
        deployScript = new Deploy();
        walkthrough = new Walkthrough();
        checkScript = new Check();
        w = deployScript.wallets();

        // Inside a forge test the Anvil accounts start empty. Give the deployer some ETH, as a
        // faucet would on Sepolia, so that step 0 of the walkthrough has something to hand out.
        vm.deal(w.issuer, 1 ether);
    }

    /// @dev Switches to Sepolia's chain ID, where keys come from the environment, and sets
    ///      throwaway keys (the numbers 1001 to 1008).
    function _useSepoliaWithThrowawayKeys() internal {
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
    }

    /// @dev Every wallet in the demo has had its key handed to forge with vm.rememberKey.
    function _assertAllKeysRegistered(DemoScript.Wallets memory expected) internal view {
        address[] memory registered = vm.getWallets();
        address[8] memory all = [
            expected.issuer,
            expected.complianceOfficer,
            expected.transferAgent,
            expected.fundAdmin,
            expected.exampleBank,
            expected.exampleAssetManager,
            expected.exampleAssetManagerNewWallet,
            expected.unapprovedWallet
        ];
        assertEq(registered.length, all.length, "number of keys registered");
        for (uint256 i = 0; i < all.length; i++) {
            bool found;
            for (uint256 j = 0; j < registered.length; j++) {
                if (registered[j] == all[i]) found = true;
            }
            assertTrue(found, "a wallet's key was not registered");
        }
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

        // And no one else holds anything: every role has exactly one holder.
        assertEq(d.registry.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(d.compliance.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(d.token.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(d.desk.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(d.registry.getRoleMemberCount(d.registry.COMPLIANCE_ROLE()), 1);
        assertEq(d.token.getRoleMemberCount(d.token.AGENT_ROLE()), 1);
        assertEq(d.token.getRoleMemberCount(d.token.MINTER_ROLE()), 1);
        assertEq(d.desk.getRoleMemberCount(d.desk.FUND_ADMIN_ROLE()), 1);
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

    /// @dev On Sepolia the keys come from the environment.
    function test_deploy_onSepoliaReadsKeysFromTheEnvironment() public {
        _useSepoliaWithThrowawayKeys();

        DemoScript.Wallets memory sepoliaWallets = deployScript.wallets();
        assertEq(sepoliaWallets.issuer, vm.addr(1001));
        assertEq(sepoliaWallets.unapprovedWallet, vm.addr(1008));

        DemoScript.Deployment memory d = deployScript.deploy();
        assertTrue(d.registry.hasRole(ADMIN_ROLE, vm.addr(1001)));
        assertTrue(d.registry.hasRole(d.registry.COMPLIANCE_ROLE(), vm.addr(1002)));
        assertTrue(d.token.hasRole(d.token.AGENT_ROLE(), vm.addr(1003)));
        assertTrue(d.desk.hasRole(d.desk.FUND_ADMIN_ROLE(), vm.addr(1004)));
    }

    /// @dev Safe to run twice: a second deploy must not replace the record of the first.
    function test_deploy_refusesToReplaceTheRecordOfALiveDeployment() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("redeploy-guard");
        deployAt.writeDeployment(deployAt.deploy(), 1);
        string memory recordBefore = vm.readFile(deployAt.path());

        vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyRecorded.selector, deployAt.path()));
        deployAt.run();

        assertEq(vm.readFile(deployAt.path()), recordBefore, "the record was changed");
        vm.removeFile(deployAt.path());
    }

    function test_deploy_onSepoliaRefusesToReplaceTheRecordOfALiveDeployment() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("redeploy-guard-sepolia");
        _useSepoliaWithThrowawayKeys();
        deployAt.writeDeployment(deployAt.deploy(), 1);
        assertEq(vm.getWallets().length, 1, "only the deployer's key registered so far");

        vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyRecorded.selector, deployAt.path()));
        deployAt.run();

        // The guard stopped the run, but only after the keys were handed to forge. A deploy that
        // was interrupted partway can therefore still be finished with --resume.
        _assertAllKeysRegistered(deployAt.wallets());

        vm.removeFile(deployAt.path());
    }

    /// @dev The state forge finds when it resumes an interrupted deploy: the record is written,
    ///      the first transaction landed and the rest did not. forge runs the script again to
    ///      collect the keys, and that run would work out addresses from the deployer's new
    ///      nonce. It must stop before it can write them over the record.
    function test_deploy_aResumeCannotRewriteTheRecord() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("resume");
        DemoScript.Deployment memory d = deployAt.deploy();
        deployAt.writeDeployment(d, 1);
        string memory recordBefore = vm.readFile(deployAt.path());

        // Only the IdentityRegistry is on chain.
        vm.etch(address(d.compliance), "");
        vm.etch(address(d.token), "");
        vm.etch(address(d.tusd), "");
        vm.etch(address(d.desk), "");

        vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyRecorded.selector, deployAt.path()));
        deployAt.run();

        assertEq(vm.readFile(deployAt.path()), recordBefore, "the record was changed");
        _assertAllKeysRegistered(deployAt.wallets());
        vm.removeFile(deployAt.path());
    }

    /// @dev A record left over from a local chain that has since been restarted, or from a
    ///      broadcast that never sent anything, names contracts that are not there. It does not
    ///      stand in the way of a new deployment.
    function test_deploy_goesAheadWhenTheRecordedContractsAreNotOnThisChain() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("stale-record");
        DemoScript.Deployment memory stale = deployAt.deploy();
        deployAt.writeDeployment(stale, 1);
        vm.etch(address(stale.registry), "");

        DemoScript.Deployment memory fresh = deployAt.run();

        assertTrue(address(fresh.registry) != address(stale.registry));
        assertGt(address(fresh.registry).code.length, 0);
        vm.removeFile(deployAt.path());
    }

    /// @dev A file the script cannot read as a deployment record is left alone.
    function test_deploy_refusesWhenTheRecordCannotBeRead() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("unreadable-record");
        string[4] memory contents = ["{}", "", "not json", '{"identityRegistry": "not an address"}'];

        for (uint256 i = 0; i < contents.length; i++) {
            vm.writeFile(deployAt.path(), contents[i]);
            vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyRecorded.selector, deployAt.path()));
            deployAt.run();
            assertEq(vm.readFile(deployAt.path()), contents[i], "the file was changed");
        }

        vm.removeFile(deployAt.path());
    }

    // ------------------------------------------------------------------
    // Deployment file: written by Deploy, read by Walkthrough and Check
    // ------------------------------------------------------------------

    function test_deploymentFile_roundTripsThroughWalkthroughAndCheck() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("round-trip");
        WalkthroughAtTempPath walkthroughAt = new WalkthroughAtTempPath("round-trip");
        CheckAtTempPath checkAt = new CheckAtTempPath("round-trip");

        DemoScript.Deployment memory d = deployAt.deploy();
        deployAt.writeDeployment(d, 42);

        string memory json = vm.readFile(deployAt.path());
        assertEq(vm.parseJsonUint(json, ".chainId"), 31_337);
        assertEq(vm.parseJsonUint(json, ".deploymentBlock"), 42);
        assertEq(vm.parseJsonAddress(json, ".identityRegistry"), address(d.registry));
        assertEq(vm.parseJsonAddress(json, ".complianceRules"), address(d.compliance));
        assertEq(vm.parseJsonAddress(json, ".fundShareToken"), address(d.token));
        assertEq(vm.parseJsonAddress(json, ".testUSD"), address(d.tusd));
        assertEq(vm.parseJsonAddress(json, ".subscriptionDesk"), address(d.desk));
        assertEq(vm.parseJsonAddress(json, ".wallets.issuer"), w.issuer);
        assertEq(vm.parseJsonAddress(json, ".wallets.exampleBank"), w.exampleBank);
        assertEq(vm.parseJsonAddress(json, ".wallets.unapprovedWallet"), w.unapprovedWallet);

        // Each script finds the contracts through the file alone.
        checkAt.run();
        walkthroughAt.run();
        checkAt.run();
        assertEq(d.token.totalSupply(), 500_000e18);

        vm.removeFile(deployAt.path());
    }

    function test_check_refusesAFileWrittenForAnotherChain() public {
        DeployAtTempPath deployAt = new DeployAtTempPath("wrong-chain");
        CheckAtTempPath checkAt = new CheckAtTempPath("wrong-chain");
        deployAt.writeDeployment(deployAt.deploy(), 1);

        // The file says 31337, but the node now reports Sepolia.
        vm.chainId(11_155_111);
        vm.expectRevert(abi.encodeWithSelector(Check.ChainIdMismatch.selector, 31_337, 11_155_111));
        checkAt.run();

        vm.removeFile(deployAt.path());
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

    /// @dev forge script --resume runs the script once more only to learn its signing keys. By
    ///      then the deployment is no longer fresh, so the guard stops that run. The keys must
    ///      already be registered at that point or the interrupted run can never be finished.
    ///      (Found by rehearsing a failure partway through the walkthrough.)
    function test_walkthrough_registersItsKeysBeforeTheFreshnessGuard() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        // Make the deployment stale the way an interrupted run would: one approval has landed.
        vm.prank(w.complianceOfficer);
        d.registry.approveInvestor(w.exampleBank, "US", uint64(block.timestamp + 365 days));
        // Deploying registered the deployer's key. The other seven are not known to forge yet.
        assertEq(vm.getWallets().length, 1, "only the deployer's key so far");

        vm.expectRevert(Walkthrough.DeploymentNotFresh.selector);
        walkthrough.execute(d);

        _assertAllKeysRegistered(w);
    }

    // ------------------------------------------------------------------
    // Check
    // ------------------------------------------------------------------

    function test_check_passesOnAFreshDeploymentAndAfterTheWalkthrough() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        checkScript.check(d, w);

        walkthrough.execute(d);
        checkScript.check(d, w);
    }

    function test_check_failsWhenARoleIsMissing() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        bytes32 fundAdminRole = d.desk.FUND_ADMIN_ROLE();
        vm.prank(w.issuer);
        d.desk.revokeRole(fundAdminRole, w.fundAdmin);

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 1));
        checkScript.check(d, w);
    }

    /// @dev Two checks fail: the transfer agent is no longer the only holder of AGENT_ROLE, and
    ///      the issuer holds an operating role.
    function test_check_failsWhenTheIssuerHoldsAnOperatingRole() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        bytes32 agentRole = d.token.AGENT_ROLE();
        vm.prank(w.issuer);
        d.token.grantRole(agentRole, w.issuer);

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 2));
        checkScript.check(d, w);
    }

    /// @dev Found by the security review. Every expected wallet still holds its role, so a check
    ///      that only asked about those wallets passed while a second minter could issue shares
    ///      with no cash behind them.
    function test_check_failsWhenASecondWalletCanMint() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        bytes32 minterRole = d.token.MINTER_ROLE();
        vm.prank(w.issuer);
        d.token.grantRole(minterRole, makeAddr("second minter"));

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 1));
        checkScript.check(d, w);
    }

    function test_check_failsWhenAContractHasASecondAdministrator() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        address second = makeAddr("second administrator");
        vm.startPrank(w.issuer);
        d.registry.grantRole(ADMIN_ROLE, second);
        d.compliance.grantRole(ADMIN_ROLE, second);
        d.token.grantRole(ADMIN_ROLE, second);
        d.desk.grantRole(ADMIN_ROLE, second);
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 4));
        checkScript.check(d, w);
    }

    /// @dev The role has one holder, but it is not the wallet the deployment file names.
    function test_check_failsWhenARoleHasMovedToAnotherWallet() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        bytes32 complianceRole = d.registry.COMPLIANCE_ROLE();
        vm.startPrank(w.issuer);
        d.registry.revokeRole(complianceRole, w.complianceOfficer);
        d.registry.grantRole(complianceRole, makeAddr("another compliance officer"));
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 1));
        checkScript.check(d, w);
    }

    function test_check_failsWhenARecordedAddressHasNoContract() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        d.tusd = TestUSD(makeAddr("nothing deployed here"));

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 1));
        checkScript.check(d, w);
    }

    /// @dev The code at the TestUSD address is swapped for different code. Every other check
    ///      still passes, so only the bytecode comparison can catch it.
    function test_check_failsWhenTheBytecodeIsNotThisBuild() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        vm.etch(address(d.tusd), address(d.token).code);

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 1));
        checkScript.check(d, w);
    }

    /// @dev A desk from one deployment recorded alongside the contracts of another fails four
    ///      checks: both of its token links, the minter role and its bytecode.
    function test_check_failsWhenContractsFromTwoDeploymentsAreMixed() public {
        DemoScript.Deployment memory d = deployScript.deploy();
        DemoScript.Deployment memory other = deployScript.deploy();
        d.desk = other.desk;

        vm.expectRevert(abi.encodeWithSelector(Check.ChecksFailed.selector, 4));
        checkScript.check(d, w);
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

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, 1));
        checkScript.run();

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, 1));
        checkScript.check(d, w);
    }

    function testFuzz_scripts_refuseEveryChainExceptSepoliaAndAnvil(uint64 chainId) public {
        vm.assume(chainId != 11_155_111 && chainId != 31_337 && chainId != 0);
        vm.chainId(chainId);

        vm.expectRevert(abi.encodeWithSelector(DemoScript.NotATestnet.selector, uint256(chainId)));
        deployScript.deploy();
    }

    /// @dev forge lets the operator set the chain ID that the script sees, and still sends to
    ///      whatever chain the RPC endpoint serves. Here the script sees Sepolia while the
    ///      endpoint is mainnet. Every entry point must refuse.
    function test_scripts_refuseWhenTheEndpointIsMainnetButTheScriptSeesSepolia() public {
        DeployWithEndpoint deployAt = new DeployWithEndpoint();
        WalkthroughWithEndpoint walkthroughAt = new WalkthroughWithEndpoint();
        CheckWithEndpoint checkAt = new CheckWithEndpoint();
        DemoScript.Deployment memory d = deployScript.deploy();

        deployAt.connectEndpoint(1);
        walkthroughAt.connectEndpoint(1);
        checkAt.connectEndpoint(1);
        vm.chainId(11_155_111);
        bytes memory refusal = abi.encodeWithSelector(DemoScript.EndpointChainMismatch.selector, 1, 11_155_111);

        vm.expectRevert(refusal);
        deployAt.run();

        vm.expectRevert(refusal);
        deployAt.deploy();

        vm.expectRevert(refusal);
        walkthroughAt.run();

        vm.expectRevert(refusal);
        walkthroughAt.execute(d);

        vm.expectRevert(refusal);
        checkAt.run();

        vm.expectRevert(refusal);
        checkAt.check(d, w);

        // Nothing was handed to forge to sign with.
        assertEq(vm.getWallets().length, 1, "only the key used by the deploy above");
    }

    function test_scripts_refuseWhenTheEndpointIsMainnetButTheScriptSeesAnvil() public {
        DeployWithEndpoint deployAt = new DeployWithEndpoint();
        deployAt.connectEndpoint(1);

        vm.expectRevert(abi.encodeWithSelector(DemoScript.EndpointChainMismatch.selector, 1, 31_337));
        deployAt.deploy();
    }

    function test_scripts_runWhenTheEndpointServesTheChainTheScriptSees() public {
        DeployWithEndpoint deployAt = new DeployWithEndpoint();
        CheckWithEndpoint checkAt = new CheckWithEndpoint();
        deployAt.connectEndpoint(31_337);
        checkAt.connectEndpoint(31_337);

        checkAt.check(deployAt.deploy(), w);
    }

    function testFuzz_scripts_refuseEveryEndpointThatServesAnotherChain(uint64 endpointChainId, bool scriptSeesSepolia)
        public
    {
        uint256 scriptChainId = scriptSeesSepolia ? 11_155_111 : 31_337;
        vm.assume(endpointChainId != scriptChainId);
        DeployWithEndpoint deployAt = new DeployWithEndpoint();
        deployAt.connectEndpoint(endpointChainId);
        vm.chainId(scriptChainId);

        vm.expectRevert(
            abi.encodeWithSelector(DemoScript.EndpointChainMismatch.selector, uint256(endpointChainId), scriptChainId)
        );
        deployAt.deploy();
    }
}
