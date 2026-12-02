// Reads every event the five contracts have emitted since the deployment block.

import { decodeEventLog, hexToBigInt, hexToNumber, numberToHex, type Abi, type Hex } from 'viem';
import { complianceRulesAbi, fundShareTokenAbi, identityRegistryAbi, subscriptionDeskAbi, testUSDAbi } from './abi';
import { buildActivityRows, type ActivityRow, type ContractKey, type DecodedEvent } from './activity';
import { publicClient } from './chain';
import { chainId, requireDeployment } from './config';

/** A log as the RPC endpoint returns it. Kept in this form so that it can be stored as JSON. */
interface RawLog {
  address: Hex;
  topics: [Hex, ...Hex[]] | [];
  data: Hex;
  blockNumber: Hex;
  logIndex: Hex;
  transactionHash: Hex;
  /** Sent by newer nodes. Filled in from the block when the node leaves it out. */
  blockTimestamp?: Hex;
  removed?: boolean;
}

// Public endpoints refuse a log search over too many blocks at once. The one this dashboard falls
// back to allows just under 50,000, so the search is cut into pieces well inside that.
const BLOCKS_PER_REQUEST = 40_000n;
const REQUESTS_AT_ONCE = 4;

// Blocks this close to the tip can still be replaced by the network. Logs from them are shown but
// not stored, so a replaced block cannot leave a stale row behind.
const UNSETTLED_BLOCKS = 64n;

interface Stored {
  /** The last block whose logs are in the store. */
  through: string;
  logs: RawLog[];
}

function storageKey(): string {
  // The registry address is part of the key, so a new deployment starts with an empty store.
  return `activity:v1:${chainId}:${requireDeployment().identityRegistry.toLowerCase()}`;
}

function readStore(): Stored | null {
  try {
    const text = localStorage.getItem(storageKey());
    if (!text) return null;
    const stored = JSON.parse(text) as Stored;
    return typeof stored.through === 'string' && Array.isArray(stored.logs) ? stored : null;
  } catch {
    return null;
  }
}

function writeStore(stored: Stored): void {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(stored));
  } catch {
    // Storage is full or switched off. The log still works, it just reads everything again next time.
  }
}

async function fetchLogs(fromBlock: bigint, toBlock: bigint): Promise<RawLog[]> {
  const d = requireDeployment();
  const logs = await publicClient.request({
    method: 'eth_getLogs',
    params: [
      {
        address: [d.identityRegistry, d.complianceRules, d.fundShareToken, d.testUSD, d.subscriptionDesk],
        fromBlock: numberToHex(fromBlock),
        toBlock: numberToHex(toBlock),
      },
    ],
  });
  return logs as unknown as RawLog[];
}

/** Fetches a range in pieces, a few at a time, reporting how far it has got. */
async function fetchRange(fromBlock: bigint, toBlock: bigint, onProgress: (done: number, total: number) => void): Promise<RawLog[]> {
  const ranges: [bigint, bigint][] = [];
  for (let start = fromBlock; start <= toBlock; start += BLOCKS_PER_REQUEST) {
    const end = start + BLOCKS_PER_REQUEST - 1n;
    ranges.push([start, end < toBlock ? end : toBlock]);
  }

  const results: RawLog[][] = new Array(ranges.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < ranges.length) {
      const index = next++;
      const [start, end] = ranges[index]!;
      results[index] = await fetchLogs(start, end);
      onProgress(++done, ranges.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(REQUESTS_AT_ONCE, ranges.length) }, worker));
  return results.flat();
}

/** Fills in the block time for logs whose node did not send one. */
async function addTimestamps(logs: RawLog[]): Promise<void> {
  const missing = [...new Set(logs.filter((log) => !log.blockTimestamp).map((log) => log.blockNumber))];
  const times = new Map<Hex, Hex>();
  await Promise.all(
    missing.map(async (blockNumber) => {
      const block = await publicClient.getBlock({ blockNumber: hexToBigInt(blockNumber) });
      times.set(blockNumber, numberToHex(block.timestamp));
    }),
  );
  for (const log of logs) log.blockTimestamp ??= times.get(log.blockNumber);
}

function decode(logs: readonly RawLog[]): DecodedEvent[] {
  const d = requireDeployment();
  const contracts: Record<string, [ContractKey, Abi]> = {
    [d.identityRegistry.toLowerCase()]: ['identityRegistry', identityRegistryAbi as Abi],
    [d.complianceRules.toLowerCase()]: ['complianceRules', complianceRulesAbi as Abi],
    [d.fundShareToken.toLowerCase()]: ['fundShareToken', fundShareTokenAbi as Abi],
    [d.testUSD.toLowerCase()]: ['testUSD', testUSDAbi as Abi],
    [d.subscriptionDesk.toLowerCase()]: ['subscriptionDesk', subscriptionDeskAbi as Abi],
  };

  const events: DecodedEvent[] = [];
  for (const log of logs) {
    const known = contracts[log.address.toLowerCase()];
    if (!known || log.removed) continue;
    try {
      const { eventName, args } = decodeEventLog({ abi: known[1], data: log.data, topics: log.topics });
      events.push({
        contract: known[0],
        eventName: eventName ?? '',
        args: (args ?? {}) as unknown as Record<string, unknown>,
        blockNumber: hexToBigInt(log.blockNumber),
        logIndex: hexToNumber(log.logIndex),
        transactionHash: log.transactionHash,
        timestamp: log.blockTimestamp ? hexToNumber(log.blockTimestamp) : null,
      });
    } catch {
      // An event that is not in the contract's interface. Nothing the deployed contracts emit.
    }
  }
  return events;
}

export interface Activity {
  rows: ActivityRow[];
  /** The block the log is complete up to. */
  throughBlock: bigint;
  fromBlock: bigint;
}

/**
 * The whole activity log, newest first.
 * Blocks read on an earlier visit are kept in the browser's storage, so only new blocks are
 * fetched. That matters as the deployment ages: a public endpoint serves the log a slice at a time.
 */
export async function loadActivity(onProgress: (done: number, total: number) => void = () => {}): Promise<Activity> {
  const d = requireDeployment();
  const deploymentBlock = BigInt(d.deploymentBlock);
  const latest = await publicClient.getBlockNumber();
  const settled = latest > UNSETTLED_BLOCKS ? latest - UNSETTLED_BLOCKS : 0n;

  const stored = readStore();
  const storedThrough = stored ? BigInt(stored.through) : deploymentBlock - 1n;
  // A store that is ahead of the chain belongs to a chain that has since been restarted.
  const usable = stored !== null && storedThrough <= latest;
  const kept = usable ? stored.logs : [];
  const from = usable ? storedThrough + 1n : deploymentBlock;

  const fresh = from <= latest ? await fetchRange(from, latest, onProgress) : [];
  await addTimestamps(fresh);

  if (settled >= from) {
    writeStore({
      through: settled.toString(),
      logs: [...kept, ...fresh.filter((log) => hexToBigInt(log.blockNumber) <= settled)],
    });
  }

  return {
    rows: buildActivityRows(decode([...kept, ...fresh]), d.subscriptionDesk),
    throughBlock: latest,
    fromBlock: deploymentBlock,
  };
}
