/**
 * Normative MCP tool descriptions (spec 09). Keep wording changes intentional — snapshot-tested.
 * @category MCP
 */
export const RETRIEVE_DESCRIPTION = [
  "Read ECP objects from the local host: capabilities, executions, configs, runs, plugins, formatters, or editor schema files (type schema).",
  "Use retrieve to discover capabilities and their accepts/returns schemas before calling execute.",
  "For type schema, the default item is the root execution.schema.json path; include [\"document\"] inlines JSON up to 256 KiB; use output.path for large plugin schemas.",
  "Prefer id for an exact capability or object; use query/filter/limit for lists (not for type schema).",
  "Executions are read from storage by id; a local *.ecp.json file is a working copy: run it with execute { path } and save it with commit { path }.",
  "Secrets are never returned; configure secrets with `ecp config secrets set` and config objects, not through MCP.",
].join(" ")

/**
 * @category MCP
 */
export const EXECUTE_DESCRIPTION = [
  "Validate or run an execution on the local host.",
  "Fix loop: call with mode \"validate\", read issues from the result, fix the manifest, and repeat until valid; then run.",
  "Prefer execution.path for local *.ecp.json files (paths are resolved against the relay cwd).",
  "You may also pass an inline manifest, { id }, or { id, patch } for an unsaved variant.",
  "Use output.path for large results (path relative to cwd); the tool then returns a summary.",
  "If a run is interrupted after a host restart, call execute again with resume set to the runId.",
  "Never pass secret values here — use `ecp config secrets set` and config objects with $secret references.",
].join(" ")

/**
 * @category MCP
 */
export const COMMIT_DESCRIPTION = [
  "Create, update, or delete a stored execution or config on the local host. Commit writes to storage only, never to a file.",
  "To save a local *.ecp.json working copy, pass its path: the host reads it and every script it references, nothing is inlined.",
  "Execution create takes no id: storage assigns one and returns it; update and delete need that id and the stored integer ifVersion.",
  "Secrets are never passed through this tool — store values with `ecp config secrets set` and reference them from config objects.",
].join(" ")

/**
 * @category MCP
 */
export const CODE_DESCRIPTION = [
  "Run JavaScript over ECP data without sending that data through the model.",
  "List the retrieve inputs you need in reads (same shape as the retrieve tool, for example { type: \"run\", id }); the host resolves them first.",
  "The script is an async function body with a frozen `reads` array (one { ok, data | error } envelope per read), may `await ecp.retrieve({ ... })` for more reads (max 50), and ends with `return <small JSON value>`.",
  "There is no network, filesystem, clock or timers, and no way to read secrets.",
  "Default tier 0 only reads. tier 1 adds await ecp.commit({ type: \"execution\", ... }) (executions only, never configs); tier 2 adds await ecp.execute({ execution: { id } }) (stored executions only, started with clientRequestId code:<runId>:<n>).",
  "Tiers 1 and 2 need the host owner to allow them and a person to approve the exact call: the first call returns ECP_CODE_APPROVAL_REQUIRED with an approval id; after the person approves, repeat the identical call with approval set to that id. Await every ecp call; unawaited writes fail the run.",
  "Use it to summarise, filter or compare large runs, steps, errors and traces; results over 256 KiB are refused.",
].join(" ")
