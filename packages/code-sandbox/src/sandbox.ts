import { createHash, randomUUID } from "node:crypto"
import type { CommitInput, ExecuteInput, OperationResponse, RetrieveInput } from "@executioncontrolprotocol/protocol"
import {
  getQuickJS,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten"
import type { CodeData, CodeHost, CodeHostCall, CodeInput, CodeLimits, CodeOperation, CodeTier } from "./types.js"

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
  maxCommits: 20,
  maxExecutes: 10,
}

const TIER_WALL_MS = 300_000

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
(function (host, verbs) {
  const calls = []
  const api = {}
  for (const verb of verbs) {
    api[verb] = (input) => {
      const inner = host(verb, JSON.stringify(input === undefined ? null : input)).then((text) => __codeFreeze(JSON.parse(text)))
      const call = { verb, used: false }
      calls.push(call)
      return {
        then: (onFulfilled, onRejected) => { call.used = true; return inner.then(onFulfilled, onRejected) },
        catch: (onRejected) => { call.used = true; return inner.catch(onRejected) },
        finally: (onFinally) => { call.used = true; return inner.finally(onFinally) },
      }
    }
  }
  globalThis.ecp = Object.freeze(api)
  Object.defineProperty(globalThis, "__codeUnawaited", { value: () => calls.filter((call) => !call.used).map((call) => call.verb) })
})(globalThis.__host, JSON.parse(globalThis.__verbs))
delete globalThis.__host
delete globalThis.__verbs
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

    const hostFn = context.newFunction("__host", (verbHandle, inputHandle) => {
      const verb = context.getString(verbHandle) as Verb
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
      bridge(verb, parsed).then(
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
    context.setProp(context.global, "__host", hostFn)
    hostFn.dispose()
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
      const dropped = context.dump(unawaited.value) as unknown
      if (Array.isArray(dropped) && dropped.length > 0) {
        const reads = dropped.filter((verb) => verb === "retrieve").length
        unawaitedWrites.count = dropped.length - reads
        if (reads > 0) {
          warnings.push(`${reads} ecp.retrieve call(s) were never awaited; their results and errors were dropped. Use await.`)
        }
      }
    } else unawaited.error.dispose()
    for (const message of rejections) warnings.push(`An ecp call was rejected (${message}); if the script caught or dropped that, the failure is only reported here.`)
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

function digestOf(input: CodeInput, tier: CodeTier): string {
  return createHash("sha256")
    .update(JSON.stringify({ script: input.script, reads: input.reads ?? [], tier }))
    .digest("hex")
}

function checkCommit(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "ecp.commit takes a commit input object."
  const commit = input as CommitInput
  if (commit.type !== "execution") {
    return "Code mode commits executions only; configs are not reachable from code mode."
  }
  if ("path" in commit) return "ecp.commit must not set `path`; code mode never reads or writes files."
  if ("output" in commit) return "ecp.commit must not set `output`; code mode never writes files."
  return undefined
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
  return undefined
}

function gateTier(host: CodeHost, input: CodeInput, tier: 1 | 2): OperationResponse<never> | undefined {
  const ceiling = host.maxTier ?? 0
  const approvals = host.approvals
  if (tier > ceiling || !approvals || !host.commit || (tier === 2 && !host.execute)) {
    return refuse("ECP_CODE_TIER_DISABLED", `Code mode tier ${tier} is not enabled on this host (ceiling ${ceiling}).`, {
      suggestions: [
        "The person running the host raises the ceiling with ECP_CODE_MAX_TIER (1 = commit, 2 = commit and execute).",
        "Tier 0 (retrieve only) is always available.",
      ],
    })
  }
  const digest = digestOf(input, tier)
  const reads = (input.reads ?? []) as RetrieveInput[]
  const ask = (reason: string): OperationResponse<never> => {
    const id = approvals.request({ tier, digest, script: input.script, reads })
    return refuse("ECP_CODE_APPROVAL_REQUIRED", `${reason} Approval id: ${id}.`, {
      approvalId: id,
      suggestions: [
        `Ask the person to run \`ecp code approve ${id}\` (or \`ecp code deny ${id}\`), then repeat this exact call with approval: "${id}".`,
        "An approval covers this exact script, reads and tier, works once, and expires.",
      ],
    })
  }
  if (!input.approval) return ask(`Tier ${tier} needs a person's approval of this exact call.`)
  switch (approvals.check(input.approval, digest)) {
    case "approved":
      return undefined
    case "pending":
      return refuse("ECP_CODE_APPROVAL_REQUIRED", `Approval ${input.approval} has not been given yet.`, {
        approvalId: input.approval,
        suggestions: [`Ask the person to run \`ecp code approve ${input.approval}\`, then repeat this call.`],
      })
    case "denied":
      return refuse("ECP_CODE_APPROVAL_DENIED", `Approval ${input.approval} was denied by the person running the host.`)
    case "mismatch":
      return ask("That approval was for a different script, reads or tier.")
    default:
      return ask("That approval is unknown, expired or already used.")
  }
}

/**
 * Build the `code` operation. Tier 0 offers `retrieve` only. Tiers 1 and 2 add `commit` (executions only)
 * and `execute` (stored executions only); they need the host's `maxTier` ceiling and a person's approval of
 * the exact call. There is no secrets path: nothing here imports or reaches a secrets provider.
 * Nothing here is reachable from executions, `core.transform` or expressions.
 * @param host What a run can reach: retrieve, and optionally commit, execute and approvals.
 * @param options Limit overrides, used by tests and host settings.
 * @category Code mode
 */
export function createCodeOperation(host: CodeHost, options: Partial<CodeLimits> = {}): CodeOperation {
  return async (input: CodeInput): Promise<OperationResponse<CodeData>> => {
    const started = Date.now()
    if (!input || typeof input.script !== "string" || input.script.trim().length === 0) {
      return refuse("ECP_REQUEST_INVALID", "script must be a non-empty string.")
    }
    const tier = input.tier ?? 0
    if (tier !== 0 && tier !== 1 && tier !== 2) return refuse("ECP_REQUEST_INVALID", "tier must be 0, 1 or 2.")
    const limits: CodeLimits = {
      ...DEFAULT_CODE_LIMITS,
      wallMs: tier > 0 ? TIER_WALL_MS : DEFAULT_CODE_LIMITS.wallMs,
      ...options,
    }
    const readInputs: unknown[] = input.reads ?? []
    if (!Array.isArray(readInputs) || readInputs.length > limits.maxReads) {
      return refuse("ECP_REQUEST_INVALID", `reads must be an array of at most ${limits.maxReads} retrieve inputs.`)
    }
    for (const read of readInputs) {
      const problem = checkReadInput(read)
      if (problem) return refuse("ECP_REQUEST_INVALID", problem)
    }
    if (tier > 0) {
      const gate = gateTier(host, input, tier as 1 | 2)
      if (gate) return gate
    }
    const runId = randomUUID()
    const hostCalls: CodeHostCall[] = []
    const startedRuns = new Set<string>()
    let executes = 0
    let commits = 0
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
        commits += 1
        if (commits > limits.maxCommits) throw new Error(`ecp.commit was called more than ${limits.maxCommits} times.`)
        const envelope = await (host.commit as NonNullable<CodeHost["commit"]>)(call as CommitInput)
        record(verb, call, envelope)
        return envelope
      }
      const problem = checkExecute(call)
      if (problem) throw new Error(problem)
      executes += 1
      if (executes > limits.maxExecutes) throw new Error(`ecp.execute was called more than ${limits.maxExecutes} times.`)
      const remaining = Math.max(1000, limits.wallMs - (Date.now() - started))
      const run = call as ExecuteInput
      const stamped: ExecuteInput = {
        ...run,
        clientRequestId: `code:${runId}:${executes}`,
        waitTimeoutMs: Math.min(run.waitTimeoutMs ?? remaining, remaining),
      }
      const envelope = await (host.execute as NonNullable<CodeHost["execute"]>)(stamped)
      record(verb, stamped, envelope)
      if (envelope.ok && "runId" in envelope.data) startedRuns.add(envelope.data.runId)
      return envelope
    }
    const cancelStarted = async (): Promise<void> => {
      const execute = host.execute
      if (!execute) return
      for (let n = 1; n <= executes; n += 1) {
        try {
          const found = await host.retrieve({ type: "run", filter: { clientRequestId: `code:${runId}:${n}` } })
          const items = found.ok && "items" in found.data ? (found.data.items as Array<{ id?: string }>) : []
          for (const item of items) if (item.id) startedRuns.add(item.id)
        } catch {
          // best effort
        }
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
        executes > 0 ? ` Runs started carry clientRequestId code:${runId}:<n>; any still running were cancelled.` : ""
      const note = `Host calls before the failure: ${hostCalls.length}${failed ? ` (${failed} failed)` : ""}; ${Date.now() - started} ms elapsed.${lineage}`
      return { ok: false, error: { ...failure.error, suggestions: [...(failure.error.suggestions ?? []), note] } }
    }
    const verbs: Verb[] = ["retrieve"]
    if (tier >= 1) verbs.push("commit")
    if (tier >= 2) verbs.push("execute")
    try {
      const results: unknown[] = []
      for (const read of readInputs as RetrieveInput[]) results.push(await bridge("retrieve", read))
      modulePromise ??= getQuickJS()
      const module = await modulePromise
      const unawaitedWrites = { count: 0 }
      const outcome = await runScript(module, input.script, results, limits, verbs, bridge, unawaitedWrites)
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
