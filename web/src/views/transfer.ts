// Transfer. For investors. The compliance rules are asked first, as a call that changes nothing,
// and their answer is shown in plain words before anyone is asked to sign.

import type { Address } from 'viem';
import { fundShareTokenAbi } from '../abi';
import { assessTransfer, type TransferVerdict } from '../checks';
import { requireDeployment } from '../config';
import type { View, ViewContext } from '../context';
import { canTransfer, sharesOf, tokenPaused, type AccountView } from '../data';
import { SHARE_DECIMALS, formatSharesExact, parseAmount } from '../format';
import { actionForm, addressInput, debounce, needsRole, readAddress } from '../forms';
import { labelOf } from '../labels';
import { REASONS } from '../reasons';
import { isInvestor } from '../status';
import { field, h, notice, section, setContent, table, textInput, type Child } from '../ui';

/** Asks the chain everything that decides whether the transfer would go through. */
async function check(from: Address, to: Address, amount: bigint): Promise<TransferVerdict> {
  const [rules, balance, paused] = await Promise.all([canTransfer(from, to, amount), sharesOf(from), tokenPaused()]);
  return assessTransfer({ ...rules, balance, amount, paused });
}

function verdictNodes(verdict: TransferVerdict): Child[] {
  return [
    notice(verdict.rules.startsWith('The compliance rules allow') ? 'ok' : 'error', verdict.rules),
    ...verdict.otherProblems.map((problem) => notice('warn', problem)),
  ];
}

type Reading = { from: Address; to: Address; amount: bigint } | string | null;

/**
 * A box that shows the verdict for whatever is typed, a moment after typing stops.
 * @returns The box, and a function that asks again at once.
 */
function liveVerdict(inputs: readonly HTMLInputElement[], read: () => Reading): { box: HTMLElement; refresh: () => Promise<void> } {
  const box = h('div', { class: 'preview', 'aria-live': 'polite' });
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    const reading = read();
    if (reading === null) return setContent(box);
    if (typeof reading === 'string') return setContent(box, notice('warn', reading));
    try {
      const verdict = await check(reading.from, reading.to, reading.amount);
      if (mine === latest) setContent(box, ...verdictNodes(verdict));
    } catch {
      if (mine === latest) setContent(box, notice('warn', 'The compliance rules could not be read from the chain.'));
    }
  };
  const later = debounce(() => void refresh());
  for (const input of inputs) {
    input.addEventListener('input', later);
    input.addEventListener('change', later);
  }
  return { box, refresh };
}

/**
 * Reads the two boxes every transfer form has.
 * @returns The transfer, a sentence saying what is wrong, or null while the form is still empty.
 */
function readTransfer(from: Address | null, toText: string, amountText: string, untouched: boolean): Reading {
  if (untouched) return null;
  if (!from) return 'Enter the sender’s wallet address.';
  const to = readAddress(toText);
  if (!to) return 'Enter the recipient’s wallet address.';
  if (BigInt(to) === 0n) return 'The zero address is not a wallet. Shares leave the fund through redemption.';
  const amount = parseAmount(amountText, SHARE_DECIMALS);
  if (amount === null || amount === 0n) return 'Enter a number of shares.';
  return { from, to, amount };
}

/** Open to anyone: ask the compliance rules about a transfer between any two wallets. */
function checker(): HTMLElement {
  const from = addressInput();
  const to = addressInput();
  const amount = textInput({ value: '1', inputmode: 'decimal' });
  const read = () =>
    readTransfer(
      readAddress(from.input.value),
      to.input.value,
      amount.value,
      from.input.value.trim() === '' && to.input.value.trim() === '',
    );
  const result = liveVerdict([from.input, to.input, amount], read);

  // Pairs of the demo's own wallets, so that a visitor can see an answer with one click. The
  // buttons name the wallets and not the outcome: the answer is whatever the chain says now.
  const w = requireDeployment().wallets;
  const pairs: [Address, Address][] = [
    [w.exampleBank, w.exampleAssetManagerNewWallet],
    [w.exampleBank, w.unapprovedWallet],
    [w.exampleAssetManager, w.exampleBank],
  ];
  const examples = pairs.map(([sender, recipient]) =>
    h(
      'button',
      {
        type: 'button',
        class: 'small',
        onClick: () => {
          from.set(sender);
          to.set(recipient);
          void result.refresh();
        },
      },
      `${labelOf(sender)} to ${labelOf(recipient)}`,
    ),
  );

  return h(
    'form',
    { class: 'action', onSubmit: (event: Event) => event.preventDefault() },
    h('h3', {}, 'Check a transfer'),
    h(
      'p',
      { class: 'hint' },
      'Asks the compliance rules whether shares could move between two wallets. It is a read-only call: ' +
        'nothing is signed or sent. Try an example, or type any two addresses.',
    ),
    h(
      'div',
      { class: 'field', role: 'group', 'aria-labelledby': 'transfer-examples' },
      h('span', { class: 'field-label', id: 'transfer-examples' }, 'Examples'),
      h('div', { class: 'examples' }, ...examples),
    ),
    field('From', from.element),
    field('To', to.element),
    field('Shares', amount),
    result.box,
  );
}

/** For a connected investor: check, then sign. */
function sender(ctx: ViewContext, account: AccountView): HTMLElement {
  const to = addressInput();
  const amount = textInput({ placeholder: '250,000', inputmode: 'decimal' });
  const read = (untouched: boolean) => readTransfer(account.account, to.input.value, amount.value, untouched);
  const result = liveVerdict([to.input, amount], () => read(to.input.value.trim() === '' && amount.value.trim() === '')).box;

  return actionForm({
    ctx,
    title: 'Send shares',
    description: 'The compliance rules are asked first. If they refuse, the reason is shown and your wallet is not asked to sign.',
    fields: [
      field('To', to.element),
      field('Shares', amount, `You hold ${formatSharesExact(account.shares)} shares.`),
      result,
    ],
    submitLabel: 'Transfer',
    success: 'Shares transferred.',
    async build() {
      const reading = read(false);
      if (reading === null || typeof reading === 'string') return reading ?? 'Enter a recipient and an amount.';
      // Asked again at the moment of signing, in case the registry changed while the form was open.
      const verdict = await check(reading.from, reading.to, reading.amount);
      setContent(result, ...verdictNodes(verdict));
      if (!verdict.allowed) return 'This transfer would be refused, so nothing was sent to your wallet.';
      return {
        address: requireDeployment().fundShareToken,
        abi: fundShareTokenAbi,
        functionName: 'transfer',
        args: [reading.to, reading.amount],
        token: 'shares',
      };
    },
  });
}

export const transfer: View = async (ctx) => {
  const codes = Object.keys(REASONS)
    .map(Number)
    .sort((a, b) => a - b);

  return h(
    'div',
    {},
    h('h1', {}, 'Transfer'),
    h(
      'p',
      { class: 'lede' },
      'Shares move only between wallets the fund has approved. The share token asks the compliance rules before ' +
        'every movement and refuses with a reason code if the answer is no. The same question can be asked without sending anything.',
    ),
    h(
      'div',
      { class: 'forms' },
      checker(),
      ctx.account && isInvestor(ctx.account) && ctx.canSign
        ? sender(ctx, ctx.account)
        : h(
            'div',
            {},
            needsRole(
              'an investor’s',
              ctx,
              'a form to send shares, which asks the compliance rules first and asks for a signature only if they allow the transfer',
            ),
          ),
    ),
    section(
      'Reason codes',
      h('p', { class: 'hint' }, 'The compliance rules return one of these with every answer. A refused transfer carries the code in its error.'),
      table(
        ['Code', 'Name in the contracts', 'Meaning'],
        codes.map((code) => [code, h('span', { class: 'mono' }, REASONS[code]!.name), REASONS[code]!.text]),
        { title: 1 },
      ),
    ),
  );
};
