// Sending a transaction from the visitor's wallet: try it as a call first, then ask the wallet to
// sign, then wait for the chain to confirm.

import type { Abi, Address, Hex } from 'viem';
import { complianceRulesAbi, fundShareTokenAbi, identityRegistryAbi, subscriptionDeskAbi, testUSDAbi } from './abi';
import { noteBlock, publicClient } from './chain';
import { chainName } from './config';
import { explainError, type TokenKind } from './errors';
import { notice, setContent, transactionNode } from './ui';
import { getWallet, walletClient, walletReady } from './wallet';

export interface ContractCall {
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  /** For a call to one of the two tokens: which one, so that error messages use the right units. */
  token?: TokenKind;
}

// A call to one contract can fail inside another: SubscriptionDesk.subscribe reverts with the
// share token's TransferNotCompliant, for example. To put a name to any such error, every call
// is decoded against the errors of all five contracts.
const ALL_ERRORS: Abi = (() => {
  const seen = new Set<string>();
  const errors: Abi[number][] = [];
  for (const abi of [identityRegistryAbi, complianceRulesAbi, fundShareTokenAbi, testUSDAbi, subscriptionDeskAbi] as const) {
    for (const item of abi as Abi) {
      if (item.type !== 'error') continue;
      const signature = `${item.name}(${item.inputs.map((input) => input.type).join(',')})`;
      if (!seen.has(signature)) {
        seen.add(signature);
        errors.push(item);
      }
    }
  }
  return errors;
})();

function withAllErrors(abi: Abi): Abi {
  return [...abi.filter((item) => item.type !== 'error'), ...ALL_ERRORS];
}

/**
 * Runs the call without sending it, to find out whether it would succeed.
 * Returns null if it would, or the reason in plain words if it would not.
 */
export async function wouldFail(call: ContractCall, account: Address): Promise<string | null> {
  try {
    await publicClient.simulateContract({
      address: call.address,
      abi: withAllErrors(call.abi),
      functionName: call.functionName,
      args: call.args,
      account,
    });
    return null;
  } catch (error) {
    return explainError(error, call.token);
  }
}

/**
 * Sends a transaction and reports each stage in the given status element.
 * Nothing is sent if the call would fail: the reason is shown instead, and no gas is spent.
 * @returns The transaction hash once the transaction is confirmed, or null if it was not sent
 *          or did not succeed.
 */
export async function sendTransaction(call: ContractCall, status: HTMLElement): Promise<Hex | null> {
  const { account } = getWallet();
  if (!account) {
    setContent(status, notice('warn', 'Connect a wallet first.'));
    return null;
  }
  if (!walletReady()) {
    setContent(status, notice('warn', `Switch the wallet to the ${chainName} first.`));
    return null;
  }

  setContent(status, notice('info', 'Checking that the transaction would succeed…'));
  const refusal = await wouldFail(call, account);
  if (refusal) {
    setContent(status, notice('error', refusal, ' Nothing was sent.'));
    return null;
  }

  let hash: Hex;
  try {
    setContent(status, notice('info', 'Confirm the transaction in your wallet…'));
    hash = await walletClient().writeContract({
      address: call.address,
      abi: call.abi,
      functionName: call.functionName,
      args: call.args,
    });
  } catch (error) {
    setContent(status, notice('error', explainError(error, call.token)));
    return null;
  }

  try {
    setContent(status, notice('info', 'Sent: ', transactionNode(hash), '. Waiting for the chain to confirm it…'));
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    noteBlock(receipt.blockNumber);
    if (receipt.status !== 'success') {
      setContent(status, notice('error', 'The transaction was included but failed: ', transactionNode(hash), '.'));
      return null;
    }
    return hash;
  } catch (error) {
    setContent(status, notice('error', 'Sent, but its confirmation could not be read: ', transactionNode(hash), '. ', explainError(error)));
    return null;
  }
}
