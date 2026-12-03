// Everything the screens read from the chain.

import { BaseError, ContractFunctionRevertedError, type Address, type Hex } from 'viem';
import { complianceRulesAbi, fundShareTokenAbi, identityRegistryAbi, subscriptionDeskAbi, testUSDAbi } from './abi';
import { everBlocked, type ContractKey } from './activity';
import { loadActivity } from './activityFeed';
import { latestBlock, publicClient, reading, type BlockRef } from './chain';
import type { PartyRecord } from './checks';
import { requireDeployment } from './config';
import { jurisdictionToBytes } from './format';
import { ROLE_IDS, type RoleName } from './roles';

export interface InvestorRow {
  wallet: Address;
  approved: boolean;
  frozen: boolean;
  /** bytes2, for example 0x5553 for "US". */
  jurisdiction: Hex;
  /** True when the issuer has blocked that jurisdiction, which stops the wallet receiving shares. */
  jurisdictionBlocked: boolean;
  expiresAt: bigint;
  shares: bigint;
}

const NO_JURISDICTION = '0x0000';

/** Whether the issuer has blocked a jurisdiction, as of a block. A wallet with none recorded is not blocked by this rule. */
function isBlocked(jurisdiction: Hex, blockNumber: bigint): Promise<boolean> {
  if (jurisdiction === NO_JURISDICTION) return Promise.resolve(false);
  return publicClient.readContract({
    address: requireDeployment().complianceRules,
    abi: complianceRulesAbi,
    functionName: 'isJurisdictionBlocked',
    args: [jurisdiction],
    blockNumber,
  });
}

export interface FundSnapshot {
  /** tUSD units per whole share (6 decimals). */
  nav: bigint;
  navUpdatedAt: bigint;
  maxNavChangeBps: bigint;
  /** Share units (18 decimals). */
  sharesOutstanding: bigint;
  /** tUSD units held by the desk (6 decimals). */
  deskCash: bigint;
  paused: boolean;
  /** Every wallet the registry knows, with its record and its shares. */
  investors: InvestorRow[];
  /** Wallets that hold shares now. */
  holderCount: number;
  /** The block these figures were read at, and its time. All reads use this one block. */
  blockNumber: bigint;
  blockTime: bigint;
}

/** The fund's figures and the registry, all read at one block so that they agree with each other. */
export function loadFund(block: BlockRef): Promise<FundSnapshot> {
  return reading(() => readFund(block));
}

async function readFund(block: BlockRef): Promise<FundSnapshot> {
  const d = requireDeployment();
  const at = { blockNumber: block.number };

  const desk = { address: d.subscriptionDesk, abi: subscriptionDeskAbi, ...at } as const;
  const token = { address: d.fundShareToken, abi: fundShareTokenAbi, ...at } as const;
  const registry = { address: d.identityRegistry, abi: identityRegistryAbi, ...at } as const;

  const [nav, navUpdatedAt, maxNavChangeBps, sharesOutstanding, deskCash, paused, walletCount] = await Promise.all([
    publicClient.readContract({ ...desk, functionName: 'nav' }),
    publicClient.readContract({ ...desk, functionName: 'navUpdatedAt' }),
    publicClient.readContract({ ...desk, functionName: 'maxNavChangeBps' }),
    publicClient.readContract({ ...token, functionName: 'totalSupply' }),
    publicClient.readContract({ address: d.testUSD, abi: testUSDAbi, ...at, functionName: 'balanceOf', args: [d.subscriptionDesk] }),
    publicClient.readContract({ ...token, functionName: 'paused' }),
    publicClient.readContract({ ...registry, functionName: 'walletCount' }),
  ]);

  const wallets = await Promise.all(
    Array.from({ length: Number(walletCount) }, (_, index) =>
      publicClient.readContract({ ...registry, functionName: 'walletAt', args: [BigInt(index)] }),
    ),
  );
  const records = await Promise.all(
    wallets.map(async (wallet) => {
      const [record, shares] = await Promise.all([
        publicClient.readContract({ ...registry, functionName: 'getInvestor', args: [wallet] }),
        publicClient.readContract({ ...token, functionName: 'balanceOf', args: [wallet] }),
      ]);
      return { wallet, record, shares };
    }),
  );

  // The rules are asked once about each jurisdiction in the registry, not once for each wallet.
  const jurisdictions = [...new Set(records.map(({ record }) => record.jurisdiction))];
  const blocked = new Map(await Promise.all(jurisdictions.map(async (code) => [code, await isBlocked(code, block.number)] as const)));

  const investors = records.map(
    ({ wallet, record, shares }): InvestorRow => ({
      wallet,
      approved: record.approved,
      frozen: record.frozen,
      jurisdiction: record.jurisdiction,
      jurisdictionBlocked: blocked.get(record.jurisdiction) ?? false,
      expiresAt: record.expiresAt,
      shares,
    }),
  );

  return {
    nav,
    navUpdatedAt,
    maxNavChangeBps,
    sharesOutstanding,
    deskCash,
    paused,
    investors,
    // Only a wallet in the registry can ever have received shares, so counting these is complete.
    holderCount: investors.filter((row) => row.shares > 0n).length,
    blockNumber: block.number,
    blockTime: block.timestamp,
  };
}

/**
 * Every jurisdiction the issuer has blocked, as two-letter codes in alphabetical order.
 *
 * ComplianceRules answers whether one jurisdiction is blocked but keeps no list to read. Every
 * block emits an event, so the candidates come from the event history, and the contract is then
 * asked about each at this block, which also drops any that have since been unblocked.
 */
export async function loadBlockedJurisdictions(block: BlockRef): Promise<string[]> {
  const log = await loadActivity(block.number);
  const checked = await Promise.all(
    everBlocked(log.rows).map(async (code) => {
      const bytes = jurisdictionToBytes(code);
      return bytes !== null && (await reading(() => isBlocked(bytes, block.number))) ? code : null;
    }),
  );
  return checked.filter((code): code is string => code !== null).sort();
}

export interface RoleHolders {
  role: RoleName;
  contract: ContractKey;
  holders: readonly Address[];
}

/** Who holds each role, read from the contracts' own lists. */
export function loadRoleHolders(block: BlockRef): Promise<RoleHolders[]> {
  return reading(() => readRoleHolders(block));
}

async function readRoleHolders(block: BlockRef): Promise<RoleHolders[]> {
  const d = requireDeployment();
  const where: [RoleName, ContractKey, Address][] = [
    ['DEFAULT_ADMIN_ROLE', 'identityRegistry', d.identityRegistry],
    ['DEFAULT_ADMIN_ROLE', 'complianceRules', d.complianceRules],
    ['DEFAULT_ADMIN_ROLE', 'fundShareToken', d.fundShareToken],
    ['DEFAULT_ADMIN_ROLE', 'subscriptionDesk', d.subscriptionDesk],
    ['COMPLIANCE_ROLE', 'identityRegistry', d.identityRegistry],
    ['AGENT_ROLE', 'fundShareToken', d.fundShareToken],
    ['MINTER_ROLE', 'fundShareToken', d.fundShareToken],
    ['FUND_ADMIN_ROLE', 'subscriptionDesk', d.subscriptionDesk],
  ];
  return Promise.all(
    where.map(async ([role, contract, address]) => ({
      role,
      contract,
      // Every role-bearing contract has the same getRoleMembers function.
      holders: await publicClient.readContract({
        address,
        abi: identityRegistryAbi,
        functionName: 'getRoleMembers',
        args: [ROLE_IDS[role]],
        blockNumber: block.number,
      }),
    })),
  );
}

let deploymentTime: Promise<bigint> | null = null;

/**
 * When the contracts were deployed: the time of the deployment block. A block's time never
 * changes, so it is read once and kept for as long as the page is open.
 */
export function loadDeploymentTime(): Promise<bigint> {
  deploymentTime ??= reading(async () => {
    const block = await publicClient.getBlock({ blockNumber: BigInt(requireDeployment().deploymentBlock) });
    return block.timestamp;
  }).catch((error: unknown) => {
    // A failed read is not kept, so that the next screen asks again.
    deploymentTime = null;
    throw error;
  });
  return deploymentTime;
}

export interface AccountView {
  account: Address;
  /** The roles the account holds, checked with hasRole on the contract that defines each. */
  isIssuer: boolean;
  isComplianceOfficer: boolean;
  isTransferAgent: boolean;
  isFundAdmin: boolean;
  /** Its registry record. */
  approved: boolean;
  frozen: boolean;
  jurisdiction: Hex;
  jurisdictionBlocked: boolean;
  expiresAt: bigint;
  /** Balances and the cash the desk may take from it. */
  shares: bigint;
  cash: bigint;
  cashAllowance: bigint;
}

/** What the connected wallet is and holds. */
export function loadAccount(account: Address, block: BlockRef): Promise<AccountView> {
  return reading(() => readAccount(account, block));
}

async function readAccount(account: Address, block: BlockRef): Promise<AccountView> {
  const d = requireDeployment();
  const at = { blockNumber: block.number };
  const hasRole = (address: Address, role: RoleName) =>
    publicClient.readContract({ address, abi: identityRegistryAbi, functionName: 'hasRole', args: [ROLE_IDS[role], account], ...at });

  const [isIssuer, isComplianceOfficer, isTransferAgent, isFundAdmin, record, shares, cash, cashAllowance] =
    await Promise.all([
      hasRole(d.fundShareToken, 'DEFAULT_ADMIN_ROLE'),
      hasRole(d.identityRegistry, 'COMPLIANCE_ROLE'),
      hasRole(d.fundShareToken, 'AGENT_ROLE'),
      hasRole(d.subscriptionDesk, 'FUND_ADMIN_ROLE'),
      publicClient.readContract({ address: d.identityRegistry, abi: identityRegistryAbi, functionName: 'getInvestor', args: [account], ...at }),
      publicClient.readContract({ address: d.fundShareToken, abi: fundShareTokenAbi, functionName: 'balanceOf', args: [account], ...at }),
      publicClient.readContract({ address: d.testUSD, abi: testUSDAbi, functionName: 'balanceOf', args: [account], ...at }),
      publicClient.readContract({ address: d.testUSD, abi: testUSDAbi, functionName: 'allowance', args: [account, d.subscriptionDesk], ...at }),
    ]);

  return {
    account,
    isIssuer,
    isComplianceOfficer,
    isTransferAgent,
    isFundAdmin,
    approved: record.approved,
    frozen: record.frozen,
    jurisdiction: record.jurisdiction,
    jurisdictionBlocked: await isBlocked(record.jurisdiction, block.number),
    expiresAt: record.expiresAt,
    shares,
    cash,
    cashAllowance,
  };
}

/** Asks the compliance rules whether shares may move, as a call that changes nothing. */
export async function canTransfer(from: Address, to: Address, amount: bigint): Promise<{ ok: boolean; code: number }> {
  const [ok, code] = await publicClient.readContract({
    address: requireDeployment().complianceRules,
    abi: complianceRulesAbi,
    functionName: 'canTransfer',
    args: [from, to, amount],
  });
  return { ok, code };
}

export interface TransferReading {
  /** The answer from ComplianceRules.canTransfer. */
  ok: boolean;
  code: number;
  /** FundShareToken.paused. */
  paused: boolean;
  /** The sender's shares, and the shares to move. */
  balance: bigint;
  amount: bigint;
  /** The two registry records the rules read to reach their answer. */
  sender: PartyRecord;
  recipient: PartyRecord;
  /** The time of the block all of this was read at. */
  now: bigint;
}

/**
 * Everything that decides whether shares could move between two wallets: the rules' own answer,
 * the two records it rests on, the sender's balance and the pause. All of it is read at one block,
 * so that the records shown are the ones the answer was reached from.
 */
export function loadTransfer(from: Address, to: Address, amount: bigint): Promise<TransferReading> {
  return reading(async () => {
    const d = requireDeployment();
    const block = await latestBlock();
    const at = { blockNumber: block.number };
    const record = (wallet: Address) =>
      publicClient.readContract({ address: d.identityRegistry, abi: identityRegistryAbi, functionName: 'getInvestor', args: [wallet], ...at });

    const [[ok, code], balance, paused, sender, recipient] = await Promise.all([
      publicClient.readContract({ address: d.complianceRules, abi: complianceRulesAbi, functionName: 'canTransfer', args: [from, to, amount], ...at }),
      publicClient.readContract({ address: d.fundShareToken, abi: fundShareTokenAbi, functionName: 'balanceOf', args: [from], ...at }),
      publicClient.readContract({ address: d.fundShareToken, abi: fundShareTokenAbi, functionName: 'paused', ...at }),
      record(from),
      record(to),
    ]);
    const [senderBlocked, recipientBlocked] = await Promise.all([
      isBlocked(sender.jurisdiction, block.number),
      isBlocked(recipient.jurisdiction, block.number),
    ]);
    const party = (investor: typeof sender, jurisdictionBlocked: boolean): PartyRecord => ({
      approved: investor.approved,
      frozen: investor.frozen,
      expiresAt: investor.expiresAt,
      jurisdiction: investor.jurisdiction,
      jurisdictionBlocked,
    });

    return {
      ok,
      code,
      paused,
      balance,
      amount,
      sender: party(sender, senderBlocked),
      recipient: party(recipient, recipientBlocked),
      now: block.timestamp,
    };
  });
}

/** Asks the compliance rules whether a wallet passes every recipient check. */
export async function canReceive(to: Address): Promise<{ ok: boolean; code: number }> {
  const [ok, code] = await publicClient.readContract({
    address: requireDeployment().complianceRules,
    abi: complianceRulesAbi,
    functionName: 'canReceive',
    args: [to],
  });
  return { ok, code };
}

/** The desk's answer to a NAV: accepted, or refused with the contract's own error. */
export type NavTrial = { accepted: true } | { accepted: false; error: string; args: readonly unknown[] };

/**
 * Asks the subscription desk whether it would accept a NAV. The node runs setNav as a trial call
 * from the fund administrator's address and reports how it would end. Nothing is signed or sent,
 * so anyone can ask, and the answer is the contract's own and not a copy of its rule.
 */
export function tryNav(newNav: bigint): Promise<NavTrial> {
  return reading(async (): Promise<NavTrial> => {
    const d = requireDeployment();
    try {
      await publicClient.simulateContract({
        address: d.subscriptionDesk,
        abi: subscriptionDeskAbi,
        functionName: 'setNav',
        args: [newNav],
        account: d.wallets.fundAdmin,
      });
      return { accepted: true };
    } catch (error) {
      const revert = error instanceof BaseError ? error.walk((cause) => cause instanceof ContractFunctionRevertedError) : null;
      if (revert instanceof ContractFunctionRevertedError && revert.data) {
        return { accepted: false, error: revert.data.errorName, args: revert.data.args ?? [] };
      }
      // Anything else is not an answer from the contract. It is tried again, then reported as unread.
      throw error;
    }
  });
}

export const previewSubscribe = (cash: bigint) =>
  publicClient.readContract({
    address: requireDeployment().subscriptionDesk,
    abi: subscriptionDeskAbi,
    functionName: 'previewSubscribe',
    args: [cash],
  });

export const previewRedeem = (shares: bigint) =>
  publicClient.readContract({
    address: requireDeployment().subscriptionDesk,
    abi: subscriptionDeskAbi,
    functionName: 'previewRedeem',
    args: [shares],
  });

export const sharesOf = (wallet: Address) =>
  publicClient.readContract({
    address: requireDeployment().fundShareToken,
    abi: fundShareTokenAbi,
    functionName: 'balanceOf',
    args: [wallet],
  });

/** Whether the issuer has paused the share token. */
export const tokenPaused = () =>
  publicClient.readContract({ address: requireDeployment().fundShareToken, abi: fundShareTokenAbi, functionName: 'paused' });

/** A wallet's record in the registry, as of now. */
export const investorOf = (wallet: Address) =>
  publicClient.readContract({
    address: requireDeployment().identityRegistry,
    abi: identityRegistryAbi,
    functionName: 'getInvestor',
    args: [wallet],
  });
