import path from "node:path"
import { describe, expect, it } from "vitest"
import { resolveStepScript } from "../src/execute/resolve.js"

const dir = path.resolve("/workflows/demo")

describe("resolveStepScript", () => {
  it("returns inline source and file contents", async () => {
    await expect(resolveStepScript({ lang: "js", source: "return 1" })).resolves.toBe("return 1")
    const read = async (file: string) => {
      if (!/scripts[\\/]t\.js$/.test(file)) throw new Error(`unexpected ${file}`)
      return "return input"
    }
    await expect(resolveStepScript({ lang: "js", path: "scripts/t.js" }, read, dir)).resolves.toBe("return input")
  })

  it("rejects the legacy $script wrapper on a transform step", async () => {
    await expect(resolveStepScript({ $script: { lang: "js", source: "return 1" } })).rejects.toThrow("plain object")
  })

  it("rejects a missing marker, missing code, and unreadable or missing files", async () => {
    await expect(resolveStepScript(undefined)).rejects.toMatchObject({ code: "ECP_SCRIPT_INVALID" })
    await expect(resolveStepScript({ lang: "js" })).rejects.toThrow("Script must set source or path.")
    await expect(resolveStepScript({ lang: "js", path: "t.js" })).rejects.toThrow("needs an execution folder")
    await expect(resolveStepScript({ lang: "js", path: "t.js" }, undefined, dir)).rejects.toThrow("cannot be read")
    const missing = async () => {
      throw new Error("ENOENT")
    }
    await expect(resolveStepScript({ lang: "js", path: "t.js" }, missing, dir)).rejects.toThrow("was not found")
  })

  it("never reads a script outside the execution folder", async () => {
    const reads: string[] = []
    const read = async (file: string) => {
      reads.push(file)
      return "return 1"
    }
    for (const outside of ["../secret.js", "scripts/../../secret.js", "/etc/secret.js", "C:/secret.js", "\\\\host\\share\\x.js"]) {
      await expect(resolveStepScript({ lang: "js", path: outside }, read, dir)).rejects.toMatchObject({
        code: "ECP_SCRIPT_INVALID",
      })
    }
    expect(reads).toEqual([])
  })

  it("reports a reader's folder refusal as the script error", async () => {
    const refuse = async () => {
      throw Object.assign(new Error("ECP_SCRIPT_INVALID: Script file x links outside the execution folder."), {
        code: "ECP_SCRIPT_INVALID",
      })
    }
    await expect(resolveStepScript({ lang: "js", path: "x.js" }, refuse, dir)).rejects.toThrow(
      "Script file x links outside the execution folder.",
    )
  })

  it("checks syntax against the declared ecmaVersion", async () => {
    await expect(resolveStepScript({ lang: "js", source: "return {" })).rejects.toMatchObject({
      code: "ECP_SCRIPT_INVALID",
    })
    await expect(
      resolveStepScript({ lang: "js", source: "return input?.a ?? 1", ecmaVersion: 2022 }),
    ).resolves.toBe("return input?.a ?? 1")
  })
})