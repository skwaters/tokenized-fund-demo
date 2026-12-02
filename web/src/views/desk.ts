// Subscribe and redeem. For investors. Shows what an order would give before anything is signed.

import { zeroAddress } from 'viem';
import { subscriptionDeskAbi, testUSDAbi } from '../abi';
import { requireDeployment } from '../config';
import type { View, ViewContext } from '../context';
import { canTransfer, loadFund, previewRedeem, previewSubscribe, type AccountView, type FundSnapshot } from '../data';
import {
  CASH_DECIMALS,
  SHARE_DECIMALS,
  formatCash,
  formatNav,
  formatShares,
  formatSharesExact,
  parseAmount,
  sharesToCash,
} from '../format';
import { actionForm, debounce, needsRole } from '../forms';
import { reasonText } from '../reasons';
import { isInvestor, standingNote, standingOf } from '../status';
import { facts, field, h, notice, section, setContent, textInput, type Child } from '../ui';

/**
 * Shows the result of an order under its amount box as the person types.
 * @param describe Works out what to show for the text typed, or null to show nothing.
 */
function livePreview(input: HTMLInputElement, describe: (text: string) => Promise<Child[] | null>): HTMLElement {
  const box = h('div', { class: 'preview', 'aria-live': 'polite' });
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    try {
      const content = await describe(input.value);
      if (mine === latest) setContent(box, ...(content ?? []));
    } catch {
      if (mine === latest) setContent(box, notice('warn', 'The preview could not be read from the chain.'));
    }
  };
  input.addEventListener('input', debounce(() => void refresh()));
  void refresh();
  return box;
}

/**
 * Open to anyone: what an order would give at the current NAV. The figures come from the desk's
 * own preview functions, so they are the amounts a real order would settle at, rounding included.
 */
function priceCheck(fund: FundSnapshot): HTMLElement {
  const pay = textInput({ value: '1,000,000', inputmode: 'decimal' });
  const payResult = livePreview(pay, async (text) => {
    if (text.trim() === '') return null;
    const cash = parseAmount(text, CASH_DECIMALS);
    if (cash === null || cash === 0n) return [notice('warn', 'Enter an amount of tUSD, with at most 6 decimal places.')];
    const shares = await previewSubscribe(cash);
    return [
      h('div', {}, 'Buys ', h('strong', {}, `${formatSharesExact(shares)} shares`), ` at NAV ${formatNav(fund.nav)}.`),
      shares === 0n ? notice('warn', 'The amount is too small to buy any shares at the current NAV.') : null,
    ];
  });

  const give = textInput({ value: '250,000', inputmode: 'decimal' });
  const giveResult = livePreview(give, async (text) => {
    if (text.trim() === '') return null;
    const shares = parseAmount(text, SHARE_DECIMALS);
    if (shares === null || shares === 0n) return [notice('warn', 'Enter a number of shares.')];
    const cash = await previewRedeem(shares);
    return [
      h('div', {}, 'Pays ', h('strong', {}, `${formatCash(cash)} tUSD`), ` at NAV ${formatNav(fund.nav)}.`),
      cash > fund.deskCash
        ? notice('warn', `The desk holds ${formatCash(fund.deskCash)} tUSD, less than this redemption needs, so it would be refused.`)
        : null,
    ];
  });

  return h(
    'form',
    { class: 'action', onSubmit: (event: Event) => event.preventDefault() },
    h('h3', {}, 'Price an order'),
    h(
      'p',
      { class: 'hint' },
      'Asks the subscription desk what an order would give at the current NAV. It is a read-only call: nothing is signed or sent.',
    ),
    field('Subscribe with (tUSD)', pay),
    payResult,
    field('Redeem (shares)', give),
    giveResult,
  );
}

function forms(ctx: ViewContext, account: AccountView, fund: FundSnapshot): HTMLElement[] {
  const d = requireDeployment();

  // 1. Faucet
  const faucetAmount = textInput({ value: '1,000,000', inputmode: 'decimal' });
  const faucet = actionForm({
    ctx,
    title: '1. Get Test USD from the faucet',
    description: 'Test USD has no value. Anyone can mint up to 10,000,000 per request.',
    fields: [field('Amount (tUSD)', faucetAmount)],
    submitLabel: 'Mint Test USD',
    success: 'Test USD minted to your wallet.',
    build() {
      const amount = parseAmount(faucetAmount.value, CASH_DECIMALS);
      if (amount === null || amount === 0n) return 'Enter an amount of tUSD, with at most 6 decimal places.';
      return { address: d.testUSD, abi: testUSDAbi, functionName: 'mint', args: [account.account, amount], token: 'cash' };
    },
  });

  // 2. Approve
  const allowanceAmount = textInput({ value: '1,000,000', inputmode: 'decimal' });
  const approve = actionForm({
    ctx,
    title: '2. Allow the desk to take payment',
    description: 'Sets the most Test USD the subscription desk may take from your wallet when you subscribe.',
    fields: [field('Allowance (tUSD)', allowanceAmount, `Now: ${formatCash(account.cashAllowance)} tUSD.`)],
    submitLabel: 'Set allowance',
    success: 'Allowance set.',
    build() {
      const amount = parseAmount(allowanceAmount.value, CASH_DECIMALS);
      if (amount === null) return 'Enter an amount of tUSD, with at most 6 decimal places.';
      return { address: d.testUSD, abi: testUSDAbi, functionName: 'approve', args: [d.subscriptionDesk, amount], token: 'cash' };
    },
  });

  // 3. Subscribe
  const subscribeAmount = textInput({ placeholder: '1,000,000', inputmode: 'decimal' });
  const subscribePreview = livePreview(subscribeAmount, async (text) => {
    if (text.trim() === '') return null;
    const cash = parseAmount(text, CASH_DECIMALS);
    if (cash === null || cash === 0n) return [notice('warn', 'Enter an amount of tUSD, with at most 6 decimal places.')];

    const shares = await previewSubscribe(cash);
    const rules = await canTransfer(zeroAddress, account.account, shares);
    const problems: string[] = [];
    if (shares === 0n) problems.push('The amount is too small to buy any shares at the current NAV.');
    if (fund.paused) problems.push('The share token is paused.');
    if (!rules.ok) problems.push(reasonText(rules.code));
    if (cash > account.cash) problems.push(`Your wallet holds ${formatCash(account.cash)} tUSD.`);
    if (cash > account.cashAllowance) problems.push(`The desk’s allowance is ${formatCash(account.cashAllowance)} tUSD. Raise it in step 2.`);

    return [
      h('div', {}, 'You would receive ', h('strong', {}, `${formatSharesExact(shares)} shares`), ` at NAV ${formatNav(fund.nav)}.`),
      ...problems.map((problem) => notice('warn', problem)),
    ];
  });
  const subscribe = actionForm({
    ctx,
    title: '3. Subscribe',
    description: 'Pays Test USD and receives shares in one transaction. If either leg fails, neither happens.',
    fields: [field('Pay (tUSD)', subscribeAmount), subscribePreview],
    submitLabel: 'Subscribe',
    success: 'Subscription settled.',
    build() {
      const cash = parseAmount(subscribeAmount.value, CASH_DECIMALS);
      if (cash === null || cash === 0n) return 'Enter an amount of tUSD, with at most 6 decimal places.';
      return { address: d.subscriptionDesk, abi: subscriptionDeskAbi, functionName: 'subscribe', args: [cash], token: 'cash' };
    },
  });

  // 4. Redeem
  const redeemAmount = textInput({ placeholder: formatShares(account.shares), inputmode: 'decimal' });
  const redeemPreview = livePreview(redeemAmount, async (text) => {
    if (text.trim() === '') return null;
    const shares = parseAmount(text, SHARE_DECIMALS);
    if (shares === null || shares === 0n) return [notice('warn', 'Enter a number of shares.')];

    const cash = await previewRedeem(shares);
    const rules = await canTransfer(account.account, zeroAddress, shares);
    const problems: string[] = [];
    if (cash === 0n) problems.push('The amount is too small to be worth any cash at the current NAV.');
    if (fund.paused) problems.push('The share token is paused.');
    if (!rules.ok) problems.push(reasonText(rules.code));
    if (shares > account.shares) problems.push(`Your wallet holds ${formatSharesExact(account.shares)} shares.`);
    if (cash > fund.deskCash) problems.push(`The desk holds ${formatCash(fund.deskCash)} tUSD, less than this redemption needs.`);

    return [
      h('div', {}, 'You would receive ', h('strong', {}, `${formatCash(cash)} tUSD`), ` at NAV ${formatNav(fund.nav)}.`),
      ...problems.map((problem) => notice('warn', problem)),
    ];
  });
  const redeem = actionForm({
    ctx,
    title: 'Redeem shares',
    description: 'Returns shares to the fund for Test USD at the current NAV. An investor whose approval has lapsed can still redeem.',
    fields: [field('Shares to redeem', redeemAmount, `You hold ${formatSharesExact(account.shares)} shares.`), redeemPreview],
    submitLabel: 'Redeem',
    success: 'Redemption paid.',
    build() {
      const shares = parseAmount(redeemAmount.value, SHARE_DECIMALS);
      if (shares === null || shares === 0n) return 'Enter a number of shares.';
      return { address: d.subscriptionDesk, abi: subscriptionDeskAbi, functionName: 'redeem', args: [shares], token: 'shares' };
    },
  });

  return [
    section('Subscribe', h('div', { class: 'forms' }, faucet, approve, subscribe)),
    section('Redeem', h('div', { class: 'forms' }, redeem)),
  ];
}

export const desk: View = async (ctx) => {
  const fund = await loadFund(ctx.block);
  const account = ctx.account;

  return h(
    'div',
    {},
    h('h1', {}, 'Subscribe and redeem'),
    h(
      'p',
      { class: 'lede' },
      'Investors buy shares from the fund and sell them back at the net asset value. ' +
        'Amounts are rounded down, in the fund’s favour, to the smallest unit of what is received.',
    ),
    facts([
      ['Net asset value per share', `${formatNav(fund.nav)} tUSD`],
      ['Cash held by the desk', `${formatCash(fund.deskCash)} tUSD`],
      [
        'Share token',
        fund.paused
          ? h('span', {}, h('span', { class: 'badge badge-error' }, 'Paused'), ' No subscriptions or redemptions')
          : h('span', { class: 'badge badge-ok' }, 'Active'),
      ],
    ]),
    account
      ? section(
          'Your position',
          facts([
            ['Standing', `${standingOf(account, fund.blockTime)}${account.frozen ? ', frozen' : ''}. ${standingNote(account, fund.blockTime)}`],
            ['Shares', `${formatSharesExact(account.shares)} (worth ${formatCash(sharesToCash(account.shares, fund.nav))} tUSD at the current NAV)`],
            ['Test USD', `${formatCash(account.cash)} tUSD`],
            ['Desk’s allowance', `${formatCash(account.cashAllowance)} tUSD`],
          ]),
        )
      : null,
    // Offered to investors only: wallets the registry has approved, or that still hold shares.
    // Everyone else gets the price check, which signs nothing.
    ...(account && isInvestor(account) && ctx.canSign
      ? forms(ctx, account, fund)
      : [
          h('div', { class: 'forms' }, priceCheck(fund)),
          section(
            'Investor actions',
            needsRole(
              'an investor’s',
              ctx,
              'forms to get Test USD from the faucet, allow the desk to take payment, subscribe and redeem, each showing the expected shares or cash before anything is signed',
            ),
          ),
        ]),
  );
};
