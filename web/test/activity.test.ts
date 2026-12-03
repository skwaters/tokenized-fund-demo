import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_CSV_HEADERS,
  activityCsvRows,
  buildActivityRows,
  describeEvent,
  everBlocked,
  summariseActivity,
  type ContractKey,
  type DecodedEvent,
} from '../src/activity';
import { toCsv } from '../src/csv';
import { ROLE_IDS } from '../src/roles';
import {
  complianceRulesAbi,
  fundShareTokenAbi,
  identityRegistryAbi,
  subscriptionDeskAbi,
  testUSDAbi,
} from '../src/abi';

const ZERO = '0x0000000000000000000000000000000000000000';
const DESK = '0xfC49Be54166aE4F956c079a6A2E76A47bC51794b';
const BANK = '0xF6f5247E6C6Ac3865765D2CBf166a6DCF3C2326C';
const MANAGER = '0x0Bf3035697424cbBA923bc2A16d876AF980dbBD9';
const NEW_WALLET = '0x048D6A85154eF99451A380Da542a58C5A4458Dfc';
const AGENT = '0xeDEc21d815d7C3A61108D00200926279094a0B4E';
const ISSUER = '0xacf5936D396E54d41ba26EB9BF93032d496a6171';
const SHARE = 10n ** 18n;

let nextLogIndex = 0;
function event(
  contract: ContractKey,
  eventName: string,
  args: Record<string, unknown>,
  position: Partial<Pick<DecodedEvent, 'blockNumber' | 'logIndex' | 'transactionHash' | 'timestamp'>> = {},
): DecodedEvent {
  return {
    contract,
    eventName,
    args,
    blockNumber: 100n,
    logIndex: nextLogIndex++,
    transactionHash: '0xaa',
    timestamp: 1_780_000_000,
    ...position,
  };
}

describe('describeEvent', () => {
  it('describes an investor approval with jurisdiction and expiry', () => {
    const row = describeEvent(
      event('identityRegistry', 'InvestorApproved', { wallet: BANK, jurisdiction: '0x5553', expiresAt: 1_811_536_000n }),
      DESK,
    );
    expect(row).toEqual({
      action: 'Investor approved',
      role: 'Compliance officer',
      addresses: [BANK],
      details: 'Jurisdiction US, approval expires 2027-05-28',
    });
  });

  it('describes a subscription and a redemption with the decimals of each leg', () => {
    const subscribed = describeEvent(
      event('subscriptionDesk', 'Subscribed', {
        investor: BANK,
        cash: 1_000_000_000_000n,
        shares: 1_000_000n * SHARE,
        nav: 1_000_000n,
      }),
      DESK,
    );
    expect(subscribed?.action).toBe('Subscription');
    expect(subscribed?.role).toBe('Investor');
    expect(subscribed?.details).toBe('1,000,000.00 tUSD for 1,000,000.00 shares at NAV 1.000000');

    const redeemed = describeEvent(
      event('subscriptionDesk', 'Redeemed', {
        investor: BANK,
        shares: 500_000n * SHARE,
        cash: 500_200_000_000n,
        nav: 1_000_400n,
      }),
      DESK,
    );
    expect(redeemed?.details).toBe('500,000.00 shares for 500,200.00 tUSD at NAV 1.000400');
  });

  it('describes a NAV post and a change of the limit as the fund administrator acting', () => {
    const nav = describeEvent(event('subscriptionDesk', 'NavUpdated', { oldNav: 1_000_000n, newNav: 1_000_400n }), DESK);
    expect(nav).toMatchObject({ action: 'NAV posted', role: 'Fund administrator', details: '1.000000 to 1.000400' });

    const limit = describeEvent(
      event('subscriptionDesk', 'MaxNavChangeUpdated', { oldMaxNavChangeBps: 100n, newMaxNavChangeBps: 50n }),
      DESK,
    );
    expect(limit).toMatchObject({ action: 'NAV change limit changed', details: '1% to 0.5%' });
  });

  it('shows the NAV set at deployment as the launch, not as a post by the fund administrator', () => {
    const launch = describeEvent(event('subscriptionDesk', 'NavUpdated', { oldNav: 0n, newNav: 1_000_000n }), DESK);
    expect(launch).toEqual({ action: 'Fund launched', role: 'Issuer (deployment)', addresses: [], details: 'NAV 1.000000' });
  });

  it('tells issued, cancelled and transferred shares apart', () => {
    const issued = describeEvent(event('fundShareToken', 'Transfer', { from: ZERO, to: BANK, value: SHARE }), DESK);
    expect(issued).toMatchObject({ action: 'Shares issued', role: 'Subscription desk', addresses: [BANK] });

    const cancelled = describeEvent(event('fundShareToken', 'Transfer', { from: BANK, to: ZERO, value: SHARE }), DESK);
    expect(cancelled).toMatchObject({ action: 'Shares cancelled', role: 'Subscription desk', addresses: [BANK] });

    const moved = describeEvent(event('fundShareToken', 'Transfer', { from: BANK, to: MANAGER, value: 250_000n * SHARE }), DESK);
    expect(moved).toMatchObject({
      action: 'Shares transferred',
      role: 'Investor',
      addresses: [BANK, MANAGER],
      details: '250,000.00 shares',
      zeroValue: false,
    });
  });

  it('tells which way cash moved relative to the desk', () => {
    const minted = describeEvent(event('testUSD', 'Transfer', { from: ZERO, to: BANK, value: 1_000_000n }), DESK);
    expect(minted).toMatchObject({ action: 'Test USD minted', role: 'Faucet (anyone)', details: '1.00 tUSD' });

    const paidIn = describeEvent(event('testUSD', 'Transfer', { from: BANK, to: DESK.toLowerCase(), value: 1n }), DESK);
    expect(paidIn).toMatchObject({ action: 'Cash paid to the desk', role: 'Investor', addresses: [BANK] });

    const paidOut = describeEvent(event('testUSD', 'Transfer', { from: DESK, to: BANK, value: 1n }), DESK);
    expect(paidOut).toMatchObject({ action: 'Cash paid by the desk', role: 'Subscription desk', addresses: [BANK] });

    const other = describeEvent(event('testUSD', 'Transfer', { from: BANK, to: MANAGER, value: 1n }), DESK);
    expect(other).toMatchObject({ action: 'Test USD transferred', role: 'Holder' });
  });

  it('marks a transfer of zero', () => {
    expect(describeEvent(event('fundShareToken', 'Transfer', { from: BANK, to: MANAGER, value: 0n }), DESK)?.zeroValue).toBe(true);
    expect(describeEvent(event('testUSD', 'Transfer', { from: BANK, to: MANAGER, value: 0n }), DESK)?.zeroValue).toBe(true);
  });

  it('names the role and the contract for a grant, a revocation and a renunciation', () => {
    const granted = describeEvent(
      event('identityRegistry', 'RoleGranted', { role: ROLE_IDS.COMPLIANCE_ROLE, account: MANAGER, sender: ISSUER }),
      DESK,
    );
    expect(granted).toEqual({
      action: 'Role granted',
      role: 'Issuer',
      addresses: [MANAGER, ISSUER],
      details: 'COMPLIANCE_ROLE on Identity registry',
    });

    const revoked = describeEvent(
      event('fundShareToken', 'RoleRevoked', { role: ROLE_IDS.AGENT_ROLE, account: AGENT, sender: ISSUER }),
      DESK,
    );
    expect(revoked).toMatchObject({ action: 'Role revoked', role: 'Issuer', details: 'AGENT_ROLE on Share token (STF)' });

    const renounced = describeEvent(
      event('fundShareToken', 'RoleRevoked', { role: ROLE_IDS.AGENT_ROLE, account: AGENT, sender: AGENT.toLowerCase() }),
      DESK,
    );
    expect(renounced).toMatchObject({ action: 'Role renounced', role: 'Role holder', addresses: [AGENT] });
  });

  it('returns null for an event it does not know', () => {
    expect(describeEvent(event('subscriptionDesk', 'SomethingNew', {}), DESK)).toBeNull();
  });

  it('knows every event the five contracts can emit', () => {
    const abis: [ContractKey, readonly { type: string; name?: string; inputs?: readonly { name: string; type: string }[] }[]][] = [
      ['identityRegistry', identityRegistryAbi],
      ['complianceRules', complianceRulesAbi],
      ['fundShareToken', fundShareTokenAbi],
      ['testUSD', testUSDAbi],
      ['subscriptionDesk', subscriptionDeskAbi],
    ];
    let count = 0;
    for (const [contract, abi] of abis) {
      for (const item of abi) {
        if (item.type !== 'event') continue;
        const args: Record<string, unknown> = {};
        for (const input of item.inputs ?? []) {
          args[input.name] = input.type === 'address' ? BANK : input.type.startsWith('bytes') ? '0x5553' : 1n;
        }
        expect(describeEvent(event(contract, item.name!, args), DESK), `${contract}.${item.name}`).not.toBeNull();
        count++;
      }
    }
    expect(count).toBe(31);
  });
});

describe('buildActivityRows', () => {
  it('lists the newest event first, by block and then by position in the block', () => {
    const rows = buildActivityRows(
      [
        event('identityRegistry', 'WalletFrozen', { wallet: MANAGER }, { blockNumber: 5n, logIndex: 0 }),
        event('subscriptionDesk', 'NavUpdated', { oldNav: 1n, newNav: 2n }, { blockNumber: 7n, logIndex: 1 }),
        event('identityRegistry', 'WalletUnfrozen', { wallet: MANAGER }, { blockNumber: 7n, logIndex: 4 }),
        event('identityRegistry', 'InvestorRevoked', { wallet: MANAGER }, { blockNumber: 6n, logIndex: 9 }),
      ],
      DESK,
    );
    expect(rows.map((r) => r.action)).toEqual([
      'Wallet unfrozen',
      'NAV posted',
      'Investor approval revoked',
      'Wallet frozen',
    ]);
  });

  it('shows the transfer inside a forced transfer as the transfer agent acting, not the investor', () => {
    const amount = 250_000n * SHARE;
    const rows = buildActivityRows(
      [
        event('fundShareToken', 'Transfer', { from: MANAGER, to: NEW_WALLET, value: amount }, { transactionHash: '0xf0', logIndex: 0 }),
        event(
          'fundShareToken',
          'ForcedTransfer',
          { agent: AGENT, from: MANAGER, to: NEW_WALLET, amount },
          { transactionHash: '0xf0', logIndex: 1 },
        ),
        // An ordinary transfer of the same amount between the same wallets in another transaction.
        event('fundShareToken', 'Transfer', { from: MANAGER, to: NEW_WALLET, value: amount }, { transactionHash: '0xf1', logIndex: 2 }),
      ],
      DESK,
    );
    const byIndex = Object.fromEntries(rows.map((r) => [r.logIndex, r]));
    expect(byIndex[0]).toMatchObject({ action: 'Shares moved by forced transfer', role: 'Transfer agent' });
    expect(byIndex[1]).toMatchObject({ action: 'Forced transfer', role: 'Transfer agent', addresses: [MANAGER, NEW_WALLET, AGENT] });
    expect(byIndex[2]).toMatchObject({ action: 'Shares transferred', role: 'Investor' });
  });

  it('lists a wallet once when it appears twice in one event', () => {
    const rows = buildActivityRows(
      [event('identityRegistry', 'RoleGranted', { role: ROLE_IDS.DEFAULT_ADMIN_ROLE, account: ISSUER, sender: ISSUER.toLowerCase() })],
      DESK,
    );
    expect(rows[0]!.addresses).toEqual([ISSUER]);
  });

  it('leaves out events it does not know and keeps the rest', () => {
    const rows = buildActivityRows(
      [event('subscriptionDesk', 'SomethingNew', {}), event('identityRegistry', 'WalletFrozen', { wallet: BANK })],
      DESK,
    );
    expect(rows).toHaveLength(1);
  });
});

describe('summariseActivity', () => {
  const amount = 250_000n * SHARE;
  const summary = (events: DecodedEvent[], limit = 5) =>
    summariseActivity(buildActivityRows(events, DESK), limit).map((row) => row.action);

  it('shows a redemption as one line, not as the three events it emits', () => {
    const tx = { transactionHash: '0xr1', blockNumber: 20n };
    const actions = summary([
      event('fundShareToken', 'Transfer', { from: BANK, to: ZERO, value: amount }, { ...tx, logIndex: 0 }),
      event('testUSD', 'Transfer', { from: DESK, to: BANK, value: 250_100_000_000n }, { ...tx, logIndex: 1 }),
      event('subscriptionDesk', 'Redeemed', { investor: BANK, shares: amount, cash: 250_100_000_000n, nav: 1_000_400n }, { ...tx, logIndex: 2 }),
    ]);
    expect(actions).toEqual(['Redemption']);
  });

  it('shows a subscription as one line whichever order its events come in', () => {
    const tx = { transactionHash: '0xs1', blockNumber: 20n };
    const actions = summary([
      event('subscriptionDesk', 'Subscribed', { investor: BANK, cash: 1_000_000n, shares: SHARE, nav: 1_000_000n }, { ...tx, logIndex: 0 }),
      event('testUSD', 'Transfer', { from: BANK, to: DESK, value: 1_000_000n }, { ...tx, logIndex: 1 }),
      event('fundShareToken', 'Transfer', { from: ZERO, to: BANK, value: SHARE }, { ...tx, logIndex: 2 }),
    ]);
    expect(actions).toEqual(['Subscription']);
  });

  it('shows a forced transfer under its own name and a plain transfer as a transfer', () => {
    const actions = summary([
      event('fundShareToken', 'Transfer', { from: MANAGER, to: NEW_WALLET, value: amount }, { transactionHash: '0xf0', blockNumber: 30n, logIndex: 0 }),
      event('fundShareToken', 'ForcedTransfer', { agent: AGENT, from: MANAGER, to: NEW_WALLET, amount }, { transactionHash: '0xf0', blockNumber: 30n, logIndex: 1 }),
      event('fundShareToken', 'Transfer', { from: BANK, to: MANAGER, value: amount }, { transactionHash: '0xt0', blockNumber: 25n, logIndex: 0 }),
    ]);
    expect(actions).toEqual(['Forced transfer', 'Shares transferred']);
  });

  it('leaves out the faucet, allowances and transfers of zero, which are not the fund’s doing', () => {
    const actions = summary([
      event('testUSD', 'Transfer', { from: ZERO, to: BANK, value: 1_000_000n }, { transactionHash: '0xa', blockNumber: 1n }),
      event('testUSD', 'Approval', { owner: BANK, spender: DESK, value: 1_000_000n }, { transactionHash: '0xb', blockNumber: 2n }),
      event('fundShareToken', 'Approval', { owner: BANK, spender: MANAGER, value: SHARE }, { transactionHash: '0xc', blockNumber: 3n }),
      event('fundShareToken', 'Transfer', { from: BANK, to: MANAGER, value: 0n }, { transactionHash: '0xd', blockNumber: 4n }),
      event('identityRegistry', 'WalletFrozen', { wallet: MANAGER }, { transactionHash: '0xe', blockNumber: 5n }),
    ]);
    expect(actions).toEqual(['Wallet frozen']);
  });

  it('prefers what a deployment set up to the role it granted on the way', () => {
    const tx = { transactionHash: '0xd1', blockNumber: 1n };
    const launched = event('subscriptionDesk', 'NavUpdated', { oldNav: 0n, newNav: 1_000_000n }, { ...tx, logIndex: 0 });
    const granted = event(
      'subscriptionDesk',
      'RoleGranted',
      { role: ROLE_IDS.DEFAULT_ADMIN_ROLE, account: ISSUER, sender: ISSUER },
      { ...tx, logIndex: 1 },
    );
    expect(summary([launched, granted])).toEqual(['Fund launched']);
  });

  it('lists the newest transactions first and stops at the limit', () => {
    const events = [1n, 2n, 3n, 4n].map((block) =>
      event('subscriptionDesk', 'NavUpdated', { oldNav: 1_000_000n + block, newNav: 1_000_001n + block }, { transactionHash: `0x${block}`, blockNumber: block }),
    );
    const rows = summariseActivity(buildActivityRows(events, DESK), 3);
    expect(rows.map((row) => row.blockNumber)).toEqual([4n, 3n, 2n]);
  });
});

describe('everBlocked', () => {
  it('lists each jurisdiction that has been blocked once, whether or not it was unblocked later', () => {
    const rows = buildActivityRows(
      [
        event('complianceRules', 'JurisdictionBlocked', { jurisdiction: '0x4b50' }, { blockNumber: 1n }),
        event('complianceRules', 'JurisdictionBlocked', { jurisdiction: '0x4952' }, { blockNumber: 2n }),
        event('complianceRules', 'JurisdictionUnblocked', { jurisdiction: '0x4b50' }, { blockNumber: 3n }),
        event('complianceRules', 'JurisdictionBlocked', { jurisdiction: '0x4b50' }, { blockNumber: 4n }),
        event('identityRegistry', 'WalletFrozen', { wallet: BANK }, { blockNumber: 5n }),
      ],
      DESK,
    );
    expect(everBlocked(rows).sort()).toEqual(['IR', 'KP']);
  });

  it('is empty when the issuer has never blocked anything', () => {
    expect(everBlocked(buildActivityRows([event('identityRegistry', 'WalletFrozen', { wallet: BANK })], DESK))).toEqual([]);
  });
});

describe('activity CSV', () => {
  it('writes full addresses with their names, the details and a link for each transaction', () => {
    const rows = buildActivityRows(
      [
        event(
          'subscriptionDesk',
          'Subscribed',
          { investor: BANK, cash: 1_000_000_000_000n, shares: 1_000_000n * SHARE, nav: 1_000_000n },
          { blockNumber: 12_258_850n, transactionHash: '0xabc', timestamp: 1_780_000_000 },
        ),
        event(
          'fundShareToken',
          'Transfer',
          { from: BANK, to: MANAGER, value: 250_000n * SHARE },
          { blockNumber: 12_258_851n, transactionHash: '0xdef', timestamp: null },
        ),
      ],
      DESK,
    );
    const names: Record<string, string> = { [BANK.toLowerCase()]: 'Example Bank' };
    const cells = activityCsvRows(
      rows,
      (a) => names[a.toLowerCase()] ?? '',
      (hash) => `https://sepolia.etherscan.io/tx/${hash}`,
    );

    expect(cells[0]).toEqual([
      '',
      '12258851',
      'Shares transferred',
      'Investor',
      'Share token (STF)',
      `Example Bank ${BANK}; ${MANAGER}`,
      '250,000.00 shares',
      '0xdef',
      'https://sepolia.etherscan.io/tx/0xdef',
    ]);
    expect(cells[1]![0]).toBe('2026-05-28 20:26');
    expect(cells[1]![6]).toBe('1,000,000.00 tUSD for 1,000,000.00 shares at NAV 1.000000');

    const csv = toCsv(ACTIVITY_CSV_HEADERS, cells);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Time (UTC),Block,Action,Role,Contract,Addresses,Details,Transaction hash,Transaction link');
    expect(lines[2]).toContain('"1,000,000.00 tUSD for 1,000,000.00 shares at NAV 1.000000"');
  });
});
