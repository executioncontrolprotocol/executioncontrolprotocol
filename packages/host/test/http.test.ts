import { writeFileSync } from "node:fs"
import { mkdtemp } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { holdDelayForTests, resetDelayForTests } from "../../../plugins/plugin-test/src/capabilities/delay-hooks.js"
import {
  checkHealth,
  createLocalHost,
  generateHostToken,
  HostClient,
  type LocalHost,
} from "../src/index.js"
import { rawRequest } from "./http-raw.js"

const pluginTestRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../plugins/plugin-test",
)

describe("HttpApiEndpoint", () => {
  let host: LocalHost | undefined
  let token: string
  let baseUrl: string

  afterEach(async () => {
    resetDelayForTests()
    if (host) await host.stop()
    host = undefined
  })

  async function start(): Promise<void> {
    const home = await mkdtemp(path.join(os.tmpdir(), "ecp-http-"))
    token = generateHostToken()
    host = await createLocalHost({
      home,
      mode: "server",
      port: 0,
      token,
      extraPlugins: [pluginTestRoot],
    })
    baseUrl = host.url!
  }

  it("runs code mode through execute as its own code run", async () => {
    await start()
    const client = new HostClient(baseUrl, token)
    const out = await client.execute({
      code: { script: "return reads[0].data.items.length > 0", reads: [{ type: "capability", limit: 5 }] },
    })
    expect(out).toMatchObject({
      ok: true,
      data: { kind: "code", status: "completed", result: { value: true }, code: { access: "read" } },
    })
    const runId = out.ok && "runId" in out.data ? out.data.runId : ""
    expect(await client.retrieve({ type: "run", id: runId })).toMatchObject({
      ok: true,
      data: { item: { kind: "code", code: { script: "return reads[0].data.items.length > 0", access: "read" } } },
    })
    const codeRuns = await client.retrieve({ type: "run", filter: { kind: "code" } })
    expect(codeRuns.ok && "items" in codeRuns.data ? codeRuns.data.items.map((item) => (item as { id: string }).id) : []).toContain(runId)
    expect(await client.retrieve({ type: "run", filter: { kind: "execution" } })).toMatchObject({ ok: true, data: { items: [] } })

    const failed = await client.execute({ code: { script: 'throw new Error("nope")' } })
    expect(failed).toMatchObject({ ok: true, data: { kind: "code", status: "failed", error: { code: "ECP_CODE_FAILED" } } })
    expect(await client.execute({ code: { script: "" } })).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
    expect(
      await client.execute({ code: { script: "return 1" }, execution: { id: "x" } } as never),
    ).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
    expect(await client.execute({ resume: runId })).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })

    const again = await client.execute({ code: { script: "return 7" }, clientRequestId: "same-code-call" })
    const repeat = await client.execute({ code: { script: "return 7" }, clientRequestId: "same-code-call" })
    expect(again.ok && repeat.ok && "runId" in again.data && "runId" in repeat.data && again.data.runId === repeat.data.runId).toBe(true)

    const started = await client.execute({ code: { script: "await new Promise(() => {})" }, wait: false })
    expect(started).toMatchObject({ ok: true, data: { kind: "code", status: "running" } })
    const startedId = started.ok && "runId" in started.data ? started.data.runId : ""
    expect(await client.execute({ cancel: startedId })).toMatchObject({ ok: true, data: { status: "cancelled" } })
    expect(await client.retrieve({ type: "run", id: startedId })).toMatchObject({ ok: true, data: { item: { status: "cancelled" } } })

    const unauthorized = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/execute",
      headers: { Host: new URL(baseUrl).host, "Content-Type": "application/json" },
      body: JSON.stringify({ code: { script: "return 1" } }),
    })
    expect(unauthorized.status).toBe(401)
    const gone = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/code",
      headers: { Authorization: `Bearer ${token}`, Host: new URL(baseUrl).host, "Content-Type": "application/json" },
      body: JSON.stringify({ script: "return 1" }),
    })
    expect(gone.status).toBe(404)
  })

  it("gates code-mode commit and execute behind the host access setting and links child runs", async () => {
    await start()
    const refused = await new HostClient(baseUrl, token).execute({
      code: { script: "const c = await ecp.commit({ type: 'execution', action: 'create', object: {} }); return c.ok || c.error.code" },
    })
    expect(refused).toMatchObject({ ok: true, data: { code: { access: "read" }, result: { value: "ECP_CODE_ACCESS_DISABLED" } } })
    await host?.stop()
    host = await createLocalHost({
      home: await mkdtemp(path.join(os.tmpdir(), "ecp-http-code-")),
      mode: "server",
      port: 0,
      token,
      extraPlugins: [pluginTestRoot],
      codeAccess: "execute",
      codeLimits: { maxExecutes: 3 },
    })
    const client = new HostClient(host.url!, token)
    const script = `
      const made = await ecp.commit({ type: 'execution', action: 'create', object: {
        schema: '@executioncontrolprotocol.execution', version: '2.0',
        steps: [{ id: 'echo', uses: '@executioncontrolprotocol/test.echo', input: { value: 'x' }, as: 'out' }] } })
      if (!made.ok) return made.error.code
      const run = await ecp.execute({ execution: { id: made.data.id } })
      const nested = await ecp.execute({ code: { script: 'return 1' } }).catch((error) => error.message)
      return [run.ok ? run.data.status : run.error.code, nested]`
    const done = await client.execute({ code: { script } })
    expect(done).toMatchObject({ ok: true, data: { code: { access: "execute" }, status: "completed" } })
    if (!done.ok || !("runId" in done.data)) throw new Error("expected a code run")
    const [childStatus, nested] = (done.data.result as { value: [string, string] }).value
    expect(childStatus).toBe("completed")
    expect(nested).toMatch(/stored execution only/)
    expect(done.data.code?.hostCalls.map((call) => call.verb)).toEqual(["commit", "execute"])
    const children = await client.retrieve({ type: "run", filter: { parentRunId: done.data.runId } })
    expect(children).toMatchObject({ ok: true, data: { items: [{ kind: "execution", parentRunId: done.data.runId }] } })

    const delayed = await client.commit({
      type: "execution",
      action: "create",
      object: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [{ id: "wait", uses: "@executioncontrolprotocol/test.delay", input: { ms: 300 }, as: "out" }],
      },
    })
    const delayId = (delayed as { data: { id: string } }).data.id
    const slow = `return (await ecp.execute({ execution: { id: "${delayId}" } })).ok`
    const burst = await Promise.all(Array.from({ length: 6 }, () => client.execute({ code: { script: slow } })))
    const codes = burst.map((out) => (out.ok ? "ok" : out.error.code))
    expect(codes.filter((code) => code === "ECP_CODE_BUSY").length).toBeGreaterThan(0)
    expect(codes.filter((code) => code === "ok").length).toBeGreaterThan(0)
    expect(await client.execute({ code: { script: "return 2" } })).toMatchObject({ ok: true, data: { result: { value: 2 } } })
  })

  it("serves retrieve commit execute and rejects unauthorized callers", async () => {
    await start()
    const client = new HostClient(baseUrl, token)
    const caps = await client.retrieve({ type: "capability", limit: 20 })
    expect(caps.ok).toBe(true)
    for (const type of ["config", "run", "execution"] as const) {
      const escaped = await client.retrieve({ type, id: "../../outside" })
      expect(escaped, type).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
    }
    const viaCode = await client.execute({ code: { script: "return reads[0].ok", reads: [{ type: "config", id: "../../outside" }] } })
    expect(viaCode).toMatchObject({ ok: true, data: { result: { value: false } } })
    expect((await client.retrieve({ type: "capability", limit: 1 })).ok).toBe(true)

    const missing = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Host: new URL(baseUrl).host,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "capability" }),
    })
    expect(missing.status).toBe(401)

    const wrong = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Authorization: "Bearer wrong-token-wrong-token-wrong-token-xx",
        Host: new URL(baseUrl).host,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "capability" }),
    })
    expect(wrong.status).toBe(401)

    const badHost = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Authorization: `Bearer ${token}`,
        Host: "evil.example:1",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "capability" }),
    })
    expect(badHost.status).toBe(401)

    const badOrigin = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Authorization: `Bearer ${token}`,
        Host: new URL(baseUrl).host,
        Origin: "http://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "capability" }),
    })
    expect(badOrigin.status).toBe(401)

    const unknown = await rawRequest({
      baseUrl,
      method: "GET",
      path: "/v1/nope",
      headers: {
        Authorization: `Bearer ${token}`,
        Host: new URL(baseUrl).host,
      },
    })
    expect(unknown.status).toBe(404)

    const redirect = await rawRequest({ baseUrl, path: "/" })
    expect(redirect.status).toBe(302)
    expect(redirect.headers.location).toBe("/app/")

    const app = await rawRequest({ baseUrl, path: "/app/" })
    // Phase 7: prebuilt bundle is served when packages/app/dist/web exists.
    expect([200, 404]).toContain(app.status)
    if (app.status === 200) {
      expect(String(app.headers["content-type"] ?? "")).toContain("text/html")
    }
  })

  it("rejects oversized bodies with 413", async () => {
    await start()
    const huge = "x".repeat(10 * 1024 * 1024 + 10)
    const response = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Authorization: `Bearer ${token}`,
        Host: new URL(baseUrl).host,
        "Content-Type": "application/json",
        "Content-Length": String(huge.length),
      },
      body: huge,
    })
    expect(response.status).toBe(413)
    expect(response.body).toContain("ECP_REQUEST_INVALID")
  })

  it("drains active delay runs, rejects new execute, and allows retrieve", async () => {
    await start()
    const client = new HostClient(baseUrl, token)
    const running = await client.execute({
      execution: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [
          {
            id: "wait",
            uses: "@executioncontrolprotocol/test.delay",
            // Long enough to stay active for the whole test; the drain timeout below ends it.
            input: { ms: 10_000 },
            as: "done",
          },
        ],
      },
      wait: false,
    })
    expect(running.ok).toBe(true)

    const drainPromise = client.drain(1_500)
    // Wait until the host reports draining (no fixed sleep: ordering must not depend on load).
    const deadline = Date.now() + 5_000
    while ((await checkHealth(baseUrl))?.status !== "draining") {
      if (Date.now() > deadline) throw new Error("host never reported draining")
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    const blocked = await client.execute({
      execution: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [
          {
            id: "echo",
            uses: "@executioncontrolprotocol/test.echo",
            input: { value: "x" },
            as: "out",
          },
        ],
      },
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.error.code).toBe("ECP_HOST_RESTARTING")
      expect(blocked.error.retryAfterMs).toBe(1000)
    }
    const caps = await client.retrieve({ type: "capability", limit: 5 })
    expect(caps.ok).toBe(true)
    const drained = await drainPromise
    expect(drained.ok).toBe(true)
    await host!.stop()
    host = undefined
  }, 20_000)

  it("shuts down via admin route without exiting the test process", async () => {
    await start()
    const client = new HostClient(baseUrl, token)
    await expect(
      client.commit({
        type: "execution",
        action: "create",
        object: {
          schema: "@executioncontrolprotocol.execution",
          version: "2.0",
          steps: [
            {
              id: "echo",
              uses: "@executioncontrolprotocol/test.echo",
              input: { value: "x" },
              as: "out",
            },
          ],
        },
      }),
    ).resolves.toMatchObject({ ok: true })
    const validated = await client.execute({
      mode: "validate",
      execution: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [
          {
            id: "echo",
            uses: "@executioncontrolprotocol/test.echo",
            input: { value: "x" },
            as: "out",
          },
        ],
      },
    })
    expect(validated.ok).toBe(true)
    await client.drain(0)
    const stillValidate = await client.execute({
      mode: "validate",
      execution: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [
          {
            id: "echo",
            uses: "@executioncontrolprotocol/test.echo",
            input: { value: "x" },
            as: "out",
          },
        ],
      },
    })
    expect(stillValidate.ok).toBe(true)

    const emptyBody = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Authorization: `Bearer ${token}`,
        Host: new URL(baseUrl).host,
        "Content-Type": "application/json",
        "Content-Length": "0",
      },
    })
    expect(emptyBody.status).toBe(200)

    const badJson = await rawRequest({
      baseUrl,
      method: "POST",
      path: "/v1/retrieve",
      headers: {
        Authorization: `Bearer ${token}`,
        Host: new URL(baseUrl).host,
        "Content-Type": "application/json",
      },
      body: "{not-json",
    })
    expect(badJson.status).toBe(400)

    const shutdown = host!.whenShutdown()
    const result = await client.shutdown()
    expect(result.ok).toBe(true)
    await shutdown
    host = undefined
  }, 30_000) // commit + two validates each rebuild the combined schema today (F7); S3 caches it

  it("force-drains a run to interrupted and resumes after host restart", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "ecp-http-resume-"))
    token = generateHostToken()
    host = await createLocalHost({
      home,
      mode: "server",
      port: 0,
      token,
      extraPlugins: [pluginTestRoot],
    })
    baseUrl = host.url!
    const client = new HostClient(baseUrl, token)
    holdDelayForTests()
    const mid = await client.execute({
      execution: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [
          {
            id: "wait",
            uses: "@executioncontrolprotocol/test.delay",
            input: { ms: 5_000, hold: true },
            as: "done",
          },
        ],
      },
      wait: false,
    })
    expect(mid.ok).toBe(true)
    if (!mid.ok) return
    const forceId = mid.data.runId
    await expect
      .poll(
        async () => {
          const run = await client.retrieve({ type: "run", id: forceId })
          if (!run.ok || !("item" in run.data)) return undefined
          return (run.data.item as { status?: string }).status === "running" ? true : undefined
        },
        { timeout: 5_000 },
      )
      .toBe(true)
    const forced = await client.drain(0)
    expect(forced.ok).toBe(true)
    if (forced.ok) expect(forced.data.interrupted).toContain(forceId)
    await host.stop()

    host = await createLocalHost({
      home,
      mode: "server",
      port: 0,
      token,
      extraPlugins: [pluginTestRoot],
    })
    baseUrl = host.url!
    const client2 = new HostClient(baseUrl, token)
    const status = await client2.retrieve({ type: "run", id: forceId })
    expect(status.ok).toBe(true)
    if (status.ok && "item" in status.data) {
      expect((status.data.item as { status: string }).status).toBe("interrupted")
    }
    const resumed = await client2.execute({ resume: forceId })
    expect(resumed.ok).toBe(true)
  }, 20_000)

  it("returns run artifacts and rejects traversal", async () => {
    await start()
    const client = new HostClient(baseUrl, token)
    // Written to a temp dir: the manifest holds an absolute path, which must not land in the repository.
    const dir = await mkdtemp(path.join(os.tmpdir(), "ecp-artifacts-"))
    const binPath = path.join(dir, "payload.bin")
    writeFileSync(binPath, Buffer.from([7, 8, 9]))
    const manifest = {
      schema: "@executioncontrolprotocol.execution",
      version: "2.0",
      steps: [
        {
          id: "round",
          uses: "@executioncontrolprotocol/test.file-roundtrip",
          input: { file: { kind: "file", path: binPath, mediaType: "application/octet-stream", name: "payload.bin" } },
          as: "out",
        },
      ],
    }
    const execPath = path.join(dir, "file-roundtrip.ecp.json")
    writeFileSync(execPath, JSON.stringify(manifest, null, 2))
    const run = await client.execute({ execution: { path: execPath }, wait: true })
    expect(run.ok).toBe(true)
    if (!run.ok || !("runId" in run.data)) return
    const runId = run.data.runId as string
    const detail = await client.retrieve({ type: "run", id: runId, include: ["steps"] })
    expect(detail.ok).toBe(true)
    const steps = detail.ok && "item" in detail.data ? (detail.data.item as { steps?: Array<{ captured?: Array<{ artifact?: { name?: string } }> }> }).steps : undefined
    const name = steps?.[0]?.captured?.[0]?.artifact?.name
    expect(name).toBeTruthy()
  const ok = await rawRequest({
      baseUrl,
      method: "GET",
      path: `/v1/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(name!)}`,
      headers: { Authorization: `Bearer ${token}`, Host: new URL(baseUrl).host },
    })
    expect(ok.status).toBe(200)
    expect(Buffer.from(ok.body, "latin1")).toEqual(Buffer.from([7, 8, 9]))
    const missing = await rawRequest({
      baseUrl,
      method: "GET",
      path: `/v1/runs/${encodeURIComponent(runId)}/artifacts/nope.bin`,
      headers: { Authorization: `Bearer ${token}`, Host: new URL(baseUrl).host },
    })
    expect(missing.status).toBe(404)
    const traversal = await rawRequest({
      baseUrl,
      method: "GET",
      path: `/v1/runs/${encodeURIComponent(runId)}/artifacts/..`,
      headers: { Authorization: `Bearer ${token}`, Host: new URL(baseUrl).host },
    })
    expect(traversal.status).toBe(404)
    const unauth = await rawRequest({
      baseUrl,
      method: "GET",
      path: `/v1/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(name!)}`,
      headers: { Host: new URL(baseUrl).host },
    })
    expect(unauth.status).toBe(401)
  })
})
