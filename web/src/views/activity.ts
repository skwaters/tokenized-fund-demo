// Activity log. Open to anyone. Every event the five contracts have emitted since deployment.

import { ACTIVITY_CSV_HEADERS, activityCsvRows, CONTRACT_TITLES, type ActivityRow, type ContractKey } from '../activity';
import { loadActivity } from '../activityFeed';
import { chainId, transactionUrl } from '../config';
import type { View } from '../context';
import { toCsv } from '../csv';
import { formatTimestamp } from '../format';
import { labelOf } from '../labels';
import { addressNode, h, notice, setContent, table, transactionNode } from '../ui';

function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = h('a', { href: url, download: filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const activity: View = async (ctx) => {
  const progress = h('p', { class: 'hint' }, 'Reading the event history…');
  const body = h('div', {}, progress);
  const page = h(
    'div',
    {},
    h('h1', {}, 'Activity log'),
    h(
      'p',
      { class: 'lede' },
      'Every event the five contracts have emitted since they were deployed, newest first. ' +
        'It is read from the chain, so it is the same record anyone else can read.',
    ),
    body,
  );

  // The page is returned at once and filled in when the history arrives, because on a public
  // endpoint an old deployment takes several requests to read.
  void (async () => {
    try {
      const log = await loadActivity(ctx.block.number, (done, total) => {
        if (total > 1) progress.textContent = `Reading the event history… ${done} of ${total} parts`;
      });
      draw(body, log.rows, log.fromBlock, log.throughBlock);
    } catch (error) {
      setContent(body, notice('error', 'The event history could not be read. ', error instanceof Error ? error.message : String(error)));
    }
  })();

  return page;
};

function draw(body: HTMLElement, all: readonly ActivityRow[], fromBlock: bigint, throughBlock: bigint): void {
  const contractFilter = h(
    'select',
    { 'aria-label': 'Contract' },
    h('option', { value: '' }, 'All contracts'),
    ...(Object.keys(CONTRACT_TITLES) as ContractKey[]).map((key) => h('option', { value: key }, CONTRACT_TITLES[key])),
  );
  const showZero = h('input', { type: 'checkbox' });
  const exportButton = h('button', { type: 'button' }, 'Export CSV');
  const summary = h('p', { class: 'hint' });
  const tableHolder = h('div');

  let shown: ActivityRow[] = [];

  const redraw = () => {
    const ofContract = all.filter((row) => contractFilter.value === '' || row.contract === contractFilter.value);
    const zeroCount = ofContract.filter((row) => row.zeroValue).length;
    shown = ofContract.filter((row) => showZero.checked || !row.zeroValue);
    summary.textContent =
      `${shown.length} of ${all.length} events, from block ${fromBlock} to block ${throughBlock}.` +
      (zeroCount > 0 && !showZero.checked
        ? zeroCount === 1
          ? ' 1 transfer of zero is hidden.'
          : ` ${zeroCount} transfers of zero are hidden.`
        : '');
    setContent(
      tableHolder,
      table(
        ['Time (UTC)', 'Action', 'Role', 'Addresses', 'Details', 'Transaction'],
        shown.map((row) => [
          h('span', { class: 'time' }, row.timestamp === null ? `block ${row.blockNumber}` : formatTimestamp(row.timestamp).replace(' UTC', '')),
          row.action,
          row.role,
          h('span', { class: 'stack' }, ...row.addresses.map((address) => addressNode(address))),
          row.details,
          transactionNode(row.transactionHash),
        ]),
        { empty: 'No events match.', title: 1 },
      ),
    );
  };

  contractFilter.addEventListener('change', redraw);
  showZero.addEventListener('change', redraw);
  exportButton.addEventListener('click', () => {
    const cells = activityCsvRows(shown, labelOf, transactionUrl);
    download(`sample-treasury-fund-activity-${chainId}-block-${throughBlock}.csv`, toCsv(ACTIVITY_CSV_HEADERS, cells));
  });

  setContent(
    body,
    h(
      'div',
      { class: 'toolbar' },
      h('label', {}, 'Show ', contractFilter),
      // Anyone can cause a token transfer of zero between two wallets they do not own. Such
      // rows say nothing about the fund, so they are hidden unless asked for.
      h('label', { class: 'check' }, showZero, ' Include transfers of zero'),
      exportButton,
    ),
    summary,
    tableHolder,
  );
  redraw();
}
