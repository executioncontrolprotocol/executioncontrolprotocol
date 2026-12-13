---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/cli": minor
"@executioncontrolprotocol/mcp-relay": patch
---

Code mode tiers 1 and 2: `ecp.commit` (executions only) and `ecp.execute` (stored execution ids only), gated by a host ceiling (`ECP_CODE_MAX_TIER`, default 0). The MCP client approves each call; the host adds no approval layer. New `--tier` flag, budget overrides through `ECP_CODE_*` environment variables, and the error code `ECP_CODE_TIER_DISABLED`. Code mode cannot read secrets.
