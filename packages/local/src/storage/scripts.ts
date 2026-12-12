import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync } from "node:fs"
import path from "node:path"
import { resolveScriptPath, scriptKeysOf } from "@executioncontrolprotocol/engine"
import type { ExecutionManifest, ExecutionScripts } from "@executioncontrolprotocol/protocol"
import { atomicWriteText } from "./atomic.js"
import { StorageError } from "./errors.js"

/**
 * Script paths that pass the execution-folder rule, with absolute paths. Paths that fail it are
 * left out (validation reports them).
 * @category Storage
 */
export function scriptPathEntriesOf(
  manifest: ExecutionManifest,
  executionDir: string,
): Array<{ key: string; absolute: string }> {
  const entries: Array<{ key: string; absolute: string }> = []
  for (const key of scriptKeysOf(manifest)) {
    const resolved = resolveScriptPath(path.resolve(executionDir), key)
    if (resolved.ok) entries.push({ key, absolute: path.resolve(resolved.absolute) })
  }
  return entries
}

/**
 * Absolute paths of every script file a manifest references inside its folder (for watching).
 * @category Storage
 */
export function scriptPathsOf(manifest: ExecutionManifest, executionDir: string): string[] {
  return scriptPathEntriesOf(manifest, executionDir).map((entry) => entry.absolute)
}

/**
 * Read a script file that must live inside `executionDir`. The lexical rule comes from the engine
 * ({@link resolveScriptPath}); this adds the check after following symlinks.
 * @category Storage
 */
export function readContainedScript(executionDir: string, absolutePath: string, maxBytes: number): string {
  const root = path.resolve(executionDir)
  const target = path.resolve(absolutePath)
  if (!isInside(root, target)) throw scriptInvalid(`Script file ${absolutePath} is outside the execution folder.`)
  if (!existsSync(target)) throw new StorageError("ECP_NOT_FOUND", `Script file ${absolutePath} was not found.`)
  if (!isInside(realpathOfExisting(root), realpathSync.native(target))) {
    throw scriptInvalid(`Script file ${absolutePath} links outside the execution folder.`)
  }
  const size = statSync(target).size
  if (size > maxBytes) throw scriptInvalid(`Script file ${absolutePath} exceeds ${maxBytes} bytes.`)
  return readFileSync(target, "utf8")
}

/**
 * Read every script a manifest references. Each failure is reported per path; one bad path never
 * hides the others.
 * @category Storage
 */
export function readExecutionScripts(
  executionDir: string,
  manifest: ExecutionManifest,
  maxBytes: number,
): ExecutionScripts {
  const out: ExecutionScripts = { scripts: {}, errors: {} }
  const root = path.resolve(executionDir)
  for (const key of scriptKeysOf(manifest)) {
    const resolved = resolveScriptPath(root, key)
    if (!resolved.ok) {
      out.errors[key] = resolved.message
      continue
    }
    try {
      out.scripts[key] = readContainedScript(root, resolved.absolute, maxBytes)
    } catch (error) {
      out.errors[key] = (error instanceof Error ? error.message : String(error)).replace(/^ECP_[A-Z_]+:\s*/, "")
    }
  }
  return out
}

/**
 * Check a commit `scripts` map against the execution-folder rule before anything is written.
 * Returns absolute targets keyed like the input.
 * @category Storage
 */
export function scriptWriteTargets(
  executionDir: string,
  scripts: Record<string, string>,
  maxBytes: number,
): Array<{ absolute: string; text: string }> {
  const root = path.resolve(executionDir)
  const targets: Array<{ absolute: string; text: string }> = []
  for (const [key, text] of Object.entries(scripts)) {
    const resolved = resolveScriptPath(root, key)
    if (!resolved.ok) throw requestInvalid(resolved.message)
    if (Buffer.byteLength(text, "utf8") > maxBytes) throw requestInvalid(`Script ${key} exceeds ${maxBytes} bytes.`)
    const absolute = path.resolve(resolved.absolute)
    if (!isInside(realpathOfExisting(root), realpathOfExisting(absolute))) {
      throw requestInvalid(`Script ${key} links outside the execution folder.`)
    }
    targets.push({ absolute, text })
  }
  return targets
}

/**
 * Write checked script targets.
 * @category Storage
 */
export async function writeScriptTargets(targets: ReadonlyArray<{ absolute: string; text: string }>): Promise<void> {
  for (const target of targets) await atomicWriteText(target.absolute, target.text)
}

/**
 * Remove every file under `folder` that is not in `keep` (absolute paths), then empty folders.
 * Symlinks are removed as links, never followed.
 * @category Storage
 */
export function pruneScriptFolder(folder: string, keep: ReadonlySet<string>): void {
  const root = path.resolve(folder)
  if (!existsSync(root)) return
  const kept = new Set([...keep].map((file) => path.resolve(file)))
  const walk = (dir: string): boolean => {
    let empty = true
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry)
      const stat = lstatSync(full)
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        if (walk(full)) rmdirSync(full)
        else empty = false
      } else if (kept.has(full)) {
        empty = false
      } else {
        unlinkSync(full)
      }
    }
    return empty
  }
  walk(root)
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/** Real path of `target`, following symlinks on the longest part of it that exists. */
function realpathOfExisting(target: string): string {
  let existing = target
  const rest: string[] = []
  while (!existsSync(existing)) {
    const parent = path.dirname(existing)
    if (parent === existing) return target
    rest.unshift(path.basename(existing))
    existing = parent
  }
  return path.join(realpathSync.native(existing), ...rest)
}

function scriptInvalid(message: string): Error {
  return Object.assign(new Error(`ECP_SCRIPT_INVALID: ${message}`), { code: "ECP_SCRIPT_INVALID" })
}

function requestInvalid(message: string): Error {
  return Object.assign(new Error(`ECP_REQUEST_INVALID: ${message}`), { code: "ECP_REQUEST_INVALID" })
}
