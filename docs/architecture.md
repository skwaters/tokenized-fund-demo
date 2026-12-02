# Architecture note

For a bank's IT and risk teams. It covers what the components are, who can do what, what stops misuse, and what would change before anything like this ran in production.

> Testnet demo. Fictional fund. Not an offer of securities. Everything here runs on the Sepolia testnet with a faucet stablecoin.

## Components

Investors touch two contracts: the subscription desk and the share token. The token asks the compliance rules before any shares move, and the rules read the identity registry.

```mermaid
flowchart LR
    INV([Investor]) -- subscribe, redeem --> DESK[SubscriptionDesk]
    INV -- transfer --> TOKEN[FundShareToken]
    DESK -- mint, burn --> TOKEN
    DESK -- takes and pays cash --> CASH[TestUSD]
    TOKEN -- canTransfer --> RULES[ComplianceRules]
    RULES -- reads --> REG[IdentityRegistry]
    CO([Compliance officer]) -- approve, freeze --> REG
    FA([Fund administrator]) -- post NAV --> DESK
    TA([Transfer agent]) -- forced transfer --> TOKEN
    ISS([Issuer]) -- roles, pause --> TOKEN
    ISS -- block jurisdiction --> RULES
```

| Contract | What it holds | What it does |
|---|---|---|
| `IdentityRegistry` | Per wallet: approved, jurisdiction, expiry, frozen | The fund's list of investor wallets. No personal data: a wallet address, a country code, a date and two flags. |
| `ComplianceRules` | The blocked jurisdictions | Answers "may these shares move from A to B?" with yes or no and a reason code. |
| `FundShareToken` | Share balances | An ERC-20 that calls the compliance rules inside every mint, burn and transfer, and reverts with the reason code if the answer is no. |
| `SubscriptionDesk` | The fund's cash, the NAV | Sells shares for cash and buys them back at the NAV. The only minter and burner of shares. |
| `TestUSD` | Cash balances | A stand-in stablecoin. Anyone can mint it. |

The contracts are not upgradeable, and the addresses each contract depends on are fixed at deployment.

## Roles

Roles use OpenZeppelin `AccessControlEnumerable`, so the holders of every role can be read from the contracts at any time. In the demo each role is one ordinary wallet.

| Role | Can do | Cannot do |
|---|---|---|
| Issuer (`DEFAULT_ADMIN_ROLE` on four contracts) | Grant and revoke every role, pause the token, block and unblock jurisdictions | Move shares or cash, approve investors, post the NAV, without first granting itself another role in a visible transaction |
| Compliance officer (`COMPLIANCE_ROLE`) | Approve and revoke investors, set jurisdiction and expiry, freeze and unfreeze wallets | Move shares or cash |
| Transfer agent (`AGENT_ROLE`) | Move shares from any wallet to a wallet that passes every recipient check | Approve a wallet, mint, burn, touch cash |
| Fund administrator (`FUND_ADMIN_ROLE`) | Post the NAV, change the NAV change limit | Move shares or cash, mint, burn |
| Subscription desk (`MINTER_ROLE`) | Mint when cash is paid in, burn when cash is paid out | Anything else. It is a contract, not a person. |

## Trust assumptions

**The issuer is the root of trust.** It can grant any role to any address, including a second minter, so whoever controls the issuer wallet controls the fund. Here it is a single key. In production it would be a multisig, and role changes would sit behind a delay so that they can be seen before they take effect.

**Freezing (compliance officer).** A freeze stops a wallet from sending, receiving, subscribing and redeeming. It does not move anything: the compliance officer cannot take shares or cash. Any wallet can be frozen, including one never approved, so a reported compromise can be blocked before the wallet is used. Each freeze and unfreeze emits an event. An investor whose approval has expired or been revoked, but who is not frozen, can still redeem, so there is always a way out of the fund for cash. A freeze is the only tool that stops redemption, and it is a deliberate act with its own record.

**Forced transfer (transfer agent).** The agent can move shares out of any wallet without that wallet's signature. This is the recovery path for a lost key or a court order. The sender is not checked and does not have to be frozen first. The recipient must pass every check an ordinary recipient passes: approved, not expired, not frozen, not in a blocked jurisdiction. So the agent cannot send shares to a wallet of its own unless the compliance officer has separately approved that wallet, and "only eligible investors hold shares" has no exception. This is stricter than the ERC-3643 reference token, whose forced transfer skips the compliance module. What stops misuse today: the destination rule, a `ForcedTransfer` event naming the agent on every use, and the issuer's power to revoke the role. What is missing: a second approver. The agent alone can still move one investor's shares to another eligible investor.

**NAV (fund administrator).** Every subscription and redemption is priced at the posted NAV, so a wrong NAV misprices every order until it is corrected. `setNav` rejects a change of more than `maxNavChangeBps` (1% by default) from the current NAV. That catches a mistyped figure such as 10.0004 for 1.0004. It is a guard against mistakes, not a control over the fund administrator: the same role can change the limit, and the limit applies to each post, not to a day. A wrong NAV inside the limit is not caught. The remedy is to post the correct figure, and the issuer can pause the token while that happens. There is no mechanism to reprice orders already settled.

**Minting.** No person can mint. Shares are created only by the desk inside `subscribe`, in the same transaction that takes the cash, and destroyed only inside `redeem`, in the same transaction that pays it. `script/Check.s.sol` confirms that the desk is the only holder of the minter role.

**Pause (issuer).** Stops every movement of shares, including forced transfers and redemptions.

## Simplifications a reviewer should know

- **Pricing at the posted NAV.** A real money-market fund prices an order at the next NAV worked out after the order arrives (forward pricing). Here an order gets the NAV already posted. An approved investor who subscribes just before a NAV post and redeems just after collects a day's interest for a few seconds of holding, at the expense of the other holders. The gain is limited to approved investors and to the NAV change limit, but it is not prevented.
- **Interest is simulated.** Nothing earns interest. When the NAV is raised, Test USD is minted to the desk to stand in for the fund's earnings. That top-up and the NAV post are two transactions, and `setNav` does not check the cash held, so the desk can be short in between. `redeem` then reverts with `InsufficientLiquidity`; it never pays part of an order.
- **No minimum on what an order returns.** `subscribe` and `redeem` take an amount in and use the NAV at the moment the transaction is included. If the NAV is posted in between, the result differs from the preview by up to the NAV change limit.
- **No forced redemption.** The fund cannot close out an investor. A revoked investor can redeem for themselves, and the agent can move shares to another eligible wallet.
- **Cash sent to the desk stays there.** The desk has no withdrawal function, by design: there is no administrator path to the fund's cash. Rounding remainders and any tokens sent to it directly accumulate.
- **The cash token is assumed to have 6 decimals.** The NAV is quoted in cash units and the desk does not read the token's `decimals()`.
- **The spender in `transferFrom` is not checked**, only the two wallets the shares move between. The ERC-3643 reference token does the same.
- **The jurisdiction block applies to recipients only.** An investor whose jurisdiction is blocked after they bought can still transfer to an eligible investor or redeem.
- **The registry is per wallet, not per investor.** An investor with two wallets has two unrelated records.

## What would change for production

| Area | Demo | Production |
|---|---|---|
| Issuer | One wallet | A multisig with a delay on role changes, and separate signers for separate duties |
| Operational roles | One wallet each, acting alone | Two-person approval for forced transfers, freezes and NAV posts. The NAV change limit set by a party other than the one that posts the NAV, with a limit per day as well as per post. |
| NAV | Typed in by the fund administrator | Taken from the fund accounting system, signed off by a second party, posted on a daily cycle |
| Order pricing | At the posted NAV, in one transaction | Forward pricing: orders are queued and settled at the next NAV, with a cut-off time |
| Cash | A faucet token | A regulated stablecoin, a tokenized deposit, or bank money with settlement messaging (see below) |
| Upgradeability | None: fixed code, fixed wiring | A decision to make deliberately. Either proxies under multisig and a delay, which lets faults be fixed and adds an upgrade key to protect, or fixed code with a tested migration to a new deployment. |
| Assurance | Unit, fuzz and invariant tests, static analysis, one automated review | An independent audit before any value is at risk, and again after any change |
| Privacy | None. Every balance, transfer and registry entry is public | A permissioned or privacy-preserving network, or holdings kept through omnibus wallets. Personal data stays off chain either way, as it does here. |
| Identity | A flag set by the compliance officer | Verifiable claims from approved issuers, as in ERC-3643's ONCHAINID model, so that one onboarding serves several products |
| Operations | Scripts run by hand | Monitoring of role changes, pauses and forced transfers, a runbook for pausing, key ceremonies |

## Where other systems would connect

None of these is built. Each is described by what it would call or listen to.

**Custody platform.** The contracts know only addresses. A custody platform would hold the keys behind the issuer and role addresses and apply its own approval policy (for example two approvers) before signing the same function calls the demo wallets sign today. Investors' wallets would be addresses under the custodian's control, registered in the identity registry like any other. Nothing in the contracts changes. What changes is who can produce a signature and how many people it takes.

**KYC provider.** The identity registry is the only on-chain trace of onboarding. An integration service would turn the provider's outcomes into registry calls: a pass becomes `approveInvestor(wallet, jurisdiction, expiresAt)`, a periodic refresh becomes `setExpiry`, a change of residence becomes `setJurisdiction`, an adverse finding becomes `revokeInvestor` or `freeze`. The service would either hold the compliance role itself or prepare the transaction for a human to approve. The investor's file stays in the provider's system, linked to the wallet address off chain.

**Core banking.** Two things connect: the cash leg and the books. The desk's cash balance corresponds to the fund's cash account. A listener would read the desk's `Subscribed` and `Redeemed` events and post them to the ledger, using the transaction hash and log index as the reference so that a replay cannot post twice. Daily reconciliation would compare shares outstanding at the posted NAV with fund accounting, and the token's balances with the transfer agent's register of holders. If the token is to be the register, that has to be agreed with the transfer agent and reflected in the fund's documents.

**ISO 20022 payment messaging.** The contract calls and events line up with existing message types, and an adapter would translate between them. A subscription order and its confirmation are `setr.010` and `setr.012`; a redemption order and its confirmation are `setr.004` and `setr.006`. The daily NAV is a `reda.001` price report. Where the cash leg moves as bank money and not as a token, the payment itself is a `pacs.008` or `pacs.009`, with `camt.054` notifications and `camt.053` statements for reconciliation. In that setup delivery versus payment no longer happens inside one transaction: shares would be issued when the payment is confirmed, or reserved first and released on confirmation, and the adapter would carry the message identifiers alongside the transaction hash.
