// The roles defined by the contracts. Pure: no chain access.

import { keccak256, stringToBytes, zeroHash, type Hex } from 'viem';

export type RoleName = 'DEFAULT_ADMIN_ROLE' | 'COMPLIANCE_ROLE' | 'AGENT_ROLE' | 'FUND_ADMIN_ROLE' | 'MINTER_ROLE';

/**
 * Role identifiers, worked out the way the contracts do: keccak256 of the name, and zero for the
 * admin role. test/roles.test.ts checks each name against the Solidity source.
 */
export const ROLE_IDS: Readonly<Record<RoleName, Hex>> = {
  DEFAULT_ADMIN_ROLE: zeroHash,
  COMPLIANCE_ROLE: keccak256(stringToBytes('COMPLIANCE_ROLE')),
  AGENT_ROLE: keccak256(stringToBytes('AGENT_ROLE')),
  FUND_ADMIN_ROLE: keccak256(stringToBytes('FUND_ADMIN_ROLE')),
  MINTER_ROLE: keccak256(stringToBytes('MINTER_ROLE')),
};

/** What the holder of each role is called in the demo. */
export const ROLE_TITLES: Readonly<Record<RoleName, string>> = {
  DEFAULT_ADMIN_ROLE: 'Issuer',
  COMPLIANCE_ROLE: 'Compliance officer',
  AGENT_ROLE: 'Transfer agent',
  FUND_ADMIN_ROLE: 'Fund administrator',
  MINTER_ROLE: 'Subscription desk',
};

/** What each role can do, as in the project's role table. */
export const ROLE_POWERS: Readonly<Record<RoleName, string>> = {
  DEFAULT_ADMIN_ROLE: 'Grant and revoke roles, pause the token, block jurisdictions',
  COMPLIANCE_ROLE: 'Approve and revoke investors, set jurisdiction and expiry, freeze and unfreeze wallets',
  AGENT_ROLE: 'Forced transfer from a lost or frozen wallet to an approved replacement',
  FUND_ADMIN_ROLE: 'Post NAV, change the NAV change limit',
  MINTER_ROLE: 'Mint shares on subscribe, burn shares on redeem',
};

/** The name of a role identifier, or the identifier itself if it is not one of ours. */
export function roleName(id: string): string {
  const lower = id.toLowerCase();
  for (const name of Object.keys(ROLE_IDS) as RoleName[]) {
    if (ROLE_IDS[name].toLowerCase() === lower) return name;
  }
  return id;
}
