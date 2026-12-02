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

/**
 * A text box for a wallet address that suggests the demo's own wallets by name.
 * Any address can still be typed or pasted.
 */
export function addressInput(placeholder = '0x…'): { input: HTMLInputElement; element: HTMLElement } {
  const id = `known-wallets-${listId++}`;
  const w = requireDeployment().wallets;
  const known = [w.exampleBank, w.exampleAssetManager, w.exampleAssetManagerNewWallet, w.unapprovedWallet];
  const input = textInput({ placeholder, list: id, class: 'mono wide' });
  const list = h('datalist', { id }, ...known.map((address) => h('option', { value: address }, labelOf(address))));
  return { input, element: h('span', {}, input, list) };
}

export interface ActionFormOptions {
  title: string;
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
    h('h3', {}, options.title),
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

/** What to show in place of a form when the connected wallet cannot use it. */
export function needsRole(who: string, ctx: ViewContext): HTMLElement {
  if (!ctx.wallet.account) {
    return notice('info', `This screen is read-only. Connect ${who} wallet to act.`);
  }
  if (!ctx.canSign) {
    return notice('warn', 'The connected wallet is on another network. Switch it to continue.');
  }
  return notice('info', `The connected wallet is not ${who} wallet, so its actions are not shown.`);
}
