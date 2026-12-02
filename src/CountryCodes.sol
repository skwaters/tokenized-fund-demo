// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Country codes
/// @notice Format check for the jurisdiction field: an ISO 3166-1 alpha-2 country code held as
///         two bytes, for example "US".
/// @dev Used by IdentityRegistry, where the compliance officer records an investor's
///      jurisdiction, and by ComplianceRules, where the issuer blocks one. The two are compared
///      byte for byte, so both sides must be written the same way. Without this check "us" and
///      "US" would be different values, and a block on "US" would not stop an investor recorded
///      as "us".
library CountryCodes {
    /// @notice True when the code is two upper-case letters, A to Z.
    /// @dev Checks the format only. It does not check that the code is assigned to a country:
    ///      that list changes over time and belongs with the compliance officer, not in a
    ///      contract.
    function isValid(bytes2 code) internal pure returns (bool) {
        return _isUpperCaseLetter(code[0]) && _isUpperCaseLetter(code[1]);
    }

    function _isUpperCaseLetter(bytes1 character) private pure returns (bool) {
        return character >= "A" && character <= "Z";
    }
}
