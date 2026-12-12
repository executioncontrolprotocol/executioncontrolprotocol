import { mkdirSync, writeFileSync } from "node:fs"
import { mkdtemp } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"
import { createLocalHost, generateHostToken, type LocalHost } from "../src/index.js"
import { onPathWatchReadyForTests, watchExecutionFiles } from "../src/http/path-watch.js"

const pluginTestRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../plugins/plugin-test",
)

const smallest = {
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
}

describe("path watch", () => {
  let host: LocalHost | undefined

  afterEach(async () => {
    if (host) await host.stop()
    host = undefined
  })

  it("emits when the execution file changes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ecp-path-watch-"))
    const execPath = path.join(dir, "demo.ecp.json")
    writeFileSync(execPath, `${JSON.stringify(smallest, null, 2)}\n`)

    const events: string[] = []
    let watchReady = false
    onPathWatchReadyForTests(() => {
      watchReady = true
    })
    const stop = watchExecutionFiles(execPath, path.dirname(execPath), (event) => {
      events.push(event.path)
    })

    await expect.poll(() => watchReady, { timeout: 3_000 }).toBe(true)
    writeFileSync(
      execPath,
      `${JSON.stringify({ ...smallest, execution: { label: "changed" } }, null, 2)}\n`,
    )

    await expect
      .poll(() => events.length > 0, { timeout: 3_000 })
      .toBe(true)
    expect(events[0]).toBe(path.resolve(execPath))
    stop()
  })

  it("emits when a referenced $script.path file changes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ecp-script-watch-"))
    const scriptPath = path.join(dir, "banner.js")
    writeFileSync(scriptPath, "export const x = 1\n")
    const execPath = path.join(dir, "script.ecp.json")
    writeFileSync(
      execPath,
      `${JSON.stringify(
        {
          schema: "@executioncontrolprotocol.execution",
          version: "2.0",
          steps: [
            {
              id: "echo",
              uses: "@executioncontrolprotocol/test.echo",
              input: { value: { $script: { lang: "js", path: "banner.js" } } },
              as: "out",
            },
          ],
        },
        null,
        2,
      )}\n`,
    )

    const events: string[] = []
    let scriptWatchReady = false
    onPathWatchReadyForTests(() => {
      scriptWatchReady = true
    })
    const stop = watchExecutionFiles(execPath, path.dirname(execPath), (event) => {
      events.push(event.path)
    })

    await expect.poll(() => scriptWatchReady, { timeout: 3_000 }).toBe(true)
    writeFileSync(scriptPath, "export const x = 2\n")

    await expect
      .poll(() => events.some((p) => p === path.resolve(scriptPath)), { timeout: 3_000 })
      .toBe(true)
    stop()
  })

  it("emits when a transform step or if condition script file changes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ecp-step-script-watch-"))
    mkdirSync(path.join(dir, "scripts"), { recursive: true })
    const transformPath = path.join(dir, "scripts", "map.js")
    const conditionPath = path.join(dir, "scripts", "cond.js")
    writeFileSync(transformPath, "return input\n")
    writeFileSync(conditionPath, "return true\n")
    const execPath = path.join(dir, "steps.ecp.json")
    writeFileSync(
      execPath,
      `${JSON.stringify(
        {
          schema: "@executioncontrolprotocol.execution",
          version: "2.0",
          steps: [
            {
              id: "map",
              uses: "@executioncontrolprotocol/core.transform",
              script: { lang: "js", path: "scripts/map.js" },
              input: { value: 1 },
              as: "map",
            },
            {
              id: "check",
              type: "if",
              script: { lang: "js", path: "scripts/cond.js" },
              then: [{ id: "echo", uses: "@executioncontrolprotocol/test.echo", input: { value: "x" }, as: "out" }],
            },
          ],
        },
        null,
        2,
      )}\n`,
    )

    const events: string[] = []
    let ready = false
    onPathWatchReadyForTests(() => {
      ready = true
    })
    const stop = watchExecutionFiles(execPath, path.dirname(execPath), (event) => {
      events.push(event.path)
    })
    await expect.poll(() => ready, { timeout: 3_000 }).toBe(true)

    writeFileSync(transformPath, "return input + 1\n")
    await expect
      .poll(() => events.some((p) => p === path.resolve(transformPath)), { timeout: 3_000 })
      .toBe(true)
    writeFileSync(conditionPath, "return false\n")
    await expect
      .poll(() => events.some((p) => p === path.resolve(conditionPath)), { timeout: 3_000 })
      .toBe(true)
    stop()
  })

  it("rejects non-execution paths on /v1/watch", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "ecp-watch-bad-"))
    mkdirSync(home, { recursive: true })
    const token = generateHostToken()
    host = await createLocalHost({
      home,
      mode: "server",
      port: 0,
      token,
      extraPlugins: [pluginTestRoot],
    })
    const port = Number(new URL(host.url!).port)
    const { request } = await import("node:http")
    const body = await new Promise<string>((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          path: `/v1/watch?path=${encodeURIComponent(path.join(home, "notes.txt"))}`,
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Host: `127.0.0.1:${port}`,
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on("data", (c) => chunks.push(c))
          res.on("end", () => {
            expect(res.statusCode).toBe(400)
            resolve(Buffer.concat(chunks).toString("utf8"))
          })
        },
      )
      req.on("error", reject)
      req.end()
    })
    expect(body).toContain("ECP_REQUEST_INVALID")
  })

  it("streams file events over /v1/watch?path=", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "ecp-watch-sse-"))
    const execPath = path.join(home, "live.ecp.json")
    writeFileSync(execPath, `${JSON.stringify(smallest, null, 2)}\n`)
    const token = generateHostToken()
    host = await createLocalHost({
      home,
      mode: "server",
      port: 0,
      token,
      extraPlugins: [pluginTestRoot],
    })
    const port = Number(new URL(host.url!).port)
    const { request } = await import("node:http")
    const chunks: string[] = []
    let sseReady = false
    const mutate = (): void => {
      if (sseReady) return
      const body = chunks.join("")
      if (!body.includes(": connected") && !body.includes("event: file")) return
      sseReady = true
      writeFileSync(
        execPath,
        `${JSON.stringify({ ...smallest, execution: { label: "sse" } }, null, 2)}\n`,
      )
    }
    await new Promise<void>((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          path: `/v1/watch?path=${encodeURIComponent(execPath)}`,
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Host: `127.0.0.1:${port}`,
            Accept: "text/event-stream",
          },
        },
        (res) => {
          expect(res.statusCode).toBe(200)
          res.setEncoding("utf8")
          res.on("data", (chunk: string) => {
            chunks.push(chunk)
            mutate()
            if (chunks.join("").includes("event: file")) {
              req.destroy()
              resolve()
            }
          })
        },
      )
      req.on("error", (error) => {
        if ((error as NodeJS.ErrnoException).code === "ECONNRESET") resolve()
        else reject(error)
      })
      req.end()
      setTimeout(() => {
        req.destroy()
        resolve()
      }, 5_000)
    })
    expect(chunks.join("")).toContain("event: file")
  }, 15_000)

  it("rejects watching a non-ecp execution path", () => {
    expect(() => watchExecutionFiles("/tmp/not-json.txt", path.dirname("/tmp/not-json.txt"), () => undefined)).toThrow(/ecp\.json/)
  })

  it("notifies test hooks when the watcher attaches", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ecp-path-watch-ready-"))
    const execPath = path.join(dir, "ready.ecp.json")
    writeFileSync(execPath, `${JSON.stringify(smallest, null, 2)}\n`)
    await new Promise<void>((resolve) => {
      onPathWatchReadyForTests(() => resolve())
      const stop = watchExecutionFiles(execPath, path.dirname(execPath), () => undefined)
      setTimeout(() => {
        stop()
        resolve()
      }, 500)
    })
  })

  it("tolerates invalid execution json when resolving script paths", () => {
    const dir = path.join(os.tmpdir(), `ecp-path-watch-bad-${Date.now()}`)
    mkdirSync(dir, { recursive: true })
    const execPath = path.join(dir, "bad.ecp.json")
    writeFileSync(execPath, "{ not-json")
    expect(() => {
      const stop = watchExecutionFiles(execPath, path.dirname(execPath), () => undefined)
      stop()
    }).not.toThrow()
  })

  it("stops callbacks after dispose", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ecp-path-watch-stop-"))
    const execPath = path.join(dir, "stop.ecp.json")
    writeFileSync(execPath, `${JSON.stringify(smallest, null, 2)}\n`)
    let calls = 0
    const stop = watchExecutionFiles(execPath, path.dirname(execPath), () => {
      calls += 1
    })
    stop()
    writeFileSync(execPath, `${JSON.stringify({ ...smallest, version: "2.0" }, null, 2)}\n`)
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(calls).toBe(0)
  })
})
