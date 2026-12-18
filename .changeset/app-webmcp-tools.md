---
"@executioncontrolprotocol/app": minor
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/mcp-relay": patch
---

The App registers ECP's `retrieve`, `execute` and `commit` as WebMCP tools when the browser supports WebMCP, forwarding each call to the host it is served from. Browser agents without disk or CLI access get code mode (`execute` with `code`), sandboxed in the host. Tool descriptions now live in `protocol` (browser-safe subpath `@executioncontrolprotocol/protocol/tool-descriptions`) and are shared by the MCP relay and WebMCP.
