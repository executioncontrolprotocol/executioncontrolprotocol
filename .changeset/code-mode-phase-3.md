---
"@executioncontrolprotocol/code-sandbox": minor
"@executioncontrolprotocol/mcp-relay": minor
"@executioncontrolprotocol/cli": minor
---

Code mode, phase 3. Scripts are async function bodies and can `await ecp.retrieve(...)` for exploratory reads (frozen envelopes, 50 calls max, `output` rejected, wait time not counted as CPU, 30 s wall cap). New `ecp code` command (`--script`/`--file`, `--reads`) runs the same sandbox through the host or in-process.
