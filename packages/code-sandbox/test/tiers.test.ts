import { describe, expect, it, vi } from "vitest"
import type { CommitData, ExecuteData, OperationResponse, RetrieveData } from "@executioncontrolprotocol/protocol"
import { createCodeOperation } from "../src/index.js"
import type { CodeHost } from "../src/index.js"

const ok = <T>(data: unknown): Promise<OperationResponse<T>> => Promise.resolve({ ok: true, data: data as T })

function makeHost(overrides: Partial<CodeHost> = {}) {
  const execute = vi.fn((input: { cancel?: string }) =>
    input.cancel
      ? ok<ExecuteData>({ runId: input.cancel, status: "cancelled", validation: { ok: true }, steps: [] })
      : ok<ExecuteData>({ runId: "run-1", status: "succeeded", validation: { ok: true }, steps: [] }),
  )
  const commit = vi.fn(() => ok<CommitData>({ id: "exec-1", version: 1 }))
  const retrieve = vi.fn(() => ok<RetrieveData>({ type: "run", items: [{ id: "run-1" }] }))
  const host: CodeHost = { retrieve, commit, execute, maxTier: 2, ...overrides }
  return { host, execute, commit, retrieve }
}

const writeScript = "return (await ecp.commit({ type: 'execution', action: 'create', object: { name: 'x' } })).ok"

describe("code mode tiers", () => {
  it("refuses tiers above the host ceiling or without the matching host functions", async () => {
    const { host } = makeHost({ maxTier: 0 })
    expect(await createCodeOperation(host)({ script: "return 1", tier: 1 })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_TIER_DISABLED" },
    })
    const noCommit = makeHost({ commit: undefined }).host
    expect(await createCodeOperation(noCommit)({ script: "return 1", tier: 1 })).toMatchObject({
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

  it("runs an allowed call as is", async () => {
    const { host, commit } = makeHost()
    expect(await createCodeOperation(host)({ script: writeScript, tier: 1 })).toMatchObject({
      ok: true,
      data: { value: true },
    })
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it("offers ecp.commit only at tier 1 and ecp.execute only at tier 2", async () => {
    const { host } = makeHost()
    const code = createCodeOperation(host)
    const script = "return [typeof ecp.retrieve, typeof ecp.commit, typeof ecp.execute]"
    expect(await code({ script })).toMatchObject({ ok: true, data: { value: ["function", "undefined", "undefined"] } })
    expect(await code({ script, tier: 1 })).toMatchObject({
      ok: true,
      data: { value: ["function", "function", "undefined"] },
    })
    expect(await code({ script, tier: 2 })).toMatchObject({
      ok: true,
      data: { value: ["function", "function", "function"] },
    })
  })

  it("allows only execution commits and stored-id executes", async () => {
    const { host, commit, execute } = makeHost()
    const code = createCodeOperation(host)
    const cases: Array<[string, RegExp]> = [
      ["return await ecp.commit({ type: 'config', action: 'create', object: {} })", /configs are not reachable/],
      ["return await ecp.commit({ type: 'execution', action: 'create', path: 'x.ecp.json' })", /path/],
      ["return await ecp.execute({ execution: { id: 'a' }, output: { path: 'x' } })", /output/],
      ["return await ecp.execute({ cancel: 'run-1' })", /resume or cancel/],
      ["return await ecp.execute({ execution: { name: 'inline', nodes: [] } })", /stored execution only/],
      ["return await ecp.execute({ execution: { id: 'a', patch: [] } })", /stored execution only/],
    ]
    for (const [script, message] of cases) {
      const out = await code({ script, tier: 2 })
      expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
      if (!out.ok) expect(out.error.message).toMatch(message)
    }
    expect(commit).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ output: expect.anything() }))
  })

  it("accepts only known input fields and never secret or env markers", async () => {
    const { host, commit, execute, retrieve } = makeHost()
    const code = createCodeOperation(host)
    const cases: Array<[string, RegExp]> = [
      ["return await ecp.retrieve({ type: 'execution', filter: { dir: 'C:/' } })", /filter.dir/],
      ["return await ecp.retrieve({ type: 'run', id: 'r', extra: 1 })", /"extra" is not available/],
      ["return await ecp.commit({ type: 'execution', action: 'create', object: {}, extra: 1 })", /"extra" is not available/],
      [
        "return await ecp.commit({ type: 'execution', action: 'create', object: { steps: [{ input: { k: { $secret: 'K' } } }] } })",
        /must not contain \$secret/,
      ],
      ["return await ecp.execute({ execution: { id: 'a' }, clientRequestId: 'mine' })", /"clientRequestId" is not available/],
      ["return await ecp.execute({ execution: { id: 'a' }, input: { k: [{ $env: 'HOME' }] } })", /must not contain \$env/],
      [
        "let deep = {}; const top = deep; for (let i = 0; i < 80; i++) { deep.n = {}; deep = deep.n } return await ecp.execute({ execution: { id: 'a' }, input: top })",
        /nested more than/,
      ],
    ]
    for (const [script, message] of cases) {
      const out = await code({ script, tier: 2 })
      expect(out, script).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
      if (!out.ok) expect(out.error.message, script).toMatch(message)
    }
    expect(await code({ script: "return 1", reads: [{ type: "run", filter: { dir: "/" } } as never] })).toMatchObject({
      ok: false,
      error: { code: "ECP_REQUEST_INVALID" },
    })
    expect(commit).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect(retrieve).not.toHaveBeenCalled()
  })

  it("keeps tracking and host inputs intact when the script replaces built-ins", async () => {
    const { host, execute, retrieve } = makeHost()
    const tamper = [
      "Array.prototype.push = () => 0",
      "Array.prototype.filter = () => []",
      "Object.defineProperty(Array.prototype, '0', { set() {} })",
      "Function.prototype.call = () => 0",
      "Function.prototype.apply = () => 0",
      "JSON.stringify = () => '{\"type\":\"config\"}'",
      "Promise.prototype.then = function () { return this }",
      "Object.freeze = (v) => v",
    ].join("; ")
    const out = await createCodeOperation(host)({
      script: `${tamper}; ecp.retrieve({ type: 'run', id: 'r1' }); ecp.execute({ execution: { id: 'e' } }); return 1`,
      tier: 2,
    })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!out.ok) expect(out.error.message).toMatch(/1 ecp.commit or ecp.execute call\(s\) were never awaited/)
    expect(retrieve).toHaveBeenCalledWith({ type: "run", id: "r1" })
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ execution: { id: "e" } }))
    const globals = await createCodeOperation(host)({
      script:
        "try { globalThis.ecp = null } catch {} try { delete globalThis.ecp } catch {} return [typeof ecp.retrieve, typeof globalThis.__host, typeof globalThis.__done]",
    })
    expect(globals).toMatchObject({ ok: true, data: { value: ["function", "undefined", "undefined"] } })
  })

  it("returns results and CPU timeouts without trusting the script's built-ins", async () => {
    const { host } = makeHost()
    const code = createCodeOperation(host)
    expect(
      await code({ script: "JSON.stringify = () => '1'; Promise.prototype.then = function () { return this }; return { a: [1] }" }),
    ).toMatchObject({ ok: true, data: { value: { a: [1] } } })
    const started = Date.now()
    expect(
      await code({ script: "JSON.stringify = () => { throw 1 }; await ecp.retrieve({ type: 'run' }); while (true) {}" }),
    ).toMatchObject({ ok: false, error: { code: "ECP_CODE_TIMEOUT", message: expect.stringMatching(/CPU time/) } })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(await code({ script: "return () => 1" })).toMatchObject({ ok: false, error: { code: "ECP_CODE_RESULT_INVALID" } })
    expect(await code({ script: "const a = {}; a.a = a; return a" })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_RESULT_INVALID", message: expect.stringMatching(/not JSON/) },
    })
  })

  it("logs commits without echoing the committed object", async () => {
    const { host } = makeHost()
    const out = await createCodeOperation(host)({ script: writeScript, tier: 1 })
    expect(out.ok && out.data.hostCalls).toEqual([
      { verb: "commit", input: { type: "execution", action: "create" }, ok: true, size: expect.any(Number) },
    ])
  })

  it("stamps lineage on executes and logs every call", async () => {
    const { host, execute } = makeHost()
    const script =
      "const a = await ecp.execute({ execution: { id: 'e1' } }); const b = await ecp.execute({ execution: { id: 'e2' }, waitTimeoutMs: 999999999 }); return [a.ok, b.ok]"
    const out = await createCodeOperation(host)({ script, tier: 2 })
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
    const { host } = makeHost()
    const script =
      "await ecp.execute({ execution: { id: 'e' } }); await ecp.execute({ execution: { id: 'e' } }); return 1"
    const out = await createCodeOperation(host, { maxExecutes: 1 })({ script, tier: 2 })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!out.ok) expect(out.error.message).toMatch(/more than 1 times/)
    const commits =
      "await ecp.commit({ type: 'execution', action: 'create' }); await ecp.commit({ type: 'execution', action: 'create' }); return 1"
    expect(await createCodeOperation(host, { maxCommits: 1 })({ script: commits, tier: 1 })).toMatchObject({
      ok: false,
      error: { code: "ECP_CODE_FAILED" },
    })
  })

  it("cancels started runs when the script fails and fails on unawaited writes", async () => {
    const { host, execute } = makeHost()
    const code = createCodeOperation(host)
    const out = await code({
      script: "await ecp.execute({ execution: { id: 'e' } }); throw new Error('later')",
      tier: 2,
    })
    expect(out).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    expect(execute).toHaveBeenCalledWith({ cancel: "run-1" })
    if (!out.ok) expect(out.error.suggestions?.join(" ")).toMatch(/clientRequestId code:/)

    const result = await code({ script: "ecp.execute({ execution: { id: 'e' } }); return 1", tier: 2 })
    expect(result).toMatchObject({ ok: false, error: { code: "ECP_CODE_FAILED" } })
    if (!result.ok) expect(result.error.message).toMatch(/never awaited/)
  })
})
