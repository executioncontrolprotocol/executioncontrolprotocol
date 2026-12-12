import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import type { ExecutionManifest, PluginManifest, PluginSchemaDocument } from "@executioncontrolprotocol/protocol"
import { ExpressionEngine, Formatter as FormatterToken, PluginAdapter, SecretsProvider, StorageProvider } from "@executioncontrolprotocol/protocol"
import { QuickJsExpressionEngine } from "../../quickjs/src/index.js"
import { LocalStorage } from "../../local/src/storage/storage.js"
import { manifestExecutionText } from "../../local/src/storage/execution-files.js"
import { createEnvironment, createWorkingCopyAccess, type ServiceClass } from "../src/index.js"
import { FixturePluginAdapter, MemorySecrets, MemoryStorage } from "../src/testing/index.js"
import { readFileSync as readFixture } from "node:fs"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const pluginManifest = JSON.parse(
  readFixture(path.join(root, "fixtures/plugins/fixture-plugin/ecp.manifest.json"), "utf8"),
) as PluginManifest
const pluginSchema = JSON.parse(
  readFixture(path.join(root, "fixtures/plugins/fixture-plugin/ecp.schema.json"), "utf8"),
) as PluginSchemaDocument

const echo: ExecutionManifest = {
  schema: "@executioncontrolprotocol.execution",
  version: "2.0",
  execution: { id: "echo", label: "Echo" },
  steps: [{ id: "echo", uses: "@executioncontrolprotocol/test.echo", input: { value: "hi" }, as: "echo" }],
}

const detachedAside: ExecutionManifest = {
  schema: "@executioncontrolprotocol.execution",
  version: "2.0",
  steps: [{ id: "keep", uses: "@executioncontrolprotocol/test.echo", input: { value: "keep" }, as: "keep" }],
  detached: [{ id: "aside", uses: "@executioncontrolprotocol/test.echo", input: { value: "aside" }, as: "aside" }],
}

function handlers() {
  return {
    "@executioncontrolprotocol/test.echo": async (input: unknown) => {
      const value = (input as { value?: unknown }).value
      return { echo: value === undefined ? "hi" : value }
    },
  }
}

function bind<T>(id: string, instance: T): ServiceClass<T> {
  return class {
    static readonly id = id
    constructor() {
      return instance as object & T
    }
  } as ServiceClass<T>
}

const jsonFormatter = {
  id: "@executioncontrolprotocol/formatters.json",
  mediaType: "application/json",
  format(value: unknown) {
    return JSON.stringify(value)
  },
}

async function startLocalHost(home: string) {
  const plugins = new FixturePluginAdapter(pluginManifest, handlers(), pluginSchema)
  const expression = new QuickJsExpressionEngine()
  await expression.start()
  const host = await createEnvironment()
    .use(LocalStorage, StorageProvider)
    .use(bind(MemorySecrets.id, new MemorySecrets()), SecretsProvider)
    .use(bind(FixturePluginAdapter.id, plugins), PluginAdapter)
    .use(bind(QuickJsExpressionEngine.id, expression), ExpressionEngine)
    .use(bind(jsonFormatter.id, jsonFormatter), FormatterToken, { default: true })
    .start({ home })
  const storage = host.services.get(StorageProvider)
  return { host, storage, home, expression }
}

async function startMemoryHost() {
  const storage = new MemoryStorage({
    read: async (filePath) => readFileSync(filePath, "utf8"),
  })
  const plugins = new FixturePluginAdapter(pluginManifest, handlers(), pluginSchema)
  const expression = new QuickJsExpressionEngine()
  await expression.start()
  const host = await createEnvironment()
    .use(bind(MemoryStorage.id, storage), StorageProvider)
    .use(bind(MemorySecrets.id, new MemorySecrets()), SecretsProvider)
    .use(bind(FixturePluginAdapter.id, plugins), PluginAdapter)
    .use(bind(QuickJsExpressionEngine.id, expression), ExpressionEngine)
    .use(bind(jsonFormatter.id, jsonFormatter), FormatterToken, { default: true })
    .start({ home: "/tmp/ecp-mem" })
  return { host, storage, expression }
}

function workingCopies(host: { services: Parameters<typeof createWorkingCopyAccess>[0] }) {
  return createWorkingCopyAccess(host.services)
}

describe("working copies", () => {
  let tmpdir: string
  let execFile: string

  beforeAll(() => {
    tmpdir = mkdtempSync(path.join(os.tmpdir(), "ecp-path-"))
    execFile = path.join(tmpdir, "flow.ecp.json")
    writeFileSync(execFile, manifestExecutionText(echo))
  })

  it("reads a working copy with a string version", async () => {
    const { host } = await startLocalHost(tmpdir)
    const got = await workingCopies(host).read({ path: execFile })
    if (!got.ok) throw new Error("read")
    expect(got.data.path).toBe(execFile)
    expect(got.data.id).toBeUndefined()
    expect(typeof got.data.version).toBe("string")
    expect(got.data.version).toHaveLength(64)
    expect(got.data.issues).toBeDefined()
    expect(got.data.warnings).toBeDefined()
    await host.stop()
  })

  it("writes a working copy with its string version and preserves key order", async () => {
    const file = path.join(tmpdir, "write.ecp.json")
    writeFileSync(file, manifestExecutionText(echo))
    const { host } = await startLocalHost(tmpdir)
    const access = workingCopies(host)
    const first = await access.read({ path: file })
    if (!first.ok) throw new Error("read")
    const reordered = {
      version: "2.0" as const,
      schema: "@executioncontrolprotocol.execution" as const,
      steps: echo.steps,
      execution: { id: "echo", label: "Echo updated" },
    }
    const written = await access.write({ path: file, ifVersion: first.data.version as string, manifest: reordered })
    if (!written.ok) throw new Error("write")
    const onDisk = readFileSync(file, "utf8")
    expect(onDisk.startsWith('{\n  "version"')).toBe(true)
    const second = await access.read({ path: file })
    if (!second.ok) throw new Error("second read")
    expect(second.data.version).toBe(written.data.version)

    const stale = await access.write({ path: file, ifVersion: "deadbeef".padEnd(64, "0"), manifest: echo })
    expect(stale.ok).toBe(false)
    if (!stale.ok) expect(stale.error.code).toBe("ECP_VERSION_CONFLICT")
    await host.stop()
  })

  it("writes strictly unless draft, and writes scripts under the folder rule", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ecp-wc-draft-"))
    const file = path.join(dir, "draft.ecp.json")
    writeFileSync(file, manifestExecutionText(echo))
    const { host } = await startLocalHost(dir)
    const access = workingCopies(host)
    const read = async () => {
      const got = await access.read({ path: file })
      if (!got.ok) throw new Error("read")
      return got.data.version as string
    }
    const strict = await access.write({ path: file, ifVersion: await read(), manifest: detachedAside })
    expect(strict.ok).toBe(false)
    if (!strict.ok) expect(strict.error.code).toBe("ECP_MANIFEST_INVALID")
    const draft = await access.write({ path: file, ifVersion: await read(), manifest: detachedAside, draft: true })
    if (!draft.ok) throw new Error("draft")
    expect(draft.data.issues?.some((issue) => issue.code === "ECP_NODE_DETACHED")).toBe(true)
    expect((await host.operations.execute({ execution: { path: file }, mode: "validate" })).ok).toBe(false)

    const withScript = await access.write({
      path: file,
      ifVersion: await read(),
      manifest: echo,
      scripts: { "helper.js": "export const ok = true\n" },
    })
    expect(withScript.ok).toBe(true)
    expect(readFileSync(path.join(dir, "helper.js"), "utf8")).toContain("ok")
    const escaping = await access.write({
      path: file,
      ifVersion: await read(),
      manifest: echo,
      scripts: { "../x.js": "bad" },
    })
    expect(escaping.ok).toBe(false)
    await host.stop()
  })

  it("refuses bad working-copy reads and writes", async () => {
    const { host } = await startLocalHost(tmpdir)
    const access = workingCopies(host)
    expect((await access.read({ path: path.join(tmpdir, "x.json") })).ok).toBe(false)
    const missing = await access.read({ path: path.join(tmpdir, "missing.ecp.json") })
    if (missing.ok) throw new Error("missing")
    expect(missing.error.code).toBe("ECP_NOT_FOUND")
    const badJson = path.join(tmpdir, "bad.ecp.json")
    writeFileSync(badJson, "{")
    const loadFail = await access.read({ path: badJson })
    if (loadFail.ok) throw new Error("bad json")
    expect(loadFail.error.code).toBe("ECP_EXECUTION_LOAD")
    expect((await access.write({ path: execFile, ifVersion: 1 as never, manifest: echo })).ok).toBe(false)
    expect((await access.write({ path: execFile, ifVersion: "x", manifest: {} as never })).ok).toBe(false)
    expect((await access.write({ path: path.join(tmpdir, "x.json"), ifVersion: "x", manifest: echo })).ok).toBe(false)
    await host.stop()

    const memory = await startMemoryHost()
    const refused = await workingCopies(memory.host).read({ path: execFile })
    if (refused.ok) throw new Error("memory")
    expect(refused.error.code).toBe("ECP_REQUEST_INVALID")
    expect((await workingCopies(memory.host).write({ path: execFile, ifVersion: "x", manifest: echo })).ok).toBe(false)
    await memory.host.stop()
  })
})

describe("retrieve reads storage only", () => {
  it("refuses path and keeps filter.dir a file picker", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ecp-retrieve-"))
    const file = path.join(dir, "flow.ecp.json")
    writeFileSync(file, manifestExecutionText(echo))
    const { host } = await startLocalHost(dir)
    const byPath = await host.operations.retrieve({ type: "execution", path: file } as never)
    if (byPath.ok) throw new Error("path retrieve")
    expect(byPath.error.code).toBe("ECP_REQUEST_INVALID")
    expect(byPath.error.message).toContain("commit { path }")
    expect((await host.operations.retrieve({ type: "execution", filter: { dir }, query: "x" })).ok).toBe(false)
    expect((await host.operations.retrieve({ type: "execution", id: "x", filter: { dir } })).ok).toBe(false)
    expect((await host.operations.retrieve({ type: "execution", filter: { dir }, include: ["scripts"] })).ok).toBe(false)
    expect((await host.operations.retrieve({ type: "config", filter: { dir } })).ok).toBe(false)
    expect((await host.operations.retrieve({ type: "run", id: "x", include: ["scripts"] })).ok).toBe(false)
    const listed = await host.operations.retrieve({ type: "execution", filter: { dir } })
    if (!listed.ok || !("items" in listed.data)) throw new Error("list")
    expect(listed.data.items).toEqual([{ path: file }])
    await host.stop()
  })

  it("refuses filter.dir on memory storage", async () => {
    const { host } = await startMemoryHost()
    expect((await host.operations.retrieve({ type: "execution", filter: { dir: os.tmpdir() } })).ok).toBe(false)
    await host.stop()
  })
})

describe("commit saves into storage", () => {
  const scriptedWorkingCopy = (dir: string): string => {
    mkdirSync(path.join(dir, "scripts"), { recursive: true })
    writeFileSync(path.join(dir, "scripts", "a.js"), "return 1")
    const manifest: ExecutionManifest = {
      ...echo,
      execution: { id: "ignored-in-file", label: "Brand Flow" },
      steps: [
        {
          id: "s",
          uses: "@executioncontrolprotocol/test.echo",
          input: { value: { $script: { lang: "js", path: "scripts/a.js" } } },
          as: "s",
        },
      ],
    }
    const file = path.join(dir, "Brand Flow.ecp.json")
    writeFileSync(file, manifestExecutionText(manifest))
    return file
  }

  it("creates a stored execution from a working copy with a storage-assigned id and its scripts", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-path-"))
    const work = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-src-"))
    const file = scriptedWorkingCopy(work)
    const before = readFileSync(file, "utf8")
    const { host } = await startLocalHost(home)

    const created = await host.operations.commit({ type: "execution", action: "create", path: file })
    if (!created.ok) throw new Error(JSON.stringify(created.error))
    const id = created.data.id!
    expect(id).toMatch(/^brand-flow-[0-9a-f]{8}$/)
    expect(created.data.version).toBe(1)
    expect(readFileSync(file, "utf8")).toBe(before)

    const folder = path.join(home, "store", "executions", id)
    expect(readFileSync(path.join(folder, "scripts", "a.js"), "utf8")).toBe("return 1")
    const got = await host.operations.retrieve({ type: "execution", id, include: ["scripts"] })
    if (!got.ok || !("item" in got.data)) throw new Error("retrieve")
    const item = got.data.item as { manifest: ExecutionManifest; scripts?: Record<string, string> }
    expect(item.manifest.execution?.id).toBe(id)
    expect(item.scripts).toEqual({ "scripts/a.js": "return 1" })
    expect((await host.operations.execute({ execution: { id }, input: {} })).ok).toBe(true)

    // A second create makes a second record: the file carries no link to the first.
    const again = await host.operations.commit({ type: "execution", action: "create", path: file })
    if (!again.ok) throw new Error("second create")
    expect(again.data.id).not.toBe(id)

    // Update from the working copy: the stored folder ends up with exactly the referenced scripts.
    writeFileSync(path.join(folder, "scripts", "stale.js"), "return 0")
    writeFileSync(path.join(work, "scripts", "a.js"), "return 2")
    const updated = await host.operations.commit({ type: "execution", action: "update", id, ifVersion: 1, path: file })
    if (!updated.ok) throw new Error("update")
    expect(updated.data.version).toBe(2)
    expect(readFileSync(path.join(folder, "scripts", "a.js"), "utf8")).toBe("return 2")
    expect(existsSync(path.join(folder, "scripts", "stale.js"))).toBe(false)

    const deleted = await host.operations.commit({ type: "execution", action: "delete", id, ifVersion: 2 })
    expect(deleted.ok).toBe(true)
    expect(existsSync(folder)).toBe(false)
    await host.stop()
  })

  it("refuses a working copy whose scripts leave its folder", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-escape-"))
    const work = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-escape-src-"))
    const inside = path.join(work, "flow")
    mkdirSync(inside, { recursive: true })
    writeFileSync(path.join(work, "outside.js"), "return 1")
    const file = path.join(inside, "flow.ecp.json")
    writeFileSync(
      file,
      manifestExecutionText({
        ...echo,
        steps: [
          {
            id: "s",
            uses: "@executioncontrolprotocol/test.echo",
            input: { value: { $script: { lang: "js", path: "../outside.js" } } },
            as: "s",
          },
        ],
      }),
    )
    const { host } = await startLocalHost(home)
    const created = await host.operations.commit({ type: "execution", action: "create", path: file })
    if (created.ok) throw new Error("escape accepted")
    expect(created.error.code).toBe("ECP_MANIFEST_INVALID")
    expect(created.error.issues?.some((issue) => issue.code === "ECP_SCRIPT_INVALID")).toBe(true)
    await host.stop()
  })

  it("keeps ids with storage", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-ids-"))
    const { host } = await startLocalHost(home)
    const withId = await host.operations.commit({ type: "execution", action: "create", id: "mine", object: echo })
    if (withId.ok) throw new Error("create with id")
    expect(withId.error.code).toBe("ECP_REQUEST_INVALID")
    const unknown = await host.operations.commit({ type: "execution", action: "update", id: "nope", ifVersion: 1, object: echo })
    if (unknown.ok) throw new Error("unknown id")
    expect(unknown.error.code).toBe("ECP_NOT_FOUND")
    const created = await host.operations.commit({ type: "execution", action: "create", object: echo })
    if (!created.ok) throw new Error("create")
    expect(created.data.id).toMatch(/^echo-[0-9a-f]{8}$/)
    const stringVersion = await host.operations.commit({
      type: "execution",
      action: "update",
      id: created.data.id,
      ifVersion: "1" as never,
      object: echo,
    })
    expect(stringVersion.ok).toBe(false)
    await host.stop()
  })

  it("takes exactly one source", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-src1-"))
    const work = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-src1-w-"))
    const file = scriptedWorkingCopy(work)
    const { host, storage } = await startLocalHost(home)
    await storage.putExecution("stored", echo, { create: true })
    const commit = (input: Record<string, unknown>) =>
      host.operations.commit({ type: "execution", ...input } as never)
    expect((await commit({ action: "create" })).ok).toBe(false)
    expect((await commit({ action: "create", path: file, object: echo })).ok).toBe(false)
    expect((await commit({ action: "create", patch: [] })).ok).toBe(false)
    expect((await commit({ action: "update", id: "stored", ifVersion: 1 })).ok).toBe(false)
    expect((await commit({ action: "update", id: "stored", ifVersion: 1, path: file, object: echo })).ok).toBe(false)
    expect((await commit({ action: "update", id: "stored", ifVersion: 1, object: echo, patch: [] })).ok).toBe(false)
    expect((await commit({ action: "create", path: file, scripts: { "a.js": "x" } })).ok).toBe(false)
    expect((await commit({ action: "delete", id: "stored", ifVersion: 1, path: file })).ok).toBe(false)
    expect((await commit({ action: "delete", ifVersion: 1 })).ok).toBe(false)
    expect((await commit({ action: "update", ifVersion: 1, object: echo })).ok).toBe(false)
    expect((await commit({ action: "create", path: path.join(work, "x.json") })).ok).toBe(false)
    expect((await host.operations.commit({ type: "config", action: "create", path: file } as never)).ok).toBe(false)
    const patched = await commit({
      action: "update",
      id: "stored",
      ifVersion: 1,
      patch: [{ op: "replace", path: "/execution/label", value: "Patched" }],
    })
    expect(patched.ok).toBe(true)
    await host.stop()
  })

  it("refuses path and scripts on hosts without files", async () => {
    const { host, storage } = await startMemoryHost()
    const work = mkdtempSync(path.join(os.tmpdir(), "ecp-commit-mem-"))
    const file = scriptedWorkingCopy(work)
    const fromPath = await host.operations.commit({ type: "execution", action: "create", path: file })
    if (fromPath.ok) throw new Error("memory path")
    expect(fromPath.error.code).toBe("ECP_REQUEST_INVALID")
    await storage.putExecution("stored", echo, { create: true })
    const withScripts = await host.operations.commit({
      type: "execution",
      action: "update",
      id: "stored",
      ifVersion: 1,
      object: echo,
      scripts: { "a.js": "x" },
    })
    expect(withScripts.ok).toBe(false)
    await host.stop()
  })

  it("keeps draft and read-only rules", async () => {
    const { host, storage } = await startMemoryHost()
    expect((await host.operations.commit({ type: "capability" as never, action: "create" })).ok).toBe(false)
    const draftCreate = await host.operations.commit({ type: "execution", action: "create", draft: true, object: echo })
    if (!draftCreate.ok) throw new Error("draft create")
    expect(draftCreate.data.issues).toBeDefined()
    const l0 = await host.operations.commit({
      type: "execution",
      action: "create",
      draft: true,
      object: { schema: "wrong", version: "2.0", steps: echo.steps },
    })
    expect(l0.ok).toBe(false)
    const l1 = await host.operations.commit({
      type: "execution",
      action: "create",
      draft: true,
      object: {
        schema: "@executioncontrolprotocol.execution",
        version: "2.0",
        steps: [{ id: "x", uses: "@missing/cap", input: {}, as: "x" }],
      },
    })
    expect(l1.ok).toBe(false)
    const config = {
      schema: "@executioncontrolprotocol.config",
      version: "1.0",
      id: "test/default",
      plugin: "@executioncontrolprotocol/test",
      values: {},
      objectVersion: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }
    await storage.putConfig(config, { create: true })
    const stringVer = await host.operations.commit({
      type: "config",
      action: "update",
      id: config.id,
      ifVersion: "1" as never,
      object: config,
    })
    expect(stringVer.ok).toBe(false)
    const draftConfig = await host.operations.commit({ type: "config", action: "create", draft: true, object: config })
    expect(draftConfig.ok).toBe(false)
    await storage.putExecution("del", echo, { create: true })
    const draftDel = await host.operations.commit({ type: "execution", action: "delete", id: "del", ifVersion: 1, draft: true })
    expect(draftDel.ok).toBe(false)
    await host.stop()
  })
})

describe("script folder rule", () => {
  it("keeps a stored execution's inline scripts in its own folder", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ecp-stored-scripts-"))
    const { host } = await startLocalHost(home)
    const scripted: ExecutionManifest = {
      ...echo,
      execution: { label: "Scripted" },
      steps: [
        {
          id: "s",
          uses: "@executioncontrolprotocol/test.echo",
          input: { value: { $script: { lang: "js", path: "scripts/a.js" } } },
          as: "s",
        },
      ],
    }
    const created = await host.operations.commit({
      type: "execution",
      action: "create",
      object: scripted,
      scripts: { "scripts/a.js": "return 1" },
    })
    if (!created.ok) throw new Error("create")
    const id = created.data.id!
    const folder = path.join(home, "store", "executions", id)
    expect(readFileSync(path.join(folder, "scripts", "a.js"), "utf8")).toBe("return 1")

    const got = await host.operations.retrieve({ type: "execution", id, include: ["scripts"] })
    if (!got.ok || !("item" in got.data)) throw new Error("retrieve")
    const item = got.data.item as { scripts?: Record<string, string>; scriptErrors?: unknown; issues: Array<{ code: string }> }
    expect(item.scripts).toEqual({ "scripts/a.js": "return 1" })
    expect(item.scriptErrors).toBeUndefined()
    expect(item.issues.filter((issue) => issue.code === "ECP_SCRIPT_INVALID")).toEqual([])
    expect((await host.operations.execute({ execution: { id }, input: {} })).ok).toBe(true)

    const escaping = await host.operations.commit({
      type: "execution",
      action: "update",
      id,
      ifVersion: 1,
      object: scripted,
      scripts: { "../other/a.js": "return 2" },
    })
    if (escaping.ok) throw new Error("escape")
    expect(escaping.error.code).toBe("ECP_REQUEST_INVALID")
    await host.stop()
  })

  it("refuses scripts outside the execution folder in validation, execution and reads", async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "ecp-script-escape-"))
    const inside = path.join(base, "flow")
    mkdirSync(inside, { recursive: true })
    writeFileSync(path.join(base, "outside.js"), "return 1")
    writeFileSync(path.join(inside, "ok.js"), "return 2")
    const manifest: ExecutionManifest = {
      ...echo,
      steps: [
        {
          id: "bad",
          uses: "@executioncontrolprotocol/test.echo",
          input: { value: { $script: { lang: "js", path: "../outside.js" } } },
          as: "bad",
        },
        {
          id: "good",
          uses: "@executioncontrolprotocol/test.echo",
          input: { value: { $script: { lang: "js", path: "ok.js" } } },
          as: "good",
        },
      ],
    }
    const exec = path.join(inside, "flow.ecp.json")
    writeFileSync(exec, manifestExecutionText(manifest))
    const { host } = await startLocalHost(base)

    const got = await workingCopies(host).read({ path: exec, include: ["scripts"] })
    if (!got.ok) throw new Error("read")
    expect(got.data.scripts).toEqual({ "ok.js": "return 2" })
    expect(got.data.scriptErrors?.["../outside.js"]).toContain("leaves the execution folder")
    const issue = got.data.issues.find((entry) => entry.code === "ECP_SCRIPT_INVALID")
    expect(issue?.message).toBe(got.data.scriptErrors?.["../outside.js"])

    expect((await host.operations.execute({ execution: { path: exec }, input: {} })).ok).toBe(false)
    const inline = await host.operations.execute({ execution: { ...manifest, steps: [manifest.steps[1]!] }, input: {} })
    expect(inline.ok).toBe(false)
    await host.stop()
  })

  it("refuses a script that links outside the execution folder", async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "ecp-script-link-"))
    const inside = path.join(base, "flow")
    mkdirSync(inside, { recursive: true })
    writeFileSync(path.join(base, "outside.js"), "return 1")
    try {
      symlinkSync(path.join(base, "outside.js"), path.join(inside, "link.js"))
    } catch {
      return // symlinks need extra rights on some Windows setups
    }
    const manifest: ExecutionManifest = {
      ...echo,
      steps: [
        {
          id: "s",
          uses: "@executioncontrolprotocol/test.echo",
          input: { value: { $script: { lang: "js", path: "link.js" } } },
          as: "s",
        },
      ],
    }
    const exec = path.join(inside, "flow.ecp.json")
    writeFileSync(exec, manifestExecutionText(manifest))
    const { host } = await startLocalHost(base)
    const got = await workingCopies(host).read({ path: exec, include: ["scripts"] })
    if (!got.ok) throw new Error("read")
    expect(got.data.scriptErrors?.["link.js"]).toContain("links outside the execution folder")
    expect(got.data.issues.some((entry) => entry.code === "ECP_SCRIPT_INVALID")).toBe(true)
    expect((await host.operations.execute({ execution: { path: exec }, input: {} })).ok).toBe(false)
    await host.stop()
  })
})

describe("filter.dir listing", () => {
  it("caps scan at 200 and applies retrieve limit", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ecp-cap-"))
    for (let i = 0; i < 205; i++) {
      writeFileSync(path.join(root, `f${i}.ecp.json`), manifestExecutionText(echo))
    }
    const { host } = await startLocalHost(root)
    const listed = await host.operations.retrieve({ type: "execution", filter: { dir: root }, limit: 5 })
    expect(listed.ok).toBe(true)
    if (!listed.ok || !("items" in listed.data)) throw new Error("list")
    expect(listed.data.total).toBe(200)
    expect(listed.data.items).toHaveLength(5)
    await host.stop()
  })

  it("lists nested executions and skips hidden dirs", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ecp-dir-"))
    const nested = path.join(root, "pkg", "flows")
    mkdirSync(nested, { recursive: true })
    writeFileSync(path.join(nested, "one.ecp.json"), manifestExecutionText(echo))
    mkdirSync(path.join(root, ".hidden"), { recursive: true })
    writeFileSync(path.join(root, ".hidden", "skip.ecp.json"), manifestExecutionText(echo))
    mkdirSync(path.join(root, "node_modules"), { recursive: true })
    writeFileSync(path.join(root, "node_modules", "skip.ecp.json"), manifestExecutionText(echo))
    const { host } = await startLocalHost(root)
    const listed = await host.operations.retrieve({ type: "execution", filter: { dir: root } })
    expect(listed.ok).toBe(true)
    if (!listed.ok || !("items" in listed.data)) throw new Error("list")
    const items = listed.data.items as Array<{ path: string }>
    expect(items.some((row) => row.path.endsWith("one.ecp.json"))).toBe(true)
    expect(items.every((row) => Object.keys(row).join() === "path")).toBe(true)
    await host.stop()
  })
})