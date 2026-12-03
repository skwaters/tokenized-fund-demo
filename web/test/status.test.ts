import { describe, expect, it } from 'vitest';
import { canReceiveShares, expiryNote, isInvestor, receiveRefusal, standingNote, standingOf, summariseRegistry } from '../src/status';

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

describe('a blocked jurisdiction', () => {
  const blocked = { approved: true, frozen: false, expiresAt: NOW + 1n, jurisdictionBlocked: true };

  it('stops an approved wallet receiving but not sending or redeeming, as ComplianceRules has it', () => {
    expect(standingOf(blocked, NOW)).toBe('Approved');
    expect(standingNote(blocked, NOW)).toBe('Jurisdiction blocked: can transfer out and redeem, but cannot subscribe or receive.');
    expect(canReceiveShares(blocked, NOW)).toBe(false);
  });

  it('changes nothing for a wallet that could not receive anyway', () => {
    expect(standingNote({ ...blocked, frozen: true }, NOW)).toContain('Frozen');
    expect(standingNote({ ...blocked, expiresAt: NOW }, NOW)).toBe('Can redeem only.');
  });
});

describe('canReceiveShares', () => {
  it('is true only for an approved, unexpired, unfrozen wallet in a jurisdiction that is not blocked', () => {
    expect(canReceiveShares({ approved: true, frozen: false, expiresAt: NOW + 1n }, NOW)).toBe(true);
    expect(canReceiveShares({ approved: true, frozen: true, expiresAt: NOW + 1n }, NOW)).toBe(false);
    expect(canReceiveShares({ approved: true, frozen: false, expiresAt: NOW }, NOW)).toBe(false);
    expect(canReceiveShares({ approved: false, frozen: false, expiresAt: NOW + 1n }, NOW)).toBe(false);
    expect(canReceiveShares({ approved: false, frozen: false, expiresAt: 0n }, NOW)).toBe(false);
  });
});

describe('receiveRefusal', () => {
  const good = { approved: true, frozen: false, expiresAt: NOW + 1n };

  it('has nothing to say about a wallet that passes every recipient check', () => {
    expect(receiveRefusal(good, NOW)).toBeNull();
  });

  it('gives the first reason ComplianceRules would, in the order it checks', () => {
    expect(receiveRefusal({ approved: false, frozen: false, expiresAt: 0n }, NOW)).toBe('This wallet has not been approved');
    expect(receiveRefusal({ ...good, approved: false }, NOW)).toBe('This wallet’s approval was revoked');
    expect(receiveRefusal({ ...good, expiresAt: NOW }, NOW)).toBe('This wallet’s approval has expired');
    expect(receiveRefusal({ ...good, frozen: true }, NOW)).toBe('This wallet is frozen');
    expect(receiveRefusal({ ...good, jurisdictionBlocked: true }, NOW)).toBe('This wallet’s jurisdiction is blocked');
    // Expired and frozen: the expiry is checked first.
    expect(receiveRefusal({ ...good, expiresAt: NOW, frozen: true, jurisdictionBlocked: true }, NOW)).toBe('This wallet’s approval has expired');
    expect(receiveRefusal({ ...good, frozen: true, jurisdictionBlocked: true }, NOW)).toBe('This wallet is frozen');
  });

  it('agrees with canReceiveShares', () => {
    for (const record of [good, { ...good, frozen: true }, { ...good, expiresAt: NOW }, { ...good, jurisdictionBlocked: true }]) {
      expect(canReceiveShares(record, NOW)).toBe(receiveRefusal(record, NOW) === null);
    }
  });
});

describe('expiryNote', () => {
  const DAY = 86_400n;

  it('counts whole days to the expiry by the chain’s clock', () => {
    expect(expiryNote(NOW + 365n * DAY, NOW)).toEqual({ text: 'in 365 days', soon: false });
    expect(expiryNote(NOW + 365n * DAY - 1n, NOW)).toEqual({ text: 'in 364 days', soon: false });
    expect(expiryNote(NOW + DAY, NOW)).toEqual({ text: 'in 1 day', soon: true });
    expect(expiryNote(NOW + 1n, NOW)).toEqual({ text: 'in less than a day', soon: true });
  });

  it('marks an approval that lapses within 30 days', () => {
    expect(expiryNote(NOW + 30n * DAY, NOW)?.soon).toBe(true);
    expect(expiryNote(NOW + 30n * DAY + 1n, NOW)?.soon).toBe(false);
  });

  it('says how long ago an approval lapsed, from the expiry second onwards', () => {
    expect(expiryNote(NOW, NOW)).toEqual({ text: 'expired today', soon: false });
    expect(expiryNote(NOW - DAY, NOW)).toEqual({ text: 'expired 1 day ago', soon: false });
    expect(expiryNote(NOW - 10n * DAY, NOW)).toEqual({ text: 'expired 10 days ago', soon: false });
  });

  it('has nothing to say when no expiry was ever set', () => {
    expect(expiryNote(0n, NOW)).toBeNull();
  });
});

describe('summariseRegistry', () => {
  const DAY = 86_400n;

  it('counts the registry as it stands after the walkthrough', () => {
    const year = NOW + 365n * DAY;
    const records = [
      { approved: true, frozen: false, expiresAt: year },
      { approved: true, frozen: true, expiresAt: year },
      { approved: true, frozen: false, expiresAt: year },
    ];
    expect(summariseRegistry(records, NOW)).toEqual({ wallets: 3, canReceive: 2, frozen: 1, expiringSoon: 0, nextExpiry: year });
  });

  it('counts only approvals still in force as expiring soon, and finds the nearest', () => {
    const records = [
      { approved: true, frozen: false, expiresAt: NOW + 10n * DAY },
      { approved: true, frozen: false, expiresAt: NOW + 200n * DAY, jurisdictionBlocked: true },
      { approved: true, frozen: false, expiresAt: NOW - DAY },
      { approved: false, frozen: false, expiresAt: NOW + 5n * DAY },
      { approved: false, frozen: false, expiresAt: 0n },
    ];
    expect(summariseRegistry(records, NOW)).toEqual({ wallets: 5, canReceive: 1, frozen: 0, expiringSoon: 1, nextExpiry: NOW + 10n * DAY });
  });

  it('has no next expiry when no approval is in force', () => {
    expect(summariseRegistry([], NOW)).toEqual({ wallets: 0, canReceive: 0, frozen: 0, expiringSoon: 0, nextExpiry: null });
  });
});
