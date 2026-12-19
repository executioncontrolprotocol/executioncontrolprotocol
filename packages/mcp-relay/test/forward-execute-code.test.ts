import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"

const home = mkdtempSync(path.join(os.tmpdir(), "ecp-forward-execute-code-"))
const execute = vi.fn()
const retrieve = vi.fn()
const host = { client: { execute, retrieve }, home, hostFile: {} }

vi.mock("../src/host.js", () => ({
  ensureHost: vi.fn(async () => host),
  waitForHealthyHost: vi.fn(async () => host),
}))

const { forwardExecute } = await import("../src/forward.js")

const dropped = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })

describe("forwardExecute with code", () => {
  it("recovers a code run by its clientRequestId instead of running the script twice", async () => {
    execute.mockReset().mockRejectedValueOnce(dropped())
    retrieve
      .mockReset()
      .mockResolvedValueOnce({ ok: true, data: { type: "run", items: [{ id: "run-9" }], total: 1 } })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          type: "run",
          item: {
            id: "run-9",
            kind: "code",
            status: "completed",
            result: { value: 3 },
            error: null,
            code: { script: "return 3", reads: [], access: "read", hostCalls: [] },
          },
        },
      })
    const out = await forwardExecute({ home, cwd: "." }, { code: { script: "return 3" } })
    expect(out).toMatchObject({
      ok: true,
      data: { runId: "run-9", kind: "code", status: "completed", result: { value: 3 }, code: { access: "read" } },
    })
    expect(execute).toHaveBeenCalledTimes(1)
    const sent = execute.mock.calls[0]?.[0] as { clientRequestId?: string }
    expect(sent.clientRequestId).toMatch(/[0-9a-f-]{36}/)
    expect(retrieve.mock.calls[0]?.[0]).toMatchObject({ filter: { clientRequestId: sent.clientRequestId } })
  })
})
