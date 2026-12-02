// Fund operations. The fund administrator posts the NAV. The transfer agent moves shares out of
// a lost or frozen wallet.

import type { Address } from 'viem';
import { fundShareTokenAbi, subscriptionDeskAbi, testUSDAbi } from '../abi';
import { navChangePercent, navLimits, navWithinLimit } from '../checks';
import { requireDeployment } from '../config';
import type { View, ViewContext } from '../context';
import { canReceive, investorOf, loadFund, sharesOf, tokenPaused, type FundSnapshot } from '../data';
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
import { facts, field, h, notice, section, setContent, textInput, type Child } from '../ui';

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
    section(
      'Net asset value',
      facts([
        ['Current NAV', `${formatNav(fund.nav)} tUSD per share`],
        ['Last posted', formatTimestamp(fund.navUpdatedAt)],
        ['Change limit', `${formatBps(fund.maxNavChangeBps)} per post`],
        ['Accepted now', `${formatNav(limits.lowest)} to ${formatNav(limits.highest)}`],
      ]),
      h(
        'p',
        { class: 'hint' },
        'The limit guards against a mistyped NAV, for example 10.0004 for 1.0004. It is not a control over the fund ' +
          'administrator, who can also change it. In production the limit would be set by another party and the NAV would come from the fund’s accounting system.',
      ),
      account?.isFundAdmin && ctx.canSign
        ? navForms(ctx, fund)
        : needsRole(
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
