---
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/mcp-relay": minor
"@executioncontrolprotocol/engine": minor
"@executioncontrolprotocol/local": minor
"@executioncontrolprotocol/cli": minor
"@executioncontrolprotocol/app": patch
---

Code mode. `execute` accepts `code: { script, reads }` instead of `execution`: the host resolves the `retrieve` reads, runs the script in a QuickJS sandbox (2 s CPU, 64 MiB, 256 KiB result) and returns its value as `result.value`, so large data never passes through the model. Each script is a code run in run history (`kind: "code"`, with its script, reads and host-call log; `retrieve` runs filter by `kind` and `parentRunId`). Works on every execute surface: the MCP `execute` tool, `POST /v1/execute` and the CLI. New `code-sandbox` package and `CodeRunner` service; new codes `ECP_CODE_FAILED`, `ECP_CODE_TIMEOUT`, `ECP_CODE_RESULT_INVALID`. Executions, steps, `core.transform` and expressions cannot reach code mode; boundary tests pin the one-way dependency.
