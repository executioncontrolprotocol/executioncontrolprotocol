---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/cli": minor
"@executioncontrolprotocol/mcp-relay": patch
---

Code mode can commit and execute. Every script gets `ecp.retrieve`, `ecp.commit` (executions only) and `ecp.execute` (stored execution ids only); the host setting `ECP_CODE_ACCESS` (`read` by default, `write`, `execute`) decides which work, and a disallowed call returns `ECP_CODE_ACCESS_DISABLED` inside the script. Results report the highest access used. One wall cap (120 s) applies to every script; budgets override through `ECP_CODE_*` environment variables. The MCP client approves each call; the host adds no approval layer. Code mode cannot read secrets.
