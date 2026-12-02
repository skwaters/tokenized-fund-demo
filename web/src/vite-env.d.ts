/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Sepolia RPC endpoint. Unset: a free public endpoint is used. */
  readonly VITE_RPC_URL?: string;
  /** 11155111 (Sepolia, the default) or 31337 (local Anvil). */
  readonly VITE_CHAIN_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
