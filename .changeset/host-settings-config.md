---
"@executioncontrolprotocol/host": minor
"@executioncontrolprotocol/cli": minor
---

User settings move from environment variables to `$ECP_HOME/host.config.json`, managed with `ecp config host`: `host.autoStart` replaces `ECP_NO_START_HOST`, `host.idleMinutes` replaces `ECP_HOST_IDLE_MINUTES` (`ecp host start --idle-minutes` still overrides), `host.logLevel` replaces `ECP_LOG_LEVEL`, and `host.timing` replaces `ECP_TIMING`. Any value can be `{ "$env": "NAME" }` to keep reading an environment variable. `ECP_HOME`, `ECP_DATA_DIR`, `ECP_SECRET_*` and process handoff variables stay as they are.
