import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import type {
  CodeRunnerService,
  CodeRunOutcome,
  CodeRunRequest,
  ExecutionManifest,
  PluginManifest,
  PluginSchemaDocument,
  RunRecord,
} from "@executioncontrolprotocol/protocol"
import { CodeRunner, ExpressionEngine, PluginAdapter, SecretsProvider, StorageProvider } from "@executioncontrolprotocol/protocol"
import { QuickJsExpressionEngine } from "../../quickjs/src/index.js"
import { createEnvironment, type Host, type ServiceClass } from "../src/index.js"
import { FixturePluginAdapter, MemorySecrets, MemoryStorage } from "../src/testing/index.js"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const pluginManifest = JSON.parse(
  readFileSync(path.join(root, "fixtures/plugins/fixture-plugin/ecp.manifest.json"), "utf8"),
) as PluginManifest
const pluginSchema = JSON.parse(
  readFileSync(path.join(root, "fixtures/plugins/fixture-plugin/ecp.schema.json"), "utf8"),
) as PluginSchemaDocument

const echo: ExecutionManifest = {
  schema: "@executioncontrolprotocol.execution",
  version: "2.0",
  execution: { id: "echo", label: "Echo run" },
  steps: [{ id: "echo", uses: "@executioncontrolprotocol/test.echo", input: { value: "hi" }, as: "echo" }],
}

function bind<T>(id: string, instance: T): ServiceClass<T> {
  return class {
    static readonly id = id
    constructor() {
      return instance as object & T
    }
  } as ServiceClass<T>
}

/** Scripts name what the fake runner does, so the engine's side of the contract is tested alone. */
class FakeRunner implements CodeRunnerService {
  open = true
  calls: CodeRunRequest[] = []
  available(): boolean {
    return this.open
  }
  async run(request: CodeRunRequest): Promise<CodeRunOutcome> {
    this.calls.push(request)
    const done = (value: unknown, access: "read" | "write" | "execute" = "read"): CodeRunOutcome => ({
      status: "completed",
      value,
      code: { access, hostCalls: [{ verb: "retrieve", input: {}, ok: true, size: 2 }] },
    })
    switch (request.code.script) {
      case "fail":
        return {
          status: "failed",
          error: { code: "ECP_CODE_FAILED", severity: "error", message: "boom", path: "/code/script" },
          code: { access: "read", hostCalls: [], warnings: ["w"] },
        }
      case "child": {
        const run = await request.operations.execute({ execution: { id: (request.code.reads?.[0] as { id: string }).id } })
        const nested = await request.operations.execute({ code: { script: "ok" } })
        const read = await request.operations.retrieve({ type: "run", filter: { parentRunId: request.runId } })
        const wrote = await request.operations.commit({ type: "execution", action: "delete", id: "missing", ifVersion: 1 })
        return done({ run: run.ok, nested: nested.ok ? "ran" : nested.error.code, read: read.ok, wrote: wrote.ok }, "execute")
      }
      case "hang":
        await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve(), { once: true }))
        return { status: "cancelled", code: { access: "read", hostCalls: [] } }
      default:
        return done(42)
    }
  }
}

const hosts: Host[] = []
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

async function startHost(withRunner = true) {
  const storage = new MemoryStorage()
  const runner = new FakeRunner()
  const expression = new QuickJsExpressionEngine()
  await expression.start()
  let env = createEnvironment()
    .use(bind(MemoryStorage.id, storage), StorageProvider)
    .use(bind(MemorySecrets.id, new MemorySecrets()), SecretsProvider)
    .use(bind(FixturePluginAdapter.id, new FixturePluginAdapter(pluginManifest, {}, pluginSchema)), PluginAdapter)
    .use(bind(QuickJsExpressionEngine.id, expression), ExpressionEngine)
  if (withRunner) env = env.use(bind("fake-runner", runner), CodeRunner)
  const written = new Map<string, string>()
  const host = await env.start({ home: "/tmp/ecp", writeTextFile: async (file, text) => void written.set(file, text) })
  hosts.push(host)
  return { host, storage, runner, written }
}

describe("code runs through execute", () => {
  it("refuses code on a host with no runner and invalid code requests", async () => {
    const bare = await startHost(false)
    expect(await bare.host.operations.execute({ code: { script: "ok" } })).toMatchObject({
      ok: false,
      error: { code: "ECP_REQUEST_INVALID", message: expect.stringMatching(/does not run code/) },
    })
    const { host } = await startHost()
    const bad: Array<Parameters<typeof host.operations.execute>[0]> = [
      { code: { script: "ok" }, execution: { id: "x" } },
      { code: { script: "ok" }, mode: "validate" },
      { code: { script: "ok" }, input: {} },
      { code: { script: " " } },
      { code: null as never },
      { code: { script: "ok", reads: {} as never } },
    ]
    for (const input of bad) {
      expect(await host.operations.execute(input), JSON.stringify(input)).toMatchObject({
        ok: false,
        error: { code: "ECP_REQUEST_INVALID" },
      })
    }
  })

  it("records a code run with its script, value and host calls", async () => {
    const { host, storage, written } = await startHost()
    const out = await host.operations.execute({
      code: { script: "ok", reads: [{ type: "capability" }] },
      output: { path: "/tmp/out.json" },
    })
    expect(out).toMatchObject({
      ok: true,
      data: { kind: "code", status: "completed", result: { value: 42 }, steps: [], code: { access: "read" } },
    })
    const runId = out.ok && "runId" in out.data ? out.data.runId : ""
    expect(JSON.parse(written.get("/tmp/out.json") ?? "{}")).toMatchObject({ runId, result: { value: 42 } })
    const record = (await storage.runs.get(runId)) as RunRecord
    expect(record).toMatchObject({
      kind: "code",
      status: "completed",
      code: { script: "ok", reads: [{ type: "capability" }], access: "read", hostCalls: [{ verb: "retrieve" }] },
    })
    expect(record.execution).toBeUndefined()
    expect(await storage.runs.getManifest(runId)).toBeUndefined()
    expect(await host.operations.retrieve({ type: "run", filter: { kind: "code" } })).toMatchObject({
      ok: true,
      data: { items: [{ id: runId }] },
    })
    expect(await host.operations.retrieve({ type: "run", filter: { kind: "execution" } })).toMatchObject({
      ok: true,
      data: { items: [] },
    })
    expect(await host.operations.execute({ resume: runId })).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
  })

  it("returns failures as failed runs and dedupes by clientRequestId", async () => {
    const { host, runner } = await startHost()
    expect(await host.operations.execute({ code: { script: "fail" } })).toMatchObject({
      ok: true,
      data: { kind: "code", status: "failed", error: { code: "ECP_CODE_FAILED" }, code: { warnings: ["w"] } },
    })
    const first = await host.operations.execute({ code: { script: "ok" }, clientRequestId: "same" })
    const second = await host.operations.execute({ code: { script: "ok" }, clientRequestId: "same" })
    expect(first.ok && second.ok && "runId" in first.data && "runId" in second.data && first.data.runId === second.data.runId).toBe(
      true,
    )
    const viaExecutionPath = await host.operations.execute({ execution: echo, clientRequestId: "same" })
    expect(viaExecutionPath).toMatchObject({ ok: true, data: { kind: "code", result: { value: 42 } } })
    expect(runner.calls).toHaveLength(2)
  })

  it("links executions a code run starts and refuses nested code", async () => {
    const { host, storage } = await startHost()
    const made = await host.operations.commit({ type: "execution", action: "create", object: echo })
    const id = made.ok ? (made.data as { id: string }).id : ""
    const out = await host.operations.execute({ code: { script: "child", reads: [{ type: "execution", id }] } })
    expect(out).toMatchObject({
      ok: true,
      data: { code: { access: "execute" }, result: { value: { run: true, nested: "ECP_REQUEST_INVALID", read: true, wrote: false } } },
    })
    const runId = out.ok && "runId" in out.data ? out.data.runId : ""
    const children = await storage.runs.list({ parentRunId: runId }, 10)
    expect(children).toHaveLength(1)
    expect(children[0]).toMatchObject({ kind: "execution", parentRunId: runId, execution: { id } })
  })

  it("supports no-wait, wait timeouts, cancel and the busy limit", async () => {
    const { host, runner, storage } = await startHost()
    const started = await host.operations.execute({ code: { script: "hang" }, wait: false })
    expect(started).toMatchObject({ ok: true, data: { kind: "code", status: "running" } })
    const runId = started.ok && "runId" in started.data ? started.data.runId : ""
    const timedOut = await host.operations.execute({ code: { script: "hang" }, waitTimeoutMs: 10 })
    expect(timedOut).toMatchObject({ ok: true, data: { status: "running" } })
    expect(await host.operations.execute({ cancel: runId })).toMatchObject({ ok: true, data: { status: "cancelled" } })
    expect(await storage.runs.get(runId)).toMatchObject({ status: "cancelled" })
    if (timedOut.ok && "runId" in timedOut.data) await host.operations.execute({ cancel: timedOut.data.runId })
    expect(runner.calls.every((call) => call.code.script !== "hang" || call.signal.aborted)).toBe(true)
    runner.open = false
    expect(await host.operations.execute({ code: { script: "ok" } })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_BUSY" },
    })
  })
})
