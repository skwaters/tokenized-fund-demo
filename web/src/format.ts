// Number, address, date and country-code formatting. Pure functions, no chain access.
//
// Units, as in SubscriptionDesk.sol:
//   cash (tUSD) has 6 decimals, shares (STF) have 18, NAV has 6 (tUSD per whole share).
// Amounts are bigint throughout. They are never converted to floating point, which cannot hold
// 18 decimals exactly.

export const CASH_DECIMALS = 6;
export const SHARE_DECIMALS = 18;
export const NAV_DECIMALS = 6;
export const SHARE_UNIT = 10n ** 18n;

/**
 * A fixed-point amount as text with thousands separators.
 * Digits beyond maxDp are cut off, not rounded up, so the display never shows more than is there.
 * Trailing zeros are dropped down to minDp.
 */
export function formatAmount(value: bigint, decimals: number, minDp: number, maxDp: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  let fraction = digits.slice(digits.length - decimals).slice(0, maxDp);
  while (fraction.length > minDp && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  fraction = fraction.padEnd(minDp, '0');

  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (negative ? '-' : '') + grouped + (fraction.length > 0 ? '.' + fraction : '');
}

/** Cash in tUSD: at least 2 decimal places, up to all 6. 1_000_000_000_000n -> "1,000,000.00". */
export function formatCash(units: bigint): string {
  return formatAmount(units, CASH_DECIMALS, 2, CASH_DECIMALS);
}

/** Shares: at least 2 decimal places, at most 6. Use formatSharesExact where every digit matters. */
export function formatShares(units: bigint): string {
  return formatAmount(units, SHARE_DECIMALS, 2, 6);
}

/** Shares with all 18 decimal places available, for tooltips and the CSV export. */
export function formatSharesExact(units: bigint): string {
  return formatAmount(units, SHARE_DECIMALS, 2, SHARE_DECIMALS);
}

/** NAV always shows its 6 decimal places: 1_000_400n -> "1.000400". */
export function formatNav(nav: bigint): string {
  return formatAmount(nav, NAV_DECIMALS, NAV_DECIMALS, NAV_DECIMALS);
}

/** Basis points as a percentage: 100n -> "1%", 25n -> "0.25%". */
export function formatBps(bps: bigint): string {
  return formatAmount(bps, 2, 0, 2) + '%';
}

/**
 * One amount as a share of another, in basis points, rounded down: 250 of 500 -> 5000n.
 * Null when there is no whole to be a share of.
 */
export function ratioBps(part: bigint, whole: bigint): bigint | null {
  return whole === 0n ? null : (part * 10_000n) / whole;
}

export interface Part {
  label: string;
  amount: bigint;
}

export interface PartShare {
  label: string;
  /** The part's share of the whole, in basis points, rounded down. */
  bps: bigint;
  /** True for the one entry that stands for every part beyond the largest few. */
  rest: boolean;
}

/**
 * The parts of a whole as shares of it, largest first. Parts of zero are left out.
 * After the largest `keep`, the remaining parts are added together into one entry, because a bar
 * can only show a few pieces that a reader can tell apart.
 * @param restLabel Names that entry, given how many parts it stands for.
 */
export function largestParts(parts: readonly Part[], keep: number, restLabel: (count: number) => string): PartShare[] {
  const present = parts.filter((part) => part.amount > 0n);
  const whole = present.reduce((sum, part) => sum + part.amount, 0n);
  if (whole === 0n) return [];

  const sorted = [...present].sort((a, b) => (a.amount === b.amount ? 0 : a.amount < b.amount ? 1 : -1));
  const share = (amount: bigint) => (amount * 10_000n) / whole;

  const shares: PartShare[] = sorted.slice(0, keep).map((part) => ({ label: part.label, bps: share(part.amount), rest: false }));
  const others = sorted.slice(keep);
  if (others.length > 0) {
    const amount = others.reduce((sum, part) => sum + part.amount, 0n);
    shares.push({ label: restLabel(others.length), bps: share(amount), rest: true });
  }
  return shares;
}

/**
 * Reads an amount typed by a person, for example "1,000,000.50", into base units.
 * Returns null for anything that is not a plain non-negative decimal number, or that has more
 * decimal places than the token can hold. Nothing is rounded.
 */
export function parseAmount(text: string, decimals: number): bigint | null {
  const cleaned = text.trim().replace(/,/g, '');
  if (!/^\d+(\.\d*)?$/.test(cleaned) && !/^\.\d+$/.test(cleaned)) return null;
  const [whole = '', fraction = ''] = cleaned.split('.');
  if (fraction.length > decimals) return null;
  return BigInt((whole === '' ? '0' : whole) + fraction.padEnd(decimals, '0'));
}

/** The cash value of shares at a NAV, rounded down as SubscriptionDesk does. */
export function sharesToCash(shares: bigint, nav: bigint): bigint {
  return (shares * nav) / SHARE_UNIT;
}

/** The cash needed to pay every share at a NAV, rounded up. */
export function cashToCover(shares: bigint, nav: bigint): bigint {
  return (shares * nav + SHARE_UNIT - 1n) / SHARE_UNIT;
}

/** "0xF6f5247E6C6Ac3865765D2CBf166a6DCF3C2326C" -> "0xF6f5…326C". */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Unix seconds as "2026-12-02 15:04 UTC". Always UTC, so two readers never see two times. */
export function formatTimestamp(seconds: bigint | number): string {
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return 'unknown';
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Unix seconds as "2026-12-02". */
export function formatDate(seconds: bigint | number): string {
  const date = new Date(Number(seconds) * 1000);
  return Number.isNaN(date.getTime()) ? 'unknown' : date.toISOString().slice(0, 10);
}

/** "2027-12-02" from a date input -> Unix seconds at the end of that day in UTC, or null. */
export function dateToTimestamp(text: string): bigint | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const ms = Date.parse(`${text}T23:59:59Z`);
  return Number.isNaN(ms) ? null : BigInt(ms / 1000);
}

/**
 * A country code typed by a person -> the bytes2 the contracts store, for example "us" -> "0x5553".
 * The contracts accept two upper-case letters only, so lower case is raised here. Anything that is
 * not two letters returns null.
 */
export function jurisdictionToBytes(text: string): `0x${string}` | null {
  const code = text.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return `0x${code.charCodeAt(0).toString(16)}${code.charCodeAt(1).toString(16)}`;
}

/** The bytes2 the contracts store -> text, for example "0x5553" -> "US". Empty when never set. */
export function jurisdictionToText(bytes: string): string {
  if (!/^0x[0-9a-fA-F]{4}$/.test(bytes)) return '';
  const first = parseInt(bytes.slice(2, 4), 16);
  const second = parseInt(bytes.slice(4, 6), 16);
  if (first === 0 && second === 0) return '';
  const isLetter = (c: number) => c >= 65 && c <= 90;
  // Should not happen with the deployed contracts. Show the raw bytes so that it is noticed.
  if (!isLetter(first) || !isLetter(second)) return bytes;
  return String.fromCharCode(first, second);
}
