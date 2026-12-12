import { existsSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs"
import path from "node:path"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { scriptPathsOf } from "@executioncontrolprotocol/local"

const DEBOUNCE_MS = 100
const POLL_MS = 2_000

/** Test-only: fired when the first fs watcher is attached. */
let pathWatchReadyForTests: (() => void) | undefined

/**
 * Register a one-shot callback when path watch watchers are ready (tests only).
 * @category Host
 */
export function onPathWatchReadyForTests(callback: () => void): void {
  pathWatchReadyForTests = callback
}

/**
 * Change payload for execution-file hot reload.
 * @category Host
 */
export interface PathWatchEvent {
  /** Absolute path that changed (execution or a `$script.path`). */
  path: string
  /** Absolute execution file being watched. */
  executionPath: string
}

/**
 * The one execution watcher, for working copies and stored executions alike: it follows the manifest
 * file and every script file the manifest references inside `executionDir` (never a whole folder),
 * and re-reads that set after each change. Debounces 100 ms; polls every 2 s as a fallback.
 * @category Host
 */
export function watchExecutionFiles(
  manifestPath: string,
  executionDir: string,
  onChange: (event: PathWatchEvent) => void,
): () => void {
  const resolved = path.resolve(manifestPath)
  if (!resolved.endsWith(".ecp.json")) {
    throw new Error("execution watch requires a .ecp.json manifest file")
  }
  const folder = path.resolve(executionDir)

  let closed = false
  let debounce: ReturnType<typeof setTimeout> | undefined
  const watchers = new Map<string, FSWatcher>()
  const mtimes = new Map<string, number>()

  const emit = (changedPath: string): void => {
    if (closed) return
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => {
      debounce = undefined
      if (closed) return
      syncWatchers()
      onChange({ path: changedPath, executionPath: resolved })
    }, DEBOUNCE_MS)
  }

  const touch = (filePath: string): void => {
    try {
      if (!existsSync(filePath)) return
      mtimes.set(filePath, statSync(filePath).mtimeMs)
    } catch {
      // ignore
    }
  }

  const scriptSet = (): string[] => {
    try {
      if (!existsSync(resolved)) return []
      const text = readFileSync(resolved, "utf8")
      const manifest = JSON.parse(text) as ExecutionManifest
      return scriptPathsOf(manifest, folder)
    } catch {
      return []
    }
  }

  const ensureWatcher = (filePath: string): void => {
    if (watchers.has(filePath) || !existsSync(filePath)) return
    touch(filePath)
    try {
      const watcher = watch(filePath, () => emit(filePath))
      watcher.on("error", () => {
        // Poll fallback covers transient watcher failures.
      })
      watchers.set(filePath, watcher)
      if (pathWatchReadyForTests) {
        const notify = pathWatchReadyForTests
        pathWatchReadyForTests = undefined
        notify()
      }
    } catch {
      // ignore
    }
  }

  const syncWatchers = (): void => {
    const wanted = new Set<string>([resolved, ...scriptSet()])
    for (const [filePath, watcher] of watchers) {
      if (wanted.has(filePath)) continue
      watcher.close()
      watchers.delete(filePath)
      mtimes.delete(filePath)
    }
    for (const filePath of wanted) ensureWatcher(filePath)
  }

  syncWatchers()

  const poll = setInterval(() => {
    if (closed) return
    const wanted = new Set<string>([resolved, ...scriptSet()])
    for (const filePath of wanted) {
      try {
        if (!existsSync(filePath)) continue
        const next = statSync(filePath).mtimeMs
        const prev = mtimes.get(filePath)
        if (prev !== undefined && prev !== next) emit(filePath)
        mtimes.set(filePath, next)
      } catch {
        // ignore
      }
    }
    syncWatchers()
  }, POLL_MS)

  return () => {
    closed = true
    if (debounce) clearTimeout(debounce)
    clearInterval(poll)
    for (const watcher of watchers.values()) watcher.close()
    watchers.clear()
    mtimes.clear()
  }
}
