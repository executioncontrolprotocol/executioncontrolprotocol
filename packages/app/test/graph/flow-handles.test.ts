import { describe, expect, it } from "vitest"
import {
  FLOW_DO_HANDLE,
  FLOW_EACH_HANDLE,
  FLOW_ELSE_HANDLE,
  FLOW_THEN_HANDLE,
  flowPathHandle,
  flowPortsForNode,
  isDataHandle,
  isFlowHandle,
} from "../../src/graph/index.js"

const ids = (ports: Array<{ id: string }>): string[] => ports.map((port) => port.id)

describe("flow handle ids", () => {
  it("recognises flow handles by the flow- prefix", () => {
    for (const id of [FLOW_DO_HANDLE, FLOW_THEN_HANDLE, FLOW_ELSE_HANDLE, FLOW_EACH_HANDLE, flowPathHandle(3)]) {
      expect(isFlowHandle(id)).toBe(true)
      expect(isDataHandle(id)).toBe(false)
    }
  })

  it("does not take data port names for flow handles", () => {
    for (const id of ["output", "flowrate", "path-1", "then", "else", "item", "", null, undefined]) {
      expect(isFlowHandle(id)).toBe(false)
    }
    expect(isDataHandle("flowrate")).toBe(true)
  })

  it("numbers path handles from one", () => {
    expect(flowPathHandle(1)).toBe("flow-path-1")
    expect(flowPathHandle(12)).toBe("flow-path-12")
  })
})

describe("flowPortsForNode", () => {
  it("gives a step do in and then out", () => {
    const ports = flowPortsForNode({ type: "ecp-step", data: {} as never })
    expect(ids(ports.ins)).toEqual(["flow-do"])
    expect(ids(ports.outs)).toEqual(["flow-then"])
  })

  it("gives an if then and else outs with their tones", () => {
    const ports = flowPortsForNode({ type: "ecp-if", data: {} as never })
    expect(ids(ports.ins)).toEqual(["flow-do"])
    expect(ports.outs.map((port) => [port.id, port.tone])).toEqual([
      ["flow-then", "then"],
      ["flow-else", "else"],
    ])
  })

  it("gives a loop each and then outs", () => {
    const ports = flowPortsForNode({ type: "ecp-loop", data: {} as never })
    expect(ids(ports.outs)).toEqual(["flow-each", "flow-then"])
    expect(ports.outs[0]!.tone).toBe("each")
  })

  it("gives a parallel one path out per path, at least one", () => {
    expect(ids(flowPortsForNode({ type: "ecp-parallel", data: { pathCount: 3 } as never }).outs)).toEqual([
      "flow-path-1",
      "flow-path-2",
      "flow-path-3",
    ])
    expect(ids(flowPortsForNode({ type: "ecp-parallel", data: {} as never }).outs)).toEqual(["flow-path-1"])
  })

  it("gives Inputs a then out only and Outputs a do in only", () => {
    const accepts = flowPortsForNode({ type: "ecp-io", data: { kind: "accepts" } as never })
    expect(accepts.ins).toEqual([])
    expect(ids(accepts.outs)).toEqual(["flow-then"])
    const returns = flowPortsForNode({ type: "ecp-io", data: { kind: "returns" } as never })
    expect(ids(returns.ins)).toEqual(["flow-do"])
    expect(returns.outs).toEqual([])
  })

  it("gives an unknown node type no flow ports", () => {
    expect(flowPortsForNode({ type: "ecp-nope" as never, data: {} as never })).toEqual({ ins: [], outs: [] })
  })
})
