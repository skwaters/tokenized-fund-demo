// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {VmSafe} from "forge-std/Vm.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {BaseTest} from "./BaseTest.sol";

/// @notice The permission table. Every restricted function is called by every kind of caller,
///         and must succeed for the one that holds the role and be refused for all the others.
///         A second test makes sure the table is complete: every function that can change state
///         is either in the table or on a short list of functions that are open on purpose.
contract PermissionsTest is BaseTest {
    struct Row {
        string contractName;
        string functionName;
        address target;
        bytes callData;
        bytes32 role; // the role the function requires
        address holder; // the one caller in the fixture that holds it
        bool whilePaused; // pause the token first (only unpause needs this)
    }

    Row[] internal rows;
    address[] internal callers;
    string[] internal callerNames;

    address internal frozenWallet = makeAddr("frozenWallet");
    address internal newInvestor = makeAddr("newInvestor");
    address internal newHolder = makeAddr("newRoleHolder");

    function setUp() public override {
        super.setUp();

        // A state in which every restricted call succeeds for its rightful caller.
        _approveInvestor(bank, US);
        _approveInvestor(assetManager, GB);
        _mintShares(bank, 1_000e18);
        _freeze(frozenWallet);
        _blockJurisdiction(XX);

        _caller(issuer, "issuer");
        _caller(complianceOfficer, "compliance officer");
        _caller(agent, "transfer agent");
        _caller(fundAdmin, "fund administrator");
        _caller(address(desk), "subscription desk");
        _caller(bank, "approved investor");
        _caller(outsider, "outsider");

        uint64 expiry = uint64(block.timestamp + 730 days);

        // IdentityRegistry: the compliance officer.
        _row("IdentityRegistry", "approveInvestor", address(registry), complianceRole, complianceOfficer);
        _data(abi.encodeCall(registry.approveInvestor, (newInvestor, US, expiry)));
        _row("IdentityRegistry", "revokeInvestor", address(registry), complianceRole, complianceOfficer);
        _data(abi.encodeCall(registry.revokeInvestor, (bank)));
        _row("IdentityRegistry", "setJurisdiction", address(registry), complianceRole, complianceOfficer);
        _data(abi.encodeCall(registry.setJurisdiction, (bank, GB)));
        _row("IdentityRegistry", "setExpiry", address(registry), complianceRole, complianceOfficer);
        _data(abi.encodeCall(registry.setExpiry, (bank, expiry)));
        _row("IdentityRegistry", "freeze", address(registry), complianceRole, complianceOfficer);
        _data(abi.encodeCall(registry.freeze, (assetManager)));
        _row("IdentityRegistry", "unfreeze", address(registry), complianceRole, complianceOfficer);
        _data(abi.encodeCall(registry.unfreeze, (frozenWallet)));

        // ComplianceRules: the issuer.
        _row("ComplianceRules", "blockJurisdiction", address(compliance), ADMIN_ROLE, issuer);
        _data(abi.encodeCall(compliance.blockJurisdiction, (bytes2("SG"))));
        _row("ComplianceRules", "unblockJurisdiction", address(compliance), ADMIN_ROLE, issuer);
        _data(abi.encodeCall(compliance.unblockJurisdiction, (XX)));

        // FundShareToken: the issuer pauses, the desk mints and burns, the agent forces transfers.
        _row("FundShareToken", "pause", address(token), ADMIN_ROLE, issuer);
        _data(abi.encodeCall(token.pause, ()));
        _row("FundShareToken", "unpause", address(token), ADMIN_ROLE, issuer);
        _data(abi.encodeCall(token.unpause, ()));
        rows[rows.length - 1].whilePaused = true;
        _row("FundShareToken", "mint", address(token), minterRole, address(desk));
        _data(abi.encodeCall(token.mint, (bank, 1e18)));
        _row("FundShareToken", "burn", address(token), minterRole, address(desk));
        _data(abi.encodeCall(token.burn, (bank, 1e18)));
        _row("FundShareToken", "forcedTransfer", address(token), agentRole, agent);
        _data(abi.encodeCall(token.forcedTransfer, (bank, assetManager, 1e18)));

        // SubscriptionDesk: the fund administrator.
        _row("SubscriptionDesk", "setNav", address(desk), fundAdminRole, fundAdmin);
        _data(abi.encodeCall(desk.setNav, (1_000_400)));
        _row("SubscriptionDesk", "setMaxNavChangeBps", address(desk), fundAdminRole, fundAdmin);
        _data(abi.encodeCall(desk.setMaxNavChangeBps, (200)));

        // Granting and revoking roles, on all four access-controlled contracts: the issuer only.
        _roleAdminRows("IdentityRegistry", address(registry), complianceRole, complianceOfficer);
        _roleAdminRows("ComplianceRules", address(compliance), ADMIN_ROLE, issuer);
        _roleAdminRows("FundShareToken", address(token), minterRole, address(desk));
        _roleAdminRows("FundShareToken", address(token), agentRole, agent);
        _roleAdminRows("SubscriptionDesk", address(desk), fundAdminRole, fundAdmin);
    }

    // ------------------------------------------------------------------
    // The table
    // ------------------------------------------------------------------

    function test_permissionTable_everyRestrictedFunctionAgainstEveryCaller() public {
        assertEq(rows.length, 25, "rows in the table");
        assertEq(callers.length, 7, "callers in the table");

        uint256 start = vm.snapshotState();
        uint256 allowed;
        uint256 refused;

        for (uint256 r = 0; r < rows.length; r++) {
            for (uint256 c = 0; c < callers.length; c++) {
                // Every cell starts from the same state, so one call cannot affect the next.
                vm.revertToState(start);
                Row memory row = rows[r];
                string memory cell =
                    string.concat(row.contractName, ".", row.functionName, " called by ", callerNames[c]);

                if (row.whilePaused) {
                    vm.prank(issuer);
                    token.pause();
                }

                vm.prank(callers[c]);
                (bool ok, bytes memory returndata) = row.target.call(row.callData);

                if (callers[c] == row.holder) {
                    assertTrue(ok, string.concat(cell, ": the rightful caller was refused"));
                    allowed++;
                } else {
                    assertFalse(ok, string.concat(cell, ": should have been refused"));
                    assertEq(
                        returndata,
                        abi.encodeWithSelector(
                            IAccessControl.AccessControlUnauthorizedAccount.selector, callers[c], row.role
                        ),
                        string.concat(cell, ": refused for the wrong reason")
                    );
                    refused++;
                }
            }
        }

        // One rightful caller per row, six refusals per row.
        assertEq(allowed, 25, "calls allowed");
        assertEq(refused, 150, "calls refused");
    }

    // ------------------------------------------------------------------
    // The table is complete
    // ------------------------------------------------------------------

    /// @dev Reads each contract's compiled interface and lists every function that can change
    ///      state. Each must be either in the table above or named here as open on purpose. A
    ///      new external function therefore cannot be added without deciding who may call it.
    function test_classGuard_everyStateChangingFunctionIsRestrictedOrDeliberatelyOpen() public {
        // This test reads the compiled interfaces in out/. forge test rebuilds them before every
        // run, but forge coverage builds separately and leaves out/ as it was, possibly stale
        // or missing. The check belongs to forge test, so it is skipped under coverage.
        if (vm.isContext(VmSafe.ForgeContext.Coverage)) {
            vm.skip(true);
            return;
        }

        // renounceRole: a role holder may give up its own role. It cannot touch anyone else's.
        _assertClassified("IdentityRegistry", _list("renounceRole"));
        _assertClassified("ComplianceRules", _list("renounceRole"));
        // approve, transfer, transferFrom: the standard ERC-20 surface. Anyone may call them, and
        // the compliance rules decide whether shares actually move.
        _assertClassified("FundShareToken", _list("renounceRole", "approve", "transfer", "transferFrom"));
        // subscribe, redeem: open to any caller. The token's rules decide who can hold shares.
        _assertClassified("SubscriptionDesk", _list("renounceRole", "subscribe", "redeem"));
        // TestUSD is a faucet with no roles: everything is open, including mint.
        _assertClassified("TestUSD", _list("mint", "approve", "transfer", "transferFrom"));
    }

    function _assertClassified(string memory contractName, string[] memory openOnPurpose) internal view {
        string memory artifact = vm.readFile(string.concat("out/", contractName, ".sol/", contractName, ".json"));
        uint256 found;

        for (uint256 i = 0; vm.keyExistsJson(artifact, _entry(i, "")); i++) {
            if (!_same(vm.parseJsonString(artifact, _entry(i, ".type")), "function")) continue;
            string memory mutability = vm.parseJsonString(artifact, _entry(i, ".stateMutability"));
            if (_same(mutability, "view") || _same(mutability, "pure")) continue;

            string memory functionName = vm.parseJsonString(artifact, _entry(i, ".name"));
            bool inTable = _inTable(contractName, functionName);
            bool open = _contains(openOnPurpose, functionName);
            assertTrue(
                inTable || open,
                string.concat(contractName, ".", functionName, " can change state but is not classified")
            );
            assertFalse(
                inTable && open,
                string.concat(contractName, ".", functionName, " is listed as both restricted and open")
            );
            found++;
        }

        // The loop really did read an interface.
        assertGe(found, openOnPurpose.length, string.concat(contractName, ": no functions found in the artifact"));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _caller(address who, string memory name) internal {
        callers.push(who);
        callerNames.push(name);
    }

    function _row(string memory contractName, string memory functionName, address target, bytes32 role, address holder)
        internal
    {
        rows.push(
            Row({
                contractName: contractName,
                functionName: functionName,
                target: target,
                callData: "",
                role: role,
                holder: holder,
                whilePaused: false
            })
        );
    }

    function _data(bytes memory callData) internal {
        rows[rows.length - 1].callData = callData;
    }

    /// @dev grantRole and revokeRole for one role. Both need the role's admin, which is the issuer.
    function _roleAdminRows(string memory contractName, address target, bytes32 role, address currentHolder) internal {
        _row(contractName, "grantRole", target, ADMIN_ROLE, issuer);
        _data(abi.encodeCall(IAccessControl.grantRole, (role, newHolder)));
        _row(contractName, "revokeRole", target, ADMIN_ROLE, issuer);
        _data(abi.encodeCall(IAccessControl.revokeRole, (role, currentHolder)));
    }

    function _inTable(string memory contractName, string memory functionName) internal view returns (bool) {
        for (uint256 i = 0; i < rows.length; i++) {
            if (_same(rows[i].contractName, contractName) && _same(rows[i].functionName, functionName)) return true;
        }
        return false;
    }

    function _entry(uint256 index, string memory field) internal pure returns (string memory) {
        return string.concat(".abi[", vm.toString(index), "]", field);
    }

    function _same(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _contains(string[] memory list, string memory item) internal pure returns (bool) {
        for (uint256 i = 0; i < list.length; i++) {
            if (_same(list[i], item)) return true;
        }
        return false;
    }

    function _list(string memory a) internal pure returns (string[] memory list) {
        list = new string[](1);
        list[0] = a;
    }

    function _list(string memory a, string memory b, string memory c) internal pure returns (string[] memory list) {
        list = new string[](3);
        (list[0], list[1], list[2]) = (a, b, c);
    }

    function _list(string memory a, string memory b, string memory c, string memory d)
        internal
        pure
        returns (string[] memory list)
    {
        list = new string[](4);
        (list[0], list[1], list[2], list[3]) = (a, b, c, d);
    }

    // ------------------------------------------------------------------
    // Who holds each role
    // ------------------------------------------------------------------

    /// @dev An access review asks "who can do this today?". The answer is read from the
    ///      contracts, not rebuilt from the event history.
    function test_roles_everyRoleHasOneHolderAndItCanBeReadFromTheChain() public view {
        assertEq(registry.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(registry.getRoleMember(ADMIN_ROLE, 0), issuer);
        assertEq(compliance.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(compliance.getRoleMember(ADMIN_ROLE, 0), issuer);
        assertEq(token.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(token.getRoleMember(ADMIN_ROLE, 0), issuer);
        assertEq(desk.getRoleMemberCount(ADMIN_ROLE), 1);
        assertEq(desk.getRoleMember(ADMIN_ROLE, 0), issuer);

        assertEq(registry.getRoleMemberCount(complianceRole), 1);
        assertEq(registry.getRoleMember(complianceRole, 0), complianceOfficer);
        assertEq(token.getRoleMemberCount(agentRole), 1);
        assertEq(token.getRoleMember(agentRole, 0), agent);
        assertEq(token.getRoleMemberCount(minterRole), 1);
        assertEq(token.getRoleMember(minterRole, 0), address(desk));
        assertEq(desk.getRoleMemberCount(fundAdminRole), 1);
        assertEq(desk.getRoleMember(fundAdminRole, 0), fundAdmin);
    }

    function test_roles_theListFollowsGrantsRevocationsAndRenunciations() public {
        vm.prank(issuer);
        token.grantRole(agentRole, outsider);
        assertEq(token.getRoleMemberCount(agentRole), 2);
        assertEq(token.getRoleMember(agentRole, 1), outsider);

        vm.prank(issuer);
        token.revokeRole(agentRole, agent);
        assertEq(token.getRoleMemberCount(agentRole), 1);
        assertEq(token.getRoleMember(agentRole, 0), outsider);

        vm.prank(outsider);
        token.renounceRole(agentRole, outsider);
        assertEq(token.getRoleMemberCount(agentRole), 0);
    }
}
