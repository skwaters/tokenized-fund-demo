// Checks the dashboard makes before asking anyone to sign. Pure: no chain access.
//
// None of these replaces a check in the contracts. They exist so that a person learns why an
// action would be refused before paying for a transaction that fails.

import { formatAmount, formatCash, formatDate, formatSharesExact, jurisdictionToText } from './format';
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

export interface NavScale {
  /** Where the accepted range starts and ends along the bar, as percentages of its width. */
  bandStart: number;
  bandEnd: number;
  /** Where the current NAV sits: the middle. */
  current: number;
  /** Where the NAV being tried sits, held at the nearer end when it is beyond the bar. */
  tried: number;
  /** Set when the NAV being tried is too far from the current one to fit on the bar. */
  beyond: 'below' | 'above' | null;
}

/**
 * Places a NAV on a bar that shows the range the desk accepts. The bar is three times the limit
 * wide on each side of the current NAV, so the accepted range is its middle third and a NAV just
 * outside the limit can still be told from one far outside it.
 */
export function navScale(nav: bigint, tried: bigint, maxNavChangeBps: bigint): NavScale {
  const scale = { bandStart: 100 / 3, bandEnd: 200 / 3, current: 50 };
  const half = navLimits(nav, maxNavChangeBps).maxChange * 3n;
  const offset = tried - nav;
  if (offset > half) return { ...scale, tried: 100, beyond: 'above' };
  if (offset < -half) return { ...scale, tried: 0, beyond: 'below' };
  // Here the offset is within the bar, so half is not zero unless the two NAVs are equal.
  return { ...scale, tried: half === 0n ? 50 : 50 + Number((offset * 5_000n) / half) / 100, beyond: null };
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

export type CheckState = 'pass' | 'fail' | 'na';

export interface CheckLine {
  label: string;
  /** "na" where the rules do not make the check, or have nothing to make it on. */
  state: CheckState;
  /** What the registry holds that decides it. */
  detail: string;
  /** The reason code the rules return when this is the first check to fail. Absent where they make no check. */
  code?: number;
}

/** A wallet's record in the registry, with whether the issuer has blocked its jurisdiction. */
export interface PartyRecord {
  approved: boolean;
  frozen: boolean;
  /** Unix seconds. Zero when the wallet has never been approved. */
  expiresAt: bigint;
  /** ISO 3166 alpha-2 country code as bytes2 hex. */
  jurisdiction: string;
  jurisdictionBlocked: boolean;
}

export interface TransferChecks {
  sender: CheckLine[];
  recipient: CheckLine[];
  /** The code the rules return: that of the first check to fail, the sender's before the recipient's, or 0. */
  code: number;
}

function partyChecks(record: PartyRecord, now: bigint, side: 'sender' | 'recipient'): CheckLine[] {
  // The reason codes of ReasonCodes.sol: odd for the sender, even for the recipient.
  const codes = side === 'sender' ? { approved: 1, expired: 3, frozen: 5 } : { approved: 2, expired: 4, frozen: 6 };
  const country = jurisdictionToText(record.jurisdiction);

  // The rules read the expiry only of an approval that stands. A revoked approval keeps its date,
  // but the date no longer decides anything.
  const inDate: CheckLine = !record.approved
    ? { label: 'Approval in date', state: 'na', detail: 'No approval in force', code: codes.expired }
    : now >= record.expiresAt
      ? { label: 'Approval in date', state: 'fail', detail: `Expired ${formatDate(record.expiresAt)}`, code: codes.expired }
      : { label: 'Approval in date', state: 'pass', detail: `Until ${formatDate(record.expiresAt)}`, code: codes.expired };

  // A block on a jurisdiction stops shares arriving there. It does not stop an investor already
  // holding shares from passing them on, so the sender's jurisdiction is not looked at.
  const jurisdiction: CheckLine =
    side === 'sender'
      ? { label: 'Jurisdiction not blocked', state: 'na', detail: 'Not checked for a sender' }
      : record.jurisdictionBlocked
        ? { label: 'Jurisdiction not blocked', state: 'fail', detail: `${country} is blocked by the issuer`, code: 7 }
        : { label: 'Jurisdiction not blocked', state: 'pass', detail: country === '' ? 'None recorded' : country, code: 7 };

  return [
    {
      label: 'Approved investor',
      state: record.approved ? 'pass' : 'fail',
      detail: record.approved ? 'In the identity registry' : record.expiresAt === 0n ? 'Never approved' : 'Approval revoked',
      code: codes.approved,
    },
    inDate,
    {
      label: 'Not frozen',
      state: record.frozen ? 'fail' : 'pass',
      detail: record.frozen ? 'Frozen by the compliance officer' : 'No freeze on the wallet',
      code: codes.frozen,
    },
    jurisdiction,
  ];
}

/**
 * Every check ComplianceRules makes of a transfer between two investors, each with its own
 * answer, worked out from the two registry records the way the contract works it out.
 *
 * The contract stops at the first check that fails and returns that one's code. This lists them
 * all, so that a wallet with two problems shows both, and gives the code the contract would
 * return so that the two can be compared.
 * @param now Unix seconds of the block the records were read at.
 */
export function transferChecks(sender: PartyRecord, recipient: PartyRecord, now: bigint): TransferChecks {
  const lines = { sender: partyChecks(sender, now, 'sender'), recipient: partyChecks(recipient, now, 'recipient') };
  const firstFailure = [...lines.sender, ...lines.recipient].find((line) => line.state === 'fail');
  return { ...lines, code: firstFailure?.code ?? 0 };
}

export type StepState = 'done' | 'next' | 'waiting' | 'blocked';

export interface Step {
  title: string;
  state: StepState;
  /** Where the step stands, in a few words. */
  note: string;
}

export interface SubscribeFacts {
  /** Test USD in the investor's wallet. */
  cash: bigint;
  /** The most Test USD the desk may take from the wallet. */
  allowance: bigint;
  /** Why a subscription would be refused whatever is paid, or null when nothing stands in its way. */
  refusal: string | null;
}

/**
 * Where an investor stands on the way to a subscription: Test USD in the wallet, the desk allowed
 * to take it, then the order itself. The first step still to do is the next one.
 *
 * It is a guide, not a gate. Every form stays usable, and the contracts make their own checks.
 */
export function subscribeSteps(facts: SubscribeFacts): Step[] {
  const funded = facts.cash > 0n;
  const allowed = facts.allowance > 0n;
  // The desk can take no more than the wallet holds and no more than it has been allowed.
  const payable = facts.cash < facts.allowance ? facts.cash : facts.allowance;

  const order: Step =
    facts.refusal !== null
      ? { title: 'Subscribe', state: 'blocked', note: facts.refusal }
      : funded && allowed
        ? { title: 'Subscribe', state: 'next', note: `Ready: up to ${formatCash(payable)} tUSD` }
        : { title: 'Subscribe', state: 'waiting', note: funded ? 'After step 2' : allowed ? 'After step 1' : 'After steps 1 and 2' };

  return [
    {
      title: 'Get Test USD',
      state: funded ? 'done' : 'next',
      note: funded ? `${formatCash(facts.cash)} tUSD in your wallet` : 'None in your wallet yet',
    },
    {
      title: 'Allow the desk to take payment',
      state: allowed ? 'done' : funded ? 'next' : 'waiting',
      note: allowed ? `Up to ${formatCash(facts.allowance)} tUSD` : 'No allowance set',
    },
    order,
  ];
}
