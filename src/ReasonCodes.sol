// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Transfer reason codes
/// @notice The one list of codes that explain why a share movement is or is not allowed.
/// @dev Returned by ComplianceRules.canTransfer and carried in FundShareToken.TransferNotCompliant.
///      The dashboard mirrors this list in web/src/reasons.ts. Change both together.
library ReasonCodes {
    uint8 internal constant OK = 0;
    uint8 internal constant SENDER_NOT_APPROVED = 1;
    uint8 internal constant RECIPIENT_NOT_APPROVED = 2;
    uint8 internal constant SENDER_APPROVAL_EXPIRED = 3;
    uint8 internal constant RECIPIENT_APPROVAL_EXPIRED = 4;
    uint8 internal constant SENDER_FROZEN = 5;
    uint8 internal constant RECIPIENT_FROZEN = 6;
    uint8 internal constant RECIPIENT_JURISDICTION_BLOCKED = 7;
}
