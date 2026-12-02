// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CountryCodes} from "../src/CountryCodes.sol";

contract CountryCodesTest is Test {
    function test_isValid_acceptsUpperCaseCodes() public pure {
        assertTrue(CountryCodes.isValid("US"));
        assertTrue(CountryCodes.isValid("GB"));
        assertTrue(CountryCodes.isValid("SG"));
        // The corners of the accepted range.
        assertTrue(CountryCodes.isValid("AA"));
        assertTrue(CountryCodes.isValid("AZ"));
        assertTrue(CountryCodes.isValid("ZA"));
        assertTrue(CountryCodes.isValid("ZZ"));
    }

    function test_isValid_rejectsLowerAndMixedCase() public pure {
        assertFalse(CountryCodes.isValid("us"));
        assertFalse(CountryCodes.isValid("Us"));
        assertFalse(CountryCodes.isValid("uS"));
    }

    function test_isValid_rejectsEmptyAndPartCodes() public pure {
        assertFalse(CountryCodes.isValid(bytes2(0)));
        assertFalse(CountryCodes.isValid(bytes2(0x5500))); // "U" then a zero byte
        assertFalse(CountryCodes.isValid(bytes2(0x0055))); // a zero byte then "U"
        assertFalse(CountryCodes.isValid("U "));
        assertFalse(CountryCodes.isValid("U1"));
    }

    /// @dev "@" is the character just before "A" and "[" the one just after "Z".
    function test_isValid_rejectsTheCharactersNextToTheRange() public pure {
        assertFalse(CountryCodes.isValid("@A"));
        assertFalse(CountryCodes.isValid("A@"));
        assertFalse(CountryCodes.isValid("[A"));
        assertFalse(CountryCodes.isValid("A["));
    }

    /// @dev Every one of the 65,536 possible values, against a definition written a second way.
    ///      26 x 26 = 676 codes are accepted and nothing else.
    function test_isValid_acceptsExactlyThe676TwoLetterCodes() public pure {
        uint256 accepted;
        for (uint256 value = 0; value <= type(uint16).max; value++) {
            uint256 first = value >> 8;
            uint256 second = value & 0xff;
            bool expected = first >= 65 && first <= 90 && second >= 65 && second <= 90;

            // forge-lint: disable-next-line(unsafe-typecast)
            bool actual = CountryCodes.isValid(bytes2(uint16(value)));

            assertEq(actual, expected);
            if (actual) accepted++;
        }
        assertEq(accepted, 676);
    }
}
