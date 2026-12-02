import { describe, expect, it } from "vitest"
import { readScriptPath, resolveScriptPath, scriptKeysOf } from "../src/execute/script-path.js"

describe("resolveScriptPath", () => {
  it("joins relative paths inside the folder", () => {
    expect(resolveScriptPath("/flows/a", "scripts/x.js")).toEqual({
      ok: true,
      absolute: "/flows/a/scripts/x.js",
      key: "scripts/x.js",
    })
    expect(resolveScriptPath("C:\\flows\\a\\", "./scripts/x.js")).toEqual({
      ok: true,
      absolute: "C:\\flows\\a\\scripts\\x.js",
      key: "scripts/x.js",
    })
  })

  it("refuses absolute paths", () => {
    for (const value of ["/etc/x.js", "\\x.js", "C:/x.js", "c:x.js", "\\\\host\\share\\x.js", "//host/share/x.js"]) {
      const result = resolveScriptPath("/flows/a", value)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain("must be relative")
    }
  })

  it("refuses any parent segment, even one that would land back inside", () => {
    for (const value of ["../x.js", "scripts/../../x.js", "scripts\\..\\x.js", ".."]) {
      const result = resolveScriptPath("/flows/a", value)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain("leaves the execution folder")
    }
  })

  it("refuses empty paths and paths without a folder", () => {
    expect(resolveScriptPath("/flows/a", "").ok).toBe(false)
    expect(resolveScriptPath("/flows/a", "./").ok).toBe(false)
    expect(resolveScriptPath("/flows/a", "a\0b").ok).toBe(false)
    const inline = resolveScriptPath(undefined, "x.js")
    expect(inline.ok).toBe(false)
    if (!inline.ok) expect(inline.message).toContain("needs an execution folder")
  })
})

describe("readScriptPath", () => {
  it("reads through the reader and maps failures", async () => {
    await expect(readScriptPath("x.js", "/f", async (file) => `read ${file}`)).resolves.toEqual({
      ok: true,
      text: "read /f/x.js",
    })
    await expect(readScriptPath("x.js", "/f", undefined)).resolves.toMatchObject({ ok: false })
    await expect(
      readScriptPath("x.js", "/f", async () => {
        throw new Error("ENOENT")
      }),
    ).resolves.toEqual({ ok: false, message: "Script file x.js was not found." })
    await expect(
      readScriptPath("x.js", "/f", async () => {
        throw Object.assign(new Error("ECP_INPUT_INVALID: too big."), { code: "ECP_INPUT_INVALID" })
      }),
    ).resolves.toEqual({ ok: false, message: "too big." })
  })
})

describe("scriptKeysOf", () => {
  it("collects step, if and $script paths once each", () => {
    const manifest = {
      steps: [
        { id: "t", script: { lang: "js", path: "t.js" } },
        { id: "i", type: "if", script: { lang: "js", path: "cond.js" }, then: [] },
        { id: "m", input: { a: { $script: { lang: "js", path: "m.js", params: { b: { $script: { path: "t.js" } } } } } } },
        { id: "s", script: { lang: "js", source: "return 1" } },
      ],
    }
    expect(scriptKeysOf(manifest)).toEqual(["t.js", "cond.js", "m.js"])
  })
})
