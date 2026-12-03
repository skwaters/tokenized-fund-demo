// Turns decoded contract events into rows for the activity log. Pure: no chain access, no DOM.

import {
  formatBps,
  formatCash,
  formatDate,
  formatNav,
  formatSharesExact,
  formatTimestamp,
  jurisdictionToText,
} from './format';
import { roleName } from './roles';

export type ContractKey = 'identityRegistry' | 'complianceRules' | 'fundShareToken' | 'testUSD' | 'subscriptionDesk';

export const CONTRACT_TITLES: Readonly<Record<ContractKey, string>> = {
  identityRegistry: 'Identity registry',
  complianceRules: 'Compliance rules',
  fundShareToken: 'Share token (STF)',
  testUSD: 'Test USD (tUSD)',
  subscriptionDesk: 'Subscription desk',
};

/** One event as it comes off the chain, decoded. */
export interface DecodedEvent {
  contract: ContractKey;
  eventName: string;
  args: Readonly<Record<string, unknown>>;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  /** Unix seconds of the block, when known. */
  timestamp: number | null;
}

/** One line of the activity log. */
export interface ActivityRow {
  blockNumber: bigint;
  logIndex: number;
  timestamp: number | null;
  transactionHash: string;
  contract: ContractKey;
  /** The event's name in the contract, for example "InvestorApproved". */
  eventName: string;
  /** What happened, for example "Investor approved". */
  action: string;
  /** The role that acted, for example "Compliance officer". */
  role: string;
  /** The wallets involved, most relevant first. */
  addresses: string[];
  details: string;
  /**
   * A token transfer of zero. Anyone can cause one between any two wallets with
   * transferFrom(a, b, 0), so the log hides these unless asked.
   */
  zeroValue: boolean;
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

type Described = Pick<ActivityRow, 'action' | 'role' | 'addresses' | 'details'> & { zeroValue?: boolean };

const sameAddress = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const address = (value: unknown) => String(value);
const big = (value: unknown) => (typeof value === 'bigint' ? value : 0n);

function describeRoleEvent(event: DecodedEvent): Described | null {
  const { eventName, args } = event;
  const on = `${roleName(String(args.role))} on ${CONTRACT_TITLES[event.contract]}`;
  if (eventName === 'RoleGranted') {
    return { action: 'Role granted', role: 'Issuer', addresses: [address(args.account), address(args.sender)], details: on };
  }
  if (eventName === 'RoleRevoked') {
    // A holder can give up its own role with renounceRole. Anything else is the issuer revoking.
    const renounced = sameAddress(args.account, address(args.sender));
    return {
      action: renounced ? 'Role renounced' : 'Role revoked',
      role: renounced ? 'Role holder' : 'Issuer',
      addresses: renounced ? [address(args.account)] : [address(args.account), address(args.sender)],
      details: on,
    };
  }
  if (eventName === 'RoleAdminChanged') {
    return { action: 'Role administrator changed', role: 'Issuer', addresses: [], details: on };
  }
  return null;
}

/**
 * Describes one event. Returns null for an event this dashboard does not know.
 * @param desk The SubscriptionDesk address, used to tell which way cash is moving.
 */
export function describeEvent(event: DecodedEvent, desk: string): Described | null {
  const { contract, eventName, args } = event;

  const roleEvent = describeRoleEvent(event);
  if (roleEvent) return roleEvent;

  if (contract === 'identityRegistry') {
    const wallet = [address(args.wallet)];
    switch (eventName) {
      case 'InvestorApproved':
        return {
          action: 'Investor approved',
          role: 'Compliance officer',
          addresses: wallet,
          details: `Jurisdiction ${jurisdictionToText(String(args.jurisdiction))}, approval expires ${formatDate(big(args.expiresAt))}`,
        };
      case 'InvestorRevoked':
        return { action: 'Investor approval revoked', role: 'Compliance officer', addresses: wallet, details: '' };
      case 'JurisdictionSet':
        return {
          action: 'Jurisdiction changed',
          role: 'Compliance officer',
          addresses: wallet,
          details: `${jurisdictionToText(String(args.oldJurisdiction))} to ${jurisdictionToText(String(args.newJurisdiction))}`,
        };
      case 'ExpirySet':
        return {
          action: 'Approval expiry changed',
          role: 'Compliance officer',
          addresses: wallet,
          details: `${formatDate(big(args.oldExpiresAt))} to ${formatDate(big(args.newExpiresAt))}`,
        };
      case 'WalletFrozen':
        return { action: 'Wallet frozen', role: 'Compliance officer', addresses: wallet, details: '' };
      case 'WalletUnfrozen':
        return { action: 'Wallet unfrozen', role: 'Compliance officer', addresses: wallet, details: '' };
    }
  }

  if (contract === 'complianceRules') {
    const code = jurisdictionToText(String(args.jurisdiction));
    if (eventName === 'JurisdictionBlocked') {
      return { action: 'Jurisdiction blocked', role: 'Issuer', addresses: [], details: code };
    }
    if (eventName === 'JurisdictionUnblocked') {
      return { action: 'Jurisdiction unblocked', role: 'Issuer', addresses: [], details: code };
    }
  }

  if (contract === 'fundShareToken') {
    switch (eventName) {
      case 'Transfer': {
        const amount = `${formatSharesExact(big(args.value))} shares`;
        const zeroValue = big(args.value) === 0n;
        if (sameAddress(args.from, ZERO_ADDRESS)) {
          return { action: 'Shares issued', role: 'Subscription desk', addresses: [address(args.to)], details: amount, zeroValue };
        }
        if (sameAddress(args.to, ZERO_ADDRESS)) {
          return { action: 'Shares cancelled', role: 'Subscription desk', addresses: [address(args.from)], details: amount, zeroValue };
        }
        return {
          action: 'Shares transferred',
          role: 'Investor',
          addresses: [address(args.from), address(args.to)],
          details: amount,
          zeroValue,
        };
      }
      case 'ForcedTransfer':
        return {
          action: 'Forced transfer',
          role: 'Transfer agent',
          addresses: [address(args.from), address(args.to), address(args.agent)],
          details: `${formatSharesExact(big(args.amount))} shares, ordered by the transfer agent`,
        };
      case 'Approval':
        return {
          action: 'Share allowance set',
          role: 'Investor',
          addresses: [address(args.owner), address(args.spender)],
          details: `${formatSharesExact(big(args.value))} shares`,
        };
      case 'Paused':
        return { action: 'Share token paused', role: 'Issuer', addresses: [address(args.account)], details: '' };
      case 'Unpaused':
        return { action: 'Share token resumed', role: 'Issuer', addresses: [address(args.account)], details: '' };
    }
  }

  if (contract === 'testUSD') {
    if (eventName === 'Transfer') {
      const amount = `${formatCash(big(args.value))} tUSD`;
      const zeroValue = big(args.value) === 0n;
      if (sameAddress(args.from, ZERO_ADDRESS)) {
        return { action: 'Test USD minted', role: 'Faucet (anyone)', addresses: [address(args.to)], details: amount, zeroValue };
      }
      if (sameAddress(args.to, desk)) {
        return { action: 'Cash paid to the desk', role: 'Investor', addresses: [address(args.from)], details: amount, zeroValue };
      }
      if (sameAddress(args.from, desk)) {
        return { action: 'Cash paid by the desk', role: 'Subscription desk', addresses: [address(args.to)], details: amount, zeroValue };
      }
      return {
        action: 'Test USD transferred',
        role: 'Holder',
        addresses: [address(args.from), address(args.to)],
        details: amount,
        zeroValue,
      };
    }
    if (eventName === 'Approval') {
      return {
        action: 'Test USD allowance set',
        role: 'Holder',
        addresses: [address(args.owner), address(args.spender)],
        details: `${formatCash(big(args.value))} tUSD`,
      };
    }
  }

  if (contract === 'subscriptionDesk') {
    switch (eventName) {
      case 'Subscribed':
        return {
          action: 'Subscription',
          role: 'Investor',
          addresses: [address(args.investor)],
          details: `${formatCash(big(args.cash))} tUSD for ${formatSharesExact(big(args.shares))} shares at NAV ${formatNav(big(args.nav))}`,
        };
      case 'Redeemed':
        return {
          action: 'Redemption',
          role: 'Investor',
          addresses: [address(args.investor)],
          details: `${formatSharesExact(big(args.shares))} shares for ${formatCash(big(args.cash))} tUSD at NAV ${formatNav(big(args.nav))}`,
        };
      case 'NavUpdated':
        // The desk's constructor records the launch NAV as a change from zero. That one is the
        // deployment, not a post by the fund administrator.
        if (big(args.oldNav) === 0n) {
          return { action: 'Fund launched', role: 'Issuer (deployment)', addresses: [], details: `NAV ${formatNav(big(args.newNav))}` };
        }
        return {
          action: 'NAV posted',
          role: 'Fund administrator',
          addresses: [],
          details: `${formatNav(big(args.oldNav))} to ${formatNav(big(args.newNav))}`,
        };
      case 'MaxNavChangeUpdated':
        return {
          action: 'NAV change limit changed',
          role: 'Fund administrator',
          addresses: [],
          details: `${formatBps(big(args.oldMaxNavChangeBps))} to ${formatBps(big(args.newMaxNavChangeBps))}`,
        };
    }
  }

  return null;
}

/**
 * Builds the activity log from decoded events: newest first.
 *
 * A forced transfer emits two events from the share token in one transaction: the standard
 * Transfer and then ForcedTransfer. Read alone, the Transfer looks like the investor sent the
 * shares. Its role is corrected here to the transfer agent.
 */
export function buildActivityRows(events: readonly DecodedEvent[], desk: string): ActivityRow[] {
  const forced = new Set<string>();
  for (const event of events) {
    if (event.contract === 'fundShareToken' && event.eventName === 'ForcedTransfer') {
      forced.add(forcedKey(event.transactionHash, event.args.from, event.args.to, event.args.amount));
    }
  }

  const rows: ActivityRow[] = [];
  for (const event of events) {
    const described = describeEvent(event, desk);
    if (!described) continue;

    let { action, role } = described;
    if (
      event.contract === 'fundShareToken' &&
      event.eventName === 'Transfer' &&
      forced.has(forcedKey(event.transactionHash, event.args.from, event.args.to, event.args.value))
    ) {
      action = 'Shares moved by forced transfer';
      role = 'Transfer agent';
    }

    rows.push({
      blockNumber: event.blockNumber,
      logIndex: event.logIndex,
      timestamp: event.timestamp,
      transactionHash: event.transactionHash,
      contract: event.contract,
      eventName: event.eventName,
      action,
      role,
      addresses: unique(described.addresses),
      details: described.details,
      zeroValue: described.zeroValue ?? false,
    });
  }

  rows.sort((a, b) =>
    a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber < b.blockNumber ? 1 : -1,
  );
  return rows;
}

/**
 * How well a line says what its transaction was for. Zero means it never belongs in a summary.
 *
 * Test USD comes from a faucet that anyone can use and an allowance moves nothing, so neither is
 * the fund's doing. A movement of shares is the point of a plain transfer, and a side effect of
 * a subscription, a redemption or a forced transfer, which have events of their own. A role
 * granted while a contract is being deployed matters less than what the deployment set up.
 */
function summaryWeight(row: ActivityRow): number {
  if (row.zeroValue || row.contract === 'testUSD' || row.eventName === 'Approval') return 0;
  if (row.eventName === 'Transfer') return 1;
  if (row.eventName.startsWith('Role')) return 2;
  return 3;
}

/**
 * The log cut down to one line for each transaction, newest first: the line that says what the
 * transaction was for. A redemption, for example, cancels shares, pays out cash and emits the
 * desk's own event, and only the last of those is kept.
 * @param rows The activity log, newest first.
 * @param limit The most lines to return.
 */
export function summariseActivity(rows: readonly ActivityRow[], limit: number): ActivityRow[] {
  // A Map keeps its keys in the order they were first added, which here is the log's order.
  const best = new Map<string, ActivityRow>();
  for (const row of rows) {
    const weight = summaryWeight(row);
    if (weight === 0) continue;
    const kept = best.get(row.transactionHash);
    if (!kept || weight > summaryWeight(kept)) best.set(row.transactionHash, row);
  }
  return [...best.values()].slice(0, limit);
}

/**
 * Every jurisdiction that has ever been blocked, as two-letter codes. Some may since have been
 * unblocked: the contract is asked about each. The code is the whole of a block's details, as
 * describeEvent writes them.
 */
export function everBlocked(rows: readonly ActivityRow[]): string[] {
  return [...new Set(rows.filter((row) => row.eventName === 'JurisdictionBlocked').map((row) => row.details))];
}

/** Drops repeats, for example when the issuer grants a role to itself at deployment. */
function unique(addresses: readonly string[]): string[] {
  const seen = new Set<string>();
  return addresses.filter((a) => (seen.has(a.toLowerCase()) ? false : (seen.add(a.toLowerCase()), true)));
}

function forcedKey(transactionHash: string, from: unknown, to: unknown, amount: unknown): string {
  return [transactionHash, String(from), String(to), String(amount)].join('|').toLowerCase();
}

export const ACTIVITY_CSV_HEADERS = [
  'Time (UTC)',
  'Block',
  'Action',
  'Role',
  'Contract',
  'Addresses',
  'Details',
  'Transaction hash',
  'Transaction link',
] as const;

/**
 * The activity log as CSV cells. Addresses are written in full, each with its name where known.
 * @param label Gives the name of an address, or an empty string.
 * @param transactionUrl Gives the block explorer link for a transaction, or an empty string.
 */
export function activityCsvRows(
  rows: readonly ActivityRow[],
  label: (address: string) => string,
  transactionUrl: (hash: string) => string,
): string[][] {
  return rows.map((row) => [
    row.timestamp === null ? '' : formatTimestamp(row.timestamp).replace(' UTC', ''),
    row.blockNumber.toString(),
    row.action,
    row.role,
    CONTRACT_TITLES[row.contract],
    row.addresses.map((a) => (label(a) ? `${label(a)} ${a}` : a)).join('; '),
    row.details,
    row.transactionHash,
    transactionUrl(row.transactionHash),
  ]);
}
