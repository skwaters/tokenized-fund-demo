// Shared pieces for the action forms.

import { getAddress, isAddress, type Address } from 'viem';
import { requireDeployment } from './config';
import type { ViewContext } from './context';
import { labelOf } from './labels';
import { sendTransaction, type ContractCall } from './tx';
import { h, notice, setContent, textInput, type Child } from './ui';

/** An address typed by a person, checked and normalised, or null. */
export function readAddress(text: string): Address | null {
  const trimmed = text.trim();
  return isAddress(trimmed, { strict: false }) ? getAddress(trimmed) : null;
}

let listId = 0;

export interface AddressInput {
  input: HTMLInputElement;
  /** The box with its list of suggestions and the line that names the wallet. */
  element: HTMLElement;
  /** Fills the box in, as if the address had been typed. */
  set(address: Address): void;
}

/**
 * A text box for a wallet address that suggests the demo's own wallets by name.
 * Any address can still be typed or pasted. When the address typed is one the demo knows, its
 * name is shown underneath, so that a box full of hexadecimal says whose wallet it is.
 */
export function addressInput(placeholder = '0x…'): AddressInput {
  const id = `known-wallets-${listId++}`;
  const w = requireDeployment().wallets;
  const known = [w.exampleBank, w.exampleAssetManager, w.exampleAssetManagerNewWallet, w.unapprovedWallet];
  const input = textInput({ placeholder, list: id, class: 'mono wide' });
  const list = h('datalist', { id }, ...known.map((address) => h('option', { value: address }, labelOf(address))));
  const name = h('span', { class: 'hint address-hint', 'aria-live': 'polite' });
  const showName = () => {
    const address = readAddress(input.value);
    name.textContent = address ? labelOf(address) : '';
  };
  input.addEventListener('input', showName);
  input.addEventListener('change', showName);
  return {
    input,
    element: h('span', {}, input, list, name),
    set(address) {
      input.value = address;
      showName();
    },
  };
}

export interface ActionFormOptions {
  /** The form's heading. Left out when the form sits under a section heading that names it. */
  title?: string;
  /** The form's name for a screen reader, when it has no heading of its own. */
  label?: string;
  /** A sentence under the title saying what the action does. */
  description?: Child;
  fields: Child[];
  submitLabel: string;
  /**
   * Reads the form. Returns the transaction to send, or a sentence saying what is wrong with
   * what was typed.
   */
  build(): ContractCall | string | Promise<ContractCall | string>;
  /** Shown above the refreshed screen once the transaction is confirmed. */
  success: string;
  ctx: ViewContext;
}

/**
 * A form that sends one transaction. The button is disabled while a transaction is in progress,
 * so a second click cannot send it twice.
 */
export function actionForm(options: ActionFormOptions): HTMLElement {
  const status = h('div', { class: 'form-status' });
  const button = h('button', { type: 'submit', class: 'primary' }, options.submitLabel);

  const form = h(
    'form',
    {
      class: 'action',
      'aria-label': options.title ? undefined : options.label,
      // A message about what was typed before says nothing about what is typed now.
      // It is kept while a transaction is on its way, when the button is disabled.
      onInput: () => button.disabled || setContent(status),
      onChange: () => button.disabled || setContent(status),
      onSubmit: async (event: Event) => {
        event.preventDefault();
        button.disabled = true;
        try {
          const call = await options.build();
          if (typeof call === 'string') {
            setContent(status, notice('warn', call));
            return;
          }
          const hash = await sendTransaction(call, status);
          if (hash) options.ctx.done(options.success, hash);
        } finally {
          button.disabled = false;
        }
      },
    },
    options.title ? h('h3', {}, options.title) : null,
    options.description ? h('p', { class: 'hint' }, options.description) : null,
    ...options.fields,
    h('div', { class: 'form-actions' }, button),
    status,
  );
  return form;
}

/** Runs a function a short while after the last call, so a preview is not fetched on every keystroke. */
export function debounce(run: () => void, ms = 350): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
}

/**
 * What to show in place of a form when the connected wallet cannot use it. A visitor with no
 * wallet is told what the hidden forms do, so that the screen is not a dead end.
 * @param who Whose wallet the forms are for, for example "the compliance officer’s".
 * @param offers What the forms do, completing the sentence "this section offers ...".
 */
export function needsRole(who: string, ctx: ViewContext, offers: string): HTMLElement {
  if (!ctx.wallet.account) {
    return notice(
      'info',
      h('strong', {}, 'Read-only without a wallet. '),
      `With ${who} wallet connected, this section offers ${offers}. Every action taken so far is in the `,
      h('a', { href: '#/activity' }, 'activity log'),
      '.',
    );
  }
  if (!ctx.canSign) {
    return notice('warn', 'The connected wallet is on another network. Switch it to continue.');
  }
  return notice('info', `The connected wallet is not ${who} wallet, so its actions are not shown.`);
}
