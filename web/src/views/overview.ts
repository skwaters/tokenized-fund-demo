// Fund overview. Open to anyone.

import { CONTRACT_TITLES, type ContractKey } from '../activity';
import { requireDeployment } from '../config';
import type { View } from '../context';
import { loadFund, loadRoleHolders, type RoleHolders } from '../data';
import { cashToCover, formatBps, formatCash, formatNav, formatShares, formatTimestamp, ratioBps, sharesToCash } from '../format';
import { ROLE_POWERS, ROLE_TITLES } from '../roles';
import { labelOf } from '../labels';
import { addressNode, facts, h, linkCard, meter, metric, section, table, type Child } from '../ui';

const CONTRACT_NOTES: Record<ContractKey, [string, string]> = {
  identityRegistry: [
    'The list of investor wallets: approval, jurisdiction, expiry and freeze.',
    'IdentityRegistry with IdentityRegistryStorage',
  ],
  complianceRules: ['Decides whether shares may move between two wallets, and says why not.', 'ModularCompliance'],
  fundShareToken: ['The fund’s shares. Asks the compliance rules before every movement.', 'Token'],
  testUSD: ['A stand-in stablecoin for the demo. A faucet: anyone can mint it.', 'None'],
  subscriptionDesk: ['Sells and redeems shares for Test USD at the NAV.', 'None: the standard covers the token, not the primary market'],
};

function roleRows(roles: readonly RoleHolders[]): Child[][] {
  // A holder's name is shown only when it adds something: in the demo each role is held by the
  // wallet named after it, and "Issuer" beside "Issuer" says nothing.
  const holders = (row: RoleHolders) =>
    row.holders.length === 0
      ? 'No one'
      : h(
          'span',
          { class: 'stack' },
          ...row.holders.map((holder) => addressNode(holder, labelOf(holder) !== ROLE_TITLES[row.role])),
        );

  // The issuer administers four contracts. When the same wallets hold the role on all four, as
  // they should, one line says so. If they differ, each contract gets its own line.
  const admin = roles.filter((row) => row.role === 'DEFAULT_ADMIN_ROLE');
  const key = (row: RoleHolders) => [...row.holders].map((a) => a.toLowerCase()).sort().join(',');
  const sameOnAll = admin.every((row) => key(row) === key(admin[0]!));

  const rows: Child[][] = [];
  if (sameOnAll && admin[0]) {
    rows.push([ROLE_TITLES.DEFAULT_ADMIN_ROLE, holders(admin[0]), 'All four role-bearing contracts', ROLE_POWERS.DEFAULT_ADMIN_ROLE]);
  } else {
    for (const row of admin) {
      rows.push([ROLE_TITLES.DEFAULT_ADMIN_ROLE, holders(row), CONTRACT_TITLES[row.contract], ROLE_POWERS.DEFAULT_ADMIN_ROLE]);
    }
  }
  for (const row of roles.filter((r) => r.role !== 'DEFAULT_ADMIN_ROLE')) {
    rows.push([ROLE_TITLES[row.role], holders(row), CONTRACT_TITLES[row.contract], ROLE_POWERS[row.role]]);
  }
  return rows;
}

export const overview: View = async (ctx) => {
  const [fund, roles] = await Promise.all([loadFund(ctx.block), loadRoleHolders(ctx.block)]);
  const d = requireDeployment();

  const value = sharesToCash(fund.sharesOutstanding, fund.nav);
  const needed = cashToCover(fund.sharesOutstanding, fund.nav);
  const covered = fund.deskCash >= needed;
  const coverage = covered
    ? 'Enough to redeem every share at the current NAV.'
    : `${formatCash(needed - fund.deskCash)} tUSD short of redeeming every share at the current NAV.`;
  // The desk's cash against the cash it would take to redeem every share. Nothing to show before the first subscription.
  const coverageBps = ratioBps(fund.deskCash, needed);
  const coverageMeter =
    coverageBps === null
      ? null
      : meter(coverageBps, `The desk holds ${formatBps(coverageBps)} of the cash needed to redeem every share.`, !covered);

  const contracts: [ContractKey, string][] = [
    ['identityRegistry', d.identityRegistry],
    ['complianceRules', d.complianceRules],
    ['fundShareToken', d.fundShareToken],
    ['testUSD', d.testUSD],
    ['subscriptionDesk', d.subscriptionDesk],
  ];

  return h(
    'div',
    {},
    h('h1', {}, 'Fund overview'),
    h(
      'p',
      { class: 'lede' },
      'Sample Treasury Fund (STF) is a fictional tokenized money-market fund. Only approved investors can hold its ' +
        'shares, and every movement of shares is checked against the fund’s compliance rules on chain.',
    ),
    h(
      'div',
      { class: 'metrics' },
      metric('Net asset value per share', formatNav(fund.nav), `Last posted ${formatTimestamp(fund.navUpdatedAt)}`, {
        unit: 'tUSD',
        lead: true,
      }),
      metric('Shares outstanding', formatShares(fund.sharesOutstanding), `Worth ${formatCash(value)} tUSD at the current NAV`),
      metric('Cash held by the desk', formatCash(fund.deskCash), coverage, { unit: 'tUSD', extra: coverageMeter }),
      metric('Holders', fund.holderCount, `${fund.investors.length} wallets in the investor registry`),
    ),
    section(
      'Explore without a wallet',
      h(
        'div',
        { class: 'cards' },
        linkCard(
          '#/transfer',
          'Check a transfer',
          'Ask the compliance rules whether shares could move between two wallets, and see the reason if not. Nothing is signed.',
        ),
        linkCard(
          '#/registry',
          'See the investor registry',
          'Which wallets are approved, frozen or expired, and what each of them may do.',
        ),
        linkCard(
          '#/activity',
          'Read the activity log',
          'Every approval, subscription, transfer, freeze and NAV change since deployment, linked to the block explorer. Exports to CSV.',
        ),
      ),
    ),
    section(
      'Status',
      facts([
        [
          'Share token',
          fund.paused
            ? h('span', {}, h('span', { class: 'badge badge-error' }, 'Paused'), ' by the issuer: no shares can move')
            : h('span', { class: 'badge badge-ok' }, 'Active'),
        ],
        ['NAV change limit', `${formatBps(fund.maxNavChangeBps)} per post`],
        ['Figures as of', `block ${fund.blockNumber} (${formatTimestamp(fund.blockTime)})`],
      ]),
      h(
        'p',
        { class: 'hint' },
        'Test USD is a faucet token with no value, and anyone can mint it to any address, including the desk. ' +
          'Interest is simulated: when the NAV is raised, Test USD is minted to the desk to stand in for the fund’s earnings.',
      ),
    ),
    section(
      'Contracts',
      table(
        ['Contract', 'Address', 'What it does', 'ERC-3643 counterpart'],
        contracts.map(([key, address]) => [CONTRACT_TITLES[key], addressNode(address, false), CONTRACT_NOTES[key][0], CONTRACT_NOTES[key][1]]),
        { title: 0 },
      ),
    ),
    section(
      'Roles',
      h('p', { class: 'hint' }, 'Read from the contracts, which keep a list of the holders of each role.'),
      table(['Role', 'Held by', 'On', 'Can do'], roleRows(roles), { title: 0 }),
    ),
  );
};
