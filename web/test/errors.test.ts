import { describe, expect, it } from 'vitest';
import { explainError, explainRevert, wasCancelled } from '../src/errors';
import {
  complianceRulesAbi,
  fundShareTokenAbi,
  identityRegistryAbi,
  subscriptionDeskAbi,
  testUSDAbi,
} from '../src/abi';

describe('explainRevert', () => {
  it('explains a refused transfer with the reason in plain words', () => {
    expect(explainRevert('TransferNotCompliant', [2])).toBe(
      'Not allowed by the compliance rules. The recipient is not an approved investor.',
    );
    expect(explainRevert('TransferNotCompliant', [5])).toContain("The sender's wallet is frozen.");
  });

  it('explains a NAV outside the limit with the numbers', () => {
    expect(explainRevert('NavChangeTooLarge', [1_000_000n, 10_000_400n, 100n])).toBe(
      'The new NAV 10.000400 differs from the current NAV 1.000000 by more than the limit of 1%. Check for a typing mistake.',
    );
  });

  it('explains a redemption the desk cannot pay', () => {
    expect(explainRevert('InsufficientLiquidity', [250_100_000_000n, 246_100_000_000n])).toBe(
      'The desk holds 246,100.00 tUSD but this redemption needs 250,100.00 tUSD.',
    );
  });

  it('writes ERC-20 amounts in the units of the token that refused', () => {
    const holder = '0x0000000000000000000000000000000000000001';
    expect(explainRevert('ERC20InsufficientBalance', [holder, 10n ** 18n, 2n * 10n ** 18n], 'shares')).toBe(
      'The balance is 1.00 shares but 2.00 shares is needed.',
    );
    expect(explainRevert('ERC20InsufficientAllowance', [holder, 0n, 1_000_000n], 'cash')).toBe(
      'The allowance is 0.00 tUSD but 1.00 tUSD is needed. Approve first.',
    );
  });

  it('explains the faucet limit, a missing role and a pause', () => {
    expect(explainRevert('MintExceedsFaucetLimit', [20_000_000_000_000n, 10_000_000_000_000n])).toBe(
      'The faucet gives at most 10,000,000.00 tUSD per request.',
    );
    expect(explainRevert('AccessControlUnauthorizedAccount', ['0x01', '0x00'])).toBe(
      'The connected wallet does not hold the role this action needs.',
    );
    expect(explainRevert('EnforcedPause')).toContain('paused');
  });

  it('has a sentence of its own for every custom error the five contracts declare', () => {
    const abis = [identityRegistryAbi, complianceRulesAbi, fundShareTokenAbi, testUSDAbi, subscriptionDeskAbi];
    const names = new Set<string>();
    for (const abi of abis) for (const item of abi) if (item.type === 'error') names.add(item.name);

    expect(names.size).toBeGreaterThan(25);
    for (const name of names) {
      expect(explainRevert(name, [0n, 0n, 0n]), name).not.toContain('The contract refused the transaction');
    }
  });

  it('names an error it does not know instead of hiding it', () => {
    expect(explainRevert('SomethingNew')).toBe('The contract refused the transaction (SomethingNew).');
  });
});

describe('explainError', () => {
  it('finds a decoded contract error nested inside the errors viem throws', () => {
    const error = {
      name: 'ContractFunctionExecutionError',
      shortMessage: 'The contract function "transfer" reverted.',
      cause: { name: 'ContractFunctionRevertedError', data: { errorName: 'TransferNotCompliant', args: [6] } },
    };
    expect(explainError(error)).toBe("Not allowed by the compliance rules. The recipient's wallet is frozen.");
  });

  it('recognises a request the person cancelled in the wallet', () => {
    expect(explainError({ name: 'TransactionExecutionError', cause: { name: 'UserRejectedRequestError' } })).toBe(
      'Cancelled in the wallet. Nothing was sent.',
    );
    expect(explainError({ code: 4001, message: 'User denied transaction signature' })).toBe(
      'Cancelled in the wallet. Nothing was sent.',
    );
  });

  it('recognises a wallet with no gas money', () => {
    expect(explainError({ shortMessage: 'insufficient funds for gas * price + value' })).toBe(
      'The wallet does not hold enough Sepolia ETH to pay for gas.',
    );
  });

  it('falls back to the first line of the message', () => {
    expect(explainError(new Error('network down\nstack...'))).toBe('Could not complete the request. network down');
    expect(explainError('plain string')).toBe('Could not complete the request. plain string');
  });
});

describe('a request the wallet did not carry out', () => {
  it('tells a refusal in the wallet, which is a choice, from a fault', () => {
    expect(wasCancelled({ code: 4001, message: 'User rejected the request.' })).toBe(true);
    expect(wasCancelled({ name: 'TransactionExecutionError', cause: { name: 'UserRejectedRequestError' } })).toBe(true);
    expect(wasCancelled({ code: -32002, message: 'Request already pending' })).toBe(false);
    expect(wasCancelled(new Error('network down'))).toBe(false);
    expect(wasCancelled(null)).toBe(false);
  });

  it('says so when the wallet still has an earlier request open', () => {
    expect(explainError({ code: -32002, message: "Request of type 'wallet_requestPermissions' already pending" })).toBe(
      'The wallet already has a request waiting. Open the wallet to answer it.',
    );
  });
});
