import { describe, expect, it } from 'vitest';
import {
  cashToCover,
  dateToTimestamp,
  formatAmount,
  formatBps,
  formatCash,
  formatDate,
  formatNav,
  formatShares,
  formatSharesExact,
  formatTimestamp,
  jurisdictionToBytes,
  jurisdictionToText,
  largestParts,
  parseAmount,
  ratioBps,
  sharesToCash,
  shortAddress,
} from '../src/format';

describe('formatCash (6 decimals)', () => {
  it('shows whole amounts with two decimal places and thousands separators', () => {
    expect(formatCash(1_000_000_000_000n)).toBe('1,000,000.00');
    expect(formatCash(500_200_000_000n)).toBe('500,200.00');
    expect(formatCash(0n)).toBe('0.00');
    expect(formatCash(999_000_000n)).toBe('999.00');
    expect(formatCash(1_000_000_000n)).toBe('1,000.00');
  });

  it('keeps every decimal place that is not zero, down to one unit', () => {
    expect(formatCash(1n)).toBe('0.000001');
    expect(formatCash(1_500_000n)).toBe('1.50');
    expect(formatCash(1_234_567n)).toBe('1.234567');
    expect(formatCash(250_100_000_001n)).toBe('250,100.000001');
  });
});

describe('formatShares (18 decimals)', () => {
  it('shows whole shares with two decimal places', () => {
    expect(formatShares(1_000_000n * 10n ** 18n)).toBe('1,000,000.00');
    expect(formatShares(250_000n * 10n ** 18n)).toBe('250,000.00');
  });

  it('cuts off after six decimal places and never rounds up', () => {
    // 1,000,000.00 tUSD at NAV 1.000400 buys 999,600.159936025589764094 shares.
    const shares = (1_000_000_000_000n * 10n ** 18n) / 1_000_400n;
    expect(shares).toBe(999_600_159_936_025_589_764_094n);
    expect(formatShares(shares)).toBe('999,600.159936');
    expect(formatSharesExact(shares)).toBe('999,600.159936025589764094');
    expect(formatShares(1_999_999_999_999_999_999n)).toBe('1.999999');
  });

  it('shows the smallest unit exactly', () => {
    expect(formatSharesExact(1n)).toBe('0.000000000000000001');
    expect(formatShares(1n)).toBe('0.00');
  });
});

describe('formatNav', () => {
  it('always shows six decimal places', () => {
    expect(formatNav(1_000_000n)).toBe('1.000000');
    expect(formatNav(1_000_400n)).toBe('1.000400');
    expect(formatNav(990_000n)).toBe('0.990000');
    expect(formatNav(10_000_400n)).toBe('10.000400');
  });
});

describe('formatBps', () => {
  it('writes basis points as a percentage', () => {
    expect(formatBps(100n)).toBe('1%');
    expect(formatBps(25n)).toBe('0.25%');
    expect(formatBps(150n)).toBe('1.5%');
    expect(formatBps(10_000n)).toBe('100%');
    expect(formatBps(1n)).toBe('0.01%');
  });
});

describe('formatAmount', () => {
  it('handles negative values', () => {
    expect(formatAmount(-1_500_000n, 6, 2, 6)).toBe('-1.50');
  });
});

describe('parseAmount', () => {
  it('reads plain and comma-grouped decimals into base units', () => {
    expect(parseAmount('1000000', 6)).toBe(1_000_000_000_000n);
    expect(parseAmount('1,000,000.50', 6)).toBe(1_000_000_500_000n);
    expect(parseAmount(' 0.000001 ', 6)).toBe(1n);
    expect(parseAmount('.5', 6)).toBe(500_000n);
    expect(parseAmount('1.', 6)).toBe(1_000_000n);
    expect(parseAmount('250000', 18)).toBe(250_000n * 10n ** 18n);
    expect(parseAmount('1.000400', 6)).toBe(1_000_400n);
  });

  it('refuses more decimal places than the token has, without rounding', () => {
    expect(parseAmount('0.0000001', 6)).toBeNull();
    expect(parseAmount('1.1234567', 6)).toBeNull();
  });

  it('refuses anything that is not a non-negative decimal number', () => {
    for (const bad of ['', ' ', '.', '-1', '+1', '1e6', '0x10', 'abc', '1.2.3', '1 000', '１']) {
      expect(parseAmount(bad, 6), bad).toBeNull();
    }
  });

  it('round-trips with formatCash', () => {
    for (const value of [0n, 1n, 999_999n, 1_000_000n, 500_200_000_000n, 10_000_000_000_000n]) {
      expect(parseAmount(formatCash(value), 6)).toBe(value);
    }
  });
});

describe('share and cash conversions', () => {
  it('values shares at a NAV, rounding down as the desk does', () => {
    expect(sharesToCash(500_000n * 10n ** 18n, 1_000_400n)).toBe(500_200_000_000n);
    expect(sharesToCash(1n, 1_000_400n)).toBe(0n);
    expect(sharesToCash(999_600_159_936_025_589_764_094n, 1_000_400n)).toBe(999_999_999_999n);
  });

  it('works out the cash needed to cover every share, rounding up', () => {
    expect(cashToCover(1_000_000n * 10n ** 18n, 1_000_400n)).toBe(1_000_400_000_000n);
    expect(cashToCover(1n, 1_000_400n)).toBe(1n);
    expect(cashToCover(0n, 1_000_400n)).toBe(0n);
  });
});

describe('addresses and dates', () => {
  it('shortens an address to its first and last characters', () => {
    expect(shortAddress('0xF6f5247E6C6Ac3865765D2CBf166a6DCF3C2326C')).toBe('0xF6f5…326C');
  });

  it('writes times in UTC', () => {
    expect(formatTimestamp(1_780_000_000)).toBe('2026-05-28 20:26 UTC');
    expect(formatTimestamp(1_780_000_000n)).toBe('2026-05-28 20:26 UTC');
    expect(formatDate(1_780_000_000)).toBe('2026-05-28');
    expect(formatTimestamp(Number.NaN)).toBe('unknown');
  });

  it('reads a date as the end of that day in UTC', () => {
    expect(dateToTimestamp('2026-05-28')).toBe(1_780_012_799n);
    expect(formatTimestamp(dateToTimestamp('2027-12-02')!)).toBe('2027-12-02 23:59 UTC');
    expect(dateToTimestamp('28/05/2026')).toBeNull();
    expect(dateToTimestamp('2026-13-40')).toBeNull();
    expect(dateToTimestamp('')).toBeNull();
  });
});

describe('jurisdictions', () => {
  it('turns a typed country code into the two bytes the contracts store, in upper case', () => {
    expect(jurisdictionToBytes('US')).toBe('0x5553');
    expect(jurisdictionToBytes('us')).toBe('0x5553');
    expect(jurisdictionToBytes(' gb ')).toBe('0x4742');
    expect(jurisdictionToBytes('AZ')).toBe('0x415a');
  });

  it('refuses anything that is not two letters', () => {
    for (const bad of ['', 'U', 'USA', 'U1', '12', 'U S', 'ÜS']) expect(jurisdictionToBytes(bad), bad).toBeNull();
  });

  it('reads the stored bytes back as text', () => {
    expect(jurisdictionToText('0x5553')).toBe('US');
    expect(jurisdictionToText('0x4742')).toBe('GB');
    expect(jurisdictionToText('0x0000')).toBe('');
    expect(jurisdictionToText('not bytes')).toBe('');
  });

  it('shows raw bytes for anything that is not two upper-case letters, so it is noticed', () => {
    expect(jurisdictionToText('0x7573')).toBe('0x7573');
    expect(jurisdictionToText('0x5500')).toBe('0x5500');
  });
});

describe('ratioBps', () => {
  it('gives one amount as a share of another in basis points', () => {
    expect(ratioBps(250_000n * 10n ** 18n, 500_000n * 10n ** 18n)).toBe(5_000n);
    expect(ratioBps(500_200_000_000n, 500_200_000_000n)).toBe(10_000n);
    expect(ratioBps(0n, 5n)).toBe(0n);
  });

  it('rounds down, so a share is never overstated', () => {
    expect(ratioBps(1n, 3n)).toBe(3_333n);
    expect(ratioBps(2n, 3n)).toBe(6_666n);
    // One unit short of covering everything is not shown as 100%.
    expect(ratioBps(999_999n, 1_000_000n)).toBe(9_999n);
  });

  it('can exceed the whole, as when the desk holds more cash than it owes', () => {
    expect(ratioBps(3n, 2n)).toBe(15_000n);
  });

  it('has no answer when there is no whole', () => {
    expect(ratioBps(0n, 0n)).toBeNull();
    expect(ratioBps(5n, 0n)).toBeNull();
  });
});

describe('largestParts', () => {
  const others = (count: number) => `${count} others`;

  it('gives each part its share of the whole, largest first', () => {
    const parts = [
      { label: 'small', amount: 100n },
      { label: 'large', amount: 600n },
      { label: 'middle', amount: 300n },
    ];
    expect(largestParts(parts, 5, others)).toEqual([
      { label: 'large', bps: 6000n, rest: false },
      { label: 'middle', bps: 3000n, rest: false },
      { label: 'small', bps: 1000n, rest: false },
    ]);
  });

  it('leaves out parts of zero, such as a registered wallet with no shares', () => {
    const parts = [
      { label: 'bank', amount: 250_000n * 10n ** 18n },
      { label: 'frozen wallet', amount: 0n },
      { label: 'new wallet', amount: 250_000n * 10n ** 18n },
    ];
    expect(largestParts(parts, 5, others)).toEqual([
      { label: 'bank', bps: 5000n, rest: false },
      { label: 'new wallet', bps: 5000n, rest: false },
    ]);
  });

  it('adds everything after the largest few together as one entry', () => {
    const parts = [50n, 20n, 15n, 10n, 5n].map((amount, index) => ({ label: `wallet ${index}`, amount }));
    expect(largestParts(parts, 2, others)).toEqual([
      { label: 'wallet 0', bps: 5000n, rest: false },
      { label: 'wallet 1', bps: 2000n, rest: false },
      { label: '3 others', bps: 3000n, rest: true },
    ]);
  });

  it('rounds each share down', () => {
    const parts = [1n, 1n, 1n].map((amount, index) => ({ label: `wallet ${index}`, amount }));
    expect(largestParts(parts, 5, others).map((part) => part.bps)).toEqual([3333n, 3333n, 3333n]);
  });

  it('is empty when there is nothing to divide', () => {
    expect(largestParts([], 5, others)).toEqual([]);
    expect(largestParts([{ label: 'bank', amount: 0n }], 5, others)).toEqual([]);
  });
});
