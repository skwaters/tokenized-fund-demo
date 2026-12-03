// An investor's standing, worked out from the registry record the way ComplianceRules reads it.
// Pure: no chain access.

export interface InvestorRecord {
  approved: boolean;
  frozen: boolean;
  /** Unix seconds. Zero when the wallet has never been approved. */
  expiresAt: bigint;
  /** True when the issuer has blocked the jurisdiction the wallet is recorded under. */
  jurisdictionBlocked?: boolean;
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
      // ComplianceRules applies a jurisdiction block to recipients only, so that an investor whose
      // jurisdiction is blocked after they bought can still pass their shares on or redeem them.
      return record.jurisdictionBlocked
        ? 'Jurisdiction blocked: can transfer out and redeem, but cannot subscribe or receive.'
        : 'Can subscribe, transfer, receive and redeem.';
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

/**
 * Why a wallet could not receive shares now, or null when it could. The checks are the ones
 * ComplianceRules makes of a recipient, in the order it makes them.
 */
export function receiveRefusal(record: InvestorRecord, now: bigint): string | null {
  switch (standingOf(record, now)) {
    case 'Never approved':
      return 'This wallet has not been approved';
    case 'Approval revoked':
      return 'This wallet’s approval was revoked';
    case 'Approval expired':
      return 'This wallet’s approval has expired';
    case 'Approved':
      return record.frozen ? 'This wallet is frozen' : record.jurisdictionBlocked ? 'This wallet’s jurisdiction is blocked' : null;
  }
}

/** Whether a wallet passes every check ComplianceRules makes of a recipient of shares. */
export function canReceiveShares(record: InvestorRecord, now: bigint): boolean {
  return receiveRefusal(record, now) === null;
}

const DAY = 86_400n;

/** An approval this close to its expiry is pointed out, so that it can be renewed in time. */
export const EXPIRY_WARNING_DAYS = 30n;

export interface ExpiryNote {
  /** For example "in 365 days" or "expired 3 days ago". */
  text: string;
  /** True when the approval is still good but lapses within the warning period. */
  soon: boolean;
}

/**
 * How far off an approval's expiry is, in whole days by the chain's clock.
 * Null when no expiry has been set.
 */
export function expiryNote(expiresAt: bigint, now: bigint): ExpiryNote | null {
  if (expiresAt === 0n) return null;
  const days = (count: bigint) => (count === 1n ? '1 day' : `${count} days`);
  if (now >= expiresAt) {
    const ago = (now - expiresAt) / DAY;
    return { text: ago === 0n ? 'expired today' : `expired ${days(ago)} ago`, soon: false };
  }
  const left = (expiresAt - now) / DAY;
  return { text: left === 0n ? 'in less than a day' : `in ${days(left)}`, soon: expiresAt - now <= EXPIRY_WARNING_DAYS * DAY };
}

export interface RegistrySummary {
  wallets: number;
  /** Wallets that would pass as a recipient of shares now. */
  canReceive: number;
  frozen: number;
  /** Approvals that are still good and lapse within the warning period. */
  expiringSoon: number;
  /** The nearest expiry among approvals that are still good. Null when there is none. */
  nextExpiry: bigint | null;
}

/** The registry in five figures. */
export function summariseRegistry(records: readonly InvestorRecord[], now: bigint): RegistrySummary {
  const current = records.filter((record) => standingOf(record, now) === 'Approved');
  return {
    wallets: records.length,
    canReceive: records.filter((record) => canReceiveShares(record, now)).length,
    frozen: records.filter((record) => record.frozen).length,
    expiringSoon: current.filter((record) => expiryNote(record.expiresAt, now)?.soon).length,
    nextExpiry: current.reduce<bigint | null>((nearest, record) => (nearest === null || record.expiresAt < nearest ? record.expiresAt : nearest), null),
  };
}
