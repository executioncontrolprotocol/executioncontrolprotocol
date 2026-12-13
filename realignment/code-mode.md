# Code mode: a sandboxed ECP API for agent-written code

**Status:** phases 2, 3 and 6 implemented (`packages/code-sandbox`, `POST /v1/code`, relay `code` tool, `ecp code`: reads, async `ecp.retrieve`, tiers 1 and 2 behind a host ceiling); phases 4, 5 and 7 are plan only. **Origin:** a design conversation (2026-12) about letting an agent write JavaScript
that works over ECP data (runs, steps, errors, traces) without round-tripping that data through the model, in a way that
runs the same in Node hosts and in a browser host, and is not an OS escape hatch.

## Problem

An agent troubleshooting a run today must `retrieve` the whole run record into its context, reason over it, and
repeat. Large payloads cost context, and every edge case needs a new tool or `include` option. `core.transform` can run
JS in QuickJS, but it sees only its step input, so the agent would have to paste stored data back in.

## Direction

1. **Code mode is a core host feature at the tool layer. It is not a plugin, not a capability, and not part of
   executions.** No manifest step can invoke it, no stored execution can contain it, and nothing running inside an
   execution can reach it. It is available only to the agent through the tool surface.
2. **One package, inherited by every tool surface.** A new package (working name `packages/code-sandbox`) provides the
   sandbox and a `code` operation. The MCP relay and the WebMCP adapter both expose it as a fourth tool (working name
   `code`: input is the script, an `allow` permission set, and optional pre-resolved reads; output is the script's
   return value in the usual operation envelope). This replaces the earlier idea of running code through `execute` with
   an inline manifest.
3. **A small ECP API inside the sandbox** (`ecp.retrieve`, later maybe `ecp.commit` / `ecp.execute`) so scripts read what
   they need inside the sandbox and return only a small result. The API is a thin binding over the same
   `createOperations` result the tools use, so validation, ids and secret redaction behave identically.
4. **A different runtime from `core.transform`.** Transform stays a pure, deterministic function of frozen JSON input.
   Code mode shares libraries (the WASM module, freeze/copy primitives) but nothing that decides what a script may do.

## Engine notes (verify against the pinned quickjs-emscripten 0.31.x)

- A fresh QuickJS context has no fetch, timers, modules or filesystem. The only capabilities are the host functions we
  install.
- Async host calls do not need the Asyncify build: a host function returns a deferred promise, resolves it when the
  async work finishes, then pending jobs run. This keeps the sync WASM variant and allows `await ecp.retrieve(...)`.
- Memory limit, stack limit and an interrupt handler for deadlines are available. Meter CPU time separately from time
  spent awaiting host calls.
- Fresh runtime or context per call; JSON-copy and deep-freeze values at the boundary; no host objects leak in.

## Permissions: attenuation, not a nerfed sandbox

Each `code` call declares what its script may do, default read-only:

| Tier | Grants | Use |
| --- | --- | --- |
| 0 (default) | `retrieve` only | inspecting runs, steps, errors, traces; summarising big payloads |
| 1 | `commit` scoped to a type/id pattern | agent-maintained configs or drafts |
| 2 (escape hatch) | `execute` for a listed set of capability ids | scripts that orchestrate real work |

The reason for tiers: a read-only script cannot reach plugins or the network, so untrusted payloads it reads cannot be
pushed out. Once `execute` is in the API, a script can read data and send it through a plugin. Tier 2 is therefore
explicit, and carries guardrails:

- **No in-call allowlists, no host approval layer.** Authority comes from the host ceiling (`ECP_CODE_MAX_TIER`, set by whoever starts the host, default 0). Approving an individual call is the MCP client's job (its own tool-call approval prompt); the host runs an allowed call as is. Tier 2 `ecp.execute` runs stored executions by id only, so a script cannot invent a manifest. Tier 1 `ecp.commit` writes executions only; config commits, `path` and `output` are rejected.
- **Top level only, by construction.** Because code mode is not part of executions, an execution started from a script
  is an ordinary execution with no way back into the sandbox. Call depth is exactly one without any depth counter or
  flag to get wrong.
- **Budgets.** Defaults allow normal work and are overridable by the host: 20 commits, 10 executes, 50 host calls, 300 s wall time above tier 0 (`ECP_CODE_MAX_COMMITS`, `ECP_CODE_MAX_EXECUTES`, `ECP_CODE_MAX_HOST_CALLS`, `ECP_CODE_WALL_MS`).
- **Lineage.** Executions started from a script carry `clientRequestId` of `code:RUNID:N`; on failure or timeout started runs are cancelled best effort, and unawaited writes fail the call.
- **Human approval is the client's.** The host keeps no approval store, ids or digests. Clients should prompt for every `code` call above tier 0; with auto-approve enabled in a client there is no per-call check, only the host ceiling. The in-process CLI has no commit or execute, so tiers above 0 are refused there.
- **No secrets, ever.** Code mode has no way to read secrets, and a test pins that the package never references the secrets provider.

## Hardening (implemented)

- **Inputs are allowlisted.** `retrieve`: `type`, `id`, `query`, `filter`, `include`, `limit`, `format` (no `output`, no
  `filter.dir`). `commit`: `type` (execution only), `action`, `id`, `object`, `patch`, `ifVersion`, `draft`, `scripts`.
  `execute`: `execution` (`{ id }` only), `input`, `mode`, `wait`, `waitTimeoutMs`. Commit and execute inputs that
  contain `$secret` or `$env` anywhere are refused.
- **Stored ids cannot leave their folder.** Every id-to-path helper in local storage rejects `.`, `..`, separators and
  other characters (`ECP_REQUEST_INVALID`). This also closes the same hole in the plain `retrieve` tool.
- **The script cannot blind the host.** The `ecp` binding, unawaited-call counters and result delivery use intrinsics
  captured before the script runs, so replacing `JSON`, `Promise.prototype`, `Array.prototype` or
  `Function.prototype` cannot change what reaches the host, hide an unawaited write, or stall result delivery. The
  host checks each verb against the tier, and CPU timeouts are detected by flag, not by parsing error text.
- **Host faults never escape.** Every async callback into the sandbox is caught and reported as a script failure.
- **Commits are logged by type, action and id only**, so the call log does not echo whole manifests back.
- **At most 4 concurrent scripts per host** (`ECP_CODE_BUSY`), and tier 1 or 2 calls are never resent after a dropped
  connection.

Residual risks, accepted:

- Tier 2 can run stored executions whose steps use configs holding credentials. The script can use those
  credentials through the capability, as the agent already can with `execute`, but never reads the values. Run
  records are redacted by value, so a capability that transforms a secret before returning it would defeat redaction;
  that is a plugin concern.
- A client with auto-approve turned on gives no per-call check above tier 0; only the host ceiling applies.
- QuickJS runs synchronously, so one script can hold the host event loop for up to its CPU budget (2 s by default).
- A script can hang itself (for example by awaiting a promise that never settles); the wall cap ends it.

## Separation from normal execution (hard rule)

The escape hatch (`ecp` API, tiers, async host calls) must not be able to appear in a normal execution, in
`core.transform`, or in an `if` expression, even though they share libraries.

- **No manifest surface.** There is no capability id, no `code` value, no schema entry and no `$script` path that reaches
  the sandbox. The execution manifest, validation (L1-L3) and the executor know nothing about it.
- **Separate package, one-way dependencies.** `packages/code-sandbox` depends on `protocol` and receives the operations
  object as an argument. `engine`, `executor`, `plugin-sdk`, `quickjs` and every plugin must not import it. Only the
  surface packages (`mcp-relay`, the host route, the WebMCP adapter) import it.
- **Shared code is primitives only.** WASM loading, deep-freeze, JSON copy at the boundary and limit plumbing live in a
  small shared module with no knowledge of `ecp` or permissions. The shared module cannot install a host function on a
  caller's behalf; each engine installs its own, in its own package.
- **Distinct service token and types.** `CodeSandbox` is its own token with its own interface, separate from
  `ExpressionEngine`. No fallback between them. Inputs, results and contexts are different (branded) types, so code that
  handles one cannot be handed the other.
- **Dependency lint.** A CI check fails if anything in `engine`, `quickjs`, `plugin-sdk` or `plugins/*` imports
  `code-sandbox`, or if `code-sandbox` imports executor internals.
- **Tests that pin the boundary.** `core.transform` and `if` contexts expose no `ecp` global and no host function (assert
  the global object's keys); the execution manifest schema contains nothing that names code mode; a tier-2 child execution
  has no path to the sandbox.

## Records, replay and audit

- Code mode reads live state, so it is not deterministic. Every call records its host calls (verb, arguments, result or
  digest) and its script source, so it can be audited and replayed from the log.
- Code runs are stored as their own record kind so they never show up as, or get confused with, execution runs.
  Retrieval (for example a `retrieve` type for code runs) is to be decided.

## Data access without the model

- **Phase 1, pre-resolved reads.** The call declares what it needs (for example `reads: [{ run: "<id>" }]`); the host
  resolves those before QuickJS starts and passes them as frozen input. No async bridge, deterministic.
- **Phase 2, async `ecp.retrieve`** (implemented). The script is an async function body; `ecp.retrieve` returns a frozen envelope, is capped at 50 calls, rejects `output`, and awaiting it does not count against the CPU budget (a separate wall cap applies).
- **Phase 3, tiers 1 and 2** behind the host ceiling (implemented).

## Hosts and the browser

- The engine already treats I/O as injectable services, so a browser host is a service implementation job:
  `StorageProvider` / `RunStore` / `ArtifactStore` / `ScratchSpace` / `SecretsProvider` backed by IndexedDB or OPFS, a
  `PluginAdapter` registering bundled plugins, and a `createOperations` entry point with no HTTP. Code mode runs wherever
  that host runs, in-process in the browser and in the host process on Node.
- **Node transport.** The relay is stdio and proxies to the host over HTTP, and the host owns the stores. So the host
  gains a route for the `code` operation and the relay proxies it like the other tools. To be confirmed.
- Browser blockers: `local/*` is Node-only; Ajv compiles with `new Function` (use Ajv standalone or precompiled
  validators under CSP); quickjs needs `wasm-unsafe-eval` under CSP; small `process.*` and `createRequire` leftovers.
- **Dual runtimes (return of the old browser/Node split).** Plugin manifests would declare where a capability can run
  (for example `runtimes: ["browser", "node"]`). Pure capabilities (`core.transform`, JSONata, `parse-csv`) run in either.
  Capabilities needing Node SDKs, fs or native code run on a Node host, reached through a `RemotePluginAdapter` that
  forwards a one-step `execute`. `FileRef` bytes cross through the `ArtifactStore`. The host has no CORS and uses token
  and Origin checks, so a remote hop needs a bridge (in Electron, the main process).
- **WebMCP** is an adapter, not the foundation. Chromium ships it by default from M157 (origin trial M149-M156; behind
  the experimental web platform features flag before). Electron 45 ships Chromium 156. Electron has no consumer for
  page-registered tools, so the client keeps its own tool registry and WebMCP is registered on top.

## Phases

1. Optional proof in Node today: an agent running JS through `execute` with `core.transform` against stored runs, to
   validate the workflow before building anything. Throwaway.
2. `code-sandbox` package and the `code` tool with pre-resolved reads, tier 0, the host-call log, the dependency lint and
   boundary tests, over MCP.
3. Async `ecp.retrieve`.
4. Browser host spike (precompiled validators, IndexedDB services, bundled plugins, WebMCP shim exposing the same tools).
5. Capability `runtimes` field and remote hop to a Node host.
6. Tiers 1 and 2 with the guardrails above.
7. Electron shell with an egress allowlist (`connect-src` and `session.webRequest`), `contextIsolation` and `sandbox`
   on, no `nodeIntegration`, secrets via `safeStorage` in the main process.

## Open questions

- Tool name and input shape for `code`, and whether it lives in the same relay tool list for every client or behind a
  setting that hosts can turn off.
- Where code runs are retrieved from (a new `retrieve` type, or a separate read path). Code run records are not stored yet.
- Is the quickjs-emscripten deferred-promise pattern sufficient, or is Asyncify needed anywhere?
- Should `code` appear in the App as a first-class view, given it is deliberately not a graph node?
