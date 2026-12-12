---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/engine": minor
"@executioncontrolprotocol/local": minor
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/cli": minor
"@executioncontrolprotocol/mcp-relay": minor
"@executioncontrolprotocol/app": minor
---

`commit` saves into storage only and `retrieve` reads storage only. A `.ecp.json` file is a working copy: run it with `execute { path }`, and save it with `commit { path }`, which reads the file and every script it references (nothing is inlined) and never writes the file. Execution ids belong to storage: `create` takes no id and returns the one storage assigns; `update` and `delete` need an existing id and the stored integer `ifVersion`; `execution.id` in a manifest never picks the target. Stored folders end up with exactly the referenced scripts. The App edits working copies live through an App-only `/v1/working-copy` route, has a Commit button for them, and one watcher (manifest plus referenced scripts, never a whole folder) now drives hot reload for both working copies and stored executions, including hand edits to a stored execution's scripts. Breaking: `retrieve` no longer accepts `path`, `commit` no longer writes files, `create` with an id is refused, and `filter.dir` items are `{ path }` only.
