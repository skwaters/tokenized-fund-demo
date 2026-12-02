// Which blocks to ask for when reading the event history. Pure: no chain access.

/**
 * Cuts an inclusive range of blocks into consecutive pieces of at most `size` blocks.
 * Public endpoints refuse a log search over too many blocks at once.
 */
export function blockRanges(from: bigint, to: bigint, size: bigint): [bigint, bigint][] {
  if (size <= 0n) throw new Error('The size of a block range must be positive.');
  const ranges: [bigint, bigint][] = [];
  for (let start = from; start <= to; start += size) {
    const end = start + size - 1n;
    ranges.push([start, end < to ? end : to]);
  }
  return ranges;
}

export interface Resume {
  /** Whether the logs kept from an earlier visit can be used. */
  useStored: boolean;
  /** The first block still to be fetched. */
  from: bigint;
}

/**
 * Where to pick the event history up from.
 * @param storedThrough The last block covered by the logs kept from an earlier visit, or null.
 */
export function resumeFrom(deploymentBlock: bigint, latest: bigint, storedThrough: bigint | null): Resume {
  const startOver: Resume = { useStored: false, from: deploymentBlock };
  if (storedThrough === null) return startOver;
  // Kept logs that reach past the head of the chain, or stop before the deployment, cannot
  // belong to this deployment on this chain. They are dropped, not trusted.
  if (storedThrough > latest || storedThrough < deploymentBlock - 1n) return startOver;
  return { useStored: true, from: storedThrough + 1n };
}

/** The last block whose logs are safe to keep: far enough behind the head not to be replaced. */
export function settledBlock(latest: bigint, unsettledBlocks: bigint): bigint {
  return latest > unsettledBlocks ? latest - unsettledBlocks : 0n;
}
