# @executioncontrolprotocol/code-sandbox

Code mode for ECP tool surfaces (the MCP relay today, a WebMCP adapter later). Agent-written JavaScript runs in a fresh QuickJS context over pre-resolved `retrieve` reads and returns a small JSON value.

- Not a plugin, capability or execution feature. `engine`, `quickjs`, `plugin-sdk`, `protocol` and plugins must not import it (pinned by `test/boundary.test.ts`).
- Tier 0: the only host capability is the `retrieve` function passed to `createCodeOperation`. No execute, commit, network, filesystem or timers.
- Design and later phases: `realignment/code-mode.md`.
