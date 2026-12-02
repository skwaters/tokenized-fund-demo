import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REASONS, REASON_OK, reasonText } from '../src/reasons';

describe('reason codes', () => {
  it('match src/ReasonCodes.sol exactly: same names, same numbers, nothing missing or extra', () => {
    const solidity = readFileSync(new URL('../../src/ReasonCodes.sol', import.meta.url), 'utf8');
    const inSolidity: Record<number, string> = {};
    for (const match of solidity.matchAll(/uint8 internal constant (\w+) = (\d+);/g)) {
      inSolidity[Number(match[2])] = match[1]!;
    }
    const inDashboard: Record<number, string> = {};
    for (const [code, reason] of Object.entries(REASONS)) inDashboard[Number(code)] = reason.name;

    expect(Object.keys(inSolidity).length).toBe(8);
    expect(inDashboard).toEqual(inSolidity);
  });

  it('give a full sentence for every code', () => {
    for (const reason of Object.values(REASONS)) {
      expect(reason.text.length).toBeGreaterThan(5);
      expect(reason.text.endsWith('.')).toBe(true);
    }
    expect(reasonText(REASON_OK)).toBe('Allowed.');
    expect(reasonText(2)).toBe('The recipient is not an approved investor.');
    expect(reasonText(5)).toBe("The sender's wallet is frozen.");
    expect(reasonText(7)).toBe("The recipient's jurisdiction is blocked.");
  });

  it('say so plainly when a code is not recognised', () => {
    expect(reasonText(8)).toBe('Not allowed (unrecognised reason code 8).');
    expect(reasonText(255)).toContain('255');
  });
});
