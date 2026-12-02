import { describe, expect, it } from 'vitest';
import { isInvestor, standingNote, standingOf } from '../src/status';

const NOW = 1_780_000_000n;

describe('standingOf', () => {
  it('is Approved while the approval has not reached its expiry', () => {
    expect(standingOf({ approved: true, frozen: false, expiresAt: NOW + 1n }, NOW)).toBe('Approved');
  });

  it('is expired from the expiry second onwards, as ComplianceRules checks it', () => {
    expect(standingOf({ approved: true, frozen: false, expiresAt: NOW }, NOW)).toBe('Approval expired');
    expect(standingOf({ approved: true, frozen: false, expiresAt: NOW - 1n }, NOW)).toBe('Approval expired');
  });

  it('tells a revoked investor from a wallet that was never approved', () => {
    expect(standingOf({ approved: false, frozen: false, expiresAt: NOW + 100n }, NOW)).toBe('Approval revoked');
    expect(standingOf({ approved: false, frozen: true, expiresAt: 0n }, NOW)).toBe('Never approved');
  });
});

describe('standingNote', () => {
  it('puts a freeze before everything else', () => {
    expect(standingNote({ approved: true, frozen: true, expiresAt: NOW + 1n }, NOW)).toContain('Frozen');
  });

  it('says an expired or revoked investor can still redeem', () => {
    expect(standingNote({ approved: true, frozen: false, expiresAt: NOW }, NOW)).toBe('Can redeem only.');
    expect(standingNote({ approved: false, frozen: false, expiresAt: NOW + 1n }, NOW)).toBe('Can redeem only.');
  });

  it('covers the approved and the never-approved cases', () => {
    expect(standingNote({ approved: true, frozen: false, expiresAt: NOW + 1n }, NOW)).toContain('subscribe');
    expect(standingNote({ approved: false, frozen: false, expiresAt: 0n }, NOW)).toBe('Cannot hold shares.');
  });
});

describe('isInvestor', () => {
  it('is true for a wallet the registry has approved, with or without shares', () => {
    expect(isInvestor({ approved: true, shares: 0n })).toBe(true);
    expect(isInvestor({ approved: true, shares: 5n })).toBe(true);
  });

  it('stays true for a wallet whose approval was revoked while it still holds shares to redeem', () => {
    expect(isInvestor({ approved: false, shares: 1n })).toBe(true);
  });

  it('is false for a wallet that is not approved and holds nothing, and when no wallet is connected', () => {
    expect(isInvestor({ approved: false, shares: 0n })).toBe(false);
    expect(isInvestor(null)).toBe(false);
  });
});
