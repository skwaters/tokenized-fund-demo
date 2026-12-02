// Which chain the dashboard reads, and where the contracts are.

import type { Address } from 'viem';

/** deployments/<chainid>.json, as written by script/Deploy.s.sol. */
export interface Deployment {
  chainId: number;
  deploymentBlock: number;
  identityRegistry: Address;
  complianceRules: Address;
  fundShareToken: Address;
  testUSD: Address;
  subscriptionDesk: Address;
  wallets: {
    issuer: Address;
    complianceOfficer: Address;
    transferAgent: Address;
    fundAdmin: Address;
    exampleBank: Address;
    exampleAssetManager: Address;
    exampleAssetManagerNewWallet: Address;
    unapprovedWallet: Address;
  };
}

export const SEPOLIA_CHAIN_ID = 11_155_111;
export const ANVIL_CHAIN_ID = 31_337;

// Testnet only. The dashboard reads Sepolia, or a local Anvil chain when asked to. No setting can
// point it at any other chain.
export const chainId: number =
  Number(import.meta.env.VITE_CHAIN_ID) === ANVIL_CHAIN_ID ? ANVIL_CHAIN_ID : SEPOLIA_CHAIN_ID;

export const chainName = chainId === SEPOLIA_CHAIN_ID ? 'Sepolia testnet' : 'Local Anvil chain';

// Every deployment file is bundled, and the one for the chosen chain is used. The file for a
// local chain is not committed, so it may be missing.
const files = import.meta.glob<Deployment>('../../deployments/*.json', { eager: true, import: 'default' });

export const deployment: Deployment | undefined = files[`../../deployments/${chainId}.json`];

const PUBLIC_RPC_URL: Record<number, string> = {
  [SEPOLIA_CHAIN_ID]: 'https://ethereum-sepolia-rpc.publicnode.com',
  [ANVIL_CHAIN_ID]: 'http://127.0.0.1:8545',
};

/** The RPC endpoint: VITE_RPC_URL if set, otherwise a public one. */
export const rpcUrl: string = import.meta.env.VITE_RPC_URL || PUBLIC_RPC_URL[chainId]!;

/** The block explorer, or null on a local chain, which has none. */
export const explorerUrl: string | null = chainId === SEPOLIA_CHAIN_ID ? 'https://sepolia.etherscan.io' : null;

export const addressUrl = (address: string) => (explorerUrl ? `${explorerUrl}/address/${address}` : '');
export const transactionUrl = (hash: string) => (explorerUrl ? `${explorerUrl}/tx/${hash}` : '');

/** The deployment, for code that runs only after main.ts has checked that it exists. */
export function requireDeployment(): Deployment {
  if (!deployment) throw new Error(`No deployment file for chain ${chainId}.`);
  return deployment;
}
