import { describe, expect, it } from "vitest"
import { codeSettings } from "../src/code-settings.js"

describe("codeSettings", () => {
  it("defaults to read access with no overrides", () => {
    expect(codeSettings({})).toEqual({})
    expect(codeSettings({ ECP_CODE_ACCESS: "read" })).toEqual({})
    expect(codeSettings({ ECP_CODE_ACCESS: "admin", ECP_CODE_WALL_MS: "abc" })).toEqual({})
  })

  it("reads access and budgets from the environment", () => {
    expect(
      codeSettings({
        ECP_CODE_ACCESS: "execute",
        ECP_CODE_WALL_MS: "600000",
        ECP_CODE_MAX_COMMITS: "5",
        ECP_CODE_MAX_EXECUTES: "3",
        ECP_CODE_MAX_HOST_CALLS: "100",
      }),
    ).toEqual({
      codeAccess: "execute",
      codeLimits: { wallMs: 600000, maxCommits: 5, maxExecutes: 3, maxHostCalls: 100 },
    })
    expect(codeSettings({ ECP_CODE_ACCESS: "write" })).toEqual({ codeAccess: "write" })
  })
})
