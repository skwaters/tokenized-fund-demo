// Investor registry. Anyone can read it. The compliance officer can change it.

import { identityRegistryAbi } from '../abi';
import { requireDeployment } from '../config';
import type { View, ViewContext } from '../context';
import { loadFund, type InvestorRow } from '../data';
import { dateToTimestamp, formatBps, formatDate, formatShares, jurisdictionToBytes, jurisdictionToText, ratioBps } from '../format';
import { actionForm, addressInput, needsRole, readAddress } from '../forms';
import { standingNote, standingOf } from '../status';
import type { ContractCall } from '../tx';
import { addressNode, field, h, meter, section, table, textInput, type Child } from '../ui';

function standingBadges(row: InvestorRow, now: bigint): Child {
  const standing = standingOf(row, now);
  const kind = standing === 'Approved' ? 'badge-ok' : standing === 'Never approved' ? '' : 'badge-warn';
  return h(
    'span',
    { class: 'stack' },
    h('span', {}, h('span', { class: `badge ${kind}` }, standing), row.frozen ? h('span', { class: 'badge badge-error' }, 'Frozen') : null),
    h('span', { class: 'hint' }, standingNote(row, now)),
  );
}

/** A wallet's shares, with a bar and a figure for its part of all the shares in issue. */
function holding(shares: bigint, total: bigint): Child {
  const bps = ratioBps(shares, total);
  if (bps === null) return formatShares(shares);
  return h(
    'span',
    { class: 'share' },
    h('span', { class: 'share-amount' }, formatShares(shares)),
    meter(bps, `${formatBps(bps)} of the shares in issue`),
    h('span', { class: 'share-percent' }, formatBps(bps)),
  );
}

function registryCall(functionName: string, args: readonly unknown[]): ContractCall {
  return { address: requireDeployment().identityRegistry, abi: identityRegistryAbi, functionName, args };
}

function forms(ctx: ViewContext): HTMLElement {
  const oneYearOn = formatDate(ctx.block.timestamp + 365n * 24n * 60n * 60n);

  // Approve or renew
  const approveWallet = addressInput();
  const approveJurisdiction = textInput({ placeholder: 'US', maxlength: 2, class: 'narrow' });
  const approveExpiry = h('input', { type: 'date', value: oneYearOn });
  const approve = actionForm({
    ctx,
    title: 'Approve or renew an investor',
    description: 'Records that the investor has passed onboarding. Approving a wallet again replaces its jurisdiction and expiry.',
    fields: [
      field('Wallet', approveWallet.element),
      field('Jurisdiction', approveJurisdiction, 'Two-letter country code, for example US or GB.'),
      field('Approval expires on', approveExpiry, 'The approval lapses at the end of this day (UTC).'),
    ],
    submitLabel: 'Approve investor',
    success: 'Investor approved.',
    build() {
      const wallet = readAddress(approveWallet.input.value);
      const jurisdiction = jurisdictionToBytes(approveJurisdiction.value);
      const expiresAt = dateToTimestamp(approveExpiry.value);
      if (!wallet) return 'Enter the investor’s wallet address.';
      if (!jurisdiction) return 'Enter the jurisdiction as a two-letter country code, for example US.';
      if (expiresAt === null) return 'Choose the date the approval expires.';
      return registryCall('approveInvestor', [wallet, jurisdiction, expiresAt]);
    },
  });

  // Everything else
  const changeWallet = addressInput();
  const action = h(
    'select',
    {},
    h('option', { value: 'freeze' }, 'Freeze the wallet'),
    h('option', { value: 'unfreeze' }, 'Unfreeze the wallet'),
    h('option', { value: 'revokeInvestor' }, 'Revoke the approval'),
    h('option', { value: 'setJurisdiction' }, 'Change the jurisdiction'),
    h('option', { value: 'setExpiry' }, 'Change the expiry'),
  );
  const newJurisdiction = textInput({ placeholder: 'GB', maxlength: 2, class: 'narrow' });
  const newExpiry = h('input', { type: 'date', value: oneYearOn });
  const jurisdictionField = field('New jurisdiction', newJurisdiction, 'Two-letter country code.');
  const expiryField = field('New expiry', newExpiry, 'The approval lapses at the end of this day (UTC).');
  const effect = h('p', { class: 'hint' });

  const EFFECTS: Record<string, string> = {
    freeze: 'A frozen wallet cannot send, receive, subscribe or redeem. Its shares can still be moved by the transfer agent.',
    unfreeze: 'Lifts the freeze. The wallet’s approval is unchanged.',
    revokeInvestor: 'The investor can no longer subscribe or transfer, but can still redeem.',
    setJurisdiction: 'Changes the country the investor is recorded under. An investor in a blocked jurisdiction cannot receive shares.',
    setExpiry: 'Changes when the approval lapses. After that the investor can redeem only.',
  };
  const showFields = () => {
    jurisdictionField.hidden = action.value !== 'setJurisdiction';
    expiryField.hidden = action.value !== 'setExpiry';
    effect.textContent = EFFECTS[action.value] ?? '';
  };
  action.addEventListener('change', showFields);
  showFields();

  const change = actionForm({
    ctx,
    title: 'Change a wallet',
    fields: [field('Wallet', changeWallet.element), field('Action', action), effect, jurisdictionField, expiryField],
    submitLabel: 'Send',
    success: 'Registry updated.',
    build() {
      const wallet = readAddress(changeWallet.input.value);
      if (!wallet) return 'Enter the wallet address.';
      if (action.value === 'setJurisdiction') {
        const jurisdiction = jurisdictionToBytes(newJurisdiction.value);
        if (!jurisdiction) return 'Enter the jurisdiction as a two-letter country code, for example GB.';
        return registryCall('setJurisdiction', [wallet, jurisdiction]);
      }
      if (action.value === 'setExpiry') {
        const expiresAt = dateToTimestamp(newExpiry.value);
        if (expiresAt === null) return 'Choose the new expiry date.';
        return registryCall('setExpiry', [wallet, expiresAt]);
      }
      return registryCall(action.value, [wallet]);
    },
  });

  return h('div', { class: 'forms' }, approve, change);
}

export const registry: View = async (ctx) => {
  const fund = await loadFund(ctx.block);
  const now = fund.blockTime;

  return h(
    'div',
    {},
    h('h1', {}, 'Investor registry'),
    h(
      'p',
      { class: 'lede' },
      'Every wallet the fund knows. Only a wallet that is approved, not expired, not frozen and not in a blocked ' +
        'jurisdiction can receive shares. No personal data is on chain: a wallet address, a country code, a date and two flags.',
    ),
    table(
      ['Wallet', 'Standing', 'Jurisdiction', 'Approval expires', 'Shares held'],
      fund.investors.map((row) => [
        addressNode(row.wallet),
        standingBadges(row, now),
        jurisdictionToText(row.jurisdiction) || 'Not set',
        row.expiresAt === 0n ? 'Not set' : formatDate(row.expiresAt),
        holding(row.shares, fund.sharesOutstanding),
      ]),
      { empty: 'No wallets are in the registry yet.', title: 0 },
    ),
    section(
      'Compliance officer actions',
      ctx.account?.isComplianceOfficer && ctx.canSign ? forms(ctx) : needsRole(
            'the compliance officer’s',
            ctx,
            'forms to approve, renew or revoke an investor, change a jurisdiction or expiry date, and freeze or unfreeze a wallet',
          ),
    ),
  );
};
