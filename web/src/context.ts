// What every screen is given when it is drawn.

import type { BlockRef } from './chain';
import type { AccountView } from './data';
import type { WalletState } from './wallet';

export interface ViewContext {
  /** The block this screen's figures are read at. */
  block: BlockRef;
  wallet: WalletState;
  /** The connected wallet's roles and balances, or null when no wallet is connected. */
  account: AccountView | null;
  /** True when the wallet is connected and on the chain the dashboard reads. */
  canSign: boolean;
  /** Draws the screen again from the chain and shows a confirmation above it. */
  done(message: string, transactionHash?: string): void;
}

export type View = (ctx: ViewContext) => Promise<HTMLElement>;
