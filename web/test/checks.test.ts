import { describe, expect, it } from 'vitest';
import { assessTransfer, navChangePercent, navLimits, navWithinLimit } from '../src/checks';

const SHARE = 10n ** 18n;

describe('navLimits', () => {
  it('gives the range the desk accepts at the launch NAV with a 1% limit', () => {
    expect(navLimits(1_000_000n, 100n)).toEqual({ maxChange: 10_000n, lowest: 990_000n, highest: 1_010_000n });
  });

  it('rounds the allowed change down, as the contract does', () => {
    // 1.000400 * 1% = 0.010004 exactly; 1.000450 * 0.25% = 0.002501125, which is cut to 0.002501.
    expect(navLimits(1_000_400n, 100n)).toEqual({ maxChange: 10_004n, lowest: 990_396n, highest: 1_010_404n });
    expect(navLimits(1_000_450n, 25n).maxChange).toBe(2_501n);
  });

  it('never offers a NAV of zero, which the desk refuses', () => {
    expect(navLimits(1_000_000n, 10_000n).lowest).toBe(1n);
  });
});

describe('navWithinLimit', () => {
  it('accepts a move of exactly the limit and refuses one unit more, in both directions', () => {
    expect(navWithinLimit(1_000_000n, 1_010_000n, 100n)).toBe(true);
    expect(navWithinLimit(1_000_000n, 1_010_001n, 100n)).toBe(false);
    expect(navWithinLimit(1_000_000n, 990_000n, 100n)).toBe(true);
    expect(navWithinLimit(1_000_000n, 989_999n, 100n)).toBe(false);
  });

  it('refuses the typing mistake the limit exists for: 10.0004 instead of 1.0004', () => {
    expect(navWithinLimit(1_000_000n, 10_000_400n, 100n)).toBe(false);
  });

  it('accepts an unchanged NAV and refuses zero', () => {
    expect(navWithinLimit(1_000_400n, 1_000_400n, 100n)).toBe(true);
    expect(navWithinLimit(1_000_000n, 0n, 10_000n)).toBe(false);
  });
});

describe('navChangePercent', () => {
  it('writes the move as a signed percentage', () => {
    expect(navChangePercent(1_000_000n, 1_000_400n)).toBe('+0.04%');
    expect(navChangePercent(1_000_400n, 1_000_000n)).toBe('-0.0399%');
    expect(navChangePercent(1_000_000n, 1_000_000n)).toBe('0.00%');
    expect(navChangePercent(1_000_000n, 10_000_400n)).toBe('+900.04%');
  });

  it('does not divide by a NAV of zero', () => {
    expect(navChangePercent(0n, 1_000_000n)).toBe('n/a');
  });
});

describe('assessTransfer', () => {
  const base = { ok: true, code: 0, paused: false, balance: 250_000n * SHARE, amount: 100n * SHARE };

  it('allows a transfer the rules allow, with the token running and enough shares', () => {
    expect(assessTransfer(base)).toEqual({
      allowed: true,
      rules: 'The compliance rules allow this transfer (reason code 0, OK).',
      otherProblems: [],
    });
  });

  it('gives the reason in words, with its code and name, when the rules refuse', () => {
    const verdict = assessTransfer({ ...base, ok: false, code: 2 });
    expect(verdict.allowed).toBe(false);
    expect(verdict.rules).toBe(
      'The compliance rules refuse this transfer. The recipient is not an approved investor. (Reason code 2, RECIPIENT_NOT_APPROVED.)',
    );
  });

  it('reports a pause, which the compliance rules do not look at', () => {
    const verdict = assessTransfer({ ...base, paused: true });
    expect(verdict.allowed).toBe(false);
    expect(verdict.otherProblems).toEqual(['The share token is paused, so no shares can move until the issuer resumes it.']);
  });

  it('reports a balance that is too small, which the compliance rules do not look at', () => {
    const verdict = assessTransfer({ ...base, balance: 99n * SHARE + 1n });
    expect(verdict.allowed).toBe(false);
    expect(verdict.otherProblems).toEqual(['The sender holds 99.000000000000000001 shares, fewer than the amount.']);
  });

  it('allows moving the whole balance', () => {
    expect(assessTransfer({ ...base, amount: base.balance }).allowed).toBe(true);
  });

  it('does not hide a reason code it does not know', () => {
    const verdict = assessTransfer({ ...base, ok: false, code: 9 });
    expect(verdict.allowed).toBe(false);
    expect(verdict.rules).toContain('unrecognised reason code 9');
  });
});
