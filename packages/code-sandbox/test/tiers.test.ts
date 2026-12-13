import { describe, expect, it, vi } from "vitest"
import type { CommitData, ExecuteData, OperationResponse, RetrieveData } from "@executioncontrolprotocol/protocol"
import { createCodeApprovals, createCodeOperation } from "../src/index.js"
import type { CodeHost } from "../src/index.js"

const ok = <T>(data: unknown): Promise<OperationResponse<T>> => Promise.resolve({ ok: true, data: data as T })

function makeHost(overrides: Partial<CodeHost> = {}) {
  const approvals = createCodeApprovals()
  const execute = vi.fn((input: { cancel?: string }) =>
    input.cancel
      ? ok<ExecuteData>({ runId: input.cancel, status: "cancelled", validation: { ok: true }, steps: [] })
      : ok<ExecuteData>({ runId: "run-1", status: "succeeded", validation: { ok: true }, steps: [] }),
  )
  const commit = vi.fn(() => ok<CommitData>({ id: "exec-1", version: 1 }))
  const retrieve = vi.fn(() => ok<RetrieveData>({ type: "run", items: [{ id: "run-1" }] }))
  const host: CodeHost = { retrieve, commit, execute, approvals, maxTier: 2, ...overrides }
  return { host, approvals, execute, commit, retrieve }
}

const writeScript = "return (await ecp.commit({ type: 'execution', action: 'create', object: { name: 'x' } })).ok"

async function approved(host: CodeHost, approvals: ReturnType<typeof createCodeApprovals>, script: string, tier: 1 | 2) {
  const code = createCodeOperation(host)
  const first = await code({ script, tier })
  if (first.ok) throw new Error("expected approval request")
  const id = (first.error as unknown as { approvalId: string }).approvalId
  approvals.approve(id)
  return { code, id }
}

describe("code mode tiers", () => {
  it("refuses tiers above the host ceiling or without an approval store", async () => {
    const { host } = makeHost({ maxTier: 0 })
    expect(await createCodeOperation(host)({ script: "return 1", tier: 1 })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_TIER_DISABLED" },
    })
    const noApprovals = makeHost({ approvals: undefined }).host
    expect(await createCodeOperation(noApprovals)({ script: "return 1", tier: 1 })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_TIER_DISABLED" },
    })
    expect(await createCodeOperation(host)({ script: "return 1", tier: 3 as 1 })).toMatchObject({
      ok: false,
      error: { code: "ECP_REQUEST_INVALID" },
    })
    const noExecute = makeHost({ execute: undefined, maxTier: 2 }).host
    expect(await createCodeOperation(noExecute)({ script: "return 1", tier: 2 })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_TIER_DISABLED" },
    })
  })

  it("asks for approval, then runs the exact approved call once", async () => {
    const { host, approvals, commit } = makeHost()
    const code = createCodeOperation(host)
    const first = await code({ script: writeScript, tier: 1 })
    expect(first).toMatchObject({ ok: false, error: { code: "ECP_CODE_APPROVAL_REQUIRED" } })
    const id = (first as { error: { approvalId: string } }).error.approvalId
    expect(await code({ script: writeScript, tier: 1, approval: id })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_APPROVAL_REQUIRED" },
    })
    expect(approvals.list()).toHaveLength(1)
    approvals.approve(id)
    const run = await code({ script: writeScript, tier: 1, approval: id })
    expect(run).toMatchObject({ ok: true, data: { value: true } })
    expect(commit).toHaveBeenCalledTimes(1)
    expect(await code({ script: writeScript, tier: 1, approval: id })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_APPROVAL_REQUIRED" },
    })
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it("binds an approval to the script and tier, and honours denial", async () => {
    const { host, approvals } = makeHost()
    const { code, id } = await approved(host, approvals, writeScript, 1)
    expect(await code({ script: `${writeScript} // changed`, tier: 1, approval: id })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_APPROVAL_REQUIRED" },
    })
    const denied = await code({ script: "return 2", tier: 1 })
    const deniedId = (denied as { error: { approvalId: string } }).error.approvalId
    approvals.deny(deniedId)
    expect(await code({ script: "return 2", tier: 1, approval: deniedId })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_APPROVAL_DENIED" },
    })
  })

  it("expires approvals", () => {
    let now = 0
    const store = createCodeApprovals(1000, () => now)
    const id = store.request({ tier: 1, digest: "d", script: "s", reads: [] })
    expect(store.request({ tier: 1, digest: "d", script: "s", reads: [] })).toBe(id)
    store.approve(id)
    now = 2000
    expect(store.check(id, "d")).toBe("unknown")
    expect(store.approve(id)).toBe(false)
    expect(store.deny("nope")).toBe(false)
  })

  it("offers ecp.commit only at tier 1 and ecp.execute only at tier 2", async () => {
    const { host, approvals } = makeHost()
    const script = "return [typeof ecp.retrieve, typeof ecp.commit, typeof ecp.execute]"
    const tier0 = await createCodeOperation(host)({ script })
    expect(tier0).toMatchObject({ ok: true, data: { value: ["function", "undefined", "undefined"] } })
    const one = await approved(host, approvals, script, 1)
    const id1 = approvals.list()[0]?.id as string
    expect(await one.code({ script, tier: 1, approval: id1 })).toMatchObject({
      ok: true,
      data: { value: ["function", "function", "undefined"] },
    })
    const two = await approved(host, approvals, script, 2)
    const id2 = approvals.list()[0]?.id as string
    expect(await two.code({ script, tier: 2, approval: id2 })).toMatchObject({
      ok: true,
      data: { value: ["function", "function", "function"] },
    })
  })

  it("allows only execution commits and stored-id executes", async () => {
    const { host, approvals, commit, execute } = makeHost()
    const cases: Array<[string, RegExp]> = [
      ["return await ecp.commit({ type: 'config', action: 'create', object: {} })", /configs are not reachable/],
      ["return await ecp.commit({ type: 'execution', action: 'create', path: 'x.ecp.json' })", /path/],
      ["return await ecp.execute({ execution: { id: 'a' }, output: { path: 'x' } })", /output/],
      ["return await ecp.execute({ cancel: 'run-1' })", /resume or cancel/],
      ["return await ecp.execute({ execution: { name: 'inline', nodes: [] } })", /stored execution only/],
      ["return await ecp.execute({ execution: { id: 'a', patch: [] } })", /stored execution only/],
    ]
    for (const [script, message] of cases) {
      const { code, id } = await approved(host, approvals, script, 2)
      const out = await code({ script, tier: 2, approval: id })
      expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
      if (!out.ok) expect(out.error.message).toMatch(message)
    }
    expect(commit).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ output: expect.anything() }))
  })

  it("stamps lineage on executes and logs every call", async () => {
    const { host, approvals, execute } = makeHost()
    const script =
      "const a = await ecp.execute({ execution: { id: 'e1' } }); const b = await ecp.execute({ execution: { id: 'e2' }, waitTimeoutMs: 999999999 }); return [a.ok, b.ok]"
    const { code, id } = await approved(host, approvals, script, 2)
    const out = await code({ script, tier: 2, approval: id })
    expect(out).toMatchObject({ ok: true, data: { value: [true, true] } })
    if (!out.ok) return
    expect(out.data.hostCalls.map((call) => call.verb)).toEqual(["execute", "execute"])
    const first = execute.mock.calls[0]?.[0] as { clientRequestId: string }
    const second = execute.mock.calls[1]?.[0] as { clientRequestId: string; waitTimeoutMs: number }
    expect(first.clientRequestId).toBe(`code:${out.data.runId}:1`)
    expect(second.clientRequestId).toBe(`code:${out.data.runId}:2`)
    expect(second.waitTimeoutMs).toBeLessThanOrEqual(300_000)
  })

  it("enforces per-run commit and execute budgets", async () => {
    const { host, approvals } = makeHost()
    const script =
      "await ecp.execute({ execution: { id: 'e' } }); await ecp.execute({ execution: { id: 'e' } }); return 1"
    const code = createCodeOperation(host, { maxExecutes: 1 })
    const first = await code({ script, tier: 2 })
    const id = (first as { error: { approvalId: string } }).error.approvalId
    approvals.approve(id)
    const out = await code({ script, tier: 2, approval: id })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!out.ok) expect(out.error.message).toMatch(/more than 1 times/)
    const commits = "await ecp.commit({ type: 'execution', action: 'create' }); await ecp.commit({ type: 'execution', action: 'create' }); return 1"
    const capped = createCodeOperation(host, { maxCommits: 1 })
    const ask = await capped({ script: commits, tier: 1 })
    const commitId = (ask as { error: { approvalId: string } }).error.approvalId
    approvals.approve(commitId)
    expect(await capped({ script: commits, tier: 1, approval: commitId })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_FAILED" },
    })
  })

  it("cancels started runs when the script fails and fails on unawaited writes", async () => {
    const { host, approvals, execute } = makeHost()
    const failing = "await ecp.execute({ execution: { id: 'e' } }); throw new Error('later')"
    const { code, id } = await approved(host, approvals, failing, 2)
    const out = await code({ script: failing, tier: 2, approval: id })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    expect(execute).toHaveBeenCalledWith({ cancel: "run-1" })
    if (!out.ok) expect(out.error.suggestions?.join(" ")).toMatch(/clientRequestId code:/)

    const dropped = "ecp.execute({ execution: { id: 'e' } }); return 1"
    const second = await approved(host, approvals, dropped, 2)
    const result = await second.code({ script: dropped, tier: 2, approval: second.id })
    expect(result).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!result.ok) expect(result.error.message).toMatch(/never awaited/)
  })
})
