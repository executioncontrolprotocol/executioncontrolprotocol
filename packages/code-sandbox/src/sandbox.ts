import type { OperationResponse, RetrieveInput } from "@executioncontrolprotocol/protocol"
import {
  getQuickJS,
  shouldInterruptAfterDeadline,
  type QuickJSContext,
  type QuickJSWASMModule,
} from "quickjs-emscripten"
import type { CodeData, CodeHostCall, CodeInput, CodeLimits, CodeOperation, RetrieveFn } from "./types.js"

/**
 * Default limits. Looser than `core.transform`, because the script reads whole run records.
 * @category Code mode
 */
export const DEFAULT_CODE_LIMITS: CodeLimits = {
  timeoutMs: 2000,
  memoryBytes: 64 * 1024 * 1024,
  maxResultBytes: 256 * 1024,
  maxReads: 20,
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

let modulePromise: Promise<QuickJSWASMModule> | undefined

function refuse(code: string, message: string, extra: Record<string, unknown> = {}): OperationResponse<never> {
  return { ok: false, error: { code, message, ...extra } }
}

function errorText(dumped: unknown): string {
  if (typeof dumped === "string") return dumped
  if (dumped && typeof dumped === "object" && "message" in dumped) {
    const message = (dumped as { message?: unknown }).message
    if (typeof message === "string" && message.length > 0) return message
  }
  return "Script failed."
}

function runScript(
  module: QuickJSWASMModule,
  script: string,
  reads: unknown[],
  limits: CodeLimits,
): OperationResponse<unknown> {
  const runtime = module.newRuntime()
  runtime.setMemoryLimit(limits.memoryBytes)
  const context: QuickJSContext = runtime.newContext()
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + limits.timeoutMs))
  try {
    const setup = context.evalCode(
      `${FREEZE_HELPER}\nglobalThis.__codeReads = __codeFreeze(JSON.parse(${JSON.stringify(JSON.stringify(reads))}))`,
    )
    if (setup.error) {
      const message = errorText(context.dump(setup.error))
      setup.dispose()
      return refuse("ECP_CODE_FAILED", message)
    }
    setup.dispose()
    const call = context.evalCode(`"use strict"; (function () { const reads = globalThis.__codeReads; ${script}\n})()`)
    if (call.error) {
      const message = errorText(context.dump(call.error))
      call.dispose()
      if (/interrupted/i.test(message)) {
        return refuse("ECP_CODE_TIMEOUT", `Script exceeded the ${limits.timeoutMs} ms time budget.`)
      }
      if (/out of memory/i.test(message)) return refuse("ECP_CODE_FAILED", "Script exceeded the memory limit.")
      return refuse("ECP_CODE_FAILED", message)
    }
    const value: unknown = context.dump(call.value)
    call.dispose()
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
    return { ok: true, data: value }
  } finally {
    runtime.removeInterruptHandler()
    context.dispose()
    runtime.dispose()
  }
}

/**
 * Build the `code` operation. Tier 0: the only capability is the `retrieve` function passed in.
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
    const readInputs: RetrieveInput[] = input.reads ?? []
    if (!Array.isArray(readInputs) || readInputs.length > limits.maxReads) {
      return refuse("ECP_REQUEST_INVALID", `reads must be an array of at most ${limits.maxReads} retrieve inputs.`)
    }
    if (readInputs.some((read) => !read || typeof read !== "object" || "output" in read)) {
      return refuse("ECP_REQUEST_INVALID", "Each read must be a retrieve input without `output`; code mode never writes files.")
    }
    const hostCalls: CodeHostCall[] = []
    const results: unknown[] = []
    for (const read of readInputs) {
      const envelope = await retrieve(read)
      hostCalls.push({
        verb: "retrieve",
        input: read,
        ok: envelope.ok,
        ...(envelope.ok ? {} : { errorCode: envelope.error.code }),
        size: JSON.stringify(envelope).length,
      })
      results.push(envelope)
    }
    modulePromise ??= getQuickJS()
    const module = await modulePromise
    const outcome = runScript(module, input.script, results, limits)
    if (!outcome.ok) return outcome
    return { ok: true, data: { value: outcome.data, hostCalls, durationMs: Date.now() - started } }
  }
}
