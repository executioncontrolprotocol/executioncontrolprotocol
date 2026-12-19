import { randomUUID } from "node:crypto"
import type {
  CodeAccess,
  CodeHostCall,
  CommitInput,
  ExecuteInput,
  OperationError,
  OperationResponse,
  RetrieveInput,
} from "@executioncontrolprotocol/protocol"
import {
  getQuickJS,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten"
import type { CodeData, CodeHost, CodeInput, CodeLimits, CodeOperation, CodeRunContext } from "./types.js"

/**
 * Default limits. Looser than `core.transform`, because the script reads whole run records.
 * @category Code mode
 */
export const DEFAULT_CODE_LIMITS: CodeLimits = {
  timeoutMs: 2000,
  wallMs: 120_000,
  memoryBytes: 64 * 1024 * 1024,
  maxResultBytes: 256 * 1024,
  maxReads: 20,
  maxHostCalls: 50,
  maxCommits: 20,
  maxExecutes: 10,
}

// Installed before the script runs. Intrinsics are captured here so a script that replaces
// built-ins (Array.prototype, JSON, Promise.prototype, Function.prototype.call) cannot blind the
// unawaited-call tracking or change what reaches the host.
const FREEZE_HELPER = `
Object.defineProperty(globalThis, "__codeFreeze", {
  value: (() => {
    const freeze = Object.freeze
    const keys = Object.keys
    const walk = (value) => {
      if (value && typeof value === "object") {
        freeze(value)
        const own = keys(value)
        for (let i = 0; i < own.length; i++) walk(value[own[i]])
      }
      return value
    }
    return walk
  })(),
})
`

const INSTALL_ECP = `
(function (host, verbs, done) {
  const stringify = JSON.stringify
  const parse = JSON.parse
  const apply = Reflect.apply
  const then = Promise.prototype.then
  const settle = Promise.prototype.finally
  const deepFreeze = globalThis.__codeFreeze
  let unusedReads = 0
  let unusedWrites = 0
  const api = {}
  for (let i = 0; i < verbs.length; i++) {
    const verb = verbs[i]
    const isRead = verb === "retrieve"
    api[verb] = (input) => {
      const inner = apply(then, host(verb, stringify(input === undefined ? null : input)), [(text) => deepFreeze(parse(text))])
      let used = false
      if (isRead) unusedReads++
      else unusedWrites++
      const use = () => {
        if (used) return
        used = true
        if (isRead) unusedReads--
        else unusedWrites--
      }
      return {
        then: (onFulfilled, onRejected) => { use(); return apply(then, inner, [onFulfilled, onRejected]) },
        catch: (onRejected) => { use(); return apply(then, inner, [undefined, onRejected]) },
        finally: (onFinally) => { use(); return apply(settle, inner, [onFinally]) },
      }
    }
  }
  Object.defineProperty(globalThis, "ecp", { value: Object.freeze(api), enumerable: true })
  Object.defineProperty(globalThis, "__codeUnawaited", { value: () => unusedReads + ":" + unusedWrites })
  const text = (value) => (value === undefined ? undefined : String(value))
  const fail = (error) => {
    let detail = '{"message":"Script failed."}'
    try {
      detail = error && typeof error === "object" && typeof error.message === "string" && error.message !== ""
        ? stringify({ name: text(error.name), message: error.message, stack: text(error.stack) })
        : stringify({ thrown: error && typeof error === "object" ? stringify(error) : String(error) })
    } catch {}
    done(1, detail)
  }
  const finish = (value) => {
    if (value === undefined) return done(3, "")
    let encoded
    try {
      encoded = stringify(value)
    } catch (error) {
      let reason = "Result is not JSON."
      try { reason = "Result is not JSON: " + String(error && error.message) } catch {}
      return done(2, reason)
    }
    if (typeof encoded !== "string") return done(2, "Result is not JSON.")
    done(0, encoded)
  }
  Object.defineProperty(globalThis, "__codeRun", {
    value: (fn) => {
      let promise
      try {
        promise = fn()
      } catch (error) {
        return fail(error)
      }
      apply(then, promise, [finish, fail])
    },
  })
})(globalThis.__host, JSON.parse(globalThis.__verbs), globalThis.__done)
delete globalThis.__host
delete globalThis.__verbs
delete globalThis.__done
`

let modulePromise: Promise<QuickJSWASMModule> | undefined

function refuse(code: string, message: string, extra: Record<string, unknown> = {}): OperationResponse<never> {
  return { ok: false, error: { code, message, ...extra } }
}

const MAX_ERROR_CHARS = 1000

function errorText(dumped: unknown): string {
  let text: string
  if (typeof dumped === "string") text = dumped
  else if (dumped && typeof dumped === "object") {
    const { name, message, stack } = dumped as { name?: unknown; message?: unknown; stack?: unknown }
    if (typeof message === "string" && message.length > 0) {
      const head = typeof name === "string" && name.length > 0 ? `${name}: ${message}` : message
      const where = typeof stack === "string" ? stack.split("\n").filter((line) => line.trim()).slice(0, 3).join(" | ") : ""
      text = where ? `${head} (${where.trim()})` : head
    } else {
      try {
        text = `Script threw ${JSON.stringify(dumped)}`
      } catch {
        text = "Script failed."
      }
    }
  } else text = dumped === undefined ? "Script failed." : `Script threw ${String(dumped)}`
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}...` : text
}

function thrownText(json: string): string {
  try {
    const parsed = JSON.parse(json) as { thrown?: string }
    return typeof parsed.thrown === "string" ? errorText(parsed.thrown === "undefined" ? undefined : `Script threw ${parsed.thrown}`) : errorText(parsed)
  } catch {
    return "Script failed."
  }
}

type Outcome =
  | { kind: "value"; text: string }
  | { kind: "error"; message: string }
  | { kind: "invalid"; message: string }
  | { kind: "none" }

function classifyFailure(message: string, limits: CodeLimits): OperationResponse<never> {
  if (/interrupted/i.test(message)) {
    return refuse("ECP_CODE_TIMEOUT", `Script used more than ${limits.timeoutMs} ms of CPU time.`)
  }
  if (/out of memory/i.test(message)) return refuse("ECP_CODE_FAILED", "Script exceeded the memory limit.")
  return refuse("ECP_CODE_FAILED", message)
}

const RETRIEVE_KEYS = new Set(["type", "id", "query", "filter", "include", "limit", "format"])
const COMMIT_KEYS = new Set(["type", "action", "id", "object", "patch", "ifVersion", "draft", "scripts"])
const EXECUTE_KEYS = new Set(["execution", "input", "mode", "wait", "waitTimeoutMs"])
const MARKERS = new Set(["$" + "secret", "$" + "env"])
const MAX_DEPTH = 64

function unknownKey(input: object, allowed: Set<string>, verb: string): string | undefined {
  const extra = Object.keys(input).find((key) => !allowed.has(key))
  return extra === undefined ? undefined : `${verb} input field "${extra}" is not available in code mode.`
}

function findMarker(value: unknown, depth = 0): string | undefined {
  if (!value || typeof value !== "object") return undefined
  if (depth > MAX_DEPTH) return "nesting"
  for (const [key, item] of Object.entries(value)) {
    if (MARKERS.has(key)) return key
    const found = findMarker(item, depth + 1)
    if (found) return found
  }
  return undefined
}

function markerProblem(value: unknown, verb: string): string | undefined {
  const marker = findMarker(value)
  if (marker === "nesting") return `${verb} input is nested more than ${MAX_DEPTH} levels deep.`
  return marker ? `${verb} input must not contain ${marker}; code mode never reaches secrets or the environment.` : undefined
}

function checkReadInput(read: unknown): string | undefined {
  if (!read || typeof read !== "object" || Array.isArray(read)) return "Each read must be a retrieve input object."
  if ("output" in read) return "Reads must not set `output`; code mode never writes files."
  const filter = (read as RetrieveInput).filter
  if (filter && typeof filter === "object" && "dir" in filter) {
    return "Reads must not set `filter.dir`; code mode never reads the file system."
  }
  return unknownKey(read, RETRIEVE_KEYS, "retrieve")
}

type Verb = "retrieve" | "commit" | "execute"
type Bridge = (verb: Verb, input: unknown) => Promise<unknown>

async function runScript(
  module: QuickJSWASMModule,
  script: string,
  reads: unknown[],
  limits: CodeLimits,
  verbs: Verb[],
  bridge: Bridge,
  unawaitedWrites: { count: number },
  signal?: AbortSignal,
): Promise<OperationResponse<{ value: unknown; warnings: string[] }>> {
  const runtime: QuickJSRuntime = module.newRuntime()
  runtime.setMemoryLimit(limits.memoryBytes)
  const context: QuickJSContext = runtime.newContext()
  let closed = false
  let cpuMs = 0
  let segmentStart = Date.now()
  let hostCallCount = 0
  const deferreds: Array<{ dispose(): void }> = []
  const rejections: string[] = []
  let interrupted = false
  runtime.setInterruptHandler(() => {
    if (signal?.aborted) return true
    if (cpuMs + (Date.now() - segmentStart) > limits.timeoutMs) interrupted = true
    return interrupted
  })
  const timed = <T>(fn: () => T): T => {
    segmentStart = Date.now()
    try {
      return fn()
    } finally {
      cpuMs += Date.now() - segmentStart
    }
  }
  // The script may have replaced JSON or Error members, so reading an error object can itself fail.
  const describe = (handle: QuickJSHandle): string => {
    try {
      return errorText(timed(() => context.dump(handle)))
    } catch {
      return "Script failed."
    } finally {
      handle.dispose()
    }
  }
  let finish: (outcome: Outcome) => void = () => {}
  const settled = new Promise<Outcome>((resolve) => {
    let finished = false
    finish = (outcome) => {
      if (finished) return
      finished = true
      resolve(outcome)
    }
  })
  // Promise reaction jobs catch ordinary throws, so a job error is an uncatchable one (interrupt, memory).
  const runJobs = (): void => {
    if (closed) return
    const jobs = timed(() => runtime.executePendingJobs())
    if (jobs.error) finish({ kind: "error", message: describe(jobs.error) })
  }
  const failure = (message: string): OperationResponse<never> =>
    interrupted
      ? refuse("ECP_CODE_TIMEOUT", `Script used more than ${limits.timeoutMs} ms of CPU time.`)
      : classifyFailure(message, limits)
  let wallTimer: ReturnType<typeof setTimeout> | undefined
  try {
    const setup = timed(() =>
      context.evalCode(
        `${FREEZE_HELPER}\nglobalThis.__codeReads = __codeFreeze(JSON.parse(${JSON.stringify(JSON.stringify(reads))}))`,
      ),
    )
    if (setup.error) {
      const message = errorText(context.dump(setup.error))
      setup.error.dispose()
      return refuse("ECP_CODE_FAILED", message)
    }
    setup.value.dispose()

    const hostFn = context.newFunction("__host", (verbHandle, inputHandle) => {
      const verb = context.getString(verbHandle) as Verb
      const deferred = context.newPromise()
      deferreds.push(deferred)
      const fail = (message: string): void => {
        if (rejections.length < 5) rejections.push(message)
        if (closed) return
        try {
          const error = context.newError(message)
          deferred.reject(error)
          error.dispose()
          runJobs()
        } catch {
          // The context is out of memory or gone; the run fails on its own.
        }
      }
      if (!verbs.includes(verb)) {
        fail(`ecp.${String(verb)} is not available in code mode.`)
        return deferred.handle
      }
      hostCallCount += 1
      if (hostCallCount > limits.maxHostCalls) {
        fail(`ecp was called more than ${limits.maxHostCalls} times.`)
        return deferred.handle
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(context.getString(inputHandle))
      } catch {
        fail(`ecp.${verb} input must be JSON.`)
        return deferred.handle
      }
      bridge(verb, parsed)
        .then(
          (envelope) => {
            if (closed) return
            const text = context.newString(JSON.stringify(envelope))
            deferred.resolve(text)
            text.dispose()
            runJobs()
          },
          (error: unknown) => fail(error instanceof Error ? error.message : String(error)),
        )
        .catch((error: unknown) =>
          fail(`Code mode could not deliver the ecp.${verb} result: ${error instanceof Error ? error.message : String(error)}`),
        )
      return deferred.handle
    })
    context.setProp(context.global, "__host", hostFn)
    hostFn.dispose()
    const doneFn = context.newFunction("__done", (kindHandle, textHandle) => {
      const kind = context.getNumber(kindHandle)
      const text = context.typeof(textHandle) === "string" ? context.getString(textHandle) : ""
      if (kind === 0) finish({ kind: "value", text })
      else if (kind === 2) finish({ kind: "invalid", message: text })
      else if (kind === 3) finish({ kind: "none" })
      else finish({ kind: "error", message: thrownText(text) })
    })
    context.setProp(context.global, "__done", doneFn)
    doneFn.dispose()
    const verbText = context.newString(JSON.stringify(verbs))
    context.setProp(context.global, "__verbs", verbText)
    verbText.dispose()
    const install = timed(() => context.evalCode(INSTALL_ECP))
    if (install.error) {
      const message = errorText(context.dump(install.error))
      install.error.dispose()
      return refuse("ECP_CODE_FAILED", message)
    }
    install.value.dispose()

    const call = timed(() =>
      context.evalCode(
        `"use strict"; __codeRun(async function () { const reads = globalThis.__codeReads; ${script}\n})`,
      ),
    )
    if (call.error) return failure(describe(call.error))
    call.value.dispose()
    runJobs()
    const wall = new Promise<"wall">((resolve) => {
      wallTimer = setTimeout(() => resolve("wall"), limits.wallMs)
    })
    const aborted = new Promise<"aborted">((resolve) => {
      if (signal?.aborted) resolve("aborted")
      signal?.addEventListener("abort", () => resolve("aborted"), { once: true })
    })
    const outcome = await Promise.race([settled, wall, aborted])
    if (outcome === "aborted" || signal?.aborted) return refuse("ECP_RUN_CANCELLED", "The code run was cancelled.")
    if (outcome === "wall") {
      return refuse("ECP_CODE_TIMEOUT", `Script did not finish within ${limits.wallMs} ms of wall time.`)
    }
    if (outcome.kind === "error") return failure(outcome.message)
    if (outcome.kind === "none") {
      return refuse("ECP_CODE_RESULT_INVALID", "Script must return a JSON value.", {
        suggestions: ["End the script with `return <value>`."],
      })
    }
    if (outcome.kind === "invalid") return refuse("ECP_CODE_RESULT_INVALID", outcome.message)
    if (outcome.text.length > limits.maxResultBytes) {
      return refuse(
        "ECP_CODE_RESULT_INVALID",
        `Result is ${outcome.text.length} characters; the cap is ${limits.maxResultBytes}.`,
        { suggestions: ["Return a summary, a count, or a slice instead of the full data."] },
      )
    }
    const value: unknown = JSON.parse(outcome.text)
    const warnings: string[] = []
    const unawaited = timed(() => context.evalCode("__codeUnawaited()"))
    if (unawaited.error) unawaited.error.dispose()
    else {
      const counts = context.typeof(unawaited.value) === "string" ? context.getString(unawaited.value) : ""
      unawaited.value.dispose()
      const [reads = 0, writes = 0] = counts.split(":").map(Number)
      unawaitedWrites.count = writes
      if (reads > 0) {
        warnings.push(`${reads} ecp.retrieve call(s) were never awaited; their results and errors were dropped. Use await.`)
      }
    }
    for (const message of rejections) warnings.push(`An ecp call was rejected (${message}); if the script caught or dropped that, the failure is only reported here.`)
    return { ok: true, data: { value, warnings } }
  } finally {
    closed = true
    for (const deferred of deferreds) deferred.dispose()
    if (wallTimer) clearTimeout(wallTimer)
    runtime.removeInterruptHandler()
    context.dispose()
    runtime.dispose()
  }
}

function checkCommit(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "ecp.commit takes a commit input object."
  const commit = input as CommitInput
  if (commit.type !== "execution") {
    return "Code mode commits executions only; configs are not reachable from code mode."
  }
  if ("path" in commit) return "ecp.commit must not set `path`; code mode never reads or writes files."
  if ("output" in commit) return "ecp.commit must not set `output`; code mode never writes files."
  return unknownKey(commit, COMMIT_KEYS, "ecp.commit") ?? markerProblem(commit, "ecp.commit")
}

function checkExecute(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "ecp.execute takes an execute input object."
  const run = input as ExecuteInput
  if ("output" in run) return "ecp.execute must not set `output`; code mode never writes files."
  if ("resume" in run || "cancel" in run) return "ecp.execute cannot resume or cancel runs from code mode."
  const execution = run.execution as { id?: unknown } | undefined
  const keys = execution && typeof execution === "object" ? Object.keys(execution) : []
  if (typeof execution?.id !== "string" || keys.length !== 1) {
    return "ecp.execute runs a stored execution only: pass { execution: { id } }. Commit it first with ecp.commit."
  }
  return unknownKey(run, EXECUTE_KEYS, "ecp.execute") ?? markerProblem(run, "ecp.execute")
}

const ACCESS_RANK: Record<CodeAccess, number> = { read: 0, write: 1, execute: 2 }
const VERB_ACCESS: Record<Verb, CodeAccess> = { retrieve: "read", commit: "write", execute: "execute" }
const VERBS: Verb[] = ["retrieve", "commit", "execute"]

function accessDenied(host: CodeHost, verb: Verb): OperationResponse<never> | undefined {
  const needed = VERB_ACCESS[verb]
  const allowed = host.access ?? "read"
  const reachable = verb === "retrieve" || (verb === "commit" ? Boolean(host.commit) : Boolean(host.execute))
  if (ACCESS_RANK[needed] <= ACCESS_RANK[allowed] && reachable) return undefined
  return refuse("ECP_CODE_ACCESS_DISABLED", `ecp.${verb} needs code access "${needed}"; this host allows "${allowed}".`, {
    suggestions: [
      `The person running the host can allow it with ecp config host set code.access ${needed}, then restart the host. Agents cannot change it.`,
      ...(reachable ? [] : ["This surface cannot commit or execute at all; use a running host."]),
    ],
  })
}

/**
 * Build the `code` operation. Every script gets `ecp.retrieve`, `ecp.commit` (executions only) and
 * `ecp.execute` (stored executions only); the host's `access` setting decides which of them work, and each
 * result records the highest access the script used. Approving a call is the client's job: a call that
 * arrives is run as is. There is no secrets path: nothing here imports or reaches a secrets provider.
 * Nothing here is reachable from executions, `core.transform` or expressions.
 * @param host What a run can reach: retrieve, and optionally commit and execute.
 * @param options Limit overrides, used by tests and host settings.
 * @category Code mode
 */
export function createCodeOperation(host: CodeHost, options: Partial<CodeLimits> = {}): CodeOperation {
  return async (input: CodeInput, context: CodeRunContext = {}): Promise<OperationResponse<CodeData>> => {
    const started = Date.now()
    if (!input || typeof input.script !== "string" || input.script.trim().length === 0) {
      return refuse("ECP_REQUEST_INVALID", "script must be a non-empty string.")
    }
    const limits: CodeLimits = { ...DEFAULT_CODE_LIMITS, ...options }
    const readInputs: unknown[] = input.reads ?? []
    if (!Array.isArray(readInputs) || readInputs.length > limits.maxReads) {
      return refuse("ECP_REQUEST_INVALID", `reads must be an array of at most ${limits.maxReads} retrieve inputs.`)
    }
    for (const read of readInputs) {
      const problem = checkReadInput(read)
      if (problem) return refuse("ECP_REQUEST_INVALID", problem)
    }
    const runId = context.runId ?? randomUUID()
    const hostCalls: CodeHostCall[] = []
    const startedRuns = new Set<string>()
    let executes = 0
    let commits = 0
    let used: CodeAccess = "read"
    const use = (verb: Verb): void => {
      if (ACCESS_RANK[VERB_ACCESS[verb]] > ACCESS_RANK[used]) used = VERB_ACCESS[verb]
    }
    const record = (verb: Verb, call: unknown, envelope: OperationResponse<unknown>): void => {
      hostCalls.push({
        verb,
        input: call as CodeHostCall["input"],
        ok: envelope.ok,
        ...(envelope.ok ? {} : { errorCode: envelope.error.code }),
        size: JSON.stringify(envelope).length,
      })
    }
    const bridge: Bridge = async (verb, call) => {
      if (verb === "retrieve") {
        const problem = checkReadInput(call)
        if (problem) throw new Error(problem)
        const envelope = await host.retrieve(call as RetrieveInput)
        record(verb, call, envelope)
        return envelope
      }
      if (verb === "commit") {
        const problem = checkCommit(call)
        if (problem) throw new Error(problem)
        const commit = call as CommitInput
        const summary = { type: commit.type, action: commit.action, ...(commit.id ? { id: commit.id } : {}) }
        const denied = accessDenied(host, verb)
        if (denied) {
          record(verb, summary, denied)
          return denied
        }
        commits += 1
        if (commits > limits.maxCommits) throw new Error(`ecp.commit was called more than ${limits.maxCommits} times.`)
        use(verb)
        const envelope = await (host.commit as NonNullable<CodeHost["commit"]>)(commit)
        record(verb, summary, envelope)
        return envelope
      }
      const problem = checkExecute(call)
      if (problem) throw new Error(problem)
      const denied = accessDenied(host, verb)
      if (denied) {
        record(verb, call, denied)
        return denied
      }
      use(verb)
      executes += 1
      if (executes > limits.maxExecutes) throw new Error(`ecp.execute was called more than ${limits.maxExecutes} times.`)
      const remaining = Math.max(1000, limits.wallMs - (Date.now() - started))
      const run = call as ExecuteInput
      const stamped: ExecuteInput = { ...run, waitTimeoutMs: Math.min(run.waitTimeoutMs ?? remaining, remaining) }
      const envelope = await (host.execute as NonNullable<CodeHost["execute"]>)(stamped)
      record(verb, stamped, envelope)
      if (envelope.ok && "runId" in envelope.data) startedRuns.add(envelope.data.runId)
      return envelope
    }
    const cancelStarted = async (): Promise<void> => {
      const execute = host.execute
      if (!execute) return
      try {
        const found = await host.retrieve({ type: "run", filter: { parentRunId: runId }, limit: 100 })
        const items = found.ok && "items" in found.data ? (found.data.items as Array<{ id?: string; status?: string }>) : []
        for (const item of items) if (item.id && (item.status === undefined || item.status === "running")) startedRuns.add(item.id)
      } catch {
        // best effort
      }
      for (const id of startedRuns) {
        try {
          await execute({ cancel: id })
        } catch {
          // best effort
        }
      }
    }
    const withContext = async (failure: OperationResponse<never>): Promise<OperationResponse<never>> => {
      if (failure.ok) return failure
      if (executes > 0) await cancelStarted()
      const failed = hostCalls.filter((call) => !call.ok).length
      const lineage =
        executes > 0 ? ` Runs it started have parentRunId ${runId}; any still running were cancelled.` : ""
      const note = `Host calls before the failure: ${hostCalls.length}${failed ? ` (${failed} failed)` : ""}; access used: ${used}; ${Date.now() - started} ms elapsed.${lineage}`
      const error = { ...failure.error, suggestions: [...(failure.error.suggestions ?? []), note], access: used, hostCalls }
      return { ok: false, error: error as OperationError }
    }
    try {
      const results: unknown[] = []
      for (const read of readInputs as RetrieveInput[]) results.push(await bridge("retrieve", read))
      modulePromise ??= getQuickJS()
      const module = await modulePromise
      const unawaitedWrites = { count: 0 }
      if (context.signal?.aborted) return await withContext(refuse("ECP_RUN_CANCELLED", "The code run was cancelled."))
      const outcome = await runScript(module, input.script, results, limits, VERBS, bridge, unawaitedWrites, context.signal)
      if (!outcome.ok) return await withContext(outcome)
      if (unawaitedWrites.count > 0) {
        return await withContext(
          refuse(
            "ECP_CODE_FAILED",
            `${unawaitedWrites.count} ecp.commit or ecp.execute call(s) were never awaited, so their outcome is unknown. Use await.`,
          ),
        )
      }
      return {
        ok: true,
        data: {
          runId,
          access: used,
          value: outcome.data.value,
          hostCalls,
          ...(outcome.data.warnings.length > 0 ? { warnings: outcome.data.warnings } : {}),
          durationMs: Date.now() - started,
        },
      }
    } catch (error) {
      return await withContext(
        refuse(
          "ECP_CODE_FAILED",
          `Code mode failed before the script finished: ${errorText(error instanceof Error ? { name: error.name, message: error.message } : error)}`,
        ),
      )
    }
  }
}
