# 06 — Operations

Three operations, identical on every surface: MCP tools (`mcp-relay`), CLI commands (`cli`),
HTTP routes (`host`), and the in-process API (`engine` via `host`). Input and output JSON
Schemas live in `protocol` (`retrieve.input.schema.json`, …) and are the MCP tools'
`inputSchema`.

## Envelope

```ts
type OperationResponse<T> = { ok: true; data: T } | { ok: false; error: OperationError }
interface OperationError {
  code: EcpErrorCode; message: string
  path?: string; suggestions?: string[]
  issues?: ValidationIssue[]          // present for validation failures
  retryAfterMs?: number               // present for ECP_HOST_RESTARTING
}
```

A run that **fails** is still `ok: true` (the operation worked; `data.status` is `failed`).
`ok: false` means the operation itself was refused (bad request, invalid manifest, not found,
conflict, host problem).

## `retrieve`

```ts
interface RetrieveInput {
  type: "capability" | "execution" | "config" | "run" | "plugin" | "formatter" | "schema"
  id?: string                       // one item, full detail
  query?: string                    // search (capability, execution, config); case-insensitive
  filter?: { plugin?: string; executionId?: string; status?: RunStatus; clientRequestId?: string; dir?: string;
             kind?: "execution" | "code"; parentRunId?: string }   // kind and parentRunId: runs only
  include?: Array<"steps" | "events" | "manifest" | "state" | "document" | "scripts">
  limit?: number                    // default 10, max 100
  format?: string                   // formatter id; default "@executioncontrolprotocol/formatters.json"
  output?: { path: string }         // write the full result to this file; respond with a summary
}
type RetrieveOutput =
  | { type: string; item: unknown }                         // with id
  | { type: string; items: unknown[]; total: number }       // without id
  | { type: string; format: string; text: string }          // non-JSON format
  | { type: string; written: { path: string; bytes: number }; summary: string }   // with output.path
```

- `id` and `query` are mutually exclusive; neither = list (most recent first for runs and
  executions, alphabetical otherwise), up to `limit`.
- Capability item = full capability entry (05). Search items = summaries.
- **Stored vs working copy.** `retrieve` reads what is stored: executions saved by `commit`. An
  `.ecp.json` file on disk is a **working copy**; `retrieve` does not read it. A working copy is
  run with `execute { path }`, watched live with `GET /v1/watch?path=` (09), and saved with
  `commit { path }`.
- Execution item (by `id`) = `{ id, version, manifest, issues, warnings, updatedAt }` (`manifest`
  always included). `version` is the stored number. `issues` is the current L0–L3 result,
  including errors on a draft.
- `include: ["scripts"]` (execution only; otherwise `ECP_REQUEST_INVALID`) adds
  `scripts: { "<path as written>": "<text>" }` for every script file the stored manifest
  references (transform step `script.path`, `if` `script.path`, `$script.path`). Each value is at
  most 2 MB. A script that cannot be read (missing, outside the execution folder, too large) is
  left out of `scripts` and listed in `scriptErrors: { "<path>": "<reason>" }` instead; one bad
  script never fails the retrieve.
- `filter.dir` (execution list only) lists working copies: `*.ecp.json` under that directory,
  depth 3, max 200, skipping `node_modules` and dot-folders, as `{ type, items, total }` with
  items `{ path }` (no manifest, no version). It is a file picker, not a read. `dir` with `id` or
  `query`, or on a non-execution, or on a host with no paths, is `ECP_REQUEST_INVALID`. `dir`
  follows the `execute` path rule: absolute, or relative to the caller cwd (CLI and relay resolve
  first).
- Config item = the stored config object (references only).
- Run item = run record; `include: ["steps"]` adds step records, `["events"]` the events,
  `["state"]` the latest state. Run lists hold both kinds; `filter.kind` narrows to `execution` or
  `code` runs, and `filter.parentRunId` lists the executions one code run started.
- Plugin item = `{ package, id, version, source: "user" | "link" | "core", capabilities: [ids], loaded: boolean, manifestOk: boolean, issues? }`.
- Formatter items = `{ id, mediaType, default }`.
- Schema item = one object `{ id: "root" | <pluginId>, path, bytes, document? }` (type `schema` only).
  No `id` → root `$ECP_HOME/schema/execution.schema.json`. `id` → plugin id or package (same match
  as type `plugin`). `query`, `filter`, and `limit` are invalid (`ECP_REQUEST_INVALID`). Default
  response is `path` and `bytes` only. `include: ["document"]` adds parsed JSON when `bytes` ≤
  `262144` (`SCHEMA_DOCUMENT_INLINE_MAX_BYTES`); over the cap without `output.path` →
  `ECP_REQUEST_INVALID` (names `--out` / `output.path`). With `output.path`, write the full payload
  and return the usual `written` summary. Unknown plugin id or a missing editor file after the host
  write → `ECP_NOT_FOUND`.
- Not found → `ECP_NOT_FOUND` with suggestions of close ids.

**Matching (capability, execution, config):** tokenise the query (lowercase, split on
non-alphanumerics, drop 1-char tokens). Score each candidate: +5 per token found in the id,
+3 in summary/label, +1 in description/use cases; +3 bonus if all tokens match. Ties broken
by id. Results with score 0 are dropped. Deterministic; no embeddings in the MVP.

## `execute`

```ts
interface ExecuteInput {
  execution?: ExecutionManifest | { id: string } | { path: string } | { id: string; patch: PatchOp[] }
  code?: { script: string; reads?: RetrieveInput[] }   // code mode: run a script as a code run
  input?: Record<string, unknown>    // run input, validated against execution.accepts
  mode?: "run" | "validate"          // default "run"
  wait?: boolean                     // default true
  waitTimeoutMs?: number             // default 120000 for MCP/HTTP, unlimited for CLI
  output?: { path: string }          // write the full run result to a file; respond with a summary
  clientRequestId?: string           // set by relay/CLI; dedup and recovery (09)
  resume?: string                    // runId of an interrupted execution run
  cancel?: string                    // runId of any running run
}
type ExecuteOutput =
  | { validation: ValidationResult }                                          // mode "validate"
  | { runId: string; kind?: "code"; status: RunStatus; validation: ValidationResult;
      result?: Record<string, unknown>; error?: ValidationIssue;
      steps: Array<{ nodeId: string; round?: number; status: StepStatus; durationMs?: number }>;
      warnings?: ValidationIssue[];
      code?: { access: "read" | "write" | "execute"; hostCalls: CodeHostCall[]; warnings?: string[] } }   // run
```

- Exactly one of `execution`, `code`, `resume`, `cancel`.
- **Code mode** (`realignment/code-mode.md`): `code` runs a QuickJS script as its own **code run**
  (run kind `code`, no manifest, no steps). The host resolves `code.reads` first; the script is an
  async function body that returns a JSON value, delivered as `result.value`. Scripts call
  `ecp.retrieve`, `ecp.commit` (executions only) and `ecp.execute` (stored executions by id only);
  the host setting `code.access` (09) decides which work. Executions a script starts record the code
  run as `parentRunId`. A script failure is a run with `status: "failed"` and an `error`
  (`ECP_CODE_FAILED`, `ECP_CODE_TIMEOUT`, `ECP_CODE_RESULT_INVALID`); `wait`, `waitTimeoutMs`,
  `clientRequestId`, `output` and `cancel` behave as for executions. `mode: "validate"` and `input`
  are `ECP_REQUEST_INVALID` with `code`; `resume` of a code run is `ECP_REQUEST_INVALID`. A host
  with no code runner, or a `code` request from inside a code run, is `ECP_REQUEST_INVALID`. Too
  many scripts at once is `ECP_CODE_BUSY`. Nothing inside an execution (step, capability,
  `core.transform`, expression) can reach code mode: handlers have no access to operations.
- `path`: absolute, or relative to the caller's working directory (the CLI and relay resolve it
  to absolute before sending). Must end with `.ecp.json`. `{ path }` runs the working copy as it
  is on disk, with its scripts read from its folder (02); nothing is saved. `{ id }` runs the
  latest stored version.
- Validation errors (any `error` severity) → `ok: false`, `ECP_MANIFEST_INVALID` (or the
  specific first code for L0/L4), `issues` = all issues. No run is created.
- `wait: false`, or a run still going at `waitTimeoutMs` → `{ runId, status: "running", … }`;
  poll with `retrieve { type: "run", id }`.
- `cancel` → `{ runId, status }` after the cancel settles (max 10 s).
- `id + patch` runs the patched manifest without saving it.

## `commit`

```ts
interface CommitInput {
  type: "execution" | "config"
  action: "create" | "update" | "delete"
  id?: string                        // the stored record to update or delete; executions: never on create
  path?: string                      // execution only: a working copy to read from (never written)
  object?: unknown                   // create: full object; update: full replacement
  patch?: PatchOp[]                  // update only
  ifVersion?: number                 // required for update and delete
  draft?: boolean                    // execution create/update only; default false
  scripts?: Record<string, string>   // execution only, with object/patch; relative path → UTF-8 text
}
type CommitOutput = { type: string; id?: string; version: number | null; warnings?: ValidationIssue[]; issues?: ValidationIssue[] }
```

- `commit` writes to storage only. Where a stored execution lives is the storage provider's
  business (05, 07); a caller never names a destination, and `commit` never writes a working
  copy.
- **Execution ids belong to storage.** `create` takes no `id`: the provider assigns one and
  returns it (`id` on an execution create is `ECP_REQUEST_INVALID`). `update` and `delete` take
  the `id` of an existing stored execution (unknown id → `ECP_NOT_FOUND`). `execution.id` inside
  the manifest never selects the target; the stored copy's `execution.id` is set to the stored id.
- **Execution source:** exactly one of `path`, `object`, or (`update` only) `patch`; none, or
  more than one, is `ECP_REQUEST_INVALID`.
  - `path` reads the working copy and every script it references from its folder (02 script
    folder rule, checked at the source), and saves them together: the stored folder ends up with
    exactly the referenced scripts (stale ones are removed). Nothing is inlined through the
    caller. A host with no local files refuses `path` (`ECP_REQUEST_INVALID`).
  - `object` or `patch` saves the manifest; `scripts` (optional) writes those files into the
    stored folder, for callers that cannot share files with the host. Scripts already in the
    stored folder are kept. `scripts` with `path` is `ECP_REQUEST_INVALID`.
- Executions validated L0–L3 before saving, reading scripts from the source (`path` folder,
  `scripts`, then the stored folder); errors → `ok: false`, `ECP_MANIFEST_INVALID` with `issues`.
- Configs validated against the plugin's config schema; plugin must be installed
  (`ECP_PLUGINS_MISSING` otherwise). Config ids stay in the config object (`id` required); create
  on an existing config id → `ECP_ALREADY_EXISTS`.
- Update/delete with a stale `ifVersion` → `ECP_VERSION_CONFLICT` (message includes the current
  version). Missing or non-integer `ifVersion` on update/delete → `ECP_REQUEST_INVALID`.
- Other types (capability, run, plugin, formatter, schema) are read-only → `ECP_REQUEST_INVALID`.
- `draft: true` (execution create/update only; otherwise `ECP_REQUEST_INVALID`) stores any
  manifest that loads (L0) and passes the base structure schema, whatever its other errors
  (unknown capability, step input vs `accepts`, L2, L3), and returns `{ version, issues }`.
  The default remains strict: errors reject with `ECP_MANIFEST_INVALID`. `draft` applies to
  `path`, `object` and the manifest produced by `patch`. A load or base-structure failure still
  rejects.
- Script keys (from `path` or `scripts`) that are absolute, have a `..` segment or link outside
  the folder are `ECP_REQUEST_INVALID`. A host that keeps no files for stored executions refuses
  `scripts` (`ECP_REQUEST_INVALID`). Each script is at most 2 MB. Deleting a stored execution
  removes its folder.

## Patch format

RFC 6902 JSON Patch (`add`, `remove`, `replace`, `move`, `copy`, `test`) with one extension:
a path segment `@<nodeId>` selects the node with that id anywhere in the graph.

```json
[ { "op": "replace", "path": "/steps/@translate/input/prompt", "value": "Translate politely" },
  { "op": "add", "path": "/steps/@check-headline/else/-", "value": { "id": "log", "uses": "…" } } ]
```

`@<nodeId>` may appear once, as the first segment after `/steps` (it resolves to that node's
JSON object). Unknown id → `ECP_PATCH_INVALID`. A patch that fails to apply →
`ECP_PATCH_INVALID` naming the op index. The patched result is then validated as usual.

## Error codes

| Code | Severity / when | HTTP | CLI exit |
| --- | --- | --- | --- |
| `ECP_REQUEST_INVALID` | Operation input doesn't match its schema or rules | 400 | 2 |
| `ECP_EXECUTION_LOAD` | File unreadable, not JSON, wrong `schema`/`version` | 400 | 2 |
| `ECP_NOT_FOUND` | Unknown id (execution, config, run, capability, plugin) | 404 | 2 |
| `ECP_MANIFEST_INVALID` | Validation failed (see `issues`) | 422 | 2 |
| `ECP_NODE_DETACHED` | A `detached` step is not connected to the flow | 422 | 2 |
| `ECP_CAPABILITY_UNKNOWN` | `uses` names no installed capability | 422 | 2 |
| `ECP_PLUGINS_MISSING` | Capability belongs to a known first-party plugin that isn't installed; message has the install command | 422 | 3 |
| `ECP_INPUT_INVALID` | Step input vs `accepts`, or run input vs `execution.accepts` | 422 | 2 |
| `ECP_REF_UNRESOLVED` | `$ref` to a key not produced before this point | 422 | 2 |
| `ECP_REF_MAYBE_MISSING` | `$ref` to a key that may not exist, without `optional`/`fallback` | 422 | 2 |
| `ECP_REF_AMBIGUOUS` | Merge-port `$ref` list where more than one path could be present | 422 | 2 |
| `ECP_REF_PATH_INVALID` | `$ref` path not in the producer's schema | 422 | 2 |
| `ECP_TYPE_MISMATCH` | Referenced type can't fit the target | 422 | 2 |
| `ECP_COMMIT_CONFLICT` | Two writers for one key, `create` in a loop, `create` on an existing key | 422 / run-time | 2 / 1 |
| `ECP_RETURNS_UNRESOLVED` | `execution.returns` key never produced (error) or maybe (warning) | 422 | 2 |
| `ECP_EXPR_INVALID` | `if`/`end` `expression` syntax, or `$expr` used in an input | 422 | 2 |
| `ECP_SCRIPT_INVALID` | `$script` syntax, missing file, path outside the execution folder, both/neither of source/path | 422 / run-time | 2 / 1 |
| `ECP_CONFIG_UNKNOWN` | Named config doesn't exist | 422 | 2 |
| `ECP_CONFIG_INVALID` | Config fails the plugin's config schema | 422 | 2 |
| `ECP_PATCH_INVALID` | Patch can't be applied | 422 | 2 |
| `ECP_ALREADY_EXISTS` | Create on an existing id | 409 | 2 |
| `ECP_VERSION_CONFLICT` | Stale `ifVersion` | 409 | 2 |
| `ECP_SECRET_MISSING` | Secret has no value (run-time) | — (in run) | 1 |
| `ECP_STEP_FAILED` | Capability threw | — (in run) | 1 |
| `ECP_STEP_TIMEOUT` | Capability exceeded its timeout | — (in run) | 1 |
| `ECP_OUTPUT_INVALID` | Output fails `returns` or isn't JSON | — (in run) | 1 |
| `ECP_EXPR_FAILED` | Expression threw or exceeded memory | — (in run) | 1 |
| `ECP_EXPR_TIMEOUT` | Expression exceeded 50 ms | — (in run) | 1 |
| `ECP_EXPR_RESULT_INVALID` | Non-boolean in a control position, or non-JSON value | — (in run) | 1 |
| `ECP_SCRIPT_FAILED` | Transform script threw or exceeded memory | — (in run) | 1 |
| `ECP_SCRIPT_TIMEOUT` | Transform script exceeded 1000 ms | — (in run) | 1 |
| `ECP_CODE_FAILED` | Code run: the script threw, broke a code mode rule, or left a write unawaited | — (in run) | 1 |
| `ECP_CODE_TIMEOUT` | Code run: the script exceeded its CPU or wall-clock budget | — (in run) | 1 |
| `ECP_CODE_RESULT_INVALID` | Code run: the returned value is missing, not JSON, or over the size cap | — (in run) | 1 |
| `ECP_CODE_ACCESS_DISABLED` | A code run's `ecp.commit` or `ecp.execute` goes beyond the host's `code.access` setting; returned to the script as that call's result | — (in script) | 1 |
| `ECP_CODE_BUSY` | `execute` with `code` while the host already runs its maximum of code runs (4) | 429 | 1 |
| `ECP_PLUGIN_LOAD_FAILED` | Plugin module failed to import or has no handler | — (in run) | 1 |
| `ECP_PROVIDER_ERROR` | Upstream provider (HTTP / cloud SDK) returned an error | — (in run) | 1 |
| `ECP_RUN_CANCELLED` | Run ended by cancel | — (in run) | 1 |
| `ECP_LIMIT_EXCEEDED` | Run-time cap exceeded (for example loop item count or `for` count) | — (in run) | 1 |
| `ECP_HOST_RESTARTING` | Host draining; retry after `retryAfterMs` | 503 | 4 |
| `ECP_HOST_UNAVAILABLE` | No host reachable and starting one failed | — | 4 |
| `ECP_UNAUTHORIZED` | Missing/wrong token, bad `Host`/`Origin` | 401 | 4 |
| `ECP_INTERNAL` | Bug; message includes a log reference | 500 | 1 |

**CLI exit codes:** `0` success (including a validation run that's valid, and a run that
completed); `1` the run failed/cancelled or an internal error; `2` invalid request or
manifest; `3` missing plugins; `4` host unavailable or unauthorized.

`ECP_PLUGINS_MISSING` vs `ECP_CAPABILITY_UNKNOWN`: the host ships a static map of first-party
plugin ids → package names (`protocol`); a `uses` whose plugin id is in that map but not
installed is `ECP_PLUGINS_MISSING` with `ecp plugins install <short>`; anything else is
`ECP_CAPABILITY_UNKNOWN` with suggestions.
