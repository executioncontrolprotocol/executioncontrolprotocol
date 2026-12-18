import { describe, expect, it, vi } from "vitest"
import { EXECUTE_DESCRIPTION } from "@executioncontrolprotocol/protocol/tool-descriptions"
import { ecpWebMcpTools, registerEcpWebMcpTools, type WebMcpOperations, type WebMcpTool } from "../../src/client/webmcp.js"

function ops(overrides: Partial<WebMcpOperations> = {}): WebMcpOperations {
  return {
    retrieve: vi.fn(async () => ({ ok: true as const, data: { type: "run", items: [] } })),
    execute: vi.fn(async () => ({ ok: true as const, data: { runId: "run-1", kind: "code" } })),
    commit: vi.fn(async () => ({ ok: true as const, data: { id: "e1", version: 1 } })),
    ...overrides,
  }
}

describe("WebMCP tools", () => {
  it("offer the relay's three tools with its descriptions, schemas and safety hints", () => {
    const tools = ecpWebMcpTools(ops())
    expect(tools.map((tool) => tool.name)).toEqual(["retrieve", "execute", "commit"])
    const execute = tools.find((tool) => tool.name === "execute") as WebMcpTool
    expect(execute.description).toBe(EXECUTE_DESCRIPTION)
    expect(execute.inputSchema).not.toHaveProperty("$schema")
    expect(execute.inputSchema).not.toHaveProperty("$id")
    expect(Object.keys((execute.inputSchema as { properties: object }).properties)).toContain("code")
    expect(tools.map((tool) => tool.annotations)).toEqual([
      { readOnlyHint: true },
      { consequentialHint: true },
      { consequentialHint: true },
    ])
  })

  it("forward calls to the host and return its envelope", async () => {
    const host = ops()
    const [retrieve, execute, commit] = ecpWebMcpTools(host) as [WebMcpTool, WebMcpTool, WebMcpTool]
    expect(await execute.execute({ code: { script: "return 1" } })).toEqual({ ok: true, data: { runId: "run-1", kind: "code" } })
    expect(host.execute).toHaveBeenCalledWith({ code: { script: "return 1" } })
    await retrieve.execute({ type: "run" })
    expect(host.retrieve).toHaveBeenCalledWith({ type: "run" })
    await commit.execute({ type: "execution", action: "delete", id: "e1", ifVersion: 1 })
    expect(host.commit).toHaveBeenCalledWith({ type: "execution", action: "delete", id: "e1", ifVersion: 1 })
  })

  it("turn thrown host failures into envelopes so the agent always gets an answer", async () => {
    const unreachable = Object.assign(new Error("The host could not be reached: offline"), { code: "ECP_HOST_UNAVAILABLE" })
    const [, execute] = ecpWebMcpTools(ops({ execute: async () => Promise.reject(unreachable) })) as WebMcpTool[]
    expect(await (execute as WebMcpTool).execute({})).toEqual({
      ok: false,
      error: { code: "ECP_HOST_UNAVAILABLE", message: "The host could not be reached: offline" },
    })
    const [retrieve] = ecpWebMcpTools(ops({ retrieve: async () => Promise.reject("odd") })) as WebMcpTool[]
    expect(await (retrieve as WebMcpTool).execute({})).toEqual({ ok: false, error: { code: "ECP_HOST_UNAVAILABLE", message: "odd" } })
  })

  it("register only when the browser has WebMCP, until the signal aborts", () => {
    const controller = new AbortController()
    expect(registerEcpWebMcpTools(undefined, ops(), controller.signal)).toBe(false)
    expect(registerEcpWebMcpTools({} as never, ops(), controller.signal)).toBe(false)
    const registerTool = vi.fn()
    expect(registerEcpWebMcpTools({ registerTool }, ops(), controller.signal)).toBe(true)
    expect(registerTool).toHaveBeenCalledTimes(3)
    expect(registerTool.mock.calls.every(([, options]) => options.signal === controller.signal)).toBe(true)
  })
})
