# Sample Treasury Fund: a tokenized money-market fund on Sepolia

[![CI](https://github.com/skwaters/tokenized-fund-demo/actions/workflows/ci.yml/badge.svg)](https://github.com/skwaters/tokenized-fund-demo/actions/workflows/ci.yml)

A small, working tokenized money-market fund on the Sepolia testnet: five contracts, a deployment and walkthrough script, and a dashboard. Only approved investors can hold its shares, every movement of shares is checked against the fund's compliance rules on chain, and investors subscribe and redeem against a posted net asset value (NAV) in one transaction.

> **Testnet demo. Fictional fund. Not an offer of securities.**
> "Sample Treasury Fund", "Example Bank", "Example Asset Manager" and "Test USD" are made-up names. Nothing here has any value.

- **Live dashboard:** https://tokenized-fund-demo.pages.dev (read-only without a wallet)
- **Demo video:** not recorded yet. The link goes here.
- **Architecture note for IT and risk teams:** [docs/architecture.md](docs/architecture.md)

## What it shows

| Topic | Where to look |
|---|---|
| Permissioned shares: a compliance check on every mint, burn and transfer, with a reason code when the answer is no | `src/FundShareToken.sol`, `src/ComplianceRules.sol` |
| An investor registry with no personal data on chain: approval, jurisdiction, expiry, freeze | `src/IdentityRegistry.sol` |
| Delivery versus payment: cash in and shares out in one transaction, or neither | `SubscriptionDesk.subscribe` |
| Decimal handling across a 6-decimal stablecoin, 18-decimal shares and a 6-decimal NAV, rounded in the fund's favour | `SubscriptionDesk._toShares`, `_toCash` |
| A guard against a mistyped NAV | `SubscriptionDesk.setNav` |
| Recovery of shares from a lost or frozen wallet that still cannot reach an ineligible wallet | `FundShareToken.forcedTransfer` |
| Separate wallets for issuer, compliance officer, transfer agent and fund administrator | Roles table in [docs/architecture.md](docs/architecture.md) |
| An audit trail built only from on-chain events, with CSV export | Dashboard, Activity log |

## Deployment on Sepolia

Chain ID 11155111. All five contracts are verified on Etherscan. The addresses are also in [`deployments/11155111.json`](deployments/11155111.json), which the dashboard and the scripts read.

| Contract | Address |
|---|---|
| IdentityRegistry | [`0xeBAeDC0Db6aD1dceEAD7a63Eb64A2cA7437763eB`](https://sepolia.etherscan.io/address/0xeBAeDC0Db6aD1dceEAD7a63Eb64A2cA7437763eB#code) |
| ComplianceRules | [`0x5Cdfe86C5fD08Da3ab9d5BC82290f99b326D0c40`](https://sepolia.etherscan.io/address/0x5Cdfe86C5fD08Da3ab9d5BC82290f99b326D0c40#code) |
| FundShareToken (STF) | [`0xF98aaE40fEac7f46724C9d7074Fc3c5978ba6f12`](https://sepolia.etherscan.io/address/0xF98aaE40fEac7f46724C9d7074Fc3c5978ba6f12#code) |
| TestUSD (tUSD) | [`0x1405CcB3124AC79d40D769cb4bAA8b02699eDb53`](https://sepolia.etherscan.io/address/0x1405CcB3124AC79d40D769cb4bAA8b02699eDb53#code) |
| SubscriptionDesk | [`0xfC49Be54166aE4F956c079a6A2E76A47bC51794b`](https://sepolia.etherscan.io/address/0xfC49Be54166aE4F956c079a6A2E76A47bC51794b#code) |

The walkthrough has been run once against this deployment (blocks 12258844 to 12258865). It left the fund at a NAV of 1.000400 with 500,000 shares outstanding, held by two wallets, and 500,200 tUSD at the desk.

## Quick start

You need [Foundry](https://book.getfoundry.sh/getting-started/installation) and Node.js 22 or later.

```
git clone --recurse-submodules <this repository>
cd tokenized-fund-demo
forge test
```

`forge test` runs the unit, fuzz and invariant tests on a chain inside forge. It needs no network and no keys.

### Run everything locally

In one terminal, start a local chain:

```
anvil
```

In another, deploy the contracts, play the story and start the dashboard:

```
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
forge script script/Walkthrough.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
cd web
npm install
VITE_CHAIN_ID=31337 npm run dev
```

Open http://localhost:5173. On a local chain the scripts use Anvil's built-in test accounts, so no `.env` file is needed:

| Anvil account | Role in the demo |
|---|---|
| 0 | Issuer (deployer) |
| 1 | Compliance officer |
| 2 | Transfer agent |
| 3 | Fund administrator |
| 4 | Example Bank |
| 5 | Example Asset Manager |
| 6 | Example Asset Manager's replacement wallet |
| 7 | A wallet that is never approved |

To use the action forms, import one of those accounts into a browser wallet and point the wallet at `http://127.0.0.1:8545` (chain ID 31337). Each form appears only when the connected wallet holds the matching role. Without a wallet every screen is read-only.

### Run the dashboard against Sepolia

```
cd web
npm install
npm run dev
```

With no settings it reads the Sepolia deployment above through a public RPC endpoint. To use your own endpoint, copy `web/.env.example` to `web/.env` and set `VITE_RPC_URL`.

The RPC endpoint is the only outside service the page calls. Its typeface, Inter (SIL Open Font License 1.1), is bundled with the build, not fetched from a font service.

### Publishing the dashboard

The live dashboard is the output of `npm run build`, served as static files by Cloudflare Pages. It has no server side: the page reads the chain directly. To publish a new version, build from a clean checkout so that only committed files are included, then upload:

```
cd web
npm ci
npm run build
npx wrangler pages deploy dist --project-name tokenized-fund-demo --branch main
```

## The story the walkthrough plays

`script/Walkthrough.s.sol` runs these steps on a fresh deployment, with each party signing its own transactions. Before step 1 the deployer sends a little ETH to each of the other wallets, so only one wallet needs funding from a faucet.

1. The fund launches at a NAV of $1.00.
2. The compliance officer approves Example Bank (US) and Example Asset Manager (GB), each for one year. A third wallet stays unapproved.
3. Example Bank takes 1,000,000 tUSD from the faucet, lets the desk draw it, and subscribes for 1,000,000 shares.
4. Example Bank transfers 250,000 shares to Example Asset Manager. The script also asks the compliance rules about a transfer to the unapproved wallet and logs the reason code (2, recipient not approved) without sending that transaction.
5. The fund administrator posts a NAV of 1.000400. The script mints 400 tUSD to the desk to stand in for the interest the fund would have earned.
6. The compliance officer freezes Example Asset Manager's wallet and approves a replacement wallet. The transfer agent moves the 250,000 shares to it with a forced transfer.
7. Example Bank redeems 500,000 shares at the new NAV and receives 500,200 tUSD.

The dashboard's activity log shows each of these as it appears on chain.

## How the contracts map to ERC-3643

The contracts are our own and are shaped like [ERC-3643](https://eips.ethereum.org/EIPS/eip-3643), the permissioned-token standard: an identity registry, a compliance check on every transfer and an agent role. The ERC-3643 reference suite (T-REX) is not imported. The table says what each contract corresponds to and where it was simplified or deliberately made different. The comparisons were checked against the reference implementation's source.

| This repository | ERC-3643 counterpart | Where this demo is simpler or different |
|---|---|---|
| `IdentityRegistry` | `IdentityRegistry` with `IdentityRegistryStorage`, which rely on ONCHAINID identity contracts, a trusted issuers registry and a claim topics registry | The compliance officer records an `approved` flag directly. There are no identity contracts and no signed claims. The approval's expiry is a date in the registry; in the reference, validity comes from each claim issuer. The country is an ISO 3166 alpha-2 code held as `bytes2`; the reference stores a numeric code as `uint16`. **Freeze lives here; in ERC-3643 it lives on the token**, which can also freeze part of a balance. This demo freezes whole wallets only. |
| `ComplianceRules` | `ModularCompliance` | The rules are written into one contract instead of plugged in as modules. `canTransfer` returns a reason code with its answer; the reference returns only true or false. It also makes the identity checks that the reference leaves to the registry's `isVerified`. Blocked jurisdictions are a list here and a country module in the reference. |
| `FundShareToken` | `Token` | The sender's approval and expiry are checked on every transfer as well as the recipient's; the reference verifies the recipient's identity only, though it does refuse a transfer when either wallet is frozen. **A forced transfer still applies every recipient check**; the reference checks that the recipient is verified and skips the compliance module. There is no partial freeze, no batch functions and no separate wallet-recovery function: a forced transfer to a newly approved wallet covers a lost key. The token is not upgradeable; the reference is deployed behind proxies. |
| Roles | One `Agent` role on the token (mint, burn, freeze, forced transfer, pause, recovery) and one on the registry | Split by duty: the issuer pauses, the compliance officer approves and freezes, the transfer agent forces transfers, and only the `SubscriptionDesk` contract mints and burns. |
| `SubscriptionDesk` | None | ERC-3643 covers the token and its permissions, not the primary market. |
| `TestUSD` | None | A faucet stablecoin for the demo. |
| `ReasonCodes`, `CountryCodes` | None | The single list of reason codes, and the format check that keeps "US" and "us" from being two different jurisdictions. |

Two further points a reviewer may ask about:

- **Roles are enumerable.** Every role-bearing contract uses OpenZeppelin's `AccessControlEnumerable`, so the current holders of each role can be read from the contract. `script/Check.s.sol` uses that to confirm each role has exactly one holder, and the dashboard lists them.
- **Pricing is simplified.** An order is priced at the NAV already posted when it arrives. A real fund prices each order at the next NAV. The consequence and the production fix are in [docs/architecture.md](docs/architecture.md).

## Tests and checks

| Check | What it covers | Command |
|---|---|---|
| Foundry tests | 214 unit and fuzz tests and one invariant campaign: every function, role check, revert and event; the subscribe and redeem arithmetic across NAVs and amounts; the scripts themselves. 100% of lines, statements, branches and functions in `src/`. | `forge test -vv` |
| Invariants | A handler drives random approvals, freezes, subscriptions, redemptions, transfers, forced transfers, NAV changes and the passing of time (256 runs of 128 calls). After every call: no never-approved wallet holds shares; total supply equals the tracked balances; a subscribe-then-redeem round trip never pays out more than was paid in; a frozen wallet's balance falls only by forced transfer; the desk can redeem every share. | `forge test --match-contract Invariant -vv` |
| Coverage | The line, statement, branch and function figures quoted above. | `forge coverage --no-match-coverage "^(script\|test)/"` |
| Deployment check | Read-only. Confirms that each recorded address holds the contract built from this source, that the contracts are wired to each other, and that each role is held by the right wallet and no other. | `forge script script/Check.s.sol --rpc-url $SEPOLIA_RPC_URL` |
| Slither | Static analysis of `src/`. | `slither .` |
| Dashboard unit tests | 150 Vitest tests for the pure helpers: number formatting, reason-code text, CSV export, the checks made before signing. The reason codes, role identifiers and contract interfaces are compared with the Solidity source and build output. | `cd web && npm test` |
| Dashboard smoke test | Starts a local chain, deploys with `script/Deploy.s.sol` and loads the overview in a browser. | `cd web && npx playwright install chromium && npm run e2e` |

GitHub Actions runs the format check, build, Foundry tests, Slither, and the dashboard's type-check, unit tests and build on every push ([.github/workflows/ci.yml](.github/workflows/ci.yml)).

Slither reports six findings, all reviewed and accepted. They are recorded in `slither.db.json`, so that any new finding fails the build:

- Two "unused return value" findings in `IdentityRegistry`. The registry adds a wallet to its list each time the wallet is approved or frozen. Adding a wallet that is already listed returns false, and that is the expected case, not an error.
- Four "uses timestamp for comparisons" findings on the approval expiry in `IdentityRegistry` and `ComplianceRules`. A validator can move a block's timestamp by seconds. Approvals run for months.

## Deploying to Sepolia

Testnet only. Every script checks the chain ID, and that the RPC endpoint is serving that chain, and stops on anything other than Sepolia (11155111) or a local Anvil chain (31337).

1. Copy `.env.example` to `.env` and fill in a Sepolia RPC URL, an Etherscan API key and eight private keys. Use fresh wallets made for this demo. `.env` is ignored by git and must never be committed.
2. Fund the deployer wallet with Sepolia ETH from a faucet. The walkthrough passes a little on to the other wallets.
3. Deploy, verify and check:

   ```
   forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --verify
   forge script script/Check.s.sol --rpc-url $SEPOLIA_RPC_URL
   ```

4. Play the story, one transaction at a time:

   ```
   forge script script/Walkthrough.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --slow
   ```

If a broadcast stops partway, do not start again and do not delete the deployment file. Run the same command with `--resume` added, which sends only the transactions that were left.

`Deploy.s.sol` refuses to run while `deployments/<chainid>.json` names contracts that exist on the chain, so a second run cannot silently replace the record of the first. To deploy again on purpose, move the old file away first.

## Layout

```
src/              the five contracts, plus ReasonCodes and CountryCodes
test/             Foundry tests: unit, fuzz, invariant
script/           Deploy, Walkthrough and Check scripts
deployments/      addresses per chain ID, written by the Deploy script
broadcast/        the transactions forge sent to Sepolia
web/              the dashboard (TypeScript, viem, Vite, no UI framework)
docs/             architecture.md
.github/workflows/ci.yml
```

## What this is not

It is a demonstration, not a product. The contracts have not had a professional audit, the issuer is a single wallet where production would use a multisig, the NAV is typed in by hand, the stablecoin is a faucet, and everything is public on a public testnet. [docs/architecture.md](docs/architecture.md) lists what would change for production and where a custody platform, a KYC provider, core banking and ISO 20022 payment messaging would connect.

## How this was built

This project was built from a written specification that fixes the design decisions: the contract set, the roles, the reason codes, the test plan and the milestones.

The work went milestone by milestone, with a commit at each and all tests passing: contracts and tests, then the scripts on a local chain, then the Sepolia deployment, then the dashboard, then these documents. Along the way:

- An automated multi-reviewer security pass was run over the contracts and scripts. It led to four code changes: a deploy that could overwrite its own record when resumed, a testnet guard that checked the simulated chain but not the endpoint, jurisdiction codes that were compared without a format check, and role holders that could not be read back from the contracts. The design points it raised that were kept as they are, such as pricing at the posted NAV, are written up in [docs/architecture.md](docs/architecture.md).
- Each fix was reproduced before it was made, and the new tests were checked by breaking the guard and confirming that a test fails.
- The Sepolia deployment was rehearsed as a dry run against the network and approved by hand before it was sent.
