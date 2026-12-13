---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/cli": minor
"@executioncontrolprotocol/mcp-relay": patch
---

Code mode tiers 1 and 2: `ecp.commit` (executions only) and `ecp.execute` (stored execution ids only), gated by a host ceiling (`ECP_CODE_MAX_TIER`, default 0) and a per-call human approval. New `ecp code approve`, `deny` and `approvals` commands, `--tier` and `--approval` flags, `/v1/code/approvals` routes, budget overrides through `ECP_CODE_*` environment variables, and the error codes `ECP_CODE_TIER_DISABLED`, `ECP_CODE_APPROVAL_REQUIRED` and `ECP_CODE_APPROVAL_DENIED`. Code mode cannot read secrets.
