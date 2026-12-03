// Page shell: the header, the tabs, the wallet button, and drawing the chosen screen.

import { assertEndpointChain, latestBlock } from './chain';
import { chainId, chainName, deployment } from './config';
import type { View, ViewContext } from './context';
import { loadAccount, type AccountView } from './data';
import { explainError, wasCancelled } from './errors';
import { shortAddress } from './format';
import { h, notice, setContent, skeleton, transactionNode, type Child } from './ui';
import { activity } from './views/activity';
import { desk } from './views/desk';
import { operations } from './views/operations';
import { overview } from './views/overview';
import { registry } from './views/registry';
import { transfer } from './views/transfer';
import { connectWallet, getWallet, initWallet, onWalletChange, switchWalletChain, walletReady } from './wallet';

interface Screen {
  path: string;
  title: string;
  /** Who the screen is for, shown under the tab. */
  audience: string;
  view: View;
}

const screens: Screen[] = [
  { path: '/', title: 'Fund overview', audience: 'Anyone', view: overview },
  { path: '/registry', title: 'Investor registry', audience: 'Compliance officer', view: registry },
  { path: '/desk', title: 'Subscribe and redeem', audience: 'Investor', view: desk },
  { path: '/transfer', title: 'Transfer', audience: 'Investor', view: transfer },
  { path: '/operations', title: 'Fund operations', audience: 'Fund administrator, transfer agent', view: operations },
  { path: '/activity', title: 'Activity log', audience: 'Anyone', view: activity },
];

const viewRoot = document.getElementById('view')!;
const tabsRoot = document.getElementById('tabs')!;
const walletRoot = document.getElementById('wallet')!;

/** A confirmation to show above the screen the next time it is drawn. */
let flash: Child[] | null = null;
/** Counts draws, so that a slow one cannot overwrite a newer one. */
let drawing = 0;
/** What the wallet answered when it last refused a request, shown beside its button until the next try. */
let walletMessage: { text: string; cancelled: boolean } | null = null;

function currentScreen(): Screen {
  const path = location.hash.replace(/^#/, '') || '/';
  return screens.find((screen) => screen.path === path) ?? screens[0]!;
}

function drawTabs(): void {
  const current = currentScreen();
  setContent(
    tabsRoot,
    ...screens.map((screen) =>
      h(
        'a',
        { href: `#${screen.path}`, class: screen === current ? 'tab current' : 'tab', 'aria-current': screen === current ? 'page' : undefined },
        h('span', { class: 'tab-title' }, screen.title),
        h('span', { class: 'tab-audience' }, screen.audience),
      ),
    ),
  );
}

function roleBadges(account: AccountView): HTMLElement[] {
  const titles = [
    account.isIssuer && 'Issuer',
    account.isComplianceOfficer && 'Compliance officer',
    account.isTransferAgent && 'Transfer agent',
    account.isFundAdmin && 'Fund administrator',
    account.approved && 'Investor',
  ].filter((title): title is string => typeof title === 'string');
  return (titles.length > 0 ? titles : ['No role']).map((title) => h('span', { class: 'badge' }, title));
}

function drawWallet(account: AccountView | null): void {
  const wallet = getWallet();
  const act = (label: string, run: () => Promise<void>) => {
    const button = h(
      'button',
      {
        type: 'button',
        onClick: async () => {
          const hadFocus = document.activeElement === button;
          // One request at a time: a wallet refuses a second while its own window is open.
          button.disabled = true;
          walletMessage = null;
          try {
            await run();
          } catch (error) {
            walletMessage = { text: explainError(error), cancelled: wasCancelled(error) };
          }
          // The button is drawn again whatever the wallet answered, so that a request that was
          // closed or refused can be tried again.
          drawWallet(account);
          if (hadFocus) walletRoot.querySelector('button')?.focus();
        },
      },
      label,
    );
    return button;
  };
  // Closing the wallet's window is a choice and is reported quietly. Anything else is a fault.
  const message = walletMessage
    ? h('span', { class: walletMessage.cancelled ? 'wallet-message' : 'wallet-message failed', role: 'status' }, walletMessage.text)
    : null;

  if (!wallet.available) {
    setContent(walletRoot, h('span', { class: 'hint' }, 'Viewing read-only. No wallet is needed to look around.'));
  } else if (!wallet.account) {
    setContent(walletRoot, message ?? h('span', { class: 'hint' }, 'Viewing read-only.'), act('Connect wallet', connectWallet));
  } else {
    const address = h('span', { class: 'mono', title: wallet.account }, shortAddress(wallet.account));
    setContent(
      walletRoot,
      address,
      ...(account ? roleBadges(account) : []),
      message,
      walletReady() ? null : act(`Switch wallet to ${chainName}`, switchWalletChain),
    );
  }
}

async function draw(): Promise<void> {
  const token = ++drawing;
  const screen = currentScreen();
  drawTabs();
  document.title = `${screen.title} · Sample Treasury Fund: testnet demo`;

  const banner = flash ? notice('ok', ...flash) : null;
  flash = null;
  setContent(viewRoot, banner, skeleton());

  try {
    const block = await latestBlock();
    const wallet = getWallet();
    const account = wallet.account ? await loadAccount(wallet.account, block) : null;
    if (token !== drawing) return;
    drawWallet(account);

    const ctx: ViewContext = {
      block,
      wallet,
      account,
      canSign: walletReady(),
      done(message, transactionHash) {
        flash = transactionHash ? [message, ' Transaction: ', transactionNode(transactionHash), '.'] : [message];
        void draw();
      },
    };
    const content = await screen.view(ctx);
    if (token !== drawing) return;
    setContent(viewRoot, banner, content);
  } catch (error) {
    if (token !== drawing) return;
    setContent(viewRoot, banner, notice('error', 'This screen could not be loaded. ', explainError(error)));
  }
}

async function start(): Promise<void> {
  document.getElementById('chain-name')!.textContent = chainName;

  if (!deployment) {
    setContent(
      viewRoot,
      notice(
        'error',
        `No deployment was found for chain ${chainId}. The dashboard reads deployments/${chainId}.json, which the Deploy script writes.`,
      ),
    );
    return;
  }

  // The tabs and the outline of a screen are on the page before the first answer from the chain.
  drawTabs();
  setContent(viewRoot, skeleton());

  try {
    await assertEndpointChain();
  } catch (error) {
    setContent(viewRoot, notice('error', explainError(error)));
    return;
  }

  await initWallet();
  // What the wallet said about an earlier request is dropped once the wallet changes or the person moves on.
  const redraw = () => {
    walletMessage = null;
    void draw();
  };
  onWalletChange(redraw);
  window.addEventListener('hashchange', redraw);
  await draw();
}

void start();
