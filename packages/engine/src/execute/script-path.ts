/**
 * Script files referenced by `script.path` and `$script.path` must live inside the execution
 * folder. Validation, the executor and the host's script readers all go through this module so the
 * rule is enforced in one place.
 */

/**
 * Reads a script file the host has bound to an execution folder. Receives an absolute path that
 * {@link resolveScriptPath} produced; the host re-checks it against the folder after following
 * symlinks.
 * @category Environment
 */
export type ScriptReader = (absolutePath: string) => Promise<string>

/**
 * Result of resolving a script path against an execution folder.
 * @category Environment
 */
export type ScriptPathResult = { ok: true; absolute: string; key: string } | { ok: false; message: string }

/**
 * Resolve a manifest script path inside `executionDir`. Pure string logic (no I/O).
 *
 * Rejects absolute paths (POSIX, Windows drive, UNC), any `..` segment, and relative paths on an
 * execution with no folder (inline executions must use `source`).
 * @category Environment
 */
export function resolveScriptPath(executionDir: string | undefined, scriptPath: string): ScriptPathResult {
  if (scriptPath.trim() === "" || scriptPath.includes("\0")) {
    return { ok: false, message: `Script path ${JSON.stringify(scriptPath)} is not a file path.` }
  }
  if (/^[\\/]/.test(scriptPath) || /^[A-Za-z]:/.test(scriptPath)) {
    return { ok: false, message: `Script path ${scriptPath} must be relative to the execution folder.` }
  }
  const segments = scriptPath.split(/[\\/]+/).filter((segment) => segment !== "" && segment !== ".")
  if (segments.length === 0) {
    return { ok: false, message: `Script path ${JSON.stringify(scriptPath)} is not a file path.` }
  }
  if (segments.includes("..")) {
    return {
      ok: false,
      message: `Script path ${scriptPath} leaves the execution folder. Copy the script into the folder and reference it from there.`,
    }
  }
  if (!executionDir) {
    return {
      ok: false,
      message: `Script path ${scriptPath} needs an execution folder. Inline executions must use script source.`,
    }
  }
  const separator = executionDir.includes("\\") ? "\\" : "/"
  return {
    ok: true,
    absolute: `${executionDir.replace(/[\\/]+$/, "")}${separator}${segments.join(separator)}`,
    key: segments.join("/"),
  }
}

/**
 * Resolve and read a script file. Shared by validation and the executor so both apply the same
 * folder rule and report the same messages.
 * @category Environment
 */
export async function readScriptPath(
  scriptPath: string,
  executionDir: string | undefined,
  readText: ScriptReader | undefined,
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const resolved = resolveScriptPath(executionDir, scriptPath)
  if (!resolved.ok) return resolved
  if (!readText) return { ok: false, message: `Script file ${scriptPath} cannot be read.` }
  try {
    return { ok: true, text: await readText(resolved.absolute) }
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code === "ECP_SCRIPT_INVALID" || code === "ECP_INPUT_INVALID") {
      return { ok: false, message: stripCode(error instanceof Error ? error.message : String(error)) }
    }
    return { ok: false, message: `Script file ${scriptPath} was not found.` }
  }
}

/**
 * Every script path a manifest references, as written: `script.path` on transform steps and `if`
 * nodes, and `$script.path` markers anywhere in `input`. Unique, in manifest order.
 * @category Environment
 */
export function scriptKeysOf(manifest: unknown): string[] {
  const keys: string[] = []
  visitScriptKeys(manifest, keys)
  return [...new Set(keys)]
}

function visitScriptKeys(value: unknown, keys: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) visitScriptKeys(item, keys)
    return
  }
  if (value === null || typeof value !== "object") return
  const record = value as Record<string, unknown>
  for (const field of ["$script", "script"]) {
    const script = record[field]
    if (typeof script === "object" && script !== null && typeof (script as { path?: unknown }).path === "string") {
      keys.push((script as { path: string }).path)
    }
  }
  for (const child of Object.values(record)) visitScriptKeys(child, keys)
}

function stripCode(message: string): string {
  return message.replace(/^ECP_[A-Z_]+:\s*/, "")
}
