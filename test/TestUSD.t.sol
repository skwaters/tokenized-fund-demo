// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TestUSD} from "../src/TestUSD.sol";

contract TestUSDTest is Test {
    TestUSD internal tusd;
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public {
        tusd = new TestUSD();
    }

    function test_metadata() public view {
        assertEq(tusd.name(), "Test USD");
        assertEq(tusd.symbol(), "tUSD");
        assertEq(uint256(tusd.decimals()), 6);
        assertEq(tusd.totalSupply(), 0);
        assertEq(tusd.MAX_MINT_PER_CALL(), 10_000_000 * 1e6);
    }

    function test_mint_anyoneCanMintToAnyone() public {
        vm.expectEmit(address(tusd));
        emit IERC20.Transfer(address(0), bob, 1_000e6);
        vm.prank(alice);
        tusd.mint(bob, 1_000e6);

        assertEq(tusd.balanceOf(bob), 1_000e6);
        assertEq(tusd.totalSupply(), 1_000e6);
    }

    function test_mint_allowsExactlyTheLimit() public {
        tusd.mint(alice, 10_000_000e6);
        assertEq(tusd.balanceOf(alice), 10_000_000e6);
    }

    function test_mint_revertsAboveTheLimit() public {
        vm.expectRevert(abi.encodeWithSelector(TestUSD.MintExceedsFaucetLimit.selector, 10_000_000e6 + 1, 10_000_000e6));
        tusd.mint(alice, 10_000_000e6 + 1);
    }

    function test_mint_limitIsPerCallNotPerWallet() public {
        tusd.mint(alice, 10_000_000e6);
        tusd.mint(alice, 10_000_000e6);
        assertEq(tusd.balanceOf(alice), 20_000_000e6);
    }

    function testFuzz_mint(address to, uint256 amount) public {
        vm.assume(to != address(0));
        if (amount > tusd.MAX_MINT_PER_CALL()) {
            vm.expectRevert(
                abi.encodeWithSelector(TestUSD.MintExceedsFaucetLimit.selector, amount, tusd.MAX_MINT_PER_CALL())
            );
            tusd.mint(to, amount);
        } else {
            tusd.mint(to, amount);
            assertEq(tusd.balanceOf(to), amount);
        }
    }
}
