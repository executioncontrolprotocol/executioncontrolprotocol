# React Flow render

Encoder: `packages/app/src/graph/` (`executionToReactFlow`). `if` and transform steps show each bound input
port plus one empty port (`__empty`); connecting there adds a multi-cardinal property. Merge ports use a `$ref`
list when validation allows opposite `if` sides. Viewer components: `packages/app/src/web/components/`
(`EcpStepNode`, `EcpIoNode`, `EcpControlNode`, `EcpDataEdge`, `EcpFlowEdge`).

The encoder is pure: it takes a v2 execution manifest and optional capability schemas, and never calls the host.

## Two edge kinds

- **`ecp-flow`** (`flow-edges.ts`, `flowEdges(manifest)`): derived from the manifest tree, never stored. Id
  `flow:<sourceId>:<sourceHandle>:<targetId>`. Stroke 3 px, opacity 0.85. Tints: sequence and parallel paths
  `#9aa4b0`, `then` side `#3fb950`, `else` side `#f85149`, loop body and the `each` line `#a371f7`. A side's colour
  runs up to and including the line into its join, even from a nested node; a nested loop, `parallel` or `if` on a
  side draws its own lines in its own colours; a loop's `then` takes the colour of the list the loop sits in.
- **`ecp-data`** (`extract-data-edges.ts`): a branch from one data output to one data input; a `$ref` / `$state`
  binding only. 1.6 px cyan, port to port, never implies order.

Every line, including the connection line while drawing, is React Flow's default bezier between its two handles:
no routed paths, detours, lanes or offsets. Nodes render at `zIndex` 1000 and every edge below that, selected or
not (no `elevateEdgesOnSelect`), so a line passing a node goes behind it.

There are no end markers, tunnels or rail. `control` edges exist only inside the encoder and are never published.

## Node body

Order, top to bottom (`realignment/mockups/flow-ports-node-anatomy.svg`):

1. Title (13 px bold). Control titles are prefixed `⑂` / `↻` / `⇉`; these are Unicode symbols from the
   normative mockup.
2. Capability line (10 px mono: step `uses`, or `core · if` / `core · for each` / `core · for` / `core ·
   parallel`) and one definition line (10 px: capability description; `if` condition; `concurrency N · on error:
   stop|continue` for `for each`; `max concurrency N` for `parallel` only when set; nothing for `for`).
3. `FLOW` divider and flow rows: `do` left, outs right.
4. `DATA` divider and data rows (omitted when a node has no data ports, such as `parallel`).

Card width 230 px (`NODE_CARD_WIDTH`); long capability and definition lines end in an ellipsis. Row heights live in
`node-body-metrics.ts` and are used by both the node components and `tree-layout.ts`, so a handle's Y matches the
flow line endpoint.

## Flow ports

| Node | In | Out |
| --- | --- | --- |
| Step | `flow-do` | `flow-then` |
| `if` | `flow-do` | `flow-then`, `flow-else` |
| `loop` | `flow-do` | `flow-each`, `flow-then` |
| `parallel` | `flow-do` | `flow-path-1` … `flow-path-N` |
| Inputs | none | `flow-then` |
| Outputs | `flow-do` | none |

`isDataHandle` returns false for every `flow-*` id. Dropping a flow connection is refused with no edit (flow
editing is a later commit).

## Connectivity

- **C1.** Every `$ref` / `$state` in a step or control `input` (including nested paths and `$script.params`) is
  drawn as a **data branch** from its producer: execution inputs, a step `as`, a loop `item` / `index` port, or a
  merge port (`$ref` list) whose refs sit on opposite sides of the same `if`. A node with only literal inputs has
  no branch.
- Flow lines come only from the tree. Nothing invents fake `$ref`s for order.
- The `(join)` label on `do` marks a node that receives the sides of one `if` or the paths of one `parallel`.

## Layout

Tree layout (`tree-layout.ts`): `TREE_GAP_X` between blocks, `TREE_FORK_GAP` between a control and its side
columns, `TREE_GAP_Y` plus a nest term between stacked sides (`sideStackGap`). `if` sides stack above (`then`) and
below (`else`) the control's centerline; the join (the next sibling) sits on that centerline. A loop body is laid
out to the right of the loop, and the loop's successor to the right of the body. Detached roots are laid out
below the main flow as their own trees.

## Run overlay

- `if.select` sets `choices[ifId]` to `then`, `else`, or `null`; the App dims the nodes and `ecp-flow` edges of the
  untaken side.
- Loop events `loop.round` (for), `loop.start` / `loop.item.*` / `loop.end` (forEach) mark progress; the control
  node shows `ecp-loop-round`.

## Editing

The model is nodes, flow and branches; see `realignment/graph-model.md`.

- A **branch** is one output port to one input port, stored as a `$ref` in the target node's `input`. Delete on a
  selected branch (key, menu or edge panel button) removes the `$ref`.
- Flow lines (`ecp-flow`) are selectable with a wider hit target; draw between flow ports (`connectFlow`) or detach
  (`deleteFlow` / edge panel **Detach**). Detached nodes keep their canvas position via local overrides (with manifest
  undo); reconnecting flow clears the override for that subtree. Invalid flow drops are refused during the drag
  (`isValidConnection`); the connection line is muted red. Selected flow lines render at 4 px stroke, same colour.
- Dragging a flow **out** handle to empty canvas opens the capability menu (`placementForFlowOrigin`); data-port drops use
  `placementForConnectionOrigin`. New steps from either drop can be pinned at the cursor with the same override store.
- Delete on a **control node** removes it and splices its nodes into the parent (`then` before `else`, paths in
  order, loop body); **Delete with its nodes** removes them too.
- Wrap in **`if`**, **`parallel`** (two or more siblings, one per path), or **`loop`** (default Kind `for` with
  `count: 1`).
- Panels: one control panel (Kind, Label, Inputs, per-kind options); steps and transforms use the step panel. All
  edits are pure functions in `src/graph/panel-edit.ts` and `structure-edit.ts`.
