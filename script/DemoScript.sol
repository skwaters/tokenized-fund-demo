// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {IdentityRegistry} from "../src/IdentityRegistry.sol";
import {ComplianceRules} from "../src/ComplianceRules.sol";
import {FundShareToken} from "../src/FundShareToken.sol";
import {TestUSD} from "../src/TestUSD.sol";
import {SubscriptionDesk} from "../src/SubscriptionDesk.sol";

/// @notice Shared base for the Deploy, Walkthrough and Check scripts: the testnet guard, the
///         wallets and the deployment file.
abstract contract DemoScript is Script {
    uint256 internal constant SEPOLIA_CHAIN_ID = 11_155_111;
    uint256 internal constant ANVIL_CHAIN_ID = 31_337;

    /// @dev Anvil's published default mnemonic. These are public test accounts that exist only on
    ///      a local chain. Nothing secret is stored here.
    string internal constant ANVIL_MNEMONIC = "test test test test test test test test test test test junk";

    /// @notice Private keys for every wallet in the demo. Held in memory only, never logged.
    struct Keys {
        uint256 deployer;
        uint256 compliance;
        uint256 agent;
        uint256 fundAdmin;
        uint256 bank;
        uint256 assetManager;
        uint256 assetManagerNew;
        uint256 unapproved;
    }

    /// @notice The addresses that go with Keys.
    struct Wallets {
        address issuer;
        address complianceOfficer;
        address transferAgent;
        address fundAdmin;
        address exampleBank;
        address exampleAssetManager;
        address exampleAssetManagerNewWallet;
        address unapprovedWallet;
    }

    /// @notice The five deployed contracts.
    struct Deployment {
        IdentityRegistry registry;
        ComplianceRules compliance;
        FundShareToken token;
        TestUSD tusd;
        SubscriptionDesk desk;
    }

    error NotATestnet(uint256 chainId);
    error EndpointChainMismatch(uint256 endpointChainId, uint256 scriptChainId);

    /// @dev Testnet only. Every entry point of every script carries this guard.
    modifier onlyTestnet() {
        _requireTestnet();
        _;
    }

    /// @dev Two checks, because block.chainid alone is not proof of where transactions will go.
    ///      forge lets the operator set the chain ID the script sees (--chain, FOUNDRY_CHAIN_ID,
    ///      chain_id in foundry.toml) and still sends to whatever chain the RPC endpoint serves.
    ///      With such a setting, a mainnet endpoint would pass the first check. The second check
    ///      asks the endpoint itself and stops the script if the two answers differ.
    function _requireTestnet() internal {
        if (block.chainid != SEPOLIA_CHAIN_ID && block.chainid != ANVIL_CHAIN_ID) {
            revert NotATestnet(block.chainid);
        }
        (bool connected, uint256 endpointChainId) = _endpointChainId();
        if (connected && endpointChainId != block.chainid) {
            revert EndpointChainMismatch(endpointChainId, block.chainid);
        }
    }

    /// @dev The chain ID reported by the RPC endpoint the script was started with. Not connected
    ///      means there is no endpoint at all (a test, or a script run without --rpc-url), and
    ///      then nothing can be sent anywhere. If there is an endpoint and it does not answer,
    ///      the call reverts and the script stops. Virtual so that tests can stand in for an
    ///      endpoint.
    function _endpointChainId() internal virtual returns (bool connected, uint256 chainId) {
        try vm.activeFork() returns (uint256) {
            connected = true;
            chainId = vm.parseUint(vm.toString(vm.rpc("eth_chainId", "[]")));
        } catch {
            connected = false;
        }
    }

    /// @notice The addresses of every wallet in the demo, for the current chain.
    function wallets() public view returns (Wallets memory) {
        return _walletsOf(_loadKeys());
    }

    /// @dev On Sepolia the keys come from .env. On a local Anvil chain the scripts always use
    ///      Anvil's built-in accounts 0 to 7, which are pre-funded, so a local run needs no .env
    ///      and can never pick up the Sepolia keys by accident.
    function _loadKeys() internal view returns (Keys memory keys) {
        keys.deployer = _key("DEPLOYER_KEY", 0);
        keys.compliance = _key("COMPLIANCE_KEY", 1);
        keys.agent = _key("AGENT_KEY", 2);
        keys.fundAdmin = _key("FUND_ADMIN_KEY", 3);
        keys.bank = _key("BANK_KEY", 4);
        keys.assetManager = _key("ASSET_MANAGER_KEY", 5);
        keys.assetManagerNew = _key("ASSET_MANAGER_NEW_KEY", 6);
        keys.unapproved = _key("UNAPPROVED_KEY", 7);
    }

    /// @dev Hands every key to forge. Each script calls this before any check that can revert.
    ///      This matters for recovery. When a broadcast stops partway (a wallet out of gas
    ///      money, a dropped connection), "forge script ... --resume" sends the transactions
    ///      that were left. To sign them, forge runs the script once more only to learn the
    ///      keys. By then the chain has moved on, so that run is stopped by the first guard it
    ///      meets, and forge prints a warning saying so. That is expected and harmless, as long
    ///      as the keys were handed over first. If they were not, resume fails with
    ///      "No associated wallet" and the run cannot be finished.
    function _rememberKeys(Keys memory keys) internal {
        vm.rememberKey(keys.deployer);
        vm.rememberKey(keys.compliance);
        vm.rememberKey(keys.agent);
        vm.rememberKey(keys.fundAdmin);
        vm.rememberKey(keys.bank);
        vm.rememberKey(keys.assetManager);
        vm.rememberKey(keys.assetManagerNew);
        vm.rememberKey(keys.unapproved);
    }

    function _key(string memory envName, uint32 anvilIndex) private view returns (uint256) {
        if (block.chainid == ANVIL_CHAIN_ID) return vm.deriveKey(ANVIL_MNEMONIC, anvilIndex);
        return vm.envUint(envName);
    }

    function _walletsOf(Keys memory keys) internal pure returns (Wallets memory w) {
        w.issuer = vm.addr(keys.deployer);
        w.complianceOfficer = vm.addr(keys.compliance);
        w.transferAgent = vm.addr(keys.agent);
        w.fundAdmin = vm.addr(keys.fundAdmin);
        w.exampleBank = vm.addr(keys.bank);
        w.exampleAssetManager = vm.addr(keys.assetManager);
        w.exampleAssetManagerNewWallet = vm.addr(keys.assetManagerNew);
        w.unapprovedWallet = vm.addr(keys.unapproved);
    }

    /// @dev deployments/<chainid>.json, for example deployments/11155111.json.
    ///      Virtual so that tests can point the scripts at a temporary file.
    function _deploymentPath() internal view virtual returns (string memory) {
        return string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json");
    }

    /// @dev The contract addresses recorded by the Deploy script.
    function _readDeployment() internal view returns (Deployment memory d) {
        string memory json = vm.readFile(_deploymentPath());
        d.registry = IdentityRegistry(vm.parseJsonAddress(json, ".identityRegistry"));
        d.compliance = ComplianceRules(vm.parseJsonAddress(json, ".complianceRules"));
        d.token = FundShareToken(vm.parseJsonAddress(json, ".fundShareToken"));
        d.tusd = TestUSD(vm.parseJsonAddress(json, ".testUSD"));
        d.desk = SubscriptionDesk(vm.parseJsonAddress(json, ".subscriptionDesk"));
    }

    /// @dev The wallet addresses recorded by the Deploy script. They are public, so a script that
    ///      only reads the chain (Check) needs no private keys.
    function _readWallets() internal view returns (Wallets memory w) {
        string memory json = vm.readFile(_deploymentPath());
        w.issuer = vm.parseJsonAddress(json, ".wallets.issuer");
        w.complianceOfficer = vm.parseJsonAddress(json, ".wallets.complianceOfficer");
        w.transferAgent = vm.parseJsonAddress(json, ".wallets.transferAgent");
        w.fundAdmin = vm.parseJsonAddress(json, ".wallets.fundAdmin");
        w.exampleBank = vm.parseJsonAddress(json, ".wallets.exampleBank");
        w.exampleAssetManager = vm.parseJsonAddress(json, ".wallets.exampleAssetManager");
        w.exampleAssetManagerNewWallet = vm.parseJsonAddress(json, ".wallets.exampleAssetManagerNewWallet");
        w.unapprovedWallet = vm.parseJsonAddress(json, ".wallets.unapprovedWallet");
    }
}
