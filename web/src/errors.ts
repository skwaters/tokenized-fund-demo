// Turns a contract's revert into a sentence a person can act on. Pure functions, no chain access.

import { formatBps, formatCash, formatNav, formatSharesExact, formatTimestamp, jurisdictionToText } from './format';
import { reasonText } from './reasons';

/** Which token an ERC-20 error came from. It decides how amounts in the message are written. */
export type TokenKind = 'shares' | 'cash' | 'unknown';

function amount(value: unknown, kind: TokenKind): string {
  if (typeof value !== 'bigint') return String(value);
  if (kind === 'shares') return `${formatSharesExact(value)} shares`;
  if (kind === 'cash') return `${formatCash(value)} tUSD`;
  return value.toString();
}

/**
 * Plain words for a custom error from one of the five contracts.
 * @param name The error's name, for example "TransferNotCompliant".
 * @param args Its arguments, decoded.
 * @param token For ERC-20 errors, the token that raised it.
 */
export function explainRevert(name: string, args: readonly unknown[] = [], token: TokenKind = 'unknown'): string {
  switch (name) {
    // FundShareToken
    case 'TransferNotCompliant':
      return `Not allowed by the compliance rules. ${reasonText(Number(args[0]))}`;
    case 'EnforcedPause':
      return 'The share token is paused. No shares can move until the issuer resumes it.';
    case 'ExpectedPause':
      return 'The share token is not paused.';

    // Roles
    case 'AccessControlUnauthorizedAccount':
      return 'The connected wallet does not hold the role this action needs.';
    case 'AccessControlBadConfirmation':
      return 'A role can only be renounced by the wallet that holds it.';

    // SubscriptionDesk
    case 'ZeroAmount':
      return 'The amount must be more than zero.';
    case 'AmountTooSmall':
      return 'The amount is too small: it converts to nothing at the current NAV.';
    case 'InsufficientLiquidity':
      return `The desk holds ${amount(args[1], 'cash')} but this redemption needs ${amount(args[0], 'cash')}.`;
    case 'InvalidNav':
      return 'The NAV must be more than zero.';
    case 'NavChangeTooLarge':
      return (
        `The new NAV ${typeof args[1] === 'bigint' ? formatNav(args[1]) : args[1]} differs from the current NAV ` +
        `${typeof args[0] === 'bigint' ? formatNav(args[0]) : args[0]} by more than the limit of ` +
        `${typeof args[2] === 'bigint' ? formatBps(args[2]) : args[2]}. Check for a typing mistake.`
      );
    case 'InvalidMaxNavChange':
      return 'The NAV change limit must be between 0.01% and 100%.';

    // IdentityRegistry and ComplianceRules
    case 'ZeroAddress':
      return 'The zero address is not a valid wallet.';
    case 'InvalidJurisdiction':
      return 'The jurisdiction must be a two-letter country code in upper case, for example US.';
    case 'ExpiryNotInFuture':
      return `The expiry ${typeof args[0] === 'bigint' ? formatTimestamp(args[0]) : args[0]} is not in the future.`;
    case 'InvestorNotApproved':
      return 'That wallet is not an approved investor.';
    case 'WalletAlreadyFrozen':
      return 'That wallet is already frozen.';
    case 'WalletNotFrozen':
      return 'That wallet is not frozen.';
    case 'JurisdictionAlreadyBlocked':
      return `Jurisdiction ${jurisdictionToText(String(args[0]))} is already blocked.`;
    case 'JurisdictionNotBlocked':
      return `Jurisdiction ${jurisdictionToText(String(args[0]))} is not blocked.`;

    // TestUSD
    case 'MintExceedsFaucetLimit':
      return `The faucet gives at most ${amount(args[1], 'cash')} per request.`;

    // ERC-20 (both tokens)
    case 'ERC20InsufficientBalance':
      return `The balance is ${amount(args[1], token)} but ${amount(args[2], token)} is needed.`;
    case 'ERC20InsufficientAllowance':
      return `The allowance is ${amount(args[1], token)} but ${amount(args[2], token)} is needed. Approve first.`;
    case 'ERC20InvalidReceiver':
    case 'ERC20InvalidSender':
    case 'ERC20InvalidApprover':
    case 'ERC20InvalidSpender':
      return 'The zero address is not a valid wallet.';

    case 'SafeERC20FailedOperation':
      return 'The cash token refused the payment.';
    case 'ReentrancyGuardReentrantCall':
      return 'The desk refused a nested call.';

    default:
      return `The contract refused the transaction (${name}).`;
  }
}

/**
 * Whether the person turned the request down in their wallet. That is a choice, not a fault, so
 * the page reports it quietly.
 */
export function wasCancelled(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 10 && current !== null && typeof current === 'object'; depth++) {
    const e = current as { name?: string; code?: number; cause?: unknown };
    if (e.name === 'UserRejectedRequestError' || e.code === 4001) return true;
    current = e.cause;
  }
  return false;
}

/**
 * Plain words for anything thrown while preparing or sending a transaction.
 * Looks through viem's nested errors for a decoded contract error or a wallet rejection.
 */
export function explainError(error: unknown, token: TokenKind = 'unknown'): string {
  let current: unknown = error;
  for (let depth = 0; depth < 10 && current !== null && typeof current === 'object'; depth++) {
    const e = current as {
      name?: string;
      code?: number;
      data?: { errorName?: string; args?: readonly unknown[] };
      shortMessage?: string;
      cause?: unknown;
    };
    if (e.name === 'UserRejectedRequestError' || e.code === 4001) return 'Cancelled in the wallet. Nothing was sent.';
    // A wallet answers one request at a time. Asked again while its window is still open, it refuses.
    if (e.code === -32002) return 'The wallet already has a request waiting. Open the wallet to answer it.';
    if (e.name === 'ContractFunctionRevertedError' && e.data?.errorName) {
      return explainRevert(e.data.errorName, e.data.args ?? [], token);
    }
    current = e.cause;
  }

  const outer = error as { shortMessage?: string; message?: string } | null;
  const message = outer?.shortMessage ?? outer?.message ?? String(error);
  if (/insufficient funds/i.test(message)) return 'The wallet does not hold enough Sepolia ETH to pay for gas.';
  return `Could not complete the request. ${message.split('\n')[0]}`;
}
