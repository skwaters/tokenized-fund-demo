// Transfer. For investors. The compliance rules are asked first, as a call that changes nothing,
// and their answer is shown in plain words before anyone is asked to sign.

import type { Address } from 'viem';
import { fundShareTokenAbi } from '../abi';
import { assessTransfer, transferChecks, type CheckLine, type TransferChecks, type TransferVerdict } from '../checks';
import { requireDeployment } from '../config';
import type { View, ViewContext } from '../context';
import { loadTransfer, type AccountView } from '../data';
import { SHARE_DECIMALS, formatSharesExact, parseAmount } from '../format';
import { actionForm, addressInput, debounce, needsRole, readAddress } from '../forms';
import { labelOf } from '../labels';
import { REASONS } from '../reasons';
import { isInvestor } from '../status';
import { addressNode, field, h, notice, section, setContent, textInput, type Child } from '../ui';

interface Report {
  from: Address;
  to: Address;
  /** The reason code ComplianceRules returned. */
  code: number;
  verdict: TransferVerdict;
  /** The same checks one by one, worked out from the two registry records. */
  checks: TransferChecks;
}

/** Asks the chain everything that decides whether the transfer would go through. */
async function check(from: Address, to: Address, amount: bigint): Promise<Report> {
  const facts = await loadTransfer(from, to, amount);
  return { from, to, code: facts.code, verdict: assessTransfer(facts), checks: transferChecks(facts.sender, facts.recipient, facts.now) };
}

const CHECK_STATES: Record<CheckLine['state'], string> = { pass: 'Passed', fail: 'Failed', na: 'Does not apply' };

/**
 * One side of a transfer: whose wallet it is, and each check the rules make of it. The check that
 * gave the reason code is marked, because the contract reports the first failure only.
 */
function checkedSide(role: string, wallet: Address, lines: readonly CheckLine[], reported: number): HTMLElement {
  return h(
    'div',
    { class: 'verdict-side' },
    h('div', { class: 'verdict-who' }, h('span', { class: 'verdict-role' }, role), ' ', addressNode(wallet)),
    h(
      'ul',
      { class: 'checks', role: 'list', 'aria-label': `Checks on the ${role.toLowerCase()}` },
      ...lines.map((line) =>
        h(
          'li',
          { class: `check ${line.state}`, role: 'listitem' },
          h('span', { class: 'check-mark', 'aria-hidden': 'true' }),
          h(
            'span',
            { class: 'check-text' },
            h('span', { class: 'check-label' }, line.label),
            h('span', { class: 'sr-only' }, `: ${CHECK_STATES[line.state]}. `),
            line.state === 'fail' && line.code === reported ? h('span', { class: 'check-code' }, `Reason code ${reported}`) : null,
            ' ',
            h('span', { class: 'check-detail' }, line.detail),
          ),
        ),
      ),
    ),
  );
}

function verdictNodes(report: Report): Child[] {
  return [
    notice(report.code === 0 ? 'ok' : 'error', report.verdict.rules),
    // The sentence above is the contract's own answer. The list under it is worked out here from
    // the two registry records. The two are read at one block and must agree. If they ever did
    // not, the contract's answer would be left to stand alone.
    report.checks.code === report.code
      ? h(
          'div',
          { class: 'verdict-box' },
          h(
            'div',
            { class: 'verdict-sides' },
            checkedSide('Sender', report.from, report.checks.sender, report.code),
            checkedSide('Recipient', report.to, report.checks.recipient, report.code),
          ),
        )
      : null,
    ...report.verdict.otherProblems.map((problem) => notice('warn', problem)),
  ];
}

interface CodeList {
  element: HTMLElement;
  /** Points out the code an answer came back with, or none. */
  mark(code: number | null): void;
}

/** The reason codes as a list, with the one the latest answer returned pointed out. */
function reasonCodes(): CodeList {
  const codes = Object.keys(REASONS)
    .map(Number)
    .sort((a, b) => a - b);
  const rows = new Map(
    codes.map((code) => [
      code,
      h(
        'li',
        { role: 'listitem' },
        h('span', { class: 'code-number' }, code),
        h(
          'span',
          { class: 'code-text' },
          h('span', { class: 'code-meaning' }, REASONS[code]!.text),
          ' ',
          // The mark sits on the name's line, so that a row keeps its height when the mark moves to it.
          h(
            'span',
            { class: 'code-foot' },
            h('span', { class: 'code-name' }, REASONS[code]!.name),
            ' ',
            h('span', { class: 'code-latest', hidden: true }, 'Latest answer'),
          ),
        ),
      ),
    ]),
  );
  return {
    element: h('ol', { class: 'codes', role: 'list' }, ...rows.values()),
    mark(code) {
      for (const [number, row] of rows) {
        row.classList.toggle('current', number === code);
        row.querySelector<HTMLElement>('.code-latest')!.hidden = number !== code;
      }
    },
  };
}

type Reading = { from: Address; to: Address; amount: bigint } | string | null;

/**
 * A box that shows the verdict for whatever is typed, a moment after typing stops.
 * @param answered Told the reason code of each answer, or null when there is no answer to show.
 * @returns The box, and a function that asks again at once.
 */
function liveVerdict(
  inputs: readonly HTMLInputElement[],
  read: () => Reading,
  answered: (code: number | null) => void,
): { box: HTMLElement; refresh: () => Promise<void> } {
  const box = h('div', { class: 'preview', 'aria-live': 'polite' });
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    const reading = read();
    if (reading === null || typeof reading === 'string') {
      answered(null);
      return setContent(box, reading === null ? null : notice('warn', reading));
    }
    try {
      const report = await check(reading.from, reading.to, reading.amount);
      if (mine !== latest) return;
      setContent(box, ...verdictNodes(report));
      answered(report.code);
    } catch {
      if (mine !== latest) return;
      setContent(box, notice('warn', 'The compliance rules could not be read from the chain.'));
      answered(null);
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
function checker(answered: (code: number | null) => void): HTMLElement {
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
  const result = liveVerdict([from.input, to.input, amount], read, answered);

  // Pairs of the demo's own wallets, so that a visitor can see an answer with one click. The
  // buttons name the wallets and not the outcome: the answer is whatever the chain says now.
  const w = requireDeployment().wallets;
  const pairs: [Address, Address][] = [
    [w.exampleBank, w.exampleAssetManagerNewWallet],
    [w.exampleBank, w.unapprovedWallet],
    [w.exampleAssetManager, w.exampleBank],
  ];
  const show = ([sender, recipient]: [Address, Address]) => {
    from.set(sender);
    to.set(recipient);
    void result.refresh();
  };
  const examples = pairs.map((pair) =>
    h('button', { type: 'button', class: 'small', onClick: () => show(pair) }, `${labelOf(pair[0])} to ${labelOf(pair[1])}`),
  );

  // The screen opens on the transfer toward the wallet that was never approved, so that the first
  // thing a visitor sees is the rules giving an answer, not three empty boxes.
  show(pairs[1]!);

  return h(
    'form',
    { class: 'action', 'aria-label': 'Check a transfer', onSubmit: (event: Event) => event.preventDefault() },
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
function sender(ctx: ViewContext, account: AccountView, answered: (code: number | null) => void): HTMLElement {
  const to = addressInput();
  const amount = textInput({ placeholder: '250,000', inputmode: 'decimal' });
  const read = (untouched: boolean) => readTransfer(account.account, to.input.value, amount.value, untouched);
  const result = liveVerdict([to.input, amount], () => read(to.input.value.trim() === '' && amount.value.trim() === ''), answered).box;

  return actionForm({
    ctx,
    label: 'Send shares',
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
      const report = await check(reading.from, reading.to, reading.amount);
      setContent(result, ...verdictNodes(report));
      answered(report.code);
      if (!report.verdict.allowed) return 'This transfer would be refused, so nothing was sent to your wallet.';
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
  const codes = reasonCodes();
  const investor = ctx.account !== null && isInvestor(ctx.account) && ctx.canSign;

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
      { class: 'columns top' },
      h(
        'div',
        {},
        ctx.account && investor
          ? section(
              'Send shares',
              h(
                'p',
                { class: 'hint' },
                'The compliance rules are asked first. If they refuse, the reason is shown and your wallet is not asked to sign.',
              ),
              sender(ctx, ctx.account, codes.mark),
            )
          : null,
        section(
          'Check a transfer',
          h(
            'p',
            { class: 'hint' },
            'Asks the compliance rules whether shares could move between two wallets. It is a read-only call: nothing is ' +
              'signed or sent. It opens on one of the examples. Try another, or type any two addresses.',
          ),
          checker(codes.mark),
        ),
      ),
      section(
        'Reason codes',
        h('p', { class: 'hint' }, 'The compliance rules return one of these with every answer. A refused transfer carries the code in its error.'),
        codes.element,
      ),
    ),
    investor
      ? null
      : section(
          'Investor actions',
          needsRole(
            'an investor’s',
            ctx,
            'a form to send shares, which asks the compliance rules first and asks for a signature only if they allow the transfer',
          ),
        ),
  );
};
