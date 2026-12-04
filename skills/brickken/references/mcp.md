# MCP Reference

Hosted Brickken MCP page: `https://mcp.brickken.com/`

MCP endpoint for clients that require the transport URL: `https://mcp.brickken.com/mcp`

## Client Config

Authenticate to the hosted MCP using the `x-api-key` HTTP header. Never pass raw private keys into MCP configuration or chat prompts.

```json
{
  "mcpServers": {
    "brickken": {
      "url": "https://mcp.brickken.com/",
      "headers": {
        "x-api-key": "YOUR_BRICKKEN_API_KEY"
      }
    }
  }
}
```

If the client requires the exact MCP transport endpoint, use `/mcp`.

## Session Config

Use `configure` only to select the target environment (`sandbox` or `production`). Do not pass `privateKey` in `configure`; hosted MCP enforces client-side signing and never holds user signing keys.

```json
{
  "env": "sandbox"
}
```

Use `get_config` after `configure`. It returns non-secret session metadata (`env`, `baseUrl`, `hasApiKey`).

## Signing and Execution Policy

- **Client-side signing only**: Hosted MCP write tools return prepared unsigned transaction payloads (`txId`, `transactions`). Sign transactions locally with your wallet/CLI (`brickken tx sign`), then either submit `{ txId, signedTransactions }` (`client-signed`) or broadcast directly and reconcile `{ txId, txHash }` (`client-broadcast`) via `send_transactions`.
- **No `brickken-relayed` on standard hosted MCP**: Relayed execution (`executionMode: "brickken-relayed"`) is not supported on the standard hosted MCP server; it is available only through the dedicated Base MCP / x402 relayed flow.

## Tools

The server exposes 63 tools.

Configuration: `configure`, `get_config`.

Transactions: `prepare_transactions`, `send_transactions`, `get_transaction_status`.

dapp API tools:

- `request_bkn_faucet` (Sandbox/Forge only; exactly one API key or private-key/x402 mode; optional UUID v4 is generated when omitted and returned for safe retries)
- `create_kyc_link` (API key required; can create an investor and send an invitation)
- `create_tokenization`
- `create_sto`, `invest_in_sto`, `claim_sto`, `close_sto`
- `mint_tokens`, `whitelist_investor`, `burn_tokens`, `transfer_tokens`, `approve_tokens`, `distribute_dividend`
- `get_network_info`, `get_token_info`, `get_tokenizer_info`, `get_stos`, `get_sto_by_id`, `get_investments_by_sto_id`, `get_investor_info`, `get_allowance`, `get_whitelist_status`, `get_balance_whitelist`, `get_sto_balance`, `get_dividend_info`

Agentic tools:

- `get_agents`, `get_agent_info`, `get_agent_transactions`
- `agent_register`, `agent_set_uri`, `agent_set_metadata`, `agent_set_wallet`
- `agent_give_feedback`, `agent_revoke_feedback`, `agent_append_feedback_response`
- `agent_create_token`, `agent_mint_token`, `agent_burn_token`, `agent_transfer_token`, `agent_transfer_from_token`, `agent_approve_token`

RAMS tools — Regulated Agent Mandate Standard (ERC-8226), Sepolia only:

- lifecycle: `rams_grant_mandate`, `rams_revoke_mandate`, `rams_extend_mandate`, `rams_set_operator`
- execution/admin: `rams_execute`, `rams_set_executor_action`, `rams_freeze_agent`, `rams_unfreeze_agent`, `rams_grant_principal`, `rams_revoke_principal`
- reads: `rams_get_mandate`, `rams_can_execute`, `rams_get_status`, `rams_check_compliance`, `rams_get_executor_action`
- EIP-712: `rams_get_typed_data`

Write tools return prepared unsigned transactions for client-side signing (never send `privateKey` to the hosted MCP). Submit `{ txId, signedTransactions }` or `{ txId, txHash }` (`client-broadcast`) via `send_transactions`.

`create_kyc_link` always requires an API key (`x-api-key` header) and accepts optional `tokenSymbol` and `walletAddress`; treat any returned Sumsub `url` or Sandbox `temporaryPassword` as sensitive.

RAMS reads and typed-data fetches authenticate with the `x-api-key` header on the hosted MCP. `rams_get_typed_data` returns the EIP-712 typed-data envelope for local client-side signing. Do not use `brickken-relayed` on the standard hosted MCP (relayed execution is restricted to the Base MCP / x402 relayed flow).
