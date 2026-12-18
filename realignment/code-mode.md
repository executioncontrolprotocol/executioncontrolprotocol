# Code mode: a sandboxed ECP API for agent-written code

**Status:** phases 2, 3 and 6 implemented: `execute({ code: { script, reads } })` runs a script as a code run on every
surface (MCP `execute` tool, `POST /v1/execute`, `ecp execute --script`), with async `ecp.retrieve`, `ecp.commit` and
`ecp.execute` behind the host access setting, and code runs stored in run history. Phases 4, 5 and 7 are plan only.
See **As built** notes below. **Origin:** a design conversation (2026-12) about letting an agent write JavaScript
that works over ECP data (runs, steps, errors, traces) without round-tripping that data through the model, in a way that
runs the same in Node hosts and in a browser host, and is not an OS escape hatch.

## Problem

An agent troubleshooting a run today must `retrieve` the whole run record into its context, reason over it, and
repeat. Large payloads cost context, and every edge case needs a new tool or `include` option. `core.transform` can run
JS in QuickJS, but it sees only its step input, so the agent would have to paste stored data back in.

## Direction

1. **Code mode is a core host feature, never part of an execution.** It is not a plugin, not a capability and not a
   step. No manifest can invoke it, no stored execution can contain it, and nothing running inside an execution can
   reach it. This boundary is the hard rule (see Separation below).
2. **Same surface, separate runs.** Code mode is a variant of the `execute` operation: `execute({ code: { script,
   reads } })` instead of `execute({ execution })`. Every surface that executes (MCP `execute` tool, HTTP
   `POST /v1/execute`, `ecp execute --script`) runs scripts with no extra tool or route, and each script becomes a
   **code run** in the same run history as executions, with `kind: "code"`. Exposing code mode on the execute surface
   does not put it inside executions: the script is an operation input, not manifest content, and handlers inside a
   run have no access to operations. (An earlier build exposed it as a separate fourth `code` tool and
   `POST /v1/code`; that was replaced before release so surfaces stay uniform and code runs get history.)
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

## Code runs

- **Record.** A code run is a run record with `kind: "code"`, no `execution`, no manifest copy and no steps. It stores
  `code: { script, reads, access, hostCalls, warnings? }` and its value as `result: { value }`. Failures are runs with
  `status: "failed"` and an `error` (`ECP_CODE_FAILED`, `ECP_CODE_TIMEOUT`, `ECP_CODE_RESULT_INVALID`), exactly like a
  failed execution run.
- **History and retrieval.** `retrieve { type: "run" }` lists both kinds; `filter.kind` narrows to `code` or
  `execution`, and `filter.parentRunId` lists the executions a code run started (they carry `parentRunId`).
- **Run controls.** `wait`, `waitTimeoutMs`, `clientRequestId` (dedup and relay recovery after a dropped connection),
  `output` and `cancel` work as for executions. `cancel` aborts the script and cancels the executions it started.
  `resume` and `mode: "validate"` do not apply to code runs.
- **Engine boundary.** The engine never imports `code-sandbox`. It hands `code` inputs to the `CodeRunner` service,
  which the host registers (`CodeSandboxRunner`), along with operations bound so that child executions record the
  code run as their parent. A `code` request from inside a code run is refused, so call depth stays exactly one.

## Permissions: one API, host-set access

Every script gets the same API: `ecp.retrieve`, `ecp.commit` and `ecp.execute`. The call carries no permission
input; an agent asking for more access would only get it by asking. What works is set by whoever runs the host, with
`ecp config host set code.access ...` (stored in `$ECP_HOME/host.config.json`, applied on host restart; the value may
be `{ "$env": "NAME" }` to read it from the host's environment):

| Access | Allows | Use |
| --- | --- | --- |
| `read` (default) | `ecp.retrieve` | inspecting runs, steps, errors, traces; summarising big payloads |
| `write` | also `ecp.commit` of executions (never configs) | agent-maintained executions and drafts |
| `execute` | also `ecp.execute` of stored executions by id | scripts that orchestrate real work |

A call the host does not allow returns an `ECP_CODE_ACCESS_DISABLED` envelope inside the script, like any failed call,
and is logged in `hostCalls`. Every result reports `access`: the highest level the script used.

Why the default is `read`: a read-only script cannot reach plugins or the network, so untrusted payloads it reads
cannot be pushed out. Once `execute` works, a script can read data and send it through a plugin. Guardrails:

- **No in-call allowlists, no host approval layer.** Approving an individual call is the MCP client's job (its own
  tool-call approval prompt); the host runs an allowed call as is. `ecp.execute` runs stored executions by id only,
  so a script cannot invent a manifest. `ecp.commit` writes executions only; config commits, `path` and `output`
  are rejected.
- **Top level only, by construction.** Because code mode is not part of executions, an execution started from a script
  is an ordinary execution with no way back into the sandbox. Call depth is exactly one without any depth counter or
  flag to get wrong.
- **Budgets.** Defaults allow normal work and are overridable by the host: 20 commits, 10 executes, 50 host calls, 120 s wall time for every script (`code.maxCommits`, `code.maxExecutes`, `code.maxHostCalls`, `code.wallMs` in `ecp config host`).
- **Lineage.** Executions started from a script carry `clientRequestId` of `code:RUNID:N`; on failure or timeout started runs are cancelled best effort, and unawaited writes fail the call.
- **Human approval is the client's.** The host keeps no approval store, ids or digests. With auto-approve enabled in a client there is no per-call check, only the host access setting. The in-process CLI has no commit or execute, so those calls are refused there.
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
  host checks each verb it receives, and CPU timeouts are detected by flag, not by parsing error text.
- **Host faults never escape.** Every async callback into the sandbox is caught and reported as a script failure.
- **Commits are logged by type, action and id only**, so the call log does not echo whole manifests back.
- **At most 4 concurrent scripts per host** (`ECP_CODE_BUSY`). After a dropped connection the relay and CLI look the
  code run up by its `clientRequestId` instead of running the script again, because it may already have committed or
  executed.

Residual risks, accepted:

- With `execute` access a script can run stored executions whose steps use configs holding credentials. The script can use those
  credentials through the capability, as the agent already can with `execute`, but never reads the values. Run
  records are redacted by value, so a capability that transforms a secret before returning it would defeat redaction;
  that is a plugin concern.
- A client with auto-approve turned on gives no per-call check; only the host access setting applies.
- QuickJS runs synchronously, so one script can hold the host event loop for up to its CPU budget (2 s by default).
- A script can hang itself (for example by awaiting a promise that never settles); the wall cap ends it.

## Separation from normal execution (hard rule)

The escape hatch (`ecp` API, access levels, async host calls) must not be able to appear in a normal execution, in
`core.transform`, or in an `if` expression, even though they share libraries.

- **No manifest surface.** There is no capability id, no `code` value, no schema entry and no `$script` path that reaches
  the sandbox. The execution manifest, validation (L1-L3) and the executor know nothing about it.
- **Separate package, one-way dependencies.** `packages/code-sandbox` depends on `protocol` and receives operations as
  arguments. `engine`, `executor`, `plugin-sdk`, `quickjs` and every plugin must not import it. Only the host (which
  registers the runner) imports it.
- **No shared code (as built).** The design allowed a small shared module for WASM loading, deep-freeze and limits. As
  built there is none: `code-sandbox` and `quickjs` each load quickjs-emscripten themselves and share no code, which is
  stricter separation at the cost of a little duplication.
- **Service token (as built).** `CodeRunner` is its own service token, separate from `ExpressionEngine`, implemented by
  `CodeSandboxRunner` in `code-sandbox` and registered by the host. The engine only sees the token, so it never imports
  the sandbox. Inputs and results use distinct types; there is no fallback between the two engines.
- **Dependency check.** A unit test (run by the CI `unit` job) fails if anything in `engine`, `quickjs`, `plugin-sdk`,
  `protocol` or `plugins/*` imports `code-sandbox`, or if `code-sandbox` imports engine internals.
- **Tests that pin the boundary.** `core.transform` and `if` contexts expose no `ecp` global and no host function (assert
  the global object's keys); the execution manifest schema contains nothing that names code mode; `code-sandbox` never references secrets. Not yet
  pinned by a test: a child execution started by a script has no path to the sandbox (true by construction today).

## Records, replay and audit

- Code mode reads live state, so it is not deterministic. Each code run stores its script source, reads and host-call
  log (verb, input, ok, error code, size) on its run record, so it can be audited and compared later. Results of host
  calls are not stored (only their size); replaying a run exactly would need them and is not built.

## Data access without the model

- **Phase 1, pre-resolved reads.** The call declares what it needs (for example `reads: [{ run: "<id>" }]`); the host
  resolves those before QuickJS starts and passes them as frozen input. No async bridge, deterministic.
- **Phase 2, async `ecp.retrieve`** (implemented). The script is an async function body; `ecp.retrieve` returns a frozen envelope, is capped at 50 calls, rejects `output`, and awaiting it does not count against the CPU budget (a separate wall cap applies).
- **Phase 3, commit and execute** behind the host access setting (implemented).

## Hosts and the browser

- The engine already treats I/O as injectable services, so a browser host is a service implementation job:
  `StorageProvider` / `RunStore` / `ArtifactStore` / `ScratchSpace` / `SecretsProvider` backed by IndexedDB or OPFS, a
  `PluginAdapter` registering bundled plugins, and a `createOperations` entry point with no HTTP. Code mode runs wherever
  that host runs, in-process in the browser and in the host process on Node.
- **Node transport (implemented).** The relay is stdio and proxies to the host over HTTP, and the host owns the stores.
  Code runs travel as ordinary `execute` calls (`POST /v1/execute`).
- Browser blockers: `local/*` is Node-only; Ajv compiles with `new Function` (use Ajv standalone or precompiled
  validators under CSP); quickjs needs `wasm-unsafe-eval` under CSP; small `process.*` and `createRequire` leftovers.
- **Dual runtimes (return of the old browser/Node split).** Plugin manifests would declare where a capability can run
  (for example `runtimes: ["browser", "node"]`). Pure capabilities (`core.transform`, JSONata, `parse-csv`) run in either.
  Capabilities needing Node SDKs, fs or native code run on a Node host, reached through a `RemotePluginAdapter` that
  forwards a one-step `execute`. `FileRef` bytes cross through the `ArtifactStore`. The host has no CORS and uses token
  and Origin checks, so a remote hop needs a bridge (in Electron, the main process).
- **WebMCP** is an adapter, not the foundation. The API is `document.modelContext` (`registerTool`, `getTools`,
  `executeTool`). As of 2026-12 it is an origin trial in Chrome and Edge (Chrome 149 to 162) and needs a secure context
  (`localhost` counts); `chrome://flags/#enable-webmcp-testing` enables it locally, and Chromium 159 exposes it with
  `--enable-features=WebMCP`. Tools marked `consequentialHint` make the browser confirm with the person when an agent
  calls them. Electron has no consumer for page-registered tools, so a client keeps its own tool registry and WebMCP is
  registered on top.
- **WebMCP option A (implemented).** The App, served by the host, registers `retrieve`, `execute` and `commit` with
  the relay's descriptions (shared from `protocol/tool-descriptions`) and input schemas, and forwards each call to the host
  HTTP API. Code mode is `execute` with `code`, so the script still runs in the host sandbox: a browser agent with no
  disk or CLI access gets sandboxed code execution, run history and the host's `code.access` limits. `retrieve` is
  marked `readOnlyHint`; `execute` and `commit` are marked `consequentialHint`. A page without a host token registers
  nothing. This is the shape for a packaged client that starts a local host, or for a page talking to a remote host.
  Option B, the whole host running inside the tab, is still phase 4.

## Phases

1. Optional proof in Node today: an agent running JS through `execute` with `core.transform` against stored runs, to
   validate the workflow before building anything. Throwaway.
2. `code-sandbox` package and code mode (now `execute` with `code`) with pre-resolved reads, read access, the host-call log, the dependency lint and
   boundary tests, over MCP.
3. Async `ecp.retrieve`.
4. Browser host spike (precompiled validators, IndexedDB services, bundled plugins), reusing the WebMCP tools the App
   already registers.
5. Capability `runtimes` field and remote hop to a Node host.
6. Commit and execute access with the guardrails above.
7. Electron shell with an egress allowlist (`connect-src` and `session.webRequest`), `contextIsolation` and `sandbox`
   on, no `nodeIntegration`, secrets via `safeStorage` in the main process.

## Open questions

- Whether host-call results should be stored (or digested) so code runs can be replayed exactly.
- Is the quickjs-emscripten deferred-promise pattern sufficient, or is Asyncify needed anywhere?
- How the App shows code runs: today they appear in recent runs labelled `code`, with no detail view.
