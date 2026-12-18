# 11 — App (MVP)

A React app served by the host at `/app/`, talking only to the host HTTP API (09). The App
views, runs and edits executions on the canvas. The JSON view stays read-only.

## Opening

- **Path is the default.** `ecp app [path]` opens `/app/#token=<token>&open=<absolute path>`; with no
  argument it opens `&dir=<cwd>`, which lists the `*.ecp.json` files under the CLI's working
  directory (depth 3, max 200) to pick from. `ecp app --id <id>` opens a saved execution.
- **Two kinds of execution.** A path opens a **working copy**: the App reads and writes the file
  live through `/v1/working-copy` (09), and a **Commit** button saves it into storage with
  `commit { action: "create", path }`, showing the new id. An id opens a **stored execution**:
  read with `retrieve { id }`, every edit saved with `commit { action: "update", id }`.
- **Hot reload is always on**: the App subscribes to `GET /v1/watch` with the `{ path }` or
  `{ id }` it opened; one watcher follows the manifest and every script file it references
  (`script.path` on steps and `if`, `$script.path`), so edits made outside the App, by an editor
  or an LLM, show up live; there is no toggle. The App reads the token
  from the fragment, keeps it in `sessionStorage`, removes the fragment from the URL
  (`history.replaceState`), and sends `Authorization: Bearer` on every API call.
- The home view (no `open`) lists executions via `retrieve { type: "execution", filter: { dir } }`
  when `dir` is given, saved executions (`retrieve { type: "execution" }`), recent runs
  (`retrieve { type: "run" }`), and a field to open any path as a working copy.

## WebMCP tools

When the browser exposes WebMCP (`document.modelContext`) and the App has a host token, the App registers three
tools for browser agents: `retrieve`, `execute` and `commit`, with the same descriptions (`protocol/tool-descriptions`)
and input schemas as the MCP relay (09). Each call goes to the host HTTP API with the App's token and returns the host
envelope; a failure to reach the host returns an `ECP_HOST_UNAVAILABLE` envelope, never a thrown error. Code mode is
`execute` with `code` and runs in the host sandbox (06). `retrieve` carries `readOnlyHint`; `execute` and `commit`
carry `consequentialHint`, so the browser confirms with the person before an agent runs them. Tools are unregistered
when the App loses its host client. Without WebMCP the App registers nothing and works as before.

## Views

| View | Content | Data |
| --- | --- | --- |
| Graph | React Flow canvas: steps and one control node per `if` / `loop` / `parallel`; each node has a **FLOW** section (`do` in, `then` / `else` / `each` / `path N` out) and a **DATA** section (typed ports). Flow lines are derived from the manifest tree (never stored) and drawn between flow ports (`ecp-flow` edges); data branches (`ecp-data` edges) are drawn for `$ref` / `$state` only; `manifest.detached` nodes sit off the main chain with a **disconnected** badge | `retrieve { type: "execution", id }`, or `GET /v1/working-copy` for a path |
| Node panel | Selected step: capability summary, bindings, schemas, transform code. Selected control node: one panel with Kind, Label, Inputs, and per-kind options; id read-only. Every script the node references is shown, inline or from its file (`include=scripts` on the working copy, `retrieve include: ["scripts"]` for an id); an unreadable file shows its `scriptErrors` reason in place. Disabled during live run or replay | `retrieve { type: "capability", id }`, execution `retrieve` / `commit` |
| Add-node menu | **Core** group first (control node and `contract: "step"` + `code: "script"` capabilities), then plugin groups | `retrieve { type: "capability" }` |
| Edge panel | Selected branch: source node and port, target node and port, and a **Delete** button that removes the `$ref` (the input becomes unbound; validation reports it when required). Nothing else is editable here. Autosave via `PUT /v1/working-copy` for a path, `commit { type: "execution", action: "update", id, ifVersion, draft: true }` for an id | `PUT /v1/working-copy`, execution `commit` |
| Validation | Issues list (code, message, path, suggestions); clicking an issue selects the node; nodes with errors get an error badge | `issues` from execution `retrieve` and draft `commit`; `execute { mode: "validate" }` |
| Run | Input form from `execution.accepts`; live step status; `if.select` dims the untaken side (its nodes and its `ecp-flow` lines, up to and including the line into the join); loop overlays: `round N` on the control node (`loop.round`); forEach: `loop.start` / `loop.item.*` / `loop.end`; result JSON; errors with issues | `execute { wait: false }` then `/v1/watch?runId=` |
| Runs | Run history for this execution; selecting a run replays its statuses on the graph and shows step inputs/outputs (redacted) | `retrieve { type: "run", filter: { executionId }, include: ["steps"] }` |
| JSON | Read-only Monaco view of the manifest | — |

## Host API

The App calls only these host routes (09):

- `POST /v1/retrieve`, `POST /v1/execute`, `POST /v1/commit`.
- `GET /v1/watch` with `{ id }` or `{ path }`, plus the existing `types` and `runId` query
  parameters. The host streams a change event whenever the manifest file **or any script file it
  references** (step and `if` `script.path`, `$script.path`, inside the execution folder)
  changes (`fs.watch`, 100 ms debounce, 2 s poll fallback); the set of watched script files is
  recomputed after each reload.
- `GET` and `PUT /v1/working-copy` for path-opened executions (09).
- `GET /v1/runs/:runId/artifacts/:name` (artifact names, not filesystem paths). Names must pass
  `assertSafeArtifactName`; unknown or invalid names return `ECP_NOT_FOUND`. The run output
  panel loads `image/*` captures inline when `sizeBytes` is at most 8 MiB; other types are
  download links.

There is no `GET` or `PUT /v1/file` and no `GET /v1/files`; the working-copy route touches only
the open `.ecp.json` and the scripts it references.

- Open a working copy with `GET /v1/working-copy?path=`, a stored execution with
  `retrieve { type: "execution", id }`.
- The home directory list is `retrieve { type: "execution", filter: { dir } }`. Stored
  executions are `retrieve { type: "execution" }` or `{ query }`.
- Save a working copy with `PUT /v1/working-copy`; save a stored execution with
  `commit { type: "execution", action: "update", id, object, ifVersion, draft: true }`; commit a
  working copy into storage with `commit { type: "execution", action: "create", path }`.
- Script files travel with the execution: `include=scripts` / `scripts` on the working copy,
  `include: ["scripts"]` on `retrieve` and `scripts` on `commit` for a stored id.

## Behaviour

- Hot reload: on a file/storage change event, re-fetch, re-validate, re-layout within 500 ms
  (keep viewport and selection when node ids persist). A file that fails to parse keeps the last
  good graph on screen and shows the load error (`ECP_EXECUTION_LOAD`) until the next good save.
  Reloading never interrupts a run in progress; the run panel keeps showing it. A text edit still
  inside the 500 ms autosave pause is discarded on external reload with a one-line note.
- Layout: tree layout, left to right, extending `tree-layout.ts`. A chain is one row on a centerline shared by
  Inputs, the steps and Outputs. An `if` puts `then` above and `else` below its control node (a lone side goes
  above or below; an empty side takes no row); a `parallel` stacks its paths with the middle path on the centerline;
  a loop body goes to the right of the loop. The **join** (the node after the `if` / `parallel`, or Outputs, or the
  enclosing structure's join) sits on the centerline after the widest side. Row heights come from the node body
  (FLOW rows plus DATA rows; card width 230 px, Inputs / Outputs 180 px). **Control nodes** (`ecp-if`,
  `ecp-parallel`, `ecp-loop`) are one component with Kind. There are no rail, tunnel or end-marker nodes: five node
  types only (`ecp-step`, `ecp-io`, `ecp-loop`, `ecp-if`, `ecp-parallel`). See `packages/app/REACTFLOW_RENDER.md`
  and `realignment/graph-model.md`.
- **Flow lines** (`ecp-flow`, id `flow:<source>:<sourceHandle>:<target>`, derived by `flowEdges(manifest)`): a step or
  loop sends `then` to the next node of its list; an `if` or `parallel` has no line off the structure, each side or
  path starts at its handle (`flow-then`, `flow-else`, `flow-path-N`) and its last node ends at the join; a loop sends
  `flow-each` to its first body node and its own `then` to what follows it. Tints: grey sequence and parallel,
  green `then`, red `else`, indigo loop body (a side tint wins over indigo). **Flow editing** splices the manifest
  tree in `packages/app/src/graph/flow-edit.ts`: draw between flow ports moves the target chain; delete detaches the
  suffix as separate `detached` roots (newly detached nodes keep their canvas positions via browser-only overrides,
  restored with undo); reconnecting flow clears overrides for the reattached subtree; invalid drops are refused during the
  drag (`isValidConnection`) and leave the manifest unchanged. Dragging a flow out handle to empty canvas (not
  read-only) opens the same capability menu as a data-port drop, inserting into the slot the handle would feed
  (`placementForFlowOrigin`).
- **Connectivity (graph).** C1: every `$ref` / `$state` in step or control `input` (including nested
  paths, merge-port lists, and `$script.params`) is drawn as a **data branch** from its producer
  (execution inputs, step `as`, loop `item` / `index`). Branches after a loop carry arrays; the graph shows that on the reading
  port type (`T[]`). Literal-only inputs have no branch. Order is shown by flow lines, not data branches. A
  `detached` step has a badge and no required connector.
- Every canvas edit is a pure function `(manifest, action) → manifest` in `packages/app/src/graph/`.
- Flow lines are selectable (wider hit target); their panel shows the two ports and **Detach** (suffix to `detached`).
  Data branches stay on `ecp-data` only.
- **Delete** (key and menu) by selection:

  | Selection | Result |
  | --- | --- |
  | Branch | Removes the `$ref` on the target input |
  | Step(s) | Removes them (the execution keeps at least one top-level step) |
  | Control node | Removes it and splices its nodes into the parent: `then` before `else`, paths in order, the loop body. The menu also offers **Delete with its nodes** |
  | Flow line | Detaches the target suffix into `detached` (join lines detach the whole successor chain) |
  | Inputs, Outputs, nothing | Nothing |

  **Delete** and **Backspace** apply the same rules to the canvas selection.
- Reconnect a
  detached **root step** by dragging a compatible data output onto its input: the binding is
  written and the step is placed after the source (Inputs → first top-level step; loop `item` →
  first body step). Detached `if`, loop, or parallel roots are not reattached this way (remove or
  recreate them).
- Right-click is always the App's, never the browser menu:
  - **Node** (step or control node only): Configure; **Wrap in** `if` / `parallel` / `loop`;
    Delete. Wrap `parallel` needs two or more siblings (one per path); with one selected node the
    reason is "Select two or more nodes, one per path".
  - **Control node** also: **Add node in then** / **else** (`if`), **Add node in path N** and **Add
    path** (`parallel`), **Add node in the loop** (`loop`); and **Delete with its nodes**. A new node
    goes first in that list.
  - **Edge**: Configure; **Delete branch** (`ecp-data`) or **Detach flow line** (`ecp-flow`).
  - **Empty canvas**: the capability menu; the node is inserted at the top level. To insert inside a side, a
    path or a loop body use the control node's menu (**Add node in then** and so on).

  Menus pick an action; Configure opens the right-hand panel. No modal configure dialog.
- The capability menu is the same for canvas right-click and for dropping a connection on empty
  canvas: search, grouped by plugin, keyboard navigation, fed by `retrieve { type: "capability",
  query }`.
- While dragging from a port, incompatible ports are dimmed and refuse the drop. A successful drop
  writes `{ "$ref": "state.<as>[.<port>]" }` into the target node's `input` (or appends to a merge-port
  list when the sources are on opposite sides of the same `if`). Targets are steps and control nodes
  (`if`, `parallel`, loop driver `items` / `count`). By source: a step output writes
  `state.<as>[.field]`; Inputs `state.<key>`; loop `item` / `index` → `state.<as>` /
  `state.<as>Index`. A drop is refused when the types don't fit or the reader would
  run before the writer: loop `item` / `index` are readable only inside their loop. A drop between flow ports
  splices the tree (`connectFlow`); invalid flow drops are refused and the line shows muted red while dragging.
  A drop on empty canvas (or on a flow line) opens the capability menu and
  wires the first compatible port. If none is compatible, the step is still inserted, unwired.
- Nodes can be dragged. Layout runs on open; dragged positions override it and are kept in the
  browser only, not in the manifest. An **Auto layout** control clears them.
- Canvas controls, top to bottom: zoom in, zoom out, fit view, undo, redo, auto layout (one set of line icons).
- No top header. The right-hand panel (Graph, Validation, Run, Runs, JSON) is resized by dragging its left edge or
  with the arrow keys on it (minimum 320 px, always leaving 360 px of canvas); the width is kept in the browser and a
  double-click resets it to 420 px.
- Autosave: no Save button. Edits apply to the latest **local** manifest; each change is
  `commit { …, ifVersion, draft: true }` immediately, except text fields, which flush at 500 ms
  after the last keystroke, on blur, and on unmount. A stale `ifVersion` (`ECP_VERSION_CONFLICT`)
  reloads the execution, replays queued edits that still apply, and names any that were discarded.
  Pending text inside the autosave pause is discarded on external reload with a one-line note. A
  workspace header chip shows Saving…, Saved, or the save error; closing the tab prompts when a
  commit or debounced edit is still pending.
- Undo and redo sit in the canvas control bar next to zoom in, zoom out and fit, and on Ctrl/Cmd+Z,
  Shift+Ctrl/Cmd+Z, and Ctrl/Cmd+Y when focus is not in a text field; **Delete** and **Backspace**
  delete the current canvas selection under the same focus rules. A drag only stores a position
  override and is not an undo step. Both are disabled while the canvas is read-only.
- While a run is live or a replay is selected, the manifest cannot change: no editing menus, no
  connecting, editors read-only. Dragging nodes is still allowed.
- The App was ported from the pre-realignment tree into `packages/app` (`execution-to-reactflow.ts`,
  `extract-data-edges.ts`, `layout.ts`, `map-run-events.ts`, `ports-from-schema.ts`,
  `EcpStepNode`, `EcpDataEdge`, structure node components, `EcpIoNode`, `RunInputForm`, `RunOutputView`,
  styles). Manifest v2 (`uses`, markers, `if` / `parallel` / `loop`; flow lines derived, not stored); ports from JSON Schema (`accepts`/`returns`).
  Port type labels: `file` / `file!` for `x-ecp-file` without `access: "url"` (including legacy
  `x-ecp-file: true`); `url` / `url!` when `access` is `url`, so the graph shows a publish step
  is required before binding.
- UI: dark mode, Tailwind + shadcn, Lucide icons, Monaco, design tokens from
  `packages/app/DESIGN.md`. Not a chat client.

## Tests

- `webmcp.spec.ts` runs Chromium with `--enable-features=WebMCP`, lists the App's tools with `getTools()` and calls
  them with `executeTool()` as an agent would: contracts and hints, a code run that commits and runs an execution in the
  host, error envelopes, and no tools without a token. It skips itself when the browser has no WebMCP.
- Unit (Vitest + jsdom): manifest → graph mapping for every node kind and marker, flow-line derivation (`flowEdges`: one case per rule), tree layout invariants; run-event →
  status mapping; input form generation from `accepts`.
- Playwright (against a real host started in a temp `ECP_HOME` with `plugin-test` linked):
  open by path and from the `dir` list; validation issues render and select nodes; an external file
  change updates the App within 1 s; editing a script saves `scripts` and re-validates (into the
  working copy's folder by path, into the stored execution's folder by id); **Commit** on a working
  copy creates a stored execution and leaves the file untouched; a file that fails to parse keeps
  the last good graph and `ECP_EXECUTION_LOAD`, then recovers; run
  statuses and result; runs list replays; unauthorised access. Menus (pane, edge, node, control node); every pattern example draws exactly its derived flow lines
  and data branches; the if / else pattern with its join (screenshot); connect including a
  refused incompatible drop and a branch to an `if` input; Delete of a branch or control node; wrap a
  step in an `if` and edit its expression; change loop Kind; add a node in `else` from the control-node
  menu; autosave with no Save button (`draft: true`); undo and redo where edits apply.
