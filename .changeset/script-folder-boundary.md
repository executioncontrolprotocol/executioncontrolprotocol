---
"@executioncontrolprotocol/protocol": minor
"@executioncontrolprotocol/engine": minor
"@executioncontrolprotocol/local": minor
"@executioncontrolprotocol/host": patch
"@executioncontrolprotocol/app": minor
---

Script files must live inside the execution folder. Validation, the executor, `retrieve include: ["scripts"]` and the watcher share one rule: a script path that is absolute, has a `..` segment, or links outside the folder is `ECP_SCRIPT_INVALID`. Stored executions get their own folder (`store/executions/<id>/`), so `commit` by id accepts `scripts` and `retrieve` by id returns them. `retrieve` reports unreadable scripts per path in `scriptErrors` instead of failing. Hot reload now watches transform step and `if` script files, not only `$script` markers, and the App shows `if` condition script files. Breaking: `StorageProvider.readTextFile` is replaced by `readScriptFile(executionDir, path)`, `readScripts` moves from `ExecutionFiles` to `StorageProvider`, and `storedExecutionDir` is required.
