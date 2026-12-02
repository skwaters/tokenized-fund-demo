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

/**
 * Whether a wallet is one of the fund's investors, which decides whether the dashboard offers it
 * the investor forms. There is no investor role in the contracts: an investor is a wallet the
 * registry has approved. A wallet whose approval has lapsed or been revoked still counts while it
 * holds shares, because it may still redeem them.
 *
 * This only decides what the page shows. The contracts make their own checks on every transaction.
 */
export function isInvestor(wallet: { approved: boolean; shares: bigint } | null): boolean {
  return wallet !== null && (wallet.approved || wallet.shares > 0n);
}
