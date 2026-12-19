import { describe, expect, it } from "vitest"
import { COMMIT_DESCRIPTION, EXECUTE_DESCRIPTION, RETRIEVE_DESCRIPTION } from "../src/index.js"

describe("tool descriptions", () => {
  it("matches the snapshot shared by the MCP relay and WebMCP", () => {
    expect({ retrieve: RETRIEVE_DESCRIPTION, execute: EXECUTE_DESCRIPTION, commit: COMMIT_DESCRIPTION }).toMatchSnapshot()
  })

  it("mentions the fix loop, code mode and the secrets boundary", () => {
    expect(EXECUTE_DESCRIPTION).toMatch(/validate/)
    expect(EXECUTE_DESCRIPTION).toMatch(/code \{ script, reads \}/)
    expect(EXECUTE_DESCRIPTION).toMatch(/ecp config secrets set/)
    expect(RETRIEVE_DESCRIPTION).toMatch(/accepts\/returns/)
    expect(COMMIT_DESCRIPTION).toMatch(/ifVersion|updates/i)
  })
})
