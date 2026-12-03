// Small helpers for building the page. Text always goes in as text, never as HTML, so nothing
// read from the chain or typed by a person can inject markup.

import { addressUrl, transactionUrl } from './config';
import { formatBps, formatTimestamp, shortAddress, type PartShare } from './format';
import { labelOf } from './labels';
import { standingOf, type InvestorRecord } from './status';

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

export interface TableOptions {
  /** What to say when there are no rows. */
  empty?: string;
  /** The column that says what a row is about. On a narrow screen it heads the stacked row. */
  title?: number;
}

/**
 * A table with a header row. An empty table says so instead of showing nothing.
 *
 * On a narrow screen the stylesheet stacks each row into pairs of heading and value instead of
 * cutting columns off. For that, every cell carries its column's heading, and a cell with nothing
 * in it is marked so that it can be left out. The roles are stated because the stacked layout
 * takes away the elements' own table semantics.
 */
export function table(headers: readonly string[], rows: readonly Child[][], options: TableOptions = {}): HTMLElement {
  if (rows.length === 0) return h('p', { class: 'empty' }, options.empty ?? 'Nothing to show.');
  const cell = (content: Child, column: number) => {
    const td = h('td', { role: 'cell', 'data-label': headers[column] }, content);
    if (td.textContent === '') td.classList.add('blank');
    if (column === options.title) td.classList.add('row-title');
    return td;
  };
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { role: 'table' },
      h(
        'thead',
        { role: 'rowgroup' },
        h('tr', { role: 'row' }, ...headers.map((text) => h('th', { scope: 'col', role: 'columnheader' }, text))),
      ),
      h('tbody', { role: 'rowgroup' }, ...rows.map((cells) => h('tr', { role: 'row' }, ...cells.map(cell)))),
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

export interface MetricOptions {
  /** What the figure is counted in, set smaller beside it. */
  unit?: string;
  /** The one figure the screen leads with. */
  lead?: boolean;
  /** Something to show between the figure and its note, for example a meter. */
  extra?: Child;
}

/** A headline figure on the overview. */
export function metric(label: string, value: Child, note?: Child, options: MetricOptions = {}): HTMLElement {
  return h(
    'div',
    { class: options.lead ? 'metric lead' : 'metric' },
    h('div', { class: 'metric-label' }, label),
    h('div', { class: 'metric-value' }, value, options.unit ? h('span', { class: 'metric-unit' }, ` ${options.unit}`) : null),
    options.extra,
    note ? h('div', { class: 'metric-note' }, note) : null,
  );
}

/**
 * One figure in a strip of figures: the figure, what it counts, and an optional line under it.
 * The figure's element is returned too, for a figure that arrives after the strip is drawn.
 */
export function stat(value: Child, label: string, note?: Child): HTMLElement {
  return h(
    'div',
    { class: 'stat' },
    h('div', { class: 'stat-value' }, value),
    h('div', { class: 'stat-label' }, label),
    note ? h('div', { class: 'stat-note' }, note) : null,
  );
}

/**
 * A bar showing one amount as a share of another. It never stands alone: the words or the
 * figure beside it say the same thing, and a screen reader is given the description.
 * @param bps The share in basis points. More than 10,000 fills the bar and no more.
 * @param description What the bar shows, in words.
 * @param short True when falling short of the whole is a problem, which changes the colour.
 */
export function meter(bps: bigint, description: string, short = false): HTMLElement {
  const percent = Number(bps > 10_000n ? 10_000n : bps) / 100;
  return h(
    'span',
    { class: short ? 'meter short' : 'meter', role: 'img', 'aria-label': description, title: description },
    h('span', { style: `width: ${percent}%` }),
  );
}

/**
 * A bar cut into the parts of a whole, for example how the shares are split among holders.
 * Like a meter it never stands alone: the words beside it make the point, each piece names itself
 * when pointed at, and a screen reader is given the description.
 */
export function splitBar(parts: readonly PartShare[], description: string): HTMLElement {
  return h(
    'span',
    { class: 'split', role: 'img', 'aria-label': description },
    ...parts.map((part) =>
      h('span', { class: part.rest ? 'rest' : undefined, style: `flex-grow: ${part.bps}`, title: `${part.label}: ${formatBps(part.bps)}` }),
    ),
  );
}

/** Grey shapes in the outline of a screen, shown while it is being read from the chain. */
export function skeleton(): HTMLElement {
  const block = (kind: string) => h('div', { class: `skeleton-block ${kind}` });
  return h(
    'div',
    { class: 'skeleton', role: 'status' },
    h('span', { class: 'sr-only' }, 'Loading…'),
    block('title'),
    block('line'),
    h('div', { class: 'skeleton-row' }, block('tile'), block('tile'), block('tile'), block('tile')),
    block('panel'),
  );
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', {}, h('h2', {}, title), ...children);
}

/** A link to another screen, as a box with a title and a line saying what is there. */
export function linkCard(href: string, title: string, note: string): HTMLElement {
  return h('a', { class: 'card', href }, h('span', { class: 'card-title' }, title), h('span', { class: 'card-note' }, note));
}

let fieldCount = 0;

/**
 * A labelled form field with an optional hint underneath.
 * The label names the control and nothing else, and the hint is attached as its description, so
 * a screen reader announces "Wallet", not the label run together with the hint.
 * @param input The control, or an element that wraps it.
 */
export function field(label: string, input: HTMLElement, hint?: Child): HTMLElement {
  const control = input.matches('input, select, textarea') ? input : input.querySelector<HTMLElement>('input, select, textarea');
  const id = `field-${fieldCount++}`;
  const hintNode = hint ? h('span', { class: 'hint', id: `${id}-hint` }, hint) : null;
  if (control) {
    control.id = id;
    if (hintNode) control.setAttribute('aria-describedby', hintNode.id);
  }
  return h('div', { class: 'field' }, h('label', { class: 'field-label', for: control ? id : undefined }, label), input, hintNode);
}

export function textInput(attributes: Attributes = {}): HTMLInputElement {
  return h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', ...attributes });
}

export interface FactsOptions {
  /** Sets each value at the right, across from its term, the way a fund's fact sheet is laid out. */
  spread?: boolean;
}

/** Two-column list of facts: a term and its value. */
export function facts(pairs: readonly [string, Child][], options: FactsOptions = {}): HTMLElement {
  return h(
    'dl',
    { class: options.spread ? 'facts spread' : 'facts' },
    ...pairs.flatMap(([term, value]) => [h('dt', {}, term), h('dd', {}, value)]),
  );
}

/** A wallet's standing as marks: approved or not, and frozen if it is. */
export function standingBadges(record: InvestorRecord, now: bigint): HTMLElement {
  const standing = standingOf(record, now);
  const kind = standing === 'Approved' ? 'badge-ok' : standing === 'Never approved' ? '' : 'badge-warn';
  return h(
    'span',
    {},
    h('span', { class: `badge ${kind}` }, standing),
    record.frozen ? ' ' : null,
    record.frozen ? h('span', { class: 'badge badge-error' }, 'Frozen') : null,
  );
}

export interface QuoteSide {
  /** Whose side it is and which way the amount goes, for example "You pay". */
  label: string;
  amount: string;
  unit: string;
  /** The amount to its last decimal place, where the figure shown is cut short. */
  exact?: string;
}

/**
 * An order as its two sides: what is handed over, and what comes back for it. The spaces between
 * the parts are for a reader of the text alone: the stylesheet sets the parts out without them.
 */
export function quote(give: QuoteSide, receive: QuoteSide): HTMLElement {
  const side = (which: string, s: QuoteSide) =>
    h(
      'div',
      { class: `quote-side ${which}` },
      h('span', { class: 'quote-label' }, s.label),
      ' ',
      h('span', { class: 'quote-amount' }, h('span', {}, s.amount), ' ', h('span', { class: 'quote-unit' }, s.unit)),
      s.exact ? ' ' : null,
      s.exact ? h('span', { class: 'quote-exact' }, s.exact) : null,
    );
  // The outer element is what the stylesheet measures, to stack the two sides where they do not fit side by side.
  return h(
    'div',
    { class: 'quote-box' },
    h('div', { class: 'quote' }, side('give', give), ' ', h('span', { class: 'quote-arrow', 'aria-hidden': 'true' }), side('receive', receive)),
  );
}

export interface StepView {
  title: string;
  state: 'done' | 'next' | 'waiting' | 'blocked';
  note: string;
}

const STEP_STATES: Record<StepView['state'], string> = { done: 'Done', next: 'Next', waiting: 'Not yet', blocked: 'Not available' };

/**
 * Numbered steps toward an action, each marked done, next, still to come or not available.
 * The state is said in words as well as shown by the mark: aloud for every step, and in sight for
 * the two that call for attention.
 */
export function steps(list: readonly StepView[], label: string): HTMLElement {
  return h(
    'ol',
    { class: 'steps', role: 'list', 'aria-label': label },
    ...list.map((step, index) => {
      const flagged = step.state === 'next' || step.state === 'blocked';
      return h(
        'li',
        { class: `step ${step.state}`, role: 'listitem', 'aria-current': step.state === 'next' ? 'step' : undefined },
        h('span', { class: 'step-mark', 'aria-hidden': 'true' }, step.state === 'done' ? null : index + 1),
        h(
          'span',
          { class: 'step-text' },
          h(
            'span',
            { class: 'step-head' },
            h('span', { class: 'step-title' }, step.title),
            ' ',
            h('span', { class: flagged ? 'step-state' : 'sr-only' }, STEP_STATES[step.state]),
          ),
          ' ',
          h('span', { class: 'step-note' }, step.note),
        ),
      );
    }),
  );
}

/** Says which block a screen's figures were read at, the way a fund's fact sheet dates its figures. */
export function asOf(blockNumber: bigint, blockTime: bigint): HTMLElement {
  return h('p', { class: 'asof' }, `As of block ${blockNumber} · ${formatTimestamp(blockTime)}`);
}

/** Replaces everything inside an element. */
export function setContent(element: Element, ...children: Child[]): void {
  element.replaceChildren();
  append(element, children);
}
