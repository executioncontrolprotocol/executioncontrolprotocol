import { describe, expect, it } from "vitest"
import { codeSettings } from "../src/code-settings.js"

describe("codeSettings", () => {
  it("defaults to tier 0 with no overrides", () => {
    expect(codeSettings({})).toEqual({})
    expect(codeSettings({ ECP_CODE_MAX_TIER: "0" })).toEqual({})
    expect(codeSettings({ ECP_CODE_MAX_TIER: "5", ECP_CODE_WALL_MS: "abc" })).toEqual({})
  })

  it("reads the ceiling and budgets from the environment", () => {
    expect(
      codeSettings({
        ECP_CODE_MAX_TIER: "2",
        ECP_CODE_WALL_MS: "600000",
        ECP_CODE_MAX_COMMITS: "5",
        ECP_CODE_MAX_EXECUTES: "3",
        ECP_CODE_MAX_HOST_CALLS: "100",
      }),
    ).toEqual({
      codeMaxTier: 2,
      codeLimits: { wallMs: 600000, maxCommits: 5, maxExecutes: 3, maxHostCalls: 100 },
    })
  })
})
