# Graph model: nodes, flow and branches

**Mockups (normative):** [`mockups/flow-ports-node-anatomy.png`](mockups/flow-ports-node-anatomy.png) (node body:
title, capability, flow, data — step, `if`, `for each`, `parallel`) and
[`mockups/flow-ports-if-else.png`](mockups/flow-ports-if-else.png) (an `if` / `else` with flow and data drawn). SVG
sources sit next to them. The App matches these images: section order, port placement, labels and colours.

Earlier states are kept as tags: `draft/graph-model-containers` (containers and bands) and
`draft/graph-model-tunnels` (rail, tunnels and end markers; PR #110 at `4153c47`). The rail / tunnel mockups in
`mockups/` (`rail-*`, `tunnels-*`) are superseded.

## Vocabulary

| Word | Meaning |
| --- | --- |
| **Node** | Anything that runs or decides: a step (capability call or transform) or a control node (`if`, `loop`, `parallel`). The execution's `Inputs` and `Outputs` are drawn as nodes too. |
| **Port** | A named handle on a node's edge: inputs on the left, outputs on the right. Every port has the same round handle. A node has **flow ports** (order) and **data ports** (values). |
| **Flow port** | Drives order only, carries nothing. In: `do`. Out: `then` (every node), `else` (`if`), `each` (loops), `path N` (`parallel`). |
| **Data port** | A named, typed value. Types come from JSON Schema; `unknown` when they can't be known. |
| **Flow line** | A connection from a flow out to a flow in: "*A* **then** → **do** *B*". Derived from the manifest tree (list order and nesting); never stored as such. |
| **Branch** | A connection from a data output to a data input. It carries one value. In the manifest it's a `$ref` in the target node's `input`. Never implies order. |
| **Join** | A `do` port that receives the flow lines of every side of one `if`, or every path of one `parallel`. |

Not used: rail, tunnel, end marker, edge, arm, route, pill, band, container, `next`, `run`.

## Principles

1. **Two channels, never mixed.** Flow lines say what runs after what; branches say which value goes where. A node
   that reads nothing still has a visible place in the flow; a branch never makes a node run.
2. **Flow is the manifest tree.** List order is `then` → `do`; nesting is `then` / `else` / `each` / `path N`. The
   App draws flow from the tree and edits the tree when flow lines are drawn; no new manifest field stores flow.
3. **No code sees ambient state.** A capability step, a transform script, an `if` condition: each sees only its
   `input` — the values its branches and literals bind. If it isn't connected, it isn't visible.
4. **Schemas are built by connecting.** `if` conditions and transforms have multi-cardinal inputs: every branch you
   connect adds a typed port, and the ports together are the node's `accepts`.
5. **Today's executor stays.** The tree executor, loop arrays, merge ports and the run record are unchanged.

## Node anatomy

Every node body has four parts, top to bottom (see the anatomy mockup):

1. **Title** — the node's label (bold; editable in the panel). Control nodes prefix an icon: `⑂` if, `↻` loop,
   `⇉` parallel.
2. **Capability and definition** — the capability id in a small monospace line (`@acme/warehouse.pickFast`; control
   nodes show `core · if`, `core · for each`, `core · for`, `core · parallel`), then one line of definition in a
   fainter colour: the capability's description for a step, the condition for an `if`, the settings for a loop
   (`concurrency 2 · on error: stop`) or a `parallel` (`max concurrency 2`).
3. **FLOW** — a thin divider labelled `FLOW`, then one row per flow port: `do` on the left, the outs on the right.
4. **DATA** — a divider labelled `DATA`, then the data ports: inputs left (`name: Type`, a literal shown inline as
   `= value`), outputs right. Multi-cardinal nodes end with an empty port (hollow handle, italic
   `+ connect to add an input`). A node with no data ports has no DATA section (`parallel`).

Colours: flow handles light grey; `then` / `else` handles on an `if` green / red, `each` indigo. Data inputs cyan,
outputs yellow. Loop nodes have an indigo border, other control nodes a slate border. Flow lines are thick (3 px) and
grey; a flow line on an `if` side is tinted with that side's colour (green / red) up to and including the line into
the join, even when that line leaves a nested node (a loop's `then`, a parallel path's last node). A nested structure
on a side starts a new set of nodes in its own colours: a loop body's lines are always indigo, `parallel` path lines
grey, a nested `if`'s sides its own green / red. A loop's own `then` takes the colour of the list the loop sits in.
Branches are thin (1.6 px) cyan.

## Flow

| Node | In | Out |
| --- | --- | --- |
| Step (capability or transform) | `do` | `then` |
| `if` | `do` | `then`, `else` — each starts one side; **no `then` after the `if` itself** |
| `loop` (for each / for) | `do` | `each` (starts the body, once per item / round), `then` (after the last item) |
| `parallel` | `do` | `path 1` … `path N` — each starts one path; no `then` |
| `Inputs` | — | `then` |
| `Outputs` | `do` | — |

- **Chains.** A node's `then` → the next node's `do` is the manifest's list order. One `then` feeds at most one `do`.
- **Sides rejoin.** The last node of every `if` side (or `parallel` path) flows into the **same** `do`: the join,
  the node after the `if` in the manifest. The join shows `do (join)`. If the `if` is the last node of its list,
  the join is found by walking up: the node after the enclosing `if` / `parallel` (so nested sides never dead-end
  while the outer side continues), or `Outputs` for the top-level list. The walk stops at a loop body and at a
  detached root, where the sides end.
- **Empty side.** An `if` without an `else` side wires `else` straight to the join ("else → do Ship" = skip). An
  empty `then` is the same with `then` (allowed and saveable; validation keeps flagging an empty `then` list as today).
- **Refused:** one side rejoining while another dead-ends (the engine has no early exit); sides of one `if`
  joining different nodes; a join fed from anything other than the ends of all sides of one `if` / `parallel`; a
  second line out of one `then`.
- **Loops.** The body chain starts at `each` and ends at its last node (no line back). The loop's `then` continues
  after the loop. A body's last `then` never joins anything outside the loop.
- **Detached.** A node with no line into its `do` is detached (manifest `detached`, `ECP_NODE_DETACHED`): it never
  runs and shows the detached badge. Its `do` handle is the way back in.

## Nodes

### Step

A capability step's data ports come from the plugin's `accepts` / `returns` (fixed). A transform step's data inputs
are multi-cardinal (its `accepts` is what you connect); its outputs are its `returns`.

### `if`

```jsonc
{
  "type": "if",
  "id": "express",
  "label": "Express?",
  "accepts": { "type": "object", "properties": { "order": { "type": "object" } }, "required": ["order"] },
  "input": { "order": { "$ref": "state.order" } },
  "expression": "input.order.speed === 'express'",   // or "script": { "lang": "js", "source": "return …" }
  "then": [ /* nodes */ ],
  "else": [ /* nodes, optional */ ]
}
```

- **Data inputs:** multi-cardinal; they define `accepts` and are what the condition sees.
- **No data outputs.** The `then` / `else` data outputs (and the `if`'s `as`) are removed: a node on a side reads
  values from where they come from (`{ "$ref": "state.order" }`), since the flow already shows it runs on that side.
- **Condition:** `expression` or `script` over `input`, returning a boolean. `true` runs `then`; `false`, a throw, a
  missing optional input or a non-boolean runs `else` (the run record says why).

### `loop`

```jsonc
{
  "type": "loop",
  "id": "each-order",
  "mode": "forEach",                                // "forEach" | "for"
  "input": { "items": { "$ref": "state.orders" } },  // forEach: items (array); for: count (integer)
  "as": "order",                                    // the current item (forEach) or index (for) inside the loop
  "concurrency": 2,                                 // forEach
  "onError": "fail",                                // forEach
  "steps": [ /* nodes */ ]
}
```

- **Data:** in `items: T[]` (for each) or `count: integer` (for); out `item: T` and `index: integer` (for each) or
  `index` (for). The outputs are readable only by nodes in the body.
- **Flow:** `each` starts the body, `then` continues after the loop. `each` and `item` are different channels: a body
  node that ignores the item (a `for` body, a literal-only first step, a poll) still enters through `each`.
- **`while` stays retired.** `for` runs exactly `count` times.

### `parallel`

```jsonc
{ "type": "parallel", "id": "research", "paths": [ [ /* nodes */ ], [ /* nodes */ ] ], "maxConcurrency": 2 }
```

- **Flow only:** `do` in, `path 1` … `path N` out; the paths rejoin at one `do`, which runs after every path.
- **No data.** `accepts`, `input` and `as` are removed from `parallel` (they only existed to pass values through).

## Reading values across flow

| Reading after | A branch from a node inside to a node after carries |
| --- | --- |
| `parallel` | the value, definitely present (every path ran) |
| `if` | the value, possibly missing — the reader needs a **merge port** or `optional` + `fallback` |
| `loop` | **an array**: one entry per item / round, in order (`T` → `T[]`; `null` where the writer didn't run or failed with `onError: "continue"`). Nested loops give `T[][]`. A `for` with `count: 0` gives `[]`. |

**Merge port:** one data input may take one branch from each side of the same `if` (`pick: Pick (2 branches)` in the
mockup). In the manifest `$ref` takes a list; the engine resolves it to **the one value whose side ran**:

```jsonc
"input": { "pick": { "$ref": ["state.pick_fast.pick", "state.pick_standard.pick"] } }
```

Unchanged from the tunnels state: "whose side ran" means the writer committed a value; validation proves the refs come
from different sides of the same `if` (`ECP_REF_AMBIGUOUS` otherwise); every side contributing → definite, else
`optional` + `fallback`; the port's type is the union of the sources.

A branch is refused when the reader runs before the writer in the flow, or reads the other side of an `if`, another
path, or a loop's `item` / `index` from outside the body.

## App: editing

- **Draw a flow line** from a `then` / `else` / `each` / `path N` out to a `do`: moves the target node (and the chain
  after it, up to the end of its list) to that place in the tree; a detached target moves alone. Drawing into a node's
  `do` that already has a line replaces it. One edit, one undo. Refused while dragging (the connection line turns
  muted red): `Inputs` or `Outputs` as the target (their lines always follow the first / last step), the node
  itself, a cycle, drawing from a detached node, emptying the main flow, and anything that breaks the join rules.
- **Delete a flow line** (select it and press Delete, or Detach in its panel): the target node and the chain after it
  become detached entries, one per node. Deleting a line into a join detaches the join node and what follows it. Nodes
  that move to `detached` keep their on-screen position (browser-only overrides); undo and redo restore both manifest and
  overrides in one step. Reconnecting flow into a node clears its override so layout applies again.
- **Drop a flow port on empty canvas** (not read-only): same capability menu as a data-port drop. The new node is inserted
  in the slot that handle feeds (`then` after the source, `each` / `path N` / `if` sides at index 0, Inputs `then` at
  the start of `steps`) and appears at the drop point. Dragging from `do` onto empty canvas does nothing.
- **Auto-flow from data:** connecting a branch into a node whose `do` has no line also places it right after the
  branch's source (Inputs: first node; a loop's `item` / `index`: start of the body via `each`). One edit, one undo.
- **Draw a branch:** as today (types must fit, reader after writer). Merge ports: dropping a second branch on an
  occupied input appends to the `$ref` list when the sources are on different sides of the same `if`.
- **Add node on a flow line:** right-click the line to open the add-node menu; the new node is inserted at that point.
- **One control node** with a **Kind** option (if · for each · for · parallel) in the Core group, panel as today
  (minus `as` and the `if` / `parallel` pass-through outputs). Kind switch: `if` ↔ `parallel` maps `then` / `else` ↔
  `path 1` / `path 2`; to a loop, the sides or paths become the body in order; from a loop, the body becomes `then` /
  `path 1`. Inputs that no longer apply are dropped (`parallel`) or kept and flagged.
- **Wrap a selection** in `if` / `loop` / `parallel`; **Delete** a control node keeps its nodes (spliced into the
  parent chain in order) or "with its nodes".
- **Layout:** left to right along flow; `if` sides and `parallel` paths stacked above / below the line between the
  control node and its join (as in the if / else mockup); a loop body laid out to the right of the loop node between
  it and the node its `then` feeds.

## Changes from `draft/graph-model-tunnels`

| Rail and tunnels | Flow ports |
| --- | --- |
| Grey rail, green / red / blue tubes, indigo striped loop region | No tubes. Flow lines between `do` / `then` / `else` / `each` / `path N` ports |
| End markers per side, path and loop; drag to change scope | Removed. Sides rejoin at a join `do`; scope changes by drawing flow lines |
| Branches routed through tunnels on lanes | Branches drawn as plain curves port to port |
| `if` / `parallel` outputs carry their inputs (`then: Order`), `as` set by the App | Removed: read the source directly. `parallel` has no data |
| Node body: title + ports | Title · capability + definition · FLOW · DATA |

Unchanged: `if` with `accepts` / `input` / `expression` | `script` / `then` / `else`; `loop` for / forEach and
`as`; `parallel.paths`; loop results as arrays; `$ref`-list merge ports; multi-cardinal ports; one control node with
Kind; Core group; `detached`; the tree executor; the run record and events.

## Decisions (2026-11-26)

1. A `for` with `count: 0` gives `[]` to readers after the loop.
2. Merge ports use a `$ref` list; the engine picks the value whose side ran, so the node gets one value.
3. *(superseded 2026-11-28: no path tubes)*
4. The App has one control node with a Kind option (in the Core group); the manifest keeps `if` / `loop` / `parallel`.
   Only `if` holds code (its condition); loops take their driver from a port; computing goes in transform nodes.

## Decisions (2026-11-28)

1. **Flow ports replace the rail, tunnels and end markers.** Same handle style as data ports, in a FLOW section of
   the node body above DATA.
2. **Labels read as a sentence:** `do` in; `then` out ("*A* then → do *B*"); `if`: `then` / `else`; loops: `each` /
   `then`; `parallel`: `path N`.
3. **`if` and `parallel` have no `then` of their own;** their sides / paths rejoin at one `do` (the join).
4. **Loops keep `each` and `then`;** `each` (flow) and `item` (data) stay separate, with auto-flow when `item` is
   connected to an unplaced node.
5. **`if` and `parallel` lose their pass-through data outputs and `as`;** `parallel` loses `accepts` / `input`.
6. **Implementation continues on `feature/graph-model`** from `4153c47` (tagged `draft/graph-model-tunnels`):
   the engine and panel work in that history is kept; the rail / tunnel / marker rendering is removed in its own
   commits. Returning to the tunnels state is `git checkout draft/graph-model-tunnels`; undoing a step is a revert.

## Resolutions (2026-11-26, from the tunnels implementation plan; still in force)

1. **Every body key leaves a loop as an array.** Both `for` and `forEach` run each round / item on a copy of state;
   when the loop finishes, every key the body wrote (except the loop's own `item` / `index` names) is written to the
   parent as an array in round order. A round in which the writer didn't run or failed with `onError: "continue"`
   gives `null` at that index. `create` inside a `for` body is valid (each round has its own copy).
2. **`intoErrors` goes** with `into`.
3. **Resume:** the outermost loop's partial file stores, per finished round / item, the keys it wrote. Resume skips
   finished rounds and rebuilds the arrays; an interrupted round restarts.
4. **Events:** `loop.round` (for), `loop.start` / `loop.item.*` / `loop.end` (forEach) and `if.select`;
   `ECP_REF_AMBIGUOUS` for a `$ref` list whose refs could both be present.
5. **`as` names** on loops stay hidden: a loop gets one from its id when it's created. *(`if` / `parallel` `as`
   removed 2026-11-28.)*
6. **Wrap in loop** creates a `for` with `count: 1`; switch the Kind to change it.
7. **Kind switch with several inputs:** the first branch of the right type is reconnected to `items` / `count`; the
   rest stay and validation flags them.
8. **Merge ports in the App:** see "Reading values across flow".
9. **The `T[]` cue** is the type on the reading port (`labels: Label[]`), not a label on the branch.
10. **Core group:** found by manifest (`contract: "step"`, `code: "script"`), not by a hard-coded capability id.

## Resolutions (2026-11-28, from the flow-ports implementation)

1. **Join walk-up and Outputs.** See "Flow": sides of an `if` (or paths of a `parallel`) that is last in its list
   join the node after the enclosing structure, or `Outputs` at the top level; the walk stops at a loop body and at
   a detached root.
2. **Detached chains are not stored.** `detached` stays a list of independent nodes. Deleting a flow line appends
   each node of the suffix as its own entry; drawing between two detached nodes is refused; a detached node is
   reconnected by drawing from a node in the flow to its `do`.
3. **Removed fields fail at the schema.** `if.as` and `parallel` `as` / `accepts` / `input` are not in the
   execution schema: `ECP_MANIFEST_INVALID` at that property, with the suggestion "if and parallel no longer pass
   values through; read the source output."
4. **Layout** extends `tree-layout.ts` (no end-marker column); node heights include the FLOW rows. Every line is
   React Flow's default bezier between its handles (no routed paths, detours or lanes), and nodes always render above
   lines, selected or not: a line that passes a node goes behind it.
5. **Node header** shows title, capability id and one definition line only; a step's `as` / mode stays in the panel.
   Data labels share a row: each side gets at most half, with an ellipsis and the full text as a tooltip.
6. **Connection line** takes the colour of the port it is drawn from (grey flow, green / red / indigo for
   `then` / `else` / `each`, cyan data) and is muted red only while the drop is invalid.
