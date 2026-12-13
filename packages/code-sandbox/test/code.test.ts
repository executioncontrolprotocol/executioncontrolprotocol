import { describe, expect, it } from "vitest"
import type { OperationResponse, RetrieveData, RetrieveInput } from "@executioncontrolprotocol/protocol"
import { createCodeOperation } from "../src/index.js"

const run = { type: "run", item: { id: "r1", steps: [{ id: "a", ok: true }, { id: "b", ok: false }] } }

function retrieve(input: RetrieveInput): Promise<OperationResponse<RetrieveData>> {
  if (input.id === "missing") {
    return Promise.resolve({ ok: false, error: { code: "ECP_NOT_FOUND", message: "no such run" } })
  }
  return Promise.resolve({ ok: true, data: run as unknown as RetrieveData })
}

describe("code operation", () => {
  it("runs a script over pre-resolved reads and logs host calls", async () => {
    const code = createCodeOperation(retrieve)
    const out = await code({
      script: "return reads[0].data.item.steps.filter((s) => !s.ok).map((s) => s.id)",
      reads: [{ type: "run", id: "r1" }],
    })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.data.value).toEqual(["b"])
    expect(out.data.hostCalls).toHaveLength(1)
    expect(out.data.hostCalls[0]).toMatchObject({ verb: "retrieve", ok: true })
  })

  it("passes failed reads through as envelopes", async () => {
    const out = await createCodeOperation(retrieve)({
      script: "return reads[0].error.code",
      reads: [{ type: "run", id: "missing" }],
    })
    expect(out).toMatchObject({ ok: true, data: { value: "ECP_NOT_FOUND" } })
    if (out.ok) expect(out.data.hostCalls[0]).toMatchObject({ ok: false, errorCode: "ECP_NOT_FOUND" })
  })

  it("freezes reads", async () => {
    const out = await createCodeOperation(retrieve)({
      script: "reads[0].data.x = 1; return 1",
      reads: [{ type: "run", id: "r1" }],
    })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
  })

  it("exposes no host globals", async () => {
    const out = await createCodeOperation(retrieve)({
      script:
        "return [typeof ecp, typeof fetch, typeof require, typeof process, typeof setTimeout, typeof console, typeof Date.now, typeof globalThis.__ecpInput]",
    })
    expect(out).toMatchObject({
      ok: true,
      data: { value: ["undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "function", "undefined"] },
    })
  })

  it("times out runaway scripts", async () => {
    const out = await createCodeOperation(retrieve, { timeoutMs: 50 })({ script: "while (true) {}" })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_TIMEOUT" } })
  })

  it("refuses a missing return, a huge result and invalid input", async () => {
    const code = createCodeOperation(retrieve, { maxResultBytes: 20, maxReads: 1 })
    expect(await code({ script: "1" })).toMatchObject({ ok: false, error: { code: "ECP_CODE_RESULT_INVALID" } })
    expect(await code({ script: "return 'x'.repeat(100)" })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_RESULT_INVALID" },
    })
    expect(await code({ script: "  " })).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
    expect(
      await code({ script: "return 1", reads: [{ type: "run" }, { type: "run" }] }),
    ).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
    expect(
      await code({ script: "return 1", reads: [{ type: "run", output: { path: "/tmp/x" } }] }),
    ).toMatchObject({ ok: false, error: { code: "ECP_REQUEST_INVALID" } })
  })

  it("reports script errors with the thrown message", async () => {
    const out = await createCodeOperation(retrieve)({ script: "throw new Error('boom')" })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!out.ok) expect(out.error.message).toMatch(/boom/)
  })
})
