---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/local": patch
"@executioncontrolprotocol/code-sandbox": patch
"@executioncontrolprotocol/host": patch
"@executioncontrolprotocol/mcp-relay": patch
"@executioncontrolprotocol/cli": patch
---

Security hardening. Local storage rejects ids that would leave their folder (for example `retrieve` of config `../../x` could read any JSON file on the host); they now fail with `ECP_REQUEST_INVALID`. Code mode allowlists the fields of every `retrieve`, `commit` and `execute` input, refuses `filter.dir` and any `$secret` or `$env` marker, keeps its `ecp` binding and result delivery working when a script replaces built-ins, logs commits without echoing the object, limits a host to 4 concurrent scripts (new `ECP_CODE_BUSY`), and after a dropped connection the relay and CLI recover a code run by its `clientRequestId` instead of running the script again.
