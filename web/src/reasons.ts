// Reason codes returned by ComplianceRules.canTransfer and carried in
// FundShareToken.TransferNotCompliant. This list mirrors src/ReasonCodes.sol. Change both together:
// test/reasons.test.ts reads the Solidity file and fails if the two differ.

export interface Reason {
  /** The constant's name in ReasonCodes.sol. */
  name: string;
  /** What to tell a person. */
  text: string;
}

export const REASONS: Readonly<Record<number, Reason>> = {
  0: { name: 'OK', text: 'Allowed.' },
  1: { name: 'SENDER_NOT_APPROVED', text: 'The sender is not an approved investor.' },
  2: { name: 'RECIPIENT_NOT_APPROVED', text: 'The recipient is not an approved investor.' },
  3: { name: 'SENDER_APPROVAL_EXPIRED', text: "The sender's approval has expired." },
  4: { name: 'RECIPIENT_APPROVAL_EXPIRED', text: "The recipient's approval has expired." },
  5: { name: 'SENDER_FROZEN', text: "The sender's wallet is frozen." },
  6: { name: 'RECIPIENT_FROZEN', text: "The recipient's wallet is frozen." },
  7: { name: 'RECIPIENT_JURISDICTION_BLOCKED', text: "The recipient's jurisdiction is blocked." },
};

export const REASON_OK = 0;

/** Plain words for a reason code. An unknown code is reported as such, never hidden. */
export function reasonText(code: number): string {
  const reason = REASONS[code];
  return reason ? reason.text : `Not allowed (unrecognised reason code ${code}).`;
}
