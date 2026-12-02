// Small helpers for building the page. Text always goes in as text, never as HTML, so nothing
// read from the chain or typed by a person can inject markup.

import { addressUrl, transactionUrl } from './config';
import { shortAddress } from './format';
import { labelOf } from './labels';

export type Child = Node | string | number | null | undefined | false;

type Attributes = Record<string, string | number | boolean | undefined | ((event: Event) => void)>;

/** Creates an element. Keys starting "on" are event listeners; "class" sets the class. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Attributes = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') element.className = String(value);
    else if (value === true) element.setAttribute(key, '');
    else element.setAttribute(key, String(value));
  }
  append(element, children);
  return element;
}

export function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** A table with a header row. An empty table says so instead of showing nothing. */
export function table(headers: readonly string[], rows: readonly Child[][], empty = 'Nothing to show.'): HTMLElement {
  if (rows.length === 0) return h('p', { class: 'empty' }, empty);
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, ...headers.map((text) => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, ...rows.map((cells) => h('tr', {}, ...cells.map((cell) => h('td', {}, cell))))),
    ),
  );
}

/**
 * An address: its name in the demo if it has one, then a shortened form linked to the block
 * explorer. The full address is in the tooltip.
 */
export function addressNode(address: string, showName = true): HTMLElement {
  const name = showName ? labelOf(address) : '';
  const url = addressUrl(address);
  const short = url
    ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'mono' }, shortAddress(address))
    : h('span', { class: 'mono' }, shortAddress(address));
  short.title = address;
  return h('span', { class: 'address' }, name ? h('span', { class: 'address-name' }, name) : null, short);
}

/** A transaction hash, shortened and linked to the block explorer. */
export function transactionNode(hash: string): HTMLElement {
  const url = transactionUrl(hash);
  const node = url
    ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'mono' }, shortAddress(hash))
    : h('span', { class: 'mono' }, shortAddress(hash));
  node.title = hash;
  return node;
}

export type NoticeKind = 'info' | 'ok' | 'warn' | 'error';

export function notice(kind: NoticeKind, ...children: Child[]): HTMLElement {
  return h('p', { class: `notice notice-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, ...children);
}

/** A headline figure on the overview. */
export function metric(label: string, value: Child, note?: Child): HTMLElement {
  return h(
    'div',
    { class: 'metric' },
    h('div', { class: 'metric-label' }, label),
    h('div', { class: 'metric-value' }, value),
    note ? h('div', { class: 'metric-note' }, note) : null,
  );
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', {}, h('h2', {}, title), ...children);
}

/** A labelled form field with an optional hint underneath. */
export function field(label: string, input: HTMLElement, hint?: Child): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('span', { class: 'hint' }, hint) : null);
}

export function textInput(attributes: Attributes = {}): HTMLInputElement {
  return h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', ...attributes });
}

/** Two-column list of facts: a term and its value. */
export function facts(pairs: readonly [string, Child][]): HTMLElement {
  return h('dl', { class: 'facts' }, ...pairs.flatMap(([term, value]) => [h('dt', {}, term), h('dd', {}, value)]));
}

/** Replaces everything inside an element. */
export function setContent(element: Element, ...children: Child[]): void {
  element.replaceChildren();
  append(element, children);
}
