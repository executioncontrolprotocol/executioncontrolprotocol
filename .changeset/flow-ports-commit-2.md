---
"@executioncontrolprotocol/app": minor
---

Draw execution order as flow lines derived from the manifest tree. Every node now has a FLOW section (`do`, `then`, `else`, `each`, `path N`) above its DATA section, an `if` shows its sides above and below with a join, and the grey rail, coloured tunnels and end markers are removed. Dropping a connection on a flow handle edits nothing for now.
