# CLI Reference

The CLI package is `brickken-cli`; the binary is `brickken`.

Install:

```bash
npm install -g brickken-cli
```

Run without global install:

```bash
npx brickken-cli --help
```

## Auth and Config

Dapp API requests and KYC link creation require an API key. Client-controlled Agentic API and RAMS requests use an API key when one is configured (`BRICKKEN_API_KEY` / `BKN_API_KEY`); otherwise they pay through x402. Relayed sends always use x402. Agent getters cost 0.000001 USDC and RAMS reads cost 0.001 USDC.

```bash
export BRICKKEN_API_KEY=...
export BRICKKEN_PRIVATE_KEY=0x...
export BRICKKEN_RPC_URL="https://ethereum-sepolia-rpc.publicnode.com"
```

Aliases:

| Variable | Alias | Purpose |
| --- | --- | --- |
| `BRICKKEN_API_KEY` | `BKN_API_KEY` | Dapp API, KYC, faucet, agent getters, RAMS, and client-controlled transaction requests |
| `BRICKKEN_PRIVATE_KEY` | `BKN_PRIVATE_KEY` | x402 + transaction signing |
| `BRICKKEN_RPC_URL` | `BKN_RPC_URL` | Receipt polling |
| `BRICKKEN_BASE_URL` | `BKN_BASE_URL` | API base override |
| `BRICKKEN_FORGE_BASE_URL` | — | Forge environment base URL (required with `--env forge` unless `--base-url` is passed) |
| `BRICKKEN_ENV` | `BKN_ENV` | `forge`, `sandbox`, or `production` |

Global flags: `--env`, `--base-url`, `--api-key`, `--private-key`, `--rpc-url`, `--env-file`, `--json`.

## BKN Faucet

`brickken faucet bkn --recipient-address <address> [--idempotency-key <uuid-v4>]` requests 100 BKN on Ethereum Sepolia. It uses an API key when configured or pays 0.01 USDC through x402 with the private key; configure exactly one. API keys have 10 dedicated lifetime faucet claims, separate from `mintToken`, and recipients have a 24-hour cooldown.

The CLI generates and returns a UUID v4 when omitted. Use a new UUID for a new claim and reuse the same UUID only when retrying the same logical claim. The command exposes the Sandbox/Forge API-key and x402 route, not the public bearer flow.

## Commands

| Command | Method | Purpose |
| --- | --- | --- |
| `brickken kyc create-link` | `POST /create-kyc-link` | Create or reuse an investor and return a KYC verification link |
| `brickken dapp get` | Dapp API GET | Call a Dapp API read endpoint with an API key |
| `brickken dapp request` | Dapp API POST/PATCH | Call a Dapp API JSON endpoint with an API key |
| `brickken agent list` | `GET /get-agents` | List API-key-scoped or x402 owner-scoped agents |
| `brickken agent info` | `GET /get-agent-info` | Get an agent by UUID or on-chain ID and chain |
| `brickken agent transactions` | `GET /get-agent-transactions` | List an agent's transactions with pagination |
| `brickken agent register` | `agentRegister` | Register ERC-8004 agent |
| `brickken agent set-uri` | `agentSetURI` | Update profile URI |
| `brickken agent set-metadata` | `agentSetMetadata` | Write metadata |
| `brickken agent set-wallet` | `agentSetWallet` | Update wallet |
| `brickken agent transfer-ownership` | `agentTransferOwnership` | Transfer agent ownership |
| `brickken agent feedback give` | `agentGiveFeedback` | Give feedback |
| `brickken agent feedback revoke` | `agentRevokeFeedback` | Revoke feedback |
| `brickken agent feedback respond` | `agentAppendFeedbackResponse` | Respond to feedback |
| `brickken create-token` | `agentCreateToken` | Deploy agent ERC-20 |
| `brickken mint` | `agentMintToken` | Mint agent token |
| `brickken burn` | `agentBurnToken` | Burn agent token |
| `brickken transfer` | `agentTransferToken` | Transfer token |
| `brickken transfer-from` | `agentTransferFromToken` | Transfer through allowance |
| `brickken approve` | `agentApproveToken` | Approve allowance |
| `brickken tx prepare --method <method>` | any | Raw prepare/execute (`--execution-mode client-signed\|client-broadcast\|brickken-relayed`) |
| `brickken tx sign` | local | Sign prepared tx JSON (single-object or array `transactions`) |
| `brickken tx send` | `/send-transactions` | Send signed tx (`--signed-tx`) or reconcile client-broadcast (`--tx-hash`) |
| `brickken tx status` | `/get-transaction-status` | Poll status by `--hash` / `--tx-hash` or `--tx-id` |
| `brickken skill path` | local | Print the bundled Brickken skill path |
| `brickken skill install` | local | Copy the bundled skill into a skills directory |

### Dapp API transaction and read commands

Use `brickken tx prepare --method <method>` for Dapp API transaction methods. The command preserves Dapp method names (including `mintToken`, `burnToken`, and `transferFrom` without rewriting them to agent-token methods), normalizes `chainId` to canonical decimal strings, forwards the backend payload, and sends `x-api-key` when `BRICKKEN_API_KEY` or `BKN_API_KEY` is configured. Sign the returned single-object or array `transactions` with `brickken tx sign`, then either submit signed payloads (`brickken tx send --tx-id <id> --signed-tx <hex>`) or reconcile an already-broadcast transaction (`brickken tx send --tx-id <id> --tx-hash <hash>`). Poll status with `brickken tx status --hash <hash>` or `brickken tx status --tx-id <id>`.

Supported Dapp transaction methods include `newTokenization`, `newSto`, `newInvest`, `claimTokens`, `closeOffer`, `partialWithdraw`, `offchainReport`, `mintToken`, `whitelist`, `burnToken`, `transferFrom`, `transferTo`, `approve`, `dividendDistribution`, and `claimDividends`.

Protocol V2 notes:

- `newTokenization`: 11 `tokenType` values (`FUND` and `REVENUE_SHARE` deploy as `STO7943`; `DEBT` and `BILL_FACTORING` require `supplyCap` and `debtInterestRate`), rejects `preMints`/`initialHolders`, returns a single-object `transactions` payload, and requires approving `feeToken`/`feeAmount` to `factoryAddress`.
- `newSto`: requires published Subscription Agreement + By-laws via multipart `PATCH /patch-token-docs`; executes in stages (`tokenSetup` -> HTTP `202` `nextAction: "wait-and-retry"` -> retry for `issuance`).
- Resolve V2 spenders (`factoryAddress`, `universalEscrowAddress`, `paymentHandlerAddress`) from `GET /get-network-info`.
- `burnToken` requires `BURNER_ROLE` (`403` otherwise); `dividendDistribution` is `STO7943`-only.

Use `brickken dapp get` for API-key-authenticated read endpoints (always pass `chainId` together with `tokenSymbol` on `/get-token-info`):

```bash
brickken dapp get \
  --path /get-token-info \
  --query tokenSymbol=EXMPL \
  --query chainId=11155111 \
  --json
```

Check allowance with `GET /get-allowance`:

```bash
brickken dapp get \
  --path /get-allowance \
  --query tokenSymbol=EXMPL \
  --query ownerAddress=0xOwnerWallet \
  --query spenderAddress=0xSpenderAddress \
  --query chainId=11155111 \
  --json
```

Use `brickken dapp request` for JSON POST or PATCH endpoints:

```bash
brickken dapp request \
  --method POST \
  --path /some-dapp-endpoint \
  --file request.json \
  --json
```

The CLI does not provide multipart file uploads. Use REST for endpoints such as `/patch-token-docs`.

### RAMS — Regulated Agent Mandate Standard (ERC-8226)

RAMS lets a principal grant an agent a scoped, time-bounded, value-capped authority over a specific asset, enforced on-chain by `AgentMandate` (mandate registry), `ComplianceProvider` (principal eligibility), and `AgentExecutor` (the gated call surface). Currently deployed on Ethereum Sepolia only (`11155111`).

| Command | Backend operation | Signer / purpose |
| --- | --- | --- |
| `brickken rams grant` | `ramsGrantMandate` | Principal direct, or a relayer with principal EIP-712 signature |
| `brickken rams revoke` | `ramsRevokeMandate` | Principal/operator direct, or signed relay |
| `brickken rams extend` | `ramsExtendMandate` | Principal/operator direct, or signed relay |
| `brickken rams set-operator` | `ramsSetOperator` | Principal direct, or signed relay |
| `brickken rams execute` | `ramsExecute` | Agent; raw calldata or ERC-20 `transferFrom` helper |
| `brickken rams set-action` | `ramsSetExecutorAction` | AgentExecutor owner |
| `brickken rams freeze` | `ramsFreezeAgent` | `ENFORCER_ROLE` holder |
| `brickken rams unfreeze` | `ramsUnfreezeAgent` | `ENFORCER_ROLE` holder |
| `brickken rams grant-principal` | `ramsGrantPrincipal` | ComplianceProvider owner |
| `brickken rams revoke-principal` | `ramsRevokePrincipal` | ComplianceProvider owner |
| `brickken rams inspect` | `GET /rams/mandate` | Read mandate and derived status |
| `brickken rams can-execute` | `GET /rams/can-execute` | Preflight action/value allowance |
| `brickken rams status` | `GET /rams/status` | Freeze, nonce, and optional operator state |
| `brickken rams compliance-status` | `GET /rams/compliance-status` | Principal eligibility |
| `brickken rams executor-action` | `GET /rams/executor-action` | ActionSpec lookup (`supported`, `hasAmount`, `amountIndex`) |
| `brickken rams sign` | `GET /rams/typed-data/{operation}` or local file | Sign grant/revoke/extend/set-operator typed data locally |

All writes accept `--file`; add `--execute` for prepare → local transaction signing → send. `grant`, `revoke`, `extend`, and `set-operator` additionally accept `--signature`, `--deadline`, and `--execution-mode brickken-relayed`; omit `--signer-address` in that mode because Brickken supplies its operation signer.

The five read commands and the online form of `rams sign` use an API key when one is configured; without one they pay 0.001 USDC through x402 using the configured private key. `rams sign --typed-data-file envelope.json` signs an already-fetched envelope offline, so it needs neither an API key nor a payment. `rams grant` only succeeds for a principal already eligible on the ComplianceProvider: check with `rams compliance-status` first.

Values are raw base units. `max` and `unlimited` are accepted for uint256 caps. Actions accept a bytes32 value or a 4-byte selector; repeat `--action` or use a comma-separated value.

High-level commands are prepare-only by default. With an API key, client-controlled requests use API-key authentication; without one, eligible Agentic API and RAMS requests use x402. Add `--execute` to prepare, sign, and send in one step. Relayed sends always use x402. Add `--json` for automation.

KYC link creation requires `--email` (or `email` in `--file`), accepts optional `--need-kyc <true|false>` (defaults to `true` on the API), `--token-symbol <symbol>`, and `--wallet-address <address>`. In Sandbox direct-approval mode (`--need-kyc false`), the response can return `url: null`, `invitationSent: false`, and `temporaryPassword`. Agent detail and transaction calls require either `--agent-uuid`, or `--agent-id` with `--chain`. Agent list accepts `--chain`, `--owner-wallet-address`, `--limit`, and `--offset`. In x402 mode, both owner filters are required and the payment signer must match the owner wallet. Limits are 1-100 and offsets are non-negative.

## Examples

Create a KYC link:

```bash
brickken kyc create-link \
  --email investor@example.com \
  --need-kyc true \
  --token-symbol EXMPL \
  --wallet-address 0xInvestorWallet \
  --json
```

Reconcile a client-broadcast transaction and poll status by `txId`:

```bash
brickken tx send --tx-id 0xPreparedTxId --tx-hash 0xBroadcastTxHash --json
brickken tx status --tx-id 0xPreparedTxId --json
```

Read an agent and its transactions:

```bash
brickken agent info --agent-uuid "$AGENT_UUID" --json
brickken agent transactions --agent-uuid "$AGENT_UUID" --limit 20 --offset 0 --json
```

Register:

```bash
brickken agent register \
  --chain 11155111 \
  --signer-address "$WALLET" \
  --name "Research Agent" \
  --description "On-chain AI research agent" \
  --image https://example.com/agent.png \
  --service-name A2A \
  --service-endpoint https://agent.example/.well-known/agent-card.json \
  --x402-support true \
  --execute \
  --json
```

Create token:

```bash
brickken create-token \
  --chain 11155111 \
  --signer-address "$WALLET" \
  --name "Research Agent Token" \
  --symbol RAGT \
  --agent-wallet "$WALLET" \
  --premint 1000 \
  --execute \
  --json
```

Use `--file payload.json` for nested metadata or automation-generated payloads.
