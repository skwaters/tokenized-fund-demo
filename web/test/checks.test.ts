import { describe, expect, it } from 'vitest';
import {
  assessTransfer,
  navChangePercent,
  navLimits,
  navScale,
  navWithinLimit,
  subscribeSteps,
  transferChecks,
  type PartyRecord,
} from '../src/checks';
import { REASONS } from '../src/reasons';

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

describe('subscribeSteps', () => {
  const TUSD = 1_000_000n;
  const states = (cash: bigint, allowance: bigint, refusal: string | null = null) =>
    subscribeSteps({ cash, allowance, refusal }).map((step) => step.state);

  it('starts at the faucet, with the other two steps waiting on it', () => {
    expect(subscribeSteps({ cash: 0n, allowance: 0n, refusal: null })).toEqual([
      { title: 'Get Test USD', state: 'next', note: 'None in your wallet yet' },
      { title: 'Allow the desk to take payment', state: 'waiting', note: 'No allowance set' },
      { title: 'Subscribe', state: 'waiting', note: 'After steps 1 and 2' },
    ]);
  });

  it('moves on to the allowance once the wallet holds Test USD', () => {
    expect(subscribeSteps({ cash: 1_000_000n * TUSD, allowance: 0n, refusal: null })).toEqual([
      { title: 'Get Test USD', state: 'done', note: '1,000,000.00 tUSD in your wallet' },
      { title: 'Allow the desk to take payment', state: 'next', note: 'No allowance set' },
      { title: 'Subscribe', state: 'waiting', note: 'After step 2' },
    ]);
  });

  it('is ready for the order when both are in place, up to the smaller of the two', () => {
    const ready = subscribeSteps({ cash: 1_000_000n * TUSD, allowance: 400_000n * TUSD, refusal: null });
    expect(ready.map((step) => step.state)).toEqual(['done', 'done', 'next']);
    expect(ready[1]?.note).toBe('Up to 400,000.00 tUSD');
    expect(ready[2]?.note).toBe('Ready: up to 400,000.00 tUSD');
    expect(subscribeSteps({ cash: 250n * TUSD, allowance: 400_000n * TUSD, refusal: null })[2]?.note).toBe('Ready: up to 250.00 tUSD');
  });

  it('copes with an allowance set before any Test USD was minted', () => {
    const steps = subscribeSteps({ cash: 0n, allowance: 5n * TUSD, refusal: null });
    expect(steps.map((step) => step.state)).toEqual(['next', 'done', 'waiting']);
    expect(steps[2]?.note).toBe('After step 1');
  });

  it('never has more than one next step', () => {
    for (const cash of [0n, TUSD]) {
      for (const allowance of [0n, TUSD]) {
        expect(states(cash, allowance).filter((state) => state === 'next')).toHaveLength(1);
      }
    }
  });

  it('marks the order as not available, with the reason, when it would be refused whatever is paid', () => {
    const steps = subscribeSteps({ cash: TUSD, allowance: TUSD, refusal: 'The share token is paused' });
    expect(steps[2]).toEqual({ title: 'Subscribe', state: 'blocked', note: 'The share token is paused' });
    // The faucet and the allowance are not the fund's to stop, and still work.
    expect(steps.slice(0, 2).map((step) => step.state)).toEqual(['done', 'done']);
    expect(states(0n, 0n, 'This wallet is frozen')).toEqual(['next', 'waiting', 'blocked']);
  });
});

describe('transferChecks', () => {
  const NOW = 1_800_000_000n;
  const good: PartyRecord = { approved: true, frozen: false, expiresAt: NOW + 86_400n, jurisdiction: '0x5553', jurisdictionBlocked: false };
  const never: PartyRecord = { approved: false, frozen: false, expiresAt: 0n, jurisdiction: '0x0000', jurisdictionBlocked: false };
  const states = (lines: { state: string }[]) => lines.map((line) => line.state);

  /** ComplianceRules._senderCode and _recipientCode, line for line, to hold the list above to the contract's order. */
  function contractCode(sender: PartyRecord, recipient: PartyRecord): number {
    if (!sender.approved) return 1;
    if (NOW >= sender.expiresAt) return 3;
    if (sender.frozen) return 5;
    if (!recipient.approved) return 2;
    if (NOW >= recipient.expiresAt) return 4;
    if (recipient.frozen) return 6;
    if (recipient.jurisdictionBlocked) return 7;
    return 0;
  }

  it('passes every check between two approved investors, and does not check the sender’s jurisdiction', () => {
    const checks = transferChecks(good, { ...good, jurisdiction: '0x4742' }, NOW);
    expect(checks.code).toBe(0);
    expect(states(checks.sender)).toEqual(['pass', 'pass', 'pass', 'na']);
    expect(states(checks.recipient)).toEqual(['pass', 'pass', 'pass', 'pass']);
    expect(checks.sender.map((line) => line.detail)).toEqual([
      'In the identity registry',
      'Until 2027-01-16',
      'No freeze on the wallet',
      'Not checked for a sender',
    ]);
    expect(checks.recipient[3]?.detail).toBe('GB');
  });

  it('refuses a wallet that was never approved, with no expiry to check', () => {
    const checks = transferChecks(good, never, NOW);
    expect(checks.code).toBe(2);
    expect(checks.recipient.map((line) => [line.state, line.detail])).toEqual([
      ['fail', 'Never approved'],
      ['na', 'No approval in force'],
      ['pass', 'No freeze on the wallet'],
      ['pass', 'None recorded'],
    ]);
  });

  it('tells a revoked approval from one that never was, and does not read the date it left behind', () => {
    const revoked = { ...good, approved: false };
    const checks = transferChecks(revoked, good, NOW);
    expect(checks.code).toBe(1);
    expect(checks.sender[0]?.detail).toBe('Approval revoked');
    expect(checks.sender[1]?.state).toBe('na');
  });

  it('treats an approval as expired from its expiry second onwards', () => {
    expect(transferChecks({ ...good, expiresAt: NOW }, good, NOW).code).toBe(3);
    expect(transferChecks({ ...good, expiresAt: NOW + 1n }, good, NOW).code).toBe(0);
    expect(transferChecks(good, { ...good, expiresAt: NOW }, NOW).recipient[1]).toEqual({
      label: 'Approval in date',
      state: 'fail',
      detail: 'Expired 2027-01-15',
      code: 4,
    });
  });

  it('shows every failure but reports the first, the sender’s before the recipient’s', () => {
    const checks = transferChecks({ ...good, frozen: true }, { ...good, frozen: true, jurisdiction: '0x4b50', jurisdictionBlocked: true }, NOW);
    expect(checks.code).toBe(5);
    expect(states(checks.sender)).toEqual(['pass', 'pass', 'fail', 'na']);
    expect(states(checks.recipient)).toEqual(['pass', 'pass', 'fail', 'fail']);
    expect(checks.recipient[3]?.detail).toBe('KP is blocked by the issuer');
  });

  it('ignores a block on the sender’s jurisdiction, so that an investor can still pass shares on', () => {
    expect(transferChecks({ ...good, jurisdictionBlocked: true }, good, NOW).code).toBe(0);
    expect(transferChecks(good, { ...good, jurisdictionBlocked: true }, NOW).code).toBe(7);
  });

  it('names each check’s code as the contract names it', () => {
    const checks = transferChecks(good, good, NOW);
    expect(checks.sender.map((line) => (line.code === undefined ? null : REASONS[line.code]?.name))).toEqual([
      'SENDER_NOT_APPROVED',
      'SENDER_APPROVAL_EXPIRED',
      'SENDER_FROZEN',
      null,
    ]);
    expect(checks.recipient.map((line) => (line.code === undefined ? null : REASONS[line.code]?.name))).toEqual([
      'RECIPIENT_NOT_APPROVED',
      'RECIPIENT_APPROVAL_EXPIRED',
      'RECIPIENT_FROZEN',
      'RECIPIENT_JURISDICTION_BLOCKED',
    ]);
  });

  it('returns the code the contract would for every combination of the two records', () => {
    const records: PartyRecord[] = [];
    for (const approved of [true, false]) {
      for (const frozen of [true, false]) {
        for (const expiresAt of [0n, NOW - 1n, NOW, NOW + 1n]) {
          for (const jurisdictionBlocked of [true, false]) {
            records.push({ approved, frozen, expiresAt, jurisdiction: '0x4742', jurisdictionBlocked });
          }
        }
      }
    }
    expect(records).toHaveLength(32);
    for (const sender of records) {
      for (const recipient of records) {
        expect(transferChecks(sender, recipient, NOW).code).toBe(contractCode(sender, recipient));
      }
    }
  });
});

describe('navScale', () => {
  const NAV = 1_000_400n;
  const LIMIT = 100n; // 1%, so the most the NAV can move is 10,004 units

  it('puts the accepted range in the middle third and the current NAV at the centre', () => {
    const scale = navScale(NAV, NAV, LIMIT);
    expect(scale.bandStart).toBeCloseTo(33.33, 2);
    expect(scale.bandEnd).toBeCloseTo(66.67, 2);
    expect(scale).toMatchObject({ current: 50, tried: 50, beyond: null });
  });

  it('puts the limits at the edges of the range', () => {
    const { lowest, highest } = navLimits(NAV, LIMIT);
    expect(navScale(NAV, highest, LIMIT).tried).toBeCloseTo(66.66, 1);
    expect(navScale(NAV, lowest, LIMIT).tried).toBeCloseTo(33.34, 1);
  });

  it('shows a day’s move as barely off the centre', () => {
    const scale = navScale(NAV, NAV + 50n, LIMIT);
    expect(scale.tried).toBeGreaterThan(50);
    expect(scale.tried).toBeLessThan(50.1);
  });

  it('keeps a NAV just outside the limit on the bar', () => {
    expect(navScale(NAV, NAV + 20_000n, LIMIT)).toMatchObject({ beyond: null });
    expect(navScale(NAV, NAV + 30_012n, LIMIT)).toMatchObject({ tried: 100, beyond: null });
  });

  it('holds a NAV far outside the limit at the nearer end and says so', () => {
    expect(navScale(NAV, NAV * 10n, LIMIT)).toMatchObject({ tried: 100, beyond: 'above' });
    expect(navScale(NAV, 1n, LIMIT)).toMatchObject({ tried: 0, beyond: 'below' });
  });

  it('copes with a limit of zero, where only the current NAV is accepted', () => {
    expect(navScale(NAV, NAV, 0n)).toMatchObject({ tried: 50, beyond: null });
    expect(navScale(NAV, NAV + 1n, 0n)).toMatchObject({ tried: 100, beyond: 'above' });
    expect(navScale(NAV, NAV - 1n, 0n)).toMatchObject({ tried: 0, beyond: 'below' });
  });
});
