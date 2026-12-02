// Checks the dashboard makes before asking anyone to sign. Pure: no chain access.
//
// None of these replaces a check in the contracts. They exist so that a person learns why an
// action would be refused before paying for a transaction that fails.

import { formatAmount, formatSharesExact } from './format';
import { REASONS, reasonText } from './reasons';

const BPS_DENOMINATOR = 10_000n;

export interface NavLimits {
  /** The most the NAV may move in one post, in NAV units. */
  maxChange: bigint;
  /** The lowest and highest NAV the desk would accept now. */
  lowest: bigint;
  highest: bigint;
}

/** The range SubscriptionDesk.setNav accepts, worked out the way the contract does. */
export function navLimits(nav: bigint, maxNavChangeBps: bigint): NavLimits {
  const maxChange = (nav * maxNavChangeBps) / BPS_DENOMINATOR;
  const lowest = nav - maxChange;
  // The desk refuses a NAV of zero whatever the limit.
  return { maxChange, lowest: lowest > 0n ? lowest : 1n, highest: nav + maxChange };
}

/** Whether SubscriptionDesk.setNav would accept the new NAV. */
export function navWithinLimit(nav: bigint, newNav: bigint, maxNavChangeBps: bigint): boolean {
  if (newNav <= 0n) return false;
  const change = newNav > nav ? newNav - nav : nav - newNav;
  return change <= navLimits(nav, maxNavChangeBps).maxChange;
}

/**
 * The move from one NAV to another as a signed percentage, for example "+0.04%".
 * Cut off after four decimal places, so a change is never shown as larger than it is.
 */
export function navChangePercent(nav: bigint, newNav: bigint): string {
  if (nav <= 0n) return 'n/a';
  const change = newNav > nav ? newNav - nav : nav - newNav;
  const percent = formatAmount((change * 1_000_000n) / nav, 4, 2, 4);
  return `${newNav > nav ? '+' : newNav < nav ? '-' : ''}${percent}%`;
}

export interface TransferFacts {
  /** The answer from ComplianceRules.canTransfer. */
  ok: boolean;
  code: number;
  /** FundShareToken.paused. */
  paused: boolean;
  /** The sender's shares, and the shares to move. */
  balance: bigint;
  amount: bigint;
}

export interface TransferVerdict {
  /** True when the transfer would go through. */
  allowed: boolean;
  /** What the compliance rules said, in a sentence that names the reason code. */
  rules: string;
  /** Anything else that would stop it. The compliance rules do not look at these. */
  otherProblems: string[];
}

/**
 * Whether a transfer of shares would go through, and why not.
 * canTransfer answers the compliance question only, so the pause and the balance are checked here.
 */
export function assessTransfer(facts: TransferFacts): TransferVerdict {
  const name = REASONS[facts.code]?.name ?? 'unrecognised';
  const rules = facts.ok
    ? 'The compliance rules allow this transfer (reason code 0, OK).'
    : `The compliance rules refuse this transfer. ${reasonText(facts.code)} (Reason code ${facts.code}, ${name}.)`;

  const otherProblems: string[] = [];
  if (facts.paused) otherProblems.push('The share token is paused, so no shares can move until the issuer resumes it.');
  if (facts.amount > facts.balance) otherProblems.push(`The sender holds ${formatSharesExact(facts.balance)} shares, fewer than the amount.`);

  return { allowed: facts.ok && otherProblems.length === 0, rules, otherProblems };
}
