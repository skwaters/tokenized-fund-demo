import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROLE_IDS, ROLE_POWERS, ROLE_TITLES, roleName, type RoleName } from '../src/roles';

const source = (file: string) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');

describe('role identifiers', () => {
  it('are defined in the contracts as keccak256 of the same names', () => {
    const expected: [RoleName, string][] = [
      ['COMPLIANCE_ROLE', 'IdentityRegistry.sol'],
      ['AGENT_ROLE', 'FundShareToken.sol'],
      ['MINTER_ROLE', 'FundShareToken.sol'],
      ['FUND_ADMIN_ROLE', 'SubscriptionDesk.sol'],
    ];
    for (const [name, file] of expected) {
      expect(source(file), `${name} in ${file}`).toContain(`bytes32 public constant ${name} = keccak256("${name}");`);
    }
  });

  it('have the known value for a known name', () => {
    // keccak256("MINTER_ROLE"), the value OpenZeppelin documents for this common role name.
    expect(ROLE_IDS.MINTER_ROLE).toBe('0x9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6');
    expect(ROLE_IDS.DEFAULT_ADMIN_ROLE).toBe('0x' + '00'.repeat(32));
  });

  it('are all different', () => {
    expect(new Set(Object.values(ROLE_IDS)).size).toBe(5);
  });

  it('each have a title and a description', () => {
    for (const name of Object.keys(ROLE_IDS) as RoleName[]) {
      expect(ROLE_TITLES[name].length).toBeGreaterThan(0);
      expect(ROLE_POWERS[name].length).toBeGreaterThan(0);
    }
  });
});

describe('roleName', () => {
  it('names a role from its identifier, in either letter case', () => {
    expect(roleName(ROLE_IDS.COMPLIANCE_ROLE)).toBe('COMPLIANCE_ROLE');
    expect(roleName(ROLE_IDS.FUND_ADMIN_ROLE.toUpperCase().replace('0X', '0x'))).toBe('FUND_ADMIN_ROLE');
    expect(roleName('0x' + '00'.repeat(32))).toBe('DEFAULT_ADMIN_ROLE');
  });

  it('returns an unknown identifier unchanged', () => {
    expect(roleName('0x1234')).toBe('0x1234');
  });
});
