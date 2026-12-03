// Fund operations. The fund administrator posts the NAV. The transfer agent moves shares out of
// a lost or frozen wallet.

import type { Address } from 'viem';
import { fundShareTokenAbi, subscriptionDeskAbi, testUSDAbi } from '../abi';
import { navChangePercent, navLimits, navScale, navWithinLimit } from '../checks';
import { requireDeployment } from '../config';
import type { View, ViewContext } from '../context';
import { canReceive, investorOf, loadFund, sharesOf, tokenPaused, tryNav, type FundSnapshot } from '../data';
import { explainRevert } from '../errors';
import {
  CASH_DECIMALS,
  NAV_DECIMALS,
  SHARE_DECIMALS,
  cashToCover,
  formatBps,
  formatCash,
  formatNav,
  formatSharesExact,
  formatTimestamp,
  parseAmount,
} from '../format';
import { actionForm, addressInput, debounce, needsRole, readAddress } from '../forms';
import { reasonText } from '../reasons';
import { standingOf } from '../status';
import { asOf, facts, field, h, notice, section, setContent, textInput, type Child } from '../ui';

// TestUSD.MAX_MINT_PER_CALL: 10,000,000 tUSD.
const FAUCET_LIMIT = 10_000_000n * 10n ** BigInt(CASH_DECIMALS);

/** A box under a form that is redrawn a moment after typing stops. */
function live(inputs: readonly HTMLInputElement[], describe: () => Promise<Child[]> | Child[]): HTMLElement {
  const box = h('div', { class: 'preview', 'aria-live': 'polite' });
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    try {
      const content = await describe();
      if (mine === latest) setContent(box, ...content);
    } catch {
      if (mine === latest) setContent(box, notice('warn', 'This could not be read from the chain.'));
    }
  };
  const later = debounce(() => void refresh());
  for (const input of inputs) {
    input.addEventListener('input', later);
    input.addEventListener('change', later);
  }
  void refresh();
  return box;
}

/**
 * A bar with the range the desk accepts in its middle third, the current NAV at the centre and a
 * mark where the NAV being tried falls. The sentence above it gives the answer. This shows how far
 * from the range the NAV is.
 */
function navBar(fund: FundSnapshot, tried: bigint, accepted: boolean): HTMLElement {
  const limits = navLimits(fund.nav, fund.maxNavChangeBps);
  const scale = navScale(fund.nav, tried, fund.maxNavChangeBps);
  const where =
    scale.beyond === 'above'
      ? 'above the range, past the end of this bar'
      : scale.beyond === 'below'
        ? 'below the range, past the end of this bar'
        : accepted
          ? 'inside the range'
          : tried > fund.nav
            ? 'above the range'
            : 'below the range';
  const end = (text: string, label: string) => h('span', {}, h('span', { class: 'nav-end-figure' }, text), ' ', label);

  return h(
    'div',
    {
      class: 'nav-scale',
      role: 'img',
      'aria-label': `The desk accepts ${formatNav(limits.lowest)} to ${formatNav(limits.highest)}. ${formatNav(tried)} is ${where}.`,
    },
    h(
      'div',
      { class: 'nav-tried-row' },
      h(
        'span',
        { class: 'nav-tried-label', style: `left: ${scale.tried}%; transform: translateX(-${scale.tried}%)` },
        scale.beyond === 'below' ? '‹ ' : null,
        formatNav(tried),
        scale.beyond ? ', off this bar' : null,
        scale.beyond === 'above' ? ' ›' : null,
      ),
    ),
    h(
      'div',
      { class: 'nav-track' },
      h('span', { class: 'nav-band' }),
      h('span', { class: 'nav-now' }),
      h('span', { class: accepted ? 'nav-tried accepted' : 'nav-tried refused', style: `left: ${scale.tried}%` }),
    ),
    h('div', { class: 'nav-ends' }, end(formatNav(limits.lowest), 'lowest'), end(formatNav(fund.nav), 'current'), end(formatNav(limits.highest), 'highest')),
  );
}

/** Open to anyone: ask the desk whether it would accept a NAV. */
function navTest(fund: FundSnapshot): HTMLElement {
  const limits = navLimits(fund.nav, fund.maxNavChangeBps);
  const limit = `${formatBps(fund.maxNavChangeBps)} per post`;
  // Worked out from the current NAV, so that they stay examples of the same things after it moves.
  const examples: [bigint, string][] = [
    [fund.nav * 10n, 'a slipped decimal point'],
    [fund.nav + 50n, 'a small rise'],
    [limits.highest + 1n, 'just past the limit'],
  ];
  // The box opens on the mistake the limit is there to catch, so a visitor sees it caught.
  const input = textInput({ value: formatNav(examples[0]![0]), inputmode: 'decimal' });

  const result = live([input], async () => {
    if (input.value.trim() === '') return [];
    const nav = parseAmount(input.value, NAV_DECIMALS);
    if (nav === null) return [notice('warn', 'Enter a NAV in tUSD per share, with at most 6 decimal places, for example 1.000450.')];

    const answer = await tryNav(nav);
    // The sentence and the bar use the figures this screen loaded. If the desk's answer is not the
    // one those figures give, the NAV has moved since, and the contract's answer is left to stand alone.
    const agrees = nav > 0n && navWithinLimit(fund.nav, nav, fund.maxNavChangeBps) === answer.accepted;
    const change = `${formatNav(fund.nav)} to ${formatNav(nav)} is a change of ${navChangePercent(fund.nav, nav)}`;
    // A refusal names the nearer end of the range, because one step past it still reads as "1.00%".
    const bound = nav > fund.nav ? `highest it accepts now is ${formatNav(limits.highest)}` : `lowest it accepts now is ${formatNav(limits.lowest)}`;
    const headline = answer.accepted
      ? notice('ok', agrees ? `The desk would accept this NAV. ${change}, within the limit of ${limit}.` : 'The desk would accept this NAV.')
      : notice(
          'error',
          agrees && answer.error === 'NavChangeTooLarge'
            ? `The desk refuses this NAV. ${change}. The ${bound}, ${formatBps(fund.maxNavChangeBps)} from the current NAV. (Contract error NavChangeTooLarge.)`
            : `The desk refuses this NAV. ${explainRevert(answer.error, answer.args)} (Contract error ${answer.error}.)`,
        );
    return [headline, agrees ? navBar(fund, nav, answer.accepted) : null];
  });

  const buttons = examples.map(([nav, what]) =>
    h(
      'button',
      {
        type: 'button',
        class: 'small',
        onClick: () => {
          input.value = formatNav(nav);
          input.dispatchEvent(new Event('input'));
        },
      },
      `${formatNav(nav)} (${what})`,
    ),
  );

  return h(
    'form',
    { class: 'action', 'aria-label': 'Test a NAV', onSubmit: (event: Event) => event.preventDefault() },
    h(
      'div',
      { class: 'field', role: 'group', 'aria-labelledby': 'nav-examples' },
      h('span', { class: 'field-label', id: 'nav-examples' }, 'Examples'),
      h('div', { class: 'examples' }, ...buttons),
    ),
    field('NAV to test (tUSD per share)', input),
    result,
  );
}

function navForms(ctx: ViewContext, fund: FundSnapshot): HTMLElement {
  const d = requireDeployment();
  const limits = navLimits(fund.nav, fund.maxNavChangeBps);

  const newNav = textInput({ placeholder: formatNav(fund.nav), inputmode: 'decimal' });
  const navPreview = live([newNav], () => {
    if (newNav.value.trim() === '') return [];
    const nav = parseAmount(newNav.value, NAV_DECIMALS);
    if (nav === null || nav === 0n) return [notice('warn', 'Enter the NAV in tUSD per share, with at most 6 decimal places, for example 1.000450.')];

    const change = `${formatNav(fund.nav)} to ${formatNav(nav)} is a change of ${navChangePercent(fund.nav, nav)}.`;
    if (!navWithinLimit(fund.nav, nav, fund.maxNavChangeBps)) {
      return [
        notice(
          'error',
          `${change} That is more than the limit of ${formatBps(fund.maxNavChangeBps)} per post, so the desk would refuse it. Check for a typing mistake.`,
        ),
      ];
    }
    const needed = cashToCover(fund.sharesOutstanding, nav);
    return [
      notice('ok', `${change} Within the limit.`),
      needed > fund.deskCash
        ? notice(
            'info',
            `At that NAV, redeeming every share takes ${formatCash(needed)} tUSD. The desk holds ${formatCash(fund.deskCash)}, ` +
              `so it would be ${formatCash(needed - fund.deskCash)} tUSD short until earnings are added.`,
          )
        : null,
    ];
  });
  const post = actionForm({
    ctx,
    title: 'Post NAV',
    description:
      `The desk accepts a NAV between ${formatNav(limits.lowest)} and ${formatNav(limits.highest)} now: ` +
      `at most ${formatBps(fund.maxNavChangeBps)} from the current ${formatNav(fund.nav)} in one post. ` +
      'A larger move is refused as a likely typing mistake.',
    fields: [field('New NAV (tUSD per share)', newNav), navPreview],
    submitLabel: 'Post NAV',
    success: 'NAV posted.',
    build() {
      const nav = parseAmount(newNav.value, NAV_DECIMALS);
      if (nav === null || nav === 0n) return 'Enter the NAV in tUSD per share, with at most 6 decimal places.';
      // An out-of-range NAV is not stopped here. It goes to the desk as a trial call, so the
      // refusal shown is the contract's own. Nothing is sent when the trial fails.
      return { address: d.subscriptionDesk, abi: subscriptionDeskAbi, functionName: 'setNav', args: [nav] };
    },
  });

  // Interest is simulated. A real fund's cash grows as its holdings pay interest. Here nothing
  // earns anything, so after the NAV is raised the faucet stands in for the earnings.
  const needed = cashToCover(fund.sharesOutstanding, fund.nav);
  const shortfall = needed > fund.deskCash ? needed - fund.deskCash : 0n;
  const earnings = textInput({ value: shortfall > 0n ? formatCash(shortfall) : '', placeholder: '0.00', inputmode: 'decimal' });
  const topUp = actionForm({
    ctx,
    title: 'Add simulated earnings',
    description:
      'Stands in for interest earned by the fund’s holdings: mints Test USD from the faucet to the desk. ' +
      'This is the demo’s shortcut, not part of a real fund’s process.',
    fields: [
      field(
        'Amount (tUSD)',
        earnings,
        shortfall > 0n
          ? `The desk is ${formatCash(shortfall)} tUSD short of redeeming every share at the current NAV.`
          : 'The desk already holds enough to redeem every share at the current NAV.',
      ),
    ],
    submitLabel: 'Mint to the desk',
    success: 'Simulated earnings added to the desk.',
    build() {
      const amount = parseAmount(earnings.value, CASH_DECIMALS);
      if (amount === null || amount === 0n) return 'Enter an amount of tUSD, with at most 6 decimal places.';
      if (amount > FAUCET_LIMIT) return `The faucet gives at most ${formatCash(FAUCET_LIMIT)} tUSD per request.`;
      return { address: d.testUSD, abi: testUSDAbi, functionName: 'mint', args: [d.subscriptionDesk, amount], token: 'cash' };
    },
  });

  return h('div', { class: 'forms' }, post, topUp);
}

function forcedTransferForm(ctx: ViewContext): HTMLElement {
  const from = addressInput();
  const to = addressInput();
  const amount = textInput({ placeholder: '250,000', inputmode: 'decimal' });

  /** What the chain says about the two wallets, for the preview and for the last check before signing. */
  const inspect = async (source: Address | null, target: Address | null, shares: bigint | null) => {
    const lines: Child[] = [];
    let blocked = false;
    const [paused, balance, record, recipient] = await Promise.all([
      tokenPaused(),
      source ? sharesOf(source) : null,
      source ? investorOf(source) : null,
      target ? canReceive(target) : null,
    ]);

    if (balance !== null && record !== null) {
      const standing = `${standingOf(record, ctx.block.timestamp)}${record.frozen ? ', frozen' : ''}`;
      lines.push(h('div', {}, `The source wallet holds ${formatSharesExact(balance)} shares. Standing: ${standing}.`));
      if (shares !== null && shares > balance) {
        blocked = true;
        lines.push(notice('warn', 'The source wallet holds fewer shares than the amount.'));
      }
    }
    if (recipient !== null) {
      if (recipient.ok) {
        lines.push(notice('ok', 'The replacement wallet passes every recipient check.'));
      } else {
        blocked = true;
        lines.push(notice('error', `The replacement wallet cannot receive shares. ${reasonText(recipient.code)} (Reason code ${recipient.code}.)`));
      }
    }
    if (paused) {
      blocked = true;
      lines.push(notice('warn', 'The share token is paused. A forced transfer is refused while it is.'));
    }
    return { lines, blocked };
  };

  const preview = live([from.input, to.input, amount], async () => {
    const source = readAddress(from.input.value);
    const target = readAddress(to.input.value);
    if (!source && !target) return [];
    return (await inspect(source, target, parseAmount(amount.value, SHARE_DECIMALS))).lines;
  });

  return actionForm({
    ctx,
    title: 'Forced transfer',
    description:
      'Moves shares out of a wallet without its signature, for a lost key or a frozen wallet. The sender is not ' +
      'checked. The recipient must still pass every recipient check, so shares cannot be forced to an unapproved wallet.',
    fields: [
      field('From (the lost or frozen wallet)', from.element),
      field('To (the approved replacement)', to.element),
      field('Shares', amount),
      preview,
    ],
    submitLabel: 'Force transfer',
    success: 'Forced transfer completed.',
    async build() {
      const source = readAddress(from.input.value);
      const target = readAddress(to.input.value);
      const shares = parseAmount(amount.value, SHARE_DECIMALS);
      if (!source || BigInt(source) === 0n) return 'Enter the wallet to move shares out of.';
      if (!target || BigInt(target) === 0n) return 'Enter the replacement wallet.';
      if (shares === null || shares === 0n) return 'Enter a number of shares.';
      const { lines, blocked } = await inspect(source, target, shares);
      setContent(preview, ...lines);
      if (blocked) return 'This forced transfer would be refused, so nothing was sent to your wallet.';
      return {
        address: requireDeployment().fundShareToken,
        abi: fundShareTokenAbi,
        functionName: 'forcedTransfer',
        args: [source, target, shares],
        token: 'shares',
      };
    },
  });
}

export const operations: View = async (ctx) => {
  const fund = await loadFund(ctx.block);
  const limits = navLimits(fund.nav, fund.maxNavChangeBps);
  const account = ctx.account;
  const admin = account?.isFundAdmin === true && ctx.canSign;
  const navFacts: [string, Child][] = [
    ['Current NAV', `${formatNav(fund.nav)} tUSD per share`],
    ['Last posted', formatTimestamp(fund.navUpdatedAt)],
    ['Change limit', `${formatBps(fund.maxNavChangeBps)} per post`],
    ['Accepted now', `${formatNav(limits.lowest)} to ${formatNav(limits.highest)}`],
  ];
  const navNote = h(
    'p',
    { class: 'hint' },
    'The limit guards against a mistyped NAV, for example 10.0004 for 1.0004. It is not a control over the fund ' +
      'administrator, who can also change it. In production the limit would be set by another party and the NAV would come from the fund’s accounting system.',
  );

  return h(
    'div',
    {},
    h('h1', {}, 'Fund operations'),
    h(
      'p',
      { class: 'lede' },
      'Two operational roles, each held by its own wallet. The fund administrator prices the fund. ' +
        'The transfer agent recovers shares from a lost or frozen wallet. Neither can do the other’s job.',
    ),
    // The fund administrator posts a NAV with the forms. Everyone else can put one to the desk as a question.
    admin ? section('Net asset value', facts(navFacts), navNote, navForms(ctx, fund)) : null,
    admin
      ? null
      : h(
          'div',
          { class: 'columns top' },
          section(
            'Test a NAV',
            h(
              'p',
              { class: 'hint' },
              'Asks the subscription desk whether it would accept a NAV. It is a trial call made as the fund administrator: ' +
                'nothing is signed or sent, and the answer is the contract’s own. It opens on one of the examples. Try another, or type any NAV.',
            ),
            navTest(fund),
          ),
          section(
            'Net asset value',
            h('div', { class: 'fact-card' }, facts(navFacts, { spread: true }), asOf(fund.blockNumber, fund.blockTime)),
            navNote,
          ),
        ),
    admin
      ? null
      : section(
          'Fund administrator actions',
          needsRole(
            'the fund administrator’s',
            ctx,
            'forms to post a new NAV, which the desk refuses outside the accepted range, and to add simulated earnings to the desk',
          ),
        ),
    section(
      'Forced transfer',
      h(
        'p',
        { class: 'hint' },
        'Every forced transfer emits its own event naming the transfer agent, the two wallets and the amount, and appears in the activity log.',
      ),
      account?.isTransferAgent && ctx.canSign
        ? h('div', { class: 'forms' }, forcedTransferForm(ctx))
        : needsRole(
            'the transfer agent’s',
            ctx,
            'a form to move shares out of a lost or frozen wallet into an approved one, with the recipient checked first',
          ),
    ),
  );
};
