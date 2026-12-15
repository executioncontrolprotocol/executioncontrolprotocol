---
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/mcp-relay": minor
---

Code mode, phase 2. New `code-sandbox` package and a fourth MCP tool, `code`: the agent lists `retrieve` reads, the host resolves them, and a QuickJS script (2 s, 64 MiB, 256 KiB result) summarises them without the data passing through the model. Tier 0 only: no execute, commit, network or file access, and `output` is rejected on reads. Served by `POST /v1/code`; new codes `ECP_CODE_FAILED`, `ECP_CODE_TIMEOUT`, `ECP_CODE_RESULT_INVALID`. Executions, `core.transform` and expressions cannot reach it; a boundary test pins the one-way dependency.
