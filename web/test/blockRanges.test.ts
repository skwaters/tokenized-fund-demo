import { describe, expect, it } from 'vitest';
import { blockRanges, resumeFrom, settledBlock } from '../src/blockRanges';

describe('blockRanges', () => {
  it('returns one piece when the range fits', () => {
    expect(blockRanges(100n, 199n, 100n)).toEqual([[100n, 199n]]);
    expect(blockRanges(7n, 7n, 40_000n)).toEqual([[7n, 7n]]);
  });

  it('cuts a longer range into consecutive pieces with a shorter last piece', () => {
    expect(blockRanges(100n, 349n, 100n)).toEqual([
      [100n, 199n],
      [200n, 299n],
      [300n, 349n],
    ]);
  });

  it('returns nothing when there is nothing to read', () => {
    expect(blockRanges(200n, 199n, 100n)).toEqual([]);
  });

  it('covers every block exactly once and never asks for more than the size', () => {
    // A year of Sepolia blocks from the real deployment block, in the size the dashboard uses.
    const from = 12_258_827n;
    const to = from + 2_628_000n;
    const size = 40_000n;
    const ranges = blockRanges(from, to, size);

    expect(ranges[0]![0]).toBe(from);
    expect(ranges.at(-1)![1]).toBe(to);
    for (const [index, [start, end]] of ranges.entries()) {
      expect(end - start + 1n).toBeLessThanOrEqual(size);
      expect(end).toBeGreaterThanOrEqual(start);
      if (index > 0) expect(start).toBe(ranges[index - 1]![1] + 1n);
    }
    expect(ranges).toHaveLength(66);
  });

  it('refuses a size that would never finish', () => {
    expect(() => blockRanges(1n, 10n, 0n)).toThrow();
  });
});

describe('resumeFrom', () => {
  it('starts at the deployment block on a first visit', () => {
    expect(resumeFrom(1_000n, 5_000n, null)).toEqual({ useStored: false, from: 1_000n });
  });

  it('carries on from the block after the last one kept', () => {
    expect(resumeFrom(1_000n, 5_000n, 4_936n)).toEqual({ useStored: true, from: 4_937n });
  });

  it('has nothing to fetch when the kept logs reach the head', () => {
    const resume = resumeFrom(1_000n, 5_000n, 5_000n);
    expect(resume).toEqual({ useStored: true, from: 5_001n });
    expect(blockRanges(resume.from, 5_000n, 40_000n)).toEqual([]);
  });

  it('drops kept logs that reach past the head of the chain', () => {
    expect(resumeFrom(1_000n, 5_000n, 5_001n)).toEqual({ useStored: false, from: 1_000n });
  });

  it('drops kept logs that stop before the deployment', () => {
    expect(resumeFrom(1_000n, 5_000n, 998n)).toEqual({ useStored: false, from: 1_000n });
    // One block before the deployment is what an empty store amounts to, and is fine.
    expect(resumeFrom(1_000n, 5_000n, 999n)).toEqual({ useStored: true, from: 1_000n });
  });
});

describe('settledBlock', () => {
  it('stays the given number of blocks behind the head', () => {
    expect(settledBlock(12_258_990n, 64n)).toBe(12_258_926n);
  });

  it('does not go below zero on a young chain', () => {
    expect(settledBlock(21n, 64n)).toBe(0n);
  });
});
