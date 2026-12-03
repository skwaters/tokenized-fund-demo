// Fund overview. Open to anyone.

import { CONTRACT_TITLES, summariseActivity, type ActivityRow, type ContractKey } from '../activity';
import { loadActivity } from '../activityFeed';
import { chainId, chainName, requireDeployment } from '../config';
import type { View } from '../context';
import { loadDeploymentTime, loadFund, loadRoleHolders, type FundSnapshot, type RoleHolders } from '../data';
import {
  cashToCover,
  formatBps,
  formatCash,
  formatDate,
  formatNav,
  formatShares,
  formatTimestamp,
  largestParts,
  ratioBps,
  sharesToCash,
  shortAddress,
} from '../format';
import { ROLE_POWERS, ROLE_TITLES, type RoleName } from '../roles';
import { labelOf } from '../labels';
import { addressNode, asOf, facts, h, linkCard, meter, metric, section, setContent, splitBar, table, type Child } from '../ui';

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

// How many of the newest transactions the overview lists, and how many holders its bar shows
// one by one before adding the rest together.
const LATEST_SHOWN = 7;
const HOLDERS_SHOWN = 5;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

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

interface FlowStep {
  kind: string;
  name: string;
  note: string;
  /** Who decides how this part behaves, one line each. */
  control: Child[][];
  /** What this part does to the next one. Written beside the arrow between them. */
  next?: string;
}

/**
 * The path a movement of shares takes, as boxes joined by arrows. Each arrow is a call from one
 * part to the next, so the picture reads in the order the contracts run.
 *
 * It is drawn with ordinary elements, not an image, so that the words can be selected and read
 * aloud and the boxes can stack on a narrow screen.
 */
function howItFits(): HTMLElement {
  const role = (name: RoleName) => h('span', { class: 'flow-role' }, ROLE_TITLES[name]);
  const steps: FlowStep[] = [
    {
      kind: 'Wallet',
      name: 'Investor',
      note: 'Buys and redeems shares at the desk, and can send shares to another approved investor.',
      control: [['Must be approved in the identity registry']],
      next: 'subscribes, redeems',
    },
    {
      kind: 'Contract',
      name: CONTRACT_TITLES.subscriptionDesk,
      note: 'Takes Test USD and issues shares at the NAV. Pays Test USD back on redemption.',
      control: [[role('FUND_ADMIN_ROLE'), ' posts the NAV']],
      next: 'mints, burns',
    },
    {
      kind: 'Contract',
      name: CONTRACT_TITLES.fundShareToken,
      note: 'Holds every balance. A transfer between investors comes straight here.',
      control: [
        [role('AGENT_ROLE'), ' can force a transfer'],
        [role('DEFAULT_ADMIN_ROLE'), ' can pause it'],
      ],
      next: 'asks',
    },
    {
      kind: 'Contract',
      name: CONTRACT_TITLES.complianceRules,
      note: 'Answers yes or no, with a reason code, before any shares move.',
      control: [[role('DEFAULT_ADMIN_ROLE'), ' blocks jurisdictions']],
      next: 'reads',
    },
    {
      kind: 'Contract',
      name: CONTRACT_TITLES.identityRegistry,
      note: 'Each wallet’s approval, jurisdiction, expiry date and freeze.',
      control: [[role('COMPLIANCE_ROLE'), ' approves and freezes']],
    },
  ];

  // The roles are stated because the stylesheet lays the list out as a grid, which in some
  // browsers takes away the elements' own list semantics.
  const flow = h(
    'ol',
    { class: 'flow', role: 'list', 'aria-label': 'The parts of the fund, each calling the next' },
    ...steps.map((step, index) =>
      h(
        'li',
        { role: 'listitem' },
        index > 0
          ? h(
              'div',
              { class: 'flow-link' },
              h('span', { class: 'flow-verb' }, steps[index - 1]!.next),
              h('span', { class: 'flow-arrow', 'aria-hidden': 'true' }),
            )
          : null,
        h(
          'div',
          { class: index === 0 ? 'flow-node actor' : 'flow-node' },
          h(
            'div',
            { class: 'flow-what' },
            h('span', { class: 'flow-kind' }, step.kind),
            h('span', { class: 'flow-name' }, step.name),
            h('span', { class: 'flow-note' }, step.note),
          ),
          h('div', { class: 'flow-controls' }, ...step.control.map((line) => h('div', {}, ...line))),
        ),
      ),
    ),
  );

  return section(
    'How it fits together',
    h(
      'p',
      { class: 'hint' },
      'Each arrow is one call. Every movement of shares, whether a subscription, a redemption, a transfer or a ' +
        'forced transfer, goes through the share token, which asks the compliance rules first.',
    ),
    h('div', { class: 'flow-panel' }, flow),
  );
}

function latestLine(row: ActivityRow): HTMLElement {
  const name = (address: string) => labelOf(address) || shortAddress(address);
  const [first, second] = row.addresses;
  // A movement of shares between two wallets names both. Other events lead with the wallet they are about.
  const moved = row.eventName === 'ForcedTransfer' || (row.eventName === 'Transfer' && second !== undefined);
  const named = first === undefined ? '' : moved && second !== undefined ? `${name(first)} to ${name(second)}` : name(first);
  // In the demo each role's wallet is named after the role, which the label beside the action already gives.
  const who = named === row.role ? '' : named;
  const details = [who, row.details].filter((part) => part !== '').join(' · ');
  return h(
    'li',
    {},
    h('div', { class: 'feed-head' }, h('span', { class: 'feed-action' }, row.action), h('span', { class: 'tag' }, row.role)),
    h('div', { class: 'feed-time' }, row.timestamp === null ? `block ${row.blockNumber}` : formatTimestamp(row.timestamp)),
    details === '' ? null : h('div', { class: 'feed-details' }, details),
  );
}

/**
 * The newest transactions, one line each, with a link to the full log.
 *
 * The section is returned at once and filled in when the history arrives. The history takes more
 * requests than the figures do, and the figures should not wait for it.
 */
function latestActivity(blockNumber: bigint): HTMLElement {
  const more = (text: string) => h('a', { class: 'more', href: '#/activity' }, text);
  const card = h(
    'div',
    { class: 'feed-card' },
    h(
      'div',
      { class: 'feed-loading', role: 'status' },
      h('span', { class: 'sr-only' }, 'Reading the latest activity…'),
      ...Array.from({ length: LATEST_SHOWN }, () => h('div', { class: 'skeleton-block' })),
    ),
  );

  void (async () => {
    try {
      const log = await loadActivity(blockNumber);
      const lines = summariseActivity(log.rows, LATEST_SHOWN);
      // The count the activity log opens with: it hides transfers of zero until asked.
      const shown = log.rows.filter((row) => !row.zeroValue).length;
      setContent(
        card,
        lines.length === 0 ? h('p', { class: 'feed-empty' }, 'Nothing has happened yet.') : h('ul', { class: 'feed' }, ...lines.map(latestLine)),
        more(`All ${plural(shown, 'event', 'events')} in the activity log`),
      );
    } catch {
      // The log is an extra on this screen. If it cannot be read, the figures above still stand,
      // and the activity log screen gives the reason in full.
      setContent(card, h('p', { class: 'feed-empty' }, 'The latest activity could not be read just now.'), more('Open the activity log'));
    }
  })();

  return section('Latest activity', card);
}

/**
 * The fund's standing facts, set out the way a fund's fact sheet sets them out: what it is, how
 * it deals, and who its service providers are. Here a service provider is the wallet that holds
 * a role, read from the contracts.
 * @param launched The time of the deployment block, or null if it could not be read.
 */
function keyInformation(fund: FundSnapshot, roles: readonly RoleHolders[], launched: bigint | null): HTMLElement {
  const provider = (role: RoleName): [string, Child] => {
    // A role is granted contract by contract. A wallet that holds it on several is listed once.
    const holders = new Map<string, string>();
    for (const row of roles) {
      if (row.role === role) for (const holder of row.holders) holders.set(holder.toLowerCase(), holder);
    }
    return [
      ROLE_TITLES[role],
      holders.size === 0 ? 'No one' : h('span', { class: 'stack' }, ...[...holders.values()].map((holder) => addressNode(holder, false))),
    ];
  };

  return section(
    'Key fund information',
    h(
      'div',
      { class: 'fact-card' },
      facts(
        [
          ['Fund type', 'Money-market fund, fictional'],
          ['Share token', 'STF, 18 decimals'],
          ['Base currency', 'Test USD (tUSD), 6 decimals'],
          ['Network', h('span', { title: `Chain ID ${chainId}` }, `${chainName} · ${chainId}`)],
          ['Launched', launched === null ? `Block ${requireDeployment().deploymentBlock}` : formatDate(launched)],
          ['Dealing', 'Any time, at the posted NAV'],
          ['Settlement', 'In the same transaction'],
          ['NAV change limit', `${formatBps(fund.maxNavChangeBps)} per post`],
          [
            'Status',
            fund.paused
              ? h('span', {}, h('span', { class: 'badge badge-error' }, 'Paused'), ' No shares can move')
              : h('span', { class: 'badge badge-ok' }, 'Active'),
          ],
        ],
        { spread: true },
      ),
      h('h3', { class: 'fact-group' }, 'Service providers'),
      facts([provider('DEFAULT_ADMIN_ROLE'), provider('FUND_ADMIN_ROLE'), provider('AGENT_ROLE'), provider('COMPLIANCE_ROLE')], { spread: true }),
      asOf(fund.blockNumber, fund.blockTime),
    ),
  );
}

export const overview: View = async (ctx) => {
  // The launch date is one fact on the sheet. If it cannot be read, the screen is drawn without it.
  const [fund, roles, launched] = await Promise.all([
    loadFund(ctx.block),
    loadRoleHolders(ctx.block),
    loadDeploymentTime().catch(() => null),
  ]);
  const d = requireDeployment();

  const value = sharesToCash(fund.sharesOutstanding, fund.nav);
  const needed = cashToCover(fund.sharesOutstanding, fund.nav);
  const covered = fund.deskCash >= needed;
  const coverage = covered
    ? 'Enough to redeem every share.'
    : `${formatCash(needed - fund.deskCash)} tUSD short of redeeming every share.`;
  // The desk's cash against the cash it would take to redeem every share. Nothing to show before the first subscription.
  const coverageBps = ratioBps(fund.deskCash, needed);
  const coverageMeter =
    coverageBps === null
      ? null
      : meter(coverageBps, `The desk holds ${formatBps(coverageBps)} of the cash needed to redeem every share.`, !covered);

  // How the shares are split among the wallets that hold them.
  const split = largestParts(
    fund.investors.map((row) => ({ label: labelOf(row.wallet) || shortAddress(row.wallet), amount: row.shares })),
    HOLDERS_SHOWN,
    (count) => plural(count, 'other wallet', 'other wallets'),
  );
  const largest = split[0];
  const concentration =
    largest === undefined ? 'No shares in issue.' : fund.holderCount === 1 ? 'One wallet holds every share.' : `Largest holding ${formatBps(largest.bps)}.`;
  const splitMeter =
    split.length === 0
      ? null
      : splitBar(split, `How the shares are split: ${split.map((part) => `${part.label} ${formatBps(part.bps)}`).join(', ')}`);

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
      // Counted against every wallet in the registry, whether or not it holds shares now.
      metric('Holders', fund.holderCount, concentration, { unit: `of ${plural(fund.investors.length, 'wallet', 'wallets')}`, extra: splitMeter }),
    ),
    howItFits(),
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
    h(
      'div',
      { class: 'columns level' },
      latestActivity(ctx.block.number),
      keyInformation(fund, roles, launched),
    ),
    h(
      'p',
      { class: 'hint footnote' },
      'Test USD is a faucet token with no value, and anyone can mint it to any address, including the desk. ' +
        'Interest is simulated: when the NAV is raised, Test USD is minted to the desk to stand in for the fund’s earnings.',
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
