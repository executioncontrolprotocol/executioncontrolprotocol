import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { createCliHome, fixturesRoot, parseJsonStdout, runEcp, waitForHost } from "./support.js"

describe("cli commit from a working copy", () => {
  it("commits a working copy by relative path into storage without touching the file", async () => {
    const { home, env } = await createCliHome()
    const start = await runEcp(["host", "start", "--json"], { env, timeoutMs: 30_000 })
    expect(start.code).toBe(0)
    await waitForHost(home)
    const work = path.join(home, "work")
    mkdirSync(work, { recursive: true })
    const execFile = path.join(work, "demo.ecp.json")
    writeFileSync(execFile, readFileSync(path.join(fixturesRoot, "manifests/runs/echo.ecp.json"), "utf8"))
    const before = readFileSync(execFile, "utf8")

    const created = await runEcp(
      ["commit", "--type", "execution", "--action", "create", "--path", "./demo.ecp.json", "--draft", "--json"],
      { env, cwd: work },
    )
    expect(created.code, created.stdout + created.stderr).toBe(0)
    const body = parseJsonStdout<{ ok: boolean; data: { id: string; version: number } }>(created.stdout)
    expect(body.data.id).toMatch(/^demo-[0-9a-f]{8}$/)
    expect(body.data.version).toBe(1)
    expect(readFileSync(execFile, "utf8")).toBe(before)

    const next = { ...JSON.parse(before), execution: { label: "Updated" } }
    writeFileSync(execFile, `${JSON.stringify(next, null, 2)}\n`)
    const updated = await runEcp(
      [
        "commit",
        "--type",
        "execution",
        "--action",
        "update",
        "--id",
        body.data.id,
        "--if-version",
        "1",
        "--path",
        "./demo.ecp.json",
        "--json",
      ],
      { env, cwd: work },
    )
    expect(updated.code, updated.stdout).toBe(0)
    expect(parseJsonStdout<{ data: { version: number } }>(updated.stdout).data.version).toBe(2)

    const stored = await runEcp(["retrieve", "--type", "execution", "--id", body.data.id, "--json"], { env })
    const storedBody = parseJsonStdout<{ data: { item: { manifest: { execution: { id: string; label: string } } } } }>(
      stored.stdout,
    )
    expect(storedBody.data.item.manifest.execution).toEqual({ id: body.data.id, label: "Updated" })

    const stale = await runEcp(
      [
        "commit",
        "--type",
        "execution",
        "--action",
        "update",
        "--id",
        body.data.id,
        "--if-version",
        "1",
        "--path",
        "./demo.ecp.json",
        "--json",
      ],
      { env, cwd: work },
    )
    expect(stale.code).toBe(2)
    expect(parseJsonStdout<{ error: { code: string } }>(stale.stdout).error.code).toBe("ECP_VERSION_CONFLICT")

    const stringVersion = await runEcp(
      [
        "commit",
        "--type",
        "execution",
        "--action",
        "update",
        "--id",
        body.data.id,
        "--if-version",
        "abc",
        "--path",
        "./demo.ecp.json",
      ],
      { env, cwd: work },
    )
    expect(stringVersion.code).toBe(2)
  }, 120_000)
})
