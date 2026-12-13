import { mkdirSync, writeFileSync } from "node:fs"
import { mkdtemp } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { createEnvironment } from "@executioncontrolprotocol/engine"
import { StorageProvider } from "@executioncontrolprotocol/protocol"
import { assertSafeId, HomePaths, LocalStorage } from "../src/index.js"

describe("stored ids never leave their folder", () => {
  it("accepts stored id shapes", () => {
    for (const id of ["my-exec-1a2b3c4d", "20261212T182300Z-a1b2c3", "run-1", "v1.2_x", ".new-execution"]) expect(assertSafeId(id)).toBe(id)
    expect(assertSafeId("test/default", true)).toBe("test/default")
  })

  it("rejects traversal and odd ids", () => {
    for (const id of ["", ".", "..", "../x", "a/b", "a\\b", "C:x", "a b", "x".repeat(200)]) {
      expect(() => assertSafeId(id), id).toThrow(/Invalid id/)
    }
    for (const id of ["../x", "test/..", "test/../../x", "/abs", "a//b"]) {
      expect(() => assertSafeId(id, true), id).toThrow(/Invalid id/)
    }
    expect(() => assertSafeId(42 as unknown as string)).toThrow(/Invalid id/)
  })

  it("guards every id-to-path helper", () => {
    const paths = new HomePaths("/home")
    expect(() => paths.executionFile("../x")).toThrow()
    expect(() => paths.executionFolder("../x")).toThrow()
    expect(() => paths.executionMeta("../x")).toThrow()
    expect(() => paths.configFile("../../x")).toThrow()
    expect(() => paths.runDir("../x")).toThrow()
    expect(() => paths.runRecord("../x")).toThrow()
  })

  it("does not read a JSON file outside the config store", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "ecp-safe-id-"))
    mkdirSync(path.join(home, "outside"), { recursive: true })
    writeFileSync(path.join(home, "outside", "token.json"), JSON.stringify({ token: "nope" }))
    const host = await createEnvironment().use(LocalStorage, StorageProvider).start({ home })
    const storage = host.services.get(StorageProvider)
    await expect(storage.getConfig("../../outside/token")).rejects.toThrow(/Invalid id/)
  })
})
