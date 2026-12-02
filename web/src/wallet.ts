// The visitor's own wallet, through the injected provider (window.ethereum). Optional: without
// one, every screen is read-only.

import { createWalletClient, custom, getAddress, numberToHex, type Address, type EIP1193Provider } from 'viem';
import { chain } from './chain';
import { chainId } from './config';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export interface WalletState {
  /** A wallet extension is installed. */
  available: boolean;
  /** The connected account, or null. */
  account: Address | null;
  /** The chain the wallet is on, or null when not connected. */
  walletChainId: number | null;
}

let state: WalletState = { available: false, account: null, walletChainId: null };
const listeners = new Set<() => void>();

export const getWallet = (): WalletState => state;
export const onWalletChange = (listener: () => void): void => void listeners.add(listener);

/** The wallet is connected and on the chain this dashboard reads. */
export const walletReady = (): boolean => state.account !== null && state.walletChainId === chainId;

function update(next: Partial<WalletState>): void {
  const previous = state;
  state = { ...state, ...next };
  if (previous.account !== state.account || previous.walletChainId !== state.walletChainId) {
    for (const listener of listeners) listener();
  }
}

function firstAccount(accounts: unknown): Address | null {
  return Array.isArray(accounts) && typeof accounts[0] === 'string' ? getAddress(accounts[0]) : null;
}

async function readChainId(provider: EIP1193Provider): Promise<number> {
  return Number(await provider.request({ method: 'eth_chainId' }));
}

/** Picks up a wallet that is already connected, without prompting, and follows later changes. */
export async function initWallet(): Promise<void> {
  const provider = window.ethereum;
  if (!provider) return;
  state = { ...state, available: true };

  // A wallet can connect, disconnect or change account from its own window, without the button
  // on this page. The chain is read again each time, because it is not known until an account
  // is connected.
  provider.on('accountsChanged', (accounts) => {
    const account = firstAccount(accounts);
    if (!account) return update({ account: null, walletChainId: null });
    readChainId(provider).then(
      (walletChainId) => update({ account, walletChainId }),
      () => update({ account, walletChainId: null }),
    );
  });
  provider.on('chainChanged', (id) => update({ walletChainId: Number(id) }));

  try {
    const account = firstAccount(await provider.request({ method: 'eth_accounts' }));
    update({ account, walletChainId: account ? await readChainId(provider) : null });
  } catch {
    // A wallet that will not answer is treated as not connected.
  }
}

/** Asks the wallet to connect. The wallet shows its own prompt. */
export async function connectWallet(): Promise<void> {
  const provider = window.ethereum;
  if (!provider) throw new Error('No wallet extension was found in this browser.');
  const account = firstAccount(await provider.request({ method: 'eth_requestAccounts' }));
  update({ account, walletChainId: account ? await readChainId(provider) : null });
}

/** Asks the wallet to move to the chain this dashboard reads. */
export async function switchWalletChain(): Promise<void> {
  const provider = window.ethereum;
  if (!provider) throw new Error('No wallet extension was found in this browser.');
  await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: numberToHex(chainId) }] });
  update({ walletChainId: await readChainId(provider) });
}

/** A client that asks the wallet to sign. Only call when walletReady() is true. */
export function walletClient() {
  if (!window.ethereum || !state.account) throw new Error('No wallet is connected.');
  return createWalletClient({ account: state.account, chain, transport: custom(window.ethereum) });
}
