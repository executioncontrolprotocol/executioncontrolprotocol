import { mkdtempSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  checkHostConfigValue,
  checkHostSetting,
  codeSettings,
  HOST_CONFIG_FILE,
  readHostConfig,
  resolveHostConfig,
  writeHostConfig,
} from "../src/host-config.js"

const home = () => mkdtempSync(path.join(os.tmpdir(), "ecp-host-config-"))

describe("host.config.json", () => {
  it("is empty when missing and round-trips through write", () => {
    const dir = home()
    const empty = readHostConfig(dir)
    expect(empty).toEqual({ schema: "@executioncontrolprotocol.host-config", version: "1.0", settings: {} })
    writeHostConfig(dir, { ...empty, settings: { "code.access": "write", "code.wallMs": { $env: "WALL" } } })
    expect(readHostConfig(dir).settings).toEqual({ "code.access": "write", "code.wallMs": { $env: "WALL" } })
  })

  it("refuses a file the host would misread", () => {
    const cases: Array<[string, RegExp]> = [
      ["{", /not valid JSON/],
      [JSON.stringify({ settings: [] }), /settings must be an object/],
      [JSON.stringify({ settings: { "code.access": "admin" } }), /must be one of read, write, execute/],
      [JSON.stringify({ settings: { "code.secret": "x" } }), /Unknown host setting/],
      [JSON.stringify({ settings: { "code.wallMs": { $env: "1BAD" } } }), /must name an environment variable/],
      [JSON.stringify({ settings: { "code.maxCommits": [1] } }), /string, a number/],
    ]
    for (const [text, message] of cases) {
      const dir = home()
      writeFileSync(path.join(dir, HOST_CONFIG_FILE), text)
      expect(() => readHostConfig(dir), text).toThrow(message)
    }
  })

  it("checks literals", () => {
    expect(checkHostSetting("code.access", "execute")).toEqual({ ok: true, value: "execute" })
    expect(checkHostSetting("code.wallMs", "5000")).toEqual({ ok: true, value: 5000 })
    expect(checkHostSetting("code.wallMs", 10)).toMatchObject({ ok: false })
    expect(checkHostSetting("code.maxCommits", " ")).toMatchObject({ ok: false })
    expect(checkHostSetting("nope", "1")).toMatchObject({ ok: false, message: expect.stringMatching(/Unknown/) })
    expect(checkHostConfigValue("code.maxExecutes", 0)).toBeUndefined()
    expect(checkHostSetting("host.autoStart", "false")).toEqual({ ok: true, value: false })
    expect(checkHostSetting("host.timing", true)).toEqual({ ok: true, value: true })
    expect(checkHostSetting("host.timing", "1")).toEqual({ ok: true, value: true })
    expect(checkHostSetting("host.timing", "yes")).toMatchObject({ ok: false })
    expect(checkHostSetting("host.idleMinutes", true)).toMatchObject({ ok: false })
    expect(checkHostSetting("host.logLevel", "debug")).toEqual({ ok: true, value: "debug" })
    expect(checkHostConfigValue("host.autoStart", false)).toBeUndefined()
  })

  it("resolves $env references at start, leaving unset ones at their default", () => {
    const config = {
      schema: "@executioncontrolprotocol.host-config" as const,
      version: "1.0" as const,
      settings: { "code.access": { $env: "ACCESS" }, "code.wallMs": { $env: "WALL" }, "code.maxCommits": 3 },
    }
    expect(resolveHostConfig(config, { ACCESS: "execute", WALL: "" })).toEqual({
      "code.access": "execute",
      "code.maxCommits": 3,
    })
    expect(() => resolveHostConfig(config, { ACCESS: "root" })).toThrow(/code.access/)
  })

  it("maps resolved settings onto code mode options", () => {
    expect(codeSettings({})).toEqual({})
    expect(codeSettings({ "code.access": "read" })).toEqual({})
    expect(
      codeSettings({
        "code.access": "execute",
        "code.wallMs": 600000,
        "code.maxCommits": 5,
        "code.maxExecutes": 3,
        "code.maxHostCalls": 100,
      }),
    ).toEqual({
      codeAccess: "execute",
      codeLimits: { wallMs: 600000, maxCommits: 5, maxExecutes: 3, maxHostCalls: 100 },
    })
  })
})
