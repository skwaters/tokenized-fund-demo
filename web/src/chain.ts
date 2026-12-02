// The read-only connection to the chain.

import { createPublicClient, http } from 'viem';
import { foundry, sepolia } from 'viem/chains';
import { ANVIL_CHAIN_ID, chainId, rpcUrl } from './config';

export const chain = chainId === ANVIL_CHAIN_ID ? foundry : sepolia;

// Reads made in the same moment are sent as one JSON-RPC batch, which keeps a page load to a
// handful of requests on a public endpoint.
export const publicClient = createPublicClient({
  chain,
  transport: http(rpcUrl, { batch: { wait: 20 } }),
});

/**
 * Confirms that the RPC endpoint serves the chain this dashboard was built for. The same rule as
 * the scripts' testnet guard: ask the endpoint, do not assume.
 */
export async function assertEndpointChain(): Promise<void> {
  const served = await publicClient.getChainId();
  if (served !== chainId) {
    throw new Error(`The RPC endpoint serves chain ${served}, but this dashboard is set up for chain ${chainId}.`);
  }
}

export interface BlockRef {
  number: bigint;
  /** Unix seconds. */
  timestamp: bigint;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A public endpoint is several nodes behind one address, and they are not always on the same
// block. Without care, a page refreshed just after a transaction could be answered by a node that
// has not seen that transaction yet, and show the old figures. So the dashboard remembers the
// highest block it has seen and waits for the endpoint to reach it.
let highestSeen = 0n;

/** Records a block the dashboard knows exists, for example the one a transaction landed in. */
export function noteBlock(blockNumber: bigint): void {
  if (blockNumber > highestSeen) highestSeen = blockNumber;
}

/** The latest block, never older than one already seen. */
export async function latestBlock(): Promise<BlockRef> {
  for (let attempt = 0; ; attempt++) {
    const block = await publicClient.getBlock();
    if (block.number >= highestSeen || attempt >= 20) {
      noteBlock(block.number);
      return { number: block.number, timestamp: block.timestamp };
    }
    await pause(500);
  }
}

/**
 * Runs a set of reads, trying again if the node that answered did not have the block yet.
 * Reads are pinned to one block so that the figures on a screen agree with each other.
 */
export async function reading<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= 3) throw error;
      await pause(600);
    }
  }
}
