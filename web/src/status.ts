// An investor's standing, worked out from the registry record the way ComplianceRules reads it.
// Pure: no chain access.

export interface InvestorRecord {
  approved: boolean;
  frozen: boolean;
  /** Unix seconds. Zero when the wallet has never been approved. */
  expiresAt: bigint;
}

export type Standing = 'Approved' | 'Approval expired' | 'Approval revoked' | 'Never approved';

/**
 * @param now Unix seconds of the latest block. The chain's clock is used, not the browser's,
 *            because that is the clock the contracts check the expiry against.
 */
export function standingOf(record: InvestorRecord, now: bigint): Standing {
  if (!record.approved) return record.expiresAt === 0n ? 'Never approved' : 'Approval revoked';
  // ComplianceRules treats the approval as expired from expiresAt onwards.
  return now >= record.expiresAt ? 'Approval expired' : 'Approved';
}

/** What the wallet can do with shares, in plain words. */
export function standingNote(record: InvestorRecord, now: bigint): string {
  if (record.frozen) return 'Frozen: cannot send, receive, subscribe or redeem.';
  switch (standingOf(record, now)) {
    case 'Approved':
      return 'Can subscribe, transfer, receive and redeem.';
    case 'Approval expired':
    case 'Approval revoked':
      return 'Can redeem only.';
    case 'Never approved':
      return 'Cannot hold shares.';
  }
}
