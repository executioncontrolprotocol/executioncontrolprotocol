import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { QuickJsExpressionEngine } from "../../quickjs/src/index.js"

const root = path.resolve(import.meta.dirname, "../../..")
const FORBIDDEN_IMPORTERS = ["packages/engine/src", "packages/quickjs/src", "packages/plugin-sdk/src", "packages/protocol/src"]

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === "node_modules" || name === "dist" ? [] : sources(full)
    return full.endsWith(".ts") ? [full] : []
  })
}

describe("code mode boundary", () => {
  it("is not imported by engine, quickjs, plugin-sdk, protocol or plugins", () => {
    const dirs = [...FORBIDDEN_IMPORTERS, ...readdirSync(path.join(root, "plugins")).map((p) => `plugins/${p}/src`)]
    for (const dir of dirs) {
      const abs = path.join(root, dir)
      try {
        statSync(abs)
      } catch {
        continue
      }
      for (const file of sources(abs)) {
        expect(readFileSync(file, "utf8"), file).not.toMatch(/code-sandbox/)
      }
    }
  })

  it("code-sandbox does not import executor or engine internals", () => {
    for (const file of sources(path.join(root, "packages/code-sandbox/src"))) {
      const text = readFileSync(file, "utf8")
      expect(text, file).not.toMatch(/@executioncontrolprotocol\/(engine|quickjs|plugin-sdk)/)
    }
  })

  it("code-sandbox has no path to secrets", () => {
    for (const file of sources(path.join(root, "packages/code-sandbox/src"))) {
      const text = readFileSync(file, "utf8").replace(/^\s*(\*|\/\/|\/\*).*$/gm, "")
      expect(text, file).not.toMatch(/SecretsProvider|Secrets\b|\$secret|\$env|process\.env/)
    }
  })

  it("the execution manifest schema names nothing about code mode", () => {
    const text = readFileSync(path.join(root, "packages/protocol/schemas/execution.base.schema.json"), "utf8")
    expect(text).not.toMatch(/code[-_ ]?mode|code-sandbox/i)
  })

  it("core.transform scripts and expressions have no ecp or code globals", async () => {
    const engine = new QuickJsExpressionEngine()
    await engine.start()
    const keys = await engine.evaluateScript("return Object.getOwnPropertyNames(globalThis).filter((k) => /^(ecp|code|reads|__code.*)$/i.test(k))", {})
    expect(keys).toEqual([])
    expect(await engine.evaluateExpression("typeof globalThis.reads + typeof globalThis.ecp", {})).toBe("undefinedundefined")
    await engine.stop()
  })
})
