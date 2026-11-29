---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/quickjs": minor
"@executioncontrolprotocol/engine": minor
"@executioncontrolprotocol/app": minor
---

Graph model with flow ports (manifest v2 revised in place; no migration).

- Manifest and engine: control nodes are `if` (`accepts`, `input`, `expression` or `script`, `then`, `else`),
  `loop` (`for` with `count`, `forEach` with `items`) and `parallel` (`paths`). Every value a loop body writes
  leaves the loop as an array. A `$ref` list is a merge port that takes the value from whichever `if` side ran
  (`ECP_REF_AMBIGUOUS` when both could be present). `if` and `parallel` no longer pass values through: `if.as` and
  `parallel` `as` / `accepts` / `input` are rejected at the schema. Removed: `branch` nodes, step `expr`, `while`,
  the stored loop `end`, `into`, `maxRounds`.
- App: every node shows its title, capability and definition, a FLOW section (`do` in; `then`, `else`, `each`,
  `path N` out) and a DATA section. Order is drawn as flow lines derived from the manifest tree; `if` sides and
  `parallel` paths rejoin at one `do`. Drawing a flow line moves nodes, deleting one detaches them, and
  right-clicking a line inserts a node there. This replaces the earlier containers and the "no flow ports" canvas.
