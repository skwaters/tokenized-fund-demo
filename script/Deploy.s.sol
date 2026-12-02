// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {DemoScript} from "./DemoScript.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {SubscriptionDesk} from "../src/SubscriptionDesk.sol";

/// @notice Deploys the five contracts, wires the roles and records the addresses in
///         deployments/<chainid>.json.
/// @dev Local:   forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
///      Sepolia: forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --verify
///
///      forge runs the whole script first and sends the transactions afterwards, so the
///      deployment file is written before anything is on chain. If the broadcast then stops
///      partway, the file names contracts that do not exist yet. Do not start again and do not
///      delete the file: run the same command with --resume added, which sends only the
///      transactions that were left and ends at the addresses already recorded. Then run
///      Check.s.sol, which confirms that every recorded address holds the right contract.
///
///      To deploy a second time on purpose, move the old deployment file away first.
contract Deploy is DemoScript {
    error DeploymentAlreadyRecorded(string path);

    function run() external onlyTestnet returns (Deployment memory d) {
        // Before any guard, so that an interrupted broadcast can be finished with --resume.
        _rememberKeys(_loadKeys());

        // Never replace the record of a deployment that is on chain. A second run would leave the
        // dashboard and the walkthrough pointing at new contracts, with the first set orphaned.
        // The same check protects a resume. To finish an interrupted broadcast, forge runs this
        // function again, and by then the deployer has sent transactions, so this run would work
        // out different addresses and write them over the right ones. It stops here instead,
        // forge carries on, and the file stays as the first run wrote it.
        if (_deploymentAlreadyRecorded()) revert DeploymentAlreadyRecorded(_deploymentPath());

        // A lower bound for the dashboard's event scan: the contracts are created after this block.
        uint256 deploymentBlock = block.number;

        d = deploy();

        // Only a real broadcast writes the file. A dry run prints addresses that do not exist
        // on chain yet, and recording them would mislead the walkthrough and the dashboard.
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) {
            _writeDeployment(d, deploymentBlock);
            console2.log("Wrote", _deploymentPath());
        } else {
            console2.log("Deployments file not written. Add --broadcast to deploy.");
        }
    }

    /// @dev True when the deployment file names an IdentityRegistry that exists on this chain.
    ///      The registry is the first contract deployed, so if it is missing, nothing recorded
    ///      in the file is on chain (a local chain that was restarted, or a broadcast that
    ///      never started) and the file can be replaced. A file that cannot be read as a
    ///      deployment record also counts as recorded: this script does not replace a file it
    ///      does not understand.
    function _deploymentAlreadyRecorded() private view returns (bool) {
        string memory path = _deploymentPath();
        if (!vm.exists(path)) return false;

        string memory json = vm.readFile(path);
        try vm.parseJsonAddress(json, ".identityRegistry") returns (address recordedRegistry) {
            return recordedRegistry.code.length > 0;
        } catch {
            return true;
        }
    }

    /// @notice Deploys and wires everything. Writes no files, so tests can call it directly.
    function deploy() public onlyTestnet returns (Deployment memory d) {
        Keys memory keys = _loadKeys();
        Wallets memory w = _walletsOf(keys);

        vm.startBroadcast(keys.deployer);

        d.registry = new IdentityRegistry(w.issuer);
        d.compliance = new ComplianceRules(w.issuer, d.registry);
        d.token = new FundShareToken(w.issuer, d.compliance);
        d.tusd = new TestUSD();
        d.desk = new SubscriptionDesk(w.issuer, d.token, d.tusd);

        // Roles. The deployer is the issuer and holds DEFAULT_ADMIN_ROLE on each contract from
        // its constructor. In production the issuer would be a multisig.
        d.registry.grantRole(d.registry.COMPLIANCE_ROLE(), w.complianceOfficer);
        d.token.grantRole(d.token.AGENT_ROLE(), w.transferAgent);
        d.token.grantRole(d.token.MINTER_ROLE(), address(d.desk));
        d.desk.grantRole(d.desk.FUND_ADMIN_ROLE(), w.fundAdmin);

        vm.stopBroadcast();

        console2.log("Chain ID:           ", block.chainid);
        console2.log("Issuer (deployer):  ", w.issuer);
        console2.log("IdentityRegistry:   ", address(d.registry));
        console2.log("ComplianceRules:    ", address(d.compliance));
        console2.log("FundShareToken:     ", address(d.token));
        console2.log("TestUSD:            ", address(d.tusd));
        console2.log("SubscriptionDesk:   ", address(d.desk));
    }

    function _writeDeployment(Deployment memory d, uint256 deploymentBlock) internal {
        Wallets memory w = wallets();

        // Wallet addresses are public. They let the dashboard label each party by name.
        string memory walletsKey = "wallets";
        vm.serializeAddress(walletsKey, "issuer", w.issuer);
        vm.serializeAddress(walletsKey, "complianceOfficer", w.complianceOfficer);
        vm.serializeAddress(walletsKey, "transferAgent", w.transferAgent);
        vm.serializeAddress(walletsKey, "fundAdmin", w.fundAdmin);
        vm.serializeAddress(walletsKey, "exampleBank", w.exampleBank);
        vm.serializeAddress(walletsKey, "exampleAssetManager", w.exampleAssetManager);
        vm.serializeAddress(walletsKey, "exampleAssetManagerNewWallet", w.exampleAssetManagerNewWallet);
        string memory walletsJson = vm.serializeAddress(walletsKey, "unapprovedWallet", w.unapprovedWallet);

        string memory root = "deployment";
        vm.serializeUint(root, "chainId", block.chainid);
        vm.serializeUint(root, "deploymentBlock", deploymentBlock);
        vm.serializeAddress(root, "identityRegistry", address(d.registry));
        vm.serializeAddress(root, "complianceRules", address(d.compliance));
        vm.serializeAddress(root, "fundShareToken", address(d.token));
        vm.serializeAddress(root, "testUSD", address(d.tusd));
        vm.serializeAddress(root, "subscriptionDesk", address(d.desk));
        string memory json = vm.serializeString(root, "wallets", walletsJson);

        vm.writeJson(json, _deploymentPath());
    }
}
