# dapp API Reference

Use the dapp API when the user has `BRICKKEN_API_KEY` and needs tokenization, STO, security-token, or read workflows.

Base URLs:

| Environment | URL |
| --- | --- |
| Sandbox | `https://api.sandbox.brickken.com` |
| Production | `https://api.brickken.com` |

Auth header:

```http
x-api-key: $BRICKKEN_API_KEY
```

## BKN Faucet

`POST /faucet/bkn` requests 100 BKN on Ethereum Sepolia. Send `recipientAddress` in the JSON body and a UUID v4 in `Idempotency-Key`. Each API key has 10 dedicated lifetime faucet claims, separate from `mintToken`; the recipient cooldown is 24 hours. A new logical claim needs a new UUID, while a retry must reuse the original UUID.

## Write Flow

1. `POST /prepare-transactions` with `method`, canonical decimal `chainId`, signer, and method fields.
2. Sign returned `transactions` (single object or array) with the wallet matching `signerAddress`.
3. Submit via `POST /send-transactions`:
   - `client-signed`: send `{ txId, signedTransactions }`.
   - `client-broadcast`: broadcast the signed transaction directly to an RPC node, then reconcile `{ txId, txHash }` without rebroadcasting.
4. Poll `GET /get-transaction-status` using `hash` or `txId`.

Supported `method` values:

| Area | Methods |
| --- | --- |
| Tokenization | `newTokenization`, `mintToken`, `whitelist`, `burnToken`, `transferFrom`, `transferTo`, `approve`, `dividendDistribution`, `claimDividends` |
| STOs | `newSto`, `newInvest`, `claimTokens`, `closeOffer`, `partialWithdraw`, `offchainReport` |

## Protocol V2 Rules & Prerequisites

- **`newTokenization`**:
  - Supports 11 `tokenType` values. `FUND` and `REVENUE_SHARE` deploy as `STO7943`; `DEBT` and `BILL_FACTORING` require both `supplyCap` and `debtInterestRate`.
  - Rejects `preMints` and `initialHolders`.
  - Returns a single transaction object in `transactions` (not an array).
  - Approve the tokenization fee (`feeToken`, `feeAmount`) to `factoryAddress` (read from `GET /get-network-info`) before preparing `newTokenization`.
- **`newSto`**:
  - Prerequisite: published Subscription Agreement and By-laws uploaded via multipart `PATCH /patch-token-docs` (REST-only).
  - Staged execution flow: first prepare/send `tokenSetup`, handle HTTP `202` with `nextAction: "wait-and-retry"` while setup finalizes/indexes, then retry `newSto` to prepare and send `issuance`.
- **V2 Spenders (`GET /get-network-info`)**:
  - Always resolve `factoryAddress`, `universalEscrowAddress`, and `paymentHandlerAddress` dynamically from `GET /get-network-info` instead of hardcoding spender addresses.
- **`burnToken`**:
  - Requires `BURNER_ROLE` on the token contract; returns HTTP `403` (`BURNER_ROLE`) when the signer lacks the role.
- **`dividendDistribution`**:
  - Supported on `STO7943` tokens only in Protocol V2.
- **`POST /create-kyc-link`**:
  - Requires `x-api-key` and `email`; accepts optional `needKyc`, `tokenSymbol`, and `walletAddress`.
  - In Sandbox direct-approval mode (`needKyc: false`), responses can return `url: null`, `invitationSent: false`, and `temporaryPassword`. Treat both `url` and `temporaryPassword` as sensitive.

Use the docs pages for full body/response examples:

- `/api-reference/endpoint/create`
- `/api-reference/endpoint/prepare-newTokenization`
- `/api-reference/endpoint/prepare-mintToken`
- `/api-reference/endpoint/prepare-whitelist`
- `/api-reference/endpoint/prepare-burnToken`
- `/api-reference/endpoint/prepare-transferFrom`
- `/api-reference/endpoint/prepare-transferTo`
- `/api-reference/endpoint/prepare-approve`
- `/api-reference/endpoint/prepare-dividendDistribution`
- `/api-reference/endpoint/prepare-newSto`
- `/api-reference/endpoint/prepare-newInvest`
- `/api-reference/endpoint/prepare-claimTokens`
- `/api-reference/endpoint/prepare-closeOffer`
- `/api-reference/endpoint/send`

## Read Endpoints

Use API key auth for all read endpoints.

| Endpoint | Purpose / Key Query Parameters |
| --- | --- |
| `GET /get-network-info` | Network metadata & V2 spenders (`factoryAddress`, `universalEscrowAddress`, `paymentHandlerAddress`, `feeToken`, `feeAmount`) |
| `GET /get-token-info` | Token info — always pass `chainId` together with `tokenSymbol` |
| `GET /get-tokenizer-info` | Tokenizer info |
| `GET /get-stos` | STO list |
| `GET /get-sto-by-id` | One STO |
| `GET /get-investments-by-sto-id` | STO investments |
| `GET /get-investor-info` | Investor status |
| `GET /get-allowance` | Allowance (`tokenSymbol`, `ownerAddress`, `spenderAddress`, plus `chainId` where required) |
| `GET /get-balance-whitelist` | Balance + whitelist |
| `GET /get-whitelist-status` | Wallet whitelist status |
| `GET /get-sto-balance` | STO balance/status |
| `GET /get-dividend-distribution` | Dividend info |
| `GET /get-transaction-status` | Transaction status (`hash` or `txId`) |

## Chain IDs

Canonical chain IDs are decimal strings. The CLI converts `0x`-prefixed hex and legacy bare hex to canonical decimal automatically.

| Network | Canonical Decimal | Hex |
| --- | --- | --- |
| Ethereum | `1` | `0x1` |
| Base | `8453` | `0x2105` |
| Base Sepolia | `84532` | `0x14a34` |
| BNB Smart Chain | `56` | `0x38` |
| Polygon | `137` | `0x89` |
| Avalanche | `43114` | `0xa86a` |
| Sepolia | `11155111` | `0xaa36a7` |
| Polygon Amoy | `80002` | `0x13882` |

Note: RAMS (ERC-8226) is currently deployed on Ethereum Sepolia (`11155111`) only.
