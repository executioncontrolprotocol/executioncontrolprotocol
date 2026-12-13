import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"

const home = mkdtempSync(path.join(os.tmpdir(), "ecp-forward-code-"))

const code = vi.fn()
const host = { client: { code }, home: "h", hostFile: {} }

vi.mock("../src/host.js", () => ({
  ensureHost: vi.fn(async () => host),
  waitForHealthyHost: vi.fn(async () => host),
}))

const { forwardCode } = await import("../src/forward.js")

const dropped = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })

describe("forwardCode", () => {
  it("never resends a code call after the connection drops", async () => {
    code.mockReset()
    code.mockRejectedValueOnce(dropped()).mockResolvedValueOnce({ ok: true, data: { value: 1 } })
    const out = await forwardCode({ home, cwd: "." }, { script: "return 1" })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_HOST_UNAVAILABLE" } })
    expect(code).toHaveBeenCalledTimes(1)
  })

  it("retries once when the host refuses because it is restarting", async () => {
    code.mockReset()
    code
      .mockResolvedValueOnce({ ok: false, error: { code: "ECP_HOST_RESTARTING", message: "restarting" } })
      .mockResolvedValueOnce({ ok: true, data: { value: 1 } })
    expect(await forwardCode({ home, cwd: "." }, { script: "return 1" })).toMatchObject({ ok: true })
    expect(code).toHaveBeenCalledTimes(2)
  })
})
