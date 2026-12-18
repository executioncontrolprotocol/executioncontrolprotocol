---
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/mcp-relay": minor
"@executioncontrolprotocol/cli": minor
---

Code mode scripts are async function bodies and can `await ecp.retrieve(...)` for exploratory reads (frozen envelopes, 50 calls max, `output` rejected, wait time not counted as CPU). `ecp execute --script` / `--script-file` with `--reads` runs a script as a code run through the host or in-process, printing only the returned value.
