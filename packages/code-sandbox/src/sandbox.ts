import type { OperationResponse, RetrieveData, RetrieveInput } from "@executioncontrolprotocol/protocol"
import {
  getQuickJS,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten"
import type { CodeData, CodeHostCall, CodeInput, CodeLimits, CodeOperation, RetrieveFn } from "./types.js"

/**
 * Default limits. Looser than `core.transform`, because the script reads whole run records.
 * @category Code mode
 */
export const DEFAULT_CODE_LIMITS: CodeLimits = {
  timeoutMs: 2000,
  wallMs: 30_000,
  memoryBytes: 64 * 1024 * 1024,
  maxResultBytes: 256 * 1024,
  maxReads: 20,
  maxHostCalls: 50,
}

const FREEZE_HELPER = `
function __codeFreeze(value) {
  if (value && typeof value === "object") {
    Object.freeze(value)
    for (const key of Object.keys(value)) __codeFreeze(value[key])
  }
  return value
}
`

const INSTALL_ECP = `
(function (hostRetrieve) {
  const calls = []
  globalThis.ecp = Object.freeze({
    retrieve: (input) => {
      const inner = hostRetrieve(JSON.stringify(input === undefined ? null : input)).then((text) => __codeFreeze(JSON.parse(text)))
      const call = { used: false }
      calls.push(call)
      return {
        then: (onFulfilled, onRejected) => { call.used = true; return inner.then(onFulfilled, onRejected) },
        catch: (onRejected) => { call.used = true; return inner.catch(onRejected) },
        finally: (onFinally) => { call.used = true; return inner.finally(onFinally) },
      }
    },
  })
  Object.defineProperty(globalThis, "__codeUnawaited", { value: () => calls.filter((call) => !call.used).length })
})(globalThis.__hostRetrieve)
delete globalThis.__hostRetrieve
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

function classifyFailure(message: string, limits: CodeLimits): OperationResponse<never> {
  if (/interrupted/i.test(message)) {
    return refuse("ECP_CODE_TIMEOUT", `Script used more than ${limits.timeoutMs} ms of CPU time.`)
  }
  if (/out of memory/i.test(message)) return refuse("ECP_CODE_FAILED", "Script exceeded the memory limit.")
  return refuse("ECP_CODE_FAILED", message)
}

function checkReadInput(read: unknown): string | undefined {
  if (!read || typeof read !== "object" || Array.isArray(read)) return "Each read must be a retrieve input object."
  if ("output" in read) return "Reads must not set `output`; code mode never writes files."
  return undefined
}

type HostRetrieve = (input: RetrieveInput) => Promise<OperationResponse<RetrieveData>>

async function runScript(
  module: QuickJSWASMModule,
  script: string,
  reads: unknown[],
  limits: CodeLimits,
  hostRetrieve: HostRetrieve,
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
  runtime.setInterruptHandler(() => cpuMs + (Date.now() - segmentStart) > limits.timeoutMs)
  const timed = <T>(fn: () => T): T => {
    segmentStart = Date.now()
    try {
      return fn()
    } finally {
      cpuMs += Date.now() - segmentStart
    }
  }
  const runJobs = (): string | undefined => {
    if (closed) return undefined
    const jobs = timed(() => runtime.executePendingJobs())
    if (jobs.error) {
      const message = errorText(context.dump(jobs.error))
      jobs.error.dispose()
      return message
    }
    return undefined
  }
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

    const hostFn = context.newFunction("__hostRetrieve", (inputHandle) => {
      const deferred = context.newPromise()
      deferreds.push(deferred)
      const fail = (message: string): void => {
        if (rejections.length < 5) rejections.push(message)
        if (closed) return
        const error = context.newError(message)
        deferred.reject(error)
        error.dispose()
        runJobs()
      }
      hostCallCount += 1
      if (hostCallCount > limits.maxHostCalls) {
        fail(`ecp.retrieve was called more than ${limits.maxHostCalls} times.`)
        return deferred.handle
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(context.getString(inputHandle))
      } catch {
        fail("ecp.retrieve input must be JSON.")
        return deferred.handle
      }
      const problem = checkReadInput(parsed)
      if (problem) {
        fail(problem)
        return deferred.handle
      }
      hostRetrieve(parsed as RetrieveInput).then(
        (envelope) => {
          if (closed) return
          const text = context.newString(JSON.stringify(envelope))
          deferred.resolve(text)
          text.dispose()
          runJobs()
        },
        (error: unknown) => fail(error instanceof Error ? error.message : String(error)),
      )
      return deferred.handle
    })
    context.setProp(context.global, "__hostRetrieve", hostFn)
    hostFn.dispose()
    const install = timed(() => context.evalCode(INSTALL_ECP))
    if (install.error) {
      const message = errorText(context.dump(install.error))
      install.error.dispose()
      return refuse("ECP_CODE_FAILED", message)
    }
    install.value.dispose()

    const call = timed(() =>
      context.evalCode(
        `"use strict"; (async function () { const reads = globalThis.__codeReads; ${script}\n})()`,
      ),
    )
    if (call.error) {
      const message = errorText(context.dump(call.error))
      call.error.dispose()
      return classifyFailure(message, limits)
    }
    const settled = context.resolvePromise(call.value)
    call.value.dispose()
    const jobFailure = runJobs()
    if (jobFailure) return classifyFailure(jobFailure, limits)
    const wall = new Promise<"wall">((resolve) => {
      wallTimer = setTimeout(() => resolve("wall"), limits.wallMs)
    })
    const winner = await Promise.race([settled, wall])
    if (winner === "wall") {
      return refuse("ECP_CODE_TIMEOUT", `Script did not finish within ${limits.wallMs} ms of wall time.`)
    }
    if (winner.error) {
      const message = errorText(context.dump(winner.error))
      winner.error.dispose()
      return classifyFailure(message, limits)
    }
    const valueHandle: QuickJSHandle = winner.value
    const value: unknown = context.dump(valueHandle)
    valueHandle.dispose()
    if (value === undefined) {
      return refuse("ECP_CODE_RESULT_INVALID", "Script must return a JSON value.", {
        suggestions: ["End the script with `return <value>`."],
      })
    }
    let encoded: string
    try {
      encoded = JSON.stringify(value)
    } catch (error) {
      return refuse("ECP_CODE_RESULT_INVALID", error instanceof Error ? error.message : "Result is not JSON.")
    }
    if (encoded.length > limits.maxResultBytes) {
      return refuse(
        "ECP_CODE_RESULT_INVALID",
        `Result is ${encoded.length} characters; the cap is ${limits.maxResultBytes}.`,
        { suggestions: ["Return a summary, a count, or a slice instead of the full data."] },
      )
    }
    const warnings: string[] = []
    const unawaited = context.evalCode("__codeUnawaited()")
    if (!unawaited.error) {
      const count = context.dump(unawaited.value) as unknown
      if (typeof count === "number" && count > 0) {
        warnings.push(`${count} ecp.retrieve call(s) were never awaited; their results and errors were dropped. Use await.`)
      }
    } else unawaited.error.dispose()
    for (const message of rejections) warnings.push(`ecp.retrieve was rejected (${message}); if the script caught or dropped that, the failure is only reported here.`)
    if (!unawaited.error) unawaited.value.dispose()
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

/**
 * Build the `code` operation. Tier 0: the only capability is the `retrieve` function passed in,
 * offered as pre-resolved `reads` and as `ecp.retrieve` inside the script.
 * Nothing here is reachable from executions, `core.transform` or expressions.
 * @param retrieve The host's retrieve operation.
 * @param options Limit overrides, used by tests and host settings.
 * @category Code mode
 */
export function createCodeOperation(retrieve: RetrieveFn, options: Partial<CodeLimits> = {}): CodeOperation {
  const limits: CodeLimits = { ...DEFAULT_CODE_LIMITS, ...options }
  return async (input: CodeInput): Promise<OperationResponse<CodeData>> => {
    const started = Date.now()
    if (!input || typeof input.script !== "string" || input.script.trim().length === 0) {
      return refuse("ECP_REQUEST_INVALID", "script must be a non-empty string.")
    }
    const readInputs: unknown[] = input.reads ?? []
    if (!Array.isArray(readInputs) || readInputs.length > limits.maxReads) {
      return refuse("ECP_REQUEST_INVALID", `reads must be an array of at most ${limits.maxReads} retrieve inputs.`)
    }
    for (const read of readInputs) {
      const problem = checkReadInput(read)
      if (problem) return refuse("ECP_REQUEST_INVALID", problem)
    }
    const hostCalls: CodeHostCall[] = []
    const logged: HostRetrieve = async (read) => {
      const envelope = await retrieve(read)
      hostCalls.push({
        verb: "retrieve",
        input: read,
        ok: envelope.ok,
        ...(envelope.ok ? {} : { errorCode: envelope.error.code }),
        size: JSON.stringify(envelope).length,
      })
      return envelope
    }
    const withContext = (failure: OperationResponse<never>): OperationResponse<never> => {
      if (failure.ok) return failure
      const failed = hostCalls.filter((call) => !call.ok).length
      const note = `Host calls before the failure: ${hostCalls.length}${failed ? ` (${failed} failed)` : ""}; ${Date.now() - started} ms elapsed.`
      return { ok: false, error: { ...failure.error, suggestions: [...(failure.error.suggestions ?? []), note] } }
    }
    try {
      const results: unknown[] = []
      for (const read of readInputs as RetrieveInput[]) results.push(await logged(read))
      modulePromise ??= getQuickJS()
      const module = await modulePromise
      const outcome = await runScript(module, input.script, results, limits, logged)
      if (!outcome.ok) return withContext(outcome)
      return { ok: true, data: { value: outcome.data.value, hostCalls, ...(outcome.data.warnings.length > 0 ? { warnings: outcome.data.warnings } : {}), durationMs: Date.now() - started } }
    } catch (error) {
      return withContext(
        refuse("ECP_CODE_FAILED", `Code mode failed before the script finished: ${errorText(error instanceof Error ? { name: error.name, message: error.message } : error)}`),
      )
    }
  }
}
