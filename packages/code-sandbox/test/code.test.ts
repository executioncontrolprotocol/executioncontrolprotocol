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
    const code = createCodeOperation({ retrieve })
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
    const out = await createCodeOperation({ retrieve })({
      script: "return reads[0].error.code",
      reads: [{ type: "run", id: "missing" }],
    })
    expect(out).toMatchObject({ ok: true, data: { value: "ECP_NOT_FOUND" } })
    if (out.ok) expect(out.data.hostCalls[0]).toMatchObject({ ok: false, errorCode: "ECP_NOT_FOUND" })
  })

  it("freezes reads", async () => {
    const out = await createCodeOperation({ retrieve })({
      script: "reads[0].data.x = 1; return 1",
      reads: [{ type: "run", id: "r1" }],
    })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
  })

  it("exposes no host globals", async () => {
    const out = await createCodeOperation({ retrieve })({
      script:
        "return [typeof ecp.retrieve === 'function' ? 'undefined' : 'bad', typeof fetch, typeof require, typeof process, typeof setTimeout, typeof console, typeof Date.now, typeof globalThis.__ecpInput]",
    })
    expect(out).toMatchObject({
      ok: true,
      data: { value: ["undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "function", "undefined"] },
    })
  })

  it("times out runaway scripts", async () => {
    const out = await createCodeOperation({ retrieve }, { timeoutMs: 50 })({ script: "while (true) {}" })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_TIMEOUT" } })
  })

  it("refuses a missing return, a huge result and invalid input", async () => {
    const code = createCodeOperation({ retrieve }, { maxResultBytes: 20, maxReads: 1 })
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

  it("awaits ecp.retrieve inside the script and logs each call", async () => {
    const out = await createCodeOperation({ retrieve })({
      script:
        "const a = await ecp.retrieve({ type: 'run', id: 'r1' }); const b = await ecp.retrieve({ type: 'run', id: 'missing' }); return [a.ok, b.error.code]",
    })
    expect(out).toMatchObject({ ok: true, data: { value: [true, "ECP_NOT_FOUND"] } })
    if (out.ok) expect(out.data.hostCalls).toHaveLength(2)
  })

  it("freezes ecp.retrieve results and refuses output", async () => {
    const frozen = await createCodeOperation({ retrieve })({
      script: "const a = await ecp.retrieve({ type: 'run' }); a.data.x = 1; return 1",
    })
    expect(frozen).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    const output = await createCodeOperation({ retrieve })({
      script: "return await ecp.retrieve({ type: 'run', output: { path: '/tmp/x' } })",
    })
    expect(output).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
  })

  it("limits host calls and does not count wait time as CPU", async () => {
    const slow = (input: RetrieveInput): Promise<OperationResponse<RetrieveData>> =>
      new Promise((resolve) => setTimeout(() => resolve(retrieve(input)), 80))
    const waited = await createCodeOperation({ retrieve: slow }, { timeoutMs: 40 })({
      script: "await ecp.retrieve({ type: 'run' }); await ecp.retrieve({ type: 'run' }); return 1",
    })
    expect(waited).toMatchObject({ ok: true, data: { value: 1 } })
    const capped = await createCodeOperation({ retrieve }, { maxHostCalls: 1 })({
      script: "await ecp.retrieve({ type: 'run' }); await ecp.retrieve({ type: 'run' }); return 1",
    })
    expect(capped).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    const wall = await createCodeOperation({ retrieve: slow }, { wallMs: 30 })({
      script: "await ecp.retrieve({ type: 'run' }); return 1",
    })
    expect(wall).toMatchObject({ ok: false, error: { code: "ECP_CODE_TIMEOUT" } })
  })

  it("warns about ecp.retrieve calls that were never awaited", async () => {
    const out = await createCodeOperation({ retrieve })({
      script: "ecp.retrieve({ type: 'run' }); const all = await Promise.all([ecp.retrieve({ type: 'run' })]); return all.length",
    })
    expect(out).toMatchObject({ ok: true, data: { value: 1, warnings: [expect.stringMatching(/1 ecp.retrieve/)] } })
    const clean = await createCodeOperation({ retrieve })({ script: "return (await ecp.retrieve({ type: 'run' })).ok" })
    if (clean.ok) expect(clean.data.warnings).toBeUndefined()
  })

  it("reports host rejections even when the script swallows them", async () => {
    const out = await createCodeOperation({ retrieve }, { maxHostCalls: 1 })({
      script: "await ecp.retrieve({ type: 'run' }); try { await ecp.retrieve({ type: 'run' }) } catch {} return 1",
    })
    expect(out).toMatchObject({ ok: true, data: { value: 1, warnings: [expect.stringMatching(/rejected.*more than 1/)] } })
  })

  it("reports every failure as an envelope with context", async () => {
    const boom = (): Promise<OperationResponse<RetrieveData>> => Promise.reject(new Error("host exploded"))
    const pre = await createCodeOperation({ retrieve: boom })({ script: "return 1", reads: [{ type: "run" }] })
    expect(pre).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!pre.ok) expect(pre.error.message).toMatch(/host exploded/)
    const inside = await createCodeOperation({ retrieve: boom })({ script: "return await ecp.retrieve({ type: 'run' })" })
    expect(inside).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!inside.ok) expect(inside.error.message).toMatch(/host exploded/)
    const thrown = await createCodeOperation({ retrieve })({
      script: "await ecp.retrieve({ type: 'run' }); throw { reason: 'custom' }",
    })
    expect(thrown).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!thrown.ok) {
      expect(thrown.error.message).toMatch(/custom/)
      expect(thrown.error.suggestions?.join(" ")).toMatch(/Host calls before the failure: 1/)
    }
    const syntax = await createCodeOperation({ retrieve })({ script: "return (" })
    expect(syntax).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!syntax.ok) expect(syntax.error.message).toMatch(/SyntaxError/)
    const typeError = await createCodeOperation({ retrieve })({ script: "return null.x" })
    if (!typeError.ok) expect(typeError.error.message).toMatch(/TypeError/)
  })

  it("reports script errors with the thrown message", async () => {
    const out = await createCodeOperation({ retrieve })({ script: "throw new Error('boom')" })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!out.ok) expect(out.error.message).toMatch(/boom/)
  })
})
