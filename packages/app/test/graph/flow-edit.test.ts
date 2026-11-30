import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  EXECUTION_ACCEPTS_NODE_ID,
  EXECUTION_RETURNS_NODE_ID,
  FLOW_DO_HANDLE,
  FLOW_EACH_HANDLE,
  FLOW_ELSE_HANDLE,
  FLOW_IF_THEN_HANDLE,
  FLOW_PATH_HANDLE_PREFIX,
  FLOW_THEN_HANDLE,
  placementForFlowOrigin,
  autoFlowParamsForAttach,
  connectFlow,
  connectInputAndAttach,
  deleteFlow,
  executionToReactFlow,
  flowConnectionRefusal,
  flowDeletePreview,
  flowEdgeAtPointInDocument,
  flowEdgeId,
  flowEdges,
  FLOW_EDIT_CYCLE,
  FLOW_EDIT_DETACHED,
  FLOW_EDIT_HANDLE,
  FLOW_EDIT_IO,
  FLOW_EDIT_LAST_STEP,
  FLOW_EDIT_SELF,
  hasIncomingFlow,
} from "../../src/graph/index.js"

const echo = "@executioncontrolprotocol/test.echo"

function step(id: string): Node {
  return { id, uses: echo, as: id.replace(/-/g, "_") }
}

function manifest(steps: Node[], extra: Partial<ExecutionManifest> = {}): ExecutionManifest {
  return { schema: "@executioncontrolprotocol.execution", version: "2.0", steps, ...extra } as ExecutionManifest
}

describe("connectFlow", () => {
  it("inserts after a step via then", () => {
    const base = manifest([step("a"), step("b"), step("c")])
    const result = connectFlow(base, { sourceId: "a", sourceHandle: FLOW_THEN_HANDLE, targetId: "c" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.steps.map((node) => node.id)).toEqual(["a", "c", "b"])
  })

  it("starts an else side from the if else handle", () => {
    const base = manifest([
      { type: "if", id: "g", expression: "true", then: [step("yes")], else: [step("no")] },
      step("done"),
    ])
    const detached = step("shy")
    const withDetached = { ...base, detached: [detached] }
    const result = connectFlow(withDetached, {
      sourceId: "g",
      sourceHandle: FLOW_ELSE_HANDLE,
      targetId: "shy",
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const gate = result.manifest.steps[0]!
    expect(gate.type).toBe("if")
    if (gate.type !== "if") return
    expect(gate.else?.map((node) => node.id)).toEqual(["shy", "no"])
    expect(result.manifest.detached).toBeUndefined()
  })

  it("inserts into an empty loop body via each", () => {
    const base = manifest([
      {
        type: "loop",
        id: "each",
        mode: "forEach",
        as: "item",
        input: { items: { $ref: "state.items" } },
        steps: [],
      },
      step("after"),
    ])
    const withDetached = { ...base, detached: [step("body")] }
    const result = connectFlow(withDetached, {
      sourceId: "each",
      sourceHandle: FLOW_EACH_HANDLE,
      targetId: "body",
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const loop = result.manifest.steps[0]!
    expect(loop.type).toBe("loop")
    if (loop.type !== "loop") return
    expect(loop.steps.map((node) => node.id)).toEqual(["body"])
  })

  it("replaces an occupied do by moving the chain", () => {
    const base = manifest([step("a"), step("b"), step("c")])
    const result = connectFlow(base, { sourceId: "a", sourceHandle: FLOW_THEN_HANDLE, targetId: "b" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.steps.map((node) => node.id)).toEqual(["a", "b", "c"])
    expect(flowEdges(result.manifest).filter((edge) => edge.target === "b")).toHaveLength(1)
    expect(flowEdges(result.manifest).find((edge) => edge.target === "b")?.source).toBe("a")
  })

  it("refuses Outputs do as a target: its line always follows the last step", () => {
    const base = manifest(
      [{ type: "if", id: "g", expression: "true", then: [step("yes")] }],
      {
        execution: { returns: { type: "object", properties: {} } },
      } as Partial<ExecutionManifest>,
    )
    const withDetached = { ...base, detached: [step("tail")] }
    expect(
      connectFlow(withDetached, { sourceId: "g", sourceHandle: FLOW_IF_THEN_HANDLE, targetId: EXECUTION_RETURNS_NODE_ID }),
    ).toMatchObject({ ok: false, reason: FLOW_EDIT_IO })
  })

  it("moves a detached root alone, leaving the detached entries after it", () => {
    const base = manifest([step("a")], { detached: [step("x"), step("y")] })
    const result = connectFlow(base, { sourceId: "a", sourceHandle: FLOW_THEN_HANDLE, targetId: "x" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.steps.map((node) => node.id)).toEqual(["a", "x"])
    expect(result.manifest.detached?.map((node) => node.id)).toEqual(["y"])
  })

  it("drops an else emptied by a move at any depth", () => {
    const inner: Node = { type: "if", id: "inner", expression: "true", then: [step("t")], else: [step("e")] }
    const base = manifest([
      { type: "loop", id: "each", mode: "for", as: "i", input: { count: 2 }, steps: [inner, step("body-end")] },
      step("after"),
    ])
    const result = connectFlow(base, { sourceId: "after", sourceHandle: FLOW_THEN_HANDLE, targetId: "e" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const loop = result.manifest.steps[0]!
    if (loop.type !== "loop") throw new Error("expected loop")
    const moved = loop.steps[0]!
    if (moved.type !== "if") throw new Error("expected if")
    expect("else" in moved).toBe(false)
    expect(result.manifest.steps.map((node) => node.id)).toEqual(["each", "after", "e"])
  })
})

describe("deleteFlow", () => {
  it("detaches a join suffix", () => {
    const base = manifest([
      { type: "if", id: "g", expression: "true", then: [step("yes")], else: [step("no")] },
      step("join"),
      step("tail"),
    ])
    const edge = flowEdges(base).find((entry) => entry.data.joinTarget)!
    const result = deleteFlow(base, edge)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.steps.map((node) => node.id)).toEqual(["g"])
    expect(result.manifest.detached?.map((node) => node.id)).toEqual(["join", "tail"])
  })

  it("refuses deleting the only root step incoming from Inputs", () => {
    const base = manifest([step("only")])
    const edge = flowEdges(base)[0]!
    expect(deleteFlow(base, edge)).toMatchObject({ ok: false, reason: FLOW_EDIT_LAST_STEP })
  })
})

describe("flowConnectionRefusal", () => {
  const base = manifest([step("a"), step("b")])

  it("refuses Inputs as target", () => {
    expect(
      flowConnectionRefusal(base, {
        source: "a",
        target: EXECUTION_ACCEPTS_NODE_ID,
        sourceHandle: FLOW_THEN_HANDLE,
        targetHandle: FLOW_DO_HANDLE,
      }),
    ).toBe(FLOW_EDIT_IO)
  })

  it("refuses self and cycle", () => {
    expect(
      flowConnectionRefusal(base, {
        source: "a",
        target: "a",
        sourceHandle: FLOW_THEN_HANDLE,
        targetHandle: FLOW_DO_HANDLE,
      }),
    ).toBe(FLOW_EDIT_SELF)
    expect(
      flowConnectionRefusal(base, {
        source: "a",
        target: "b",
        sourceHandle: FLOW_THEN_HANDLE,
        targetHandle: FLOW_DO_HANDLE,
      }),
    ).not.toBe(FLOW_EDIT_CYCLE)
    const nested = manifest([
      {
        type: "if",
        id: "g",
        expression: "true",
        then: [step("inner")],
      },
    ])
    expect(
      flowConnectionRefusal(nested, {
        source: "inner",
        target: "g",
        sourceHandle: FLOW_THEN_HANDLE,
        targetHandle: FLOW_DO_HANDLE,
      }),
    ).toBe(FLOW_EDIT_CYCLE)
  })

  it("refuses detached roots drawing out", () => {
    const withDetached = { ...base, detached: [step("off")] }
    expect(
      flowConnectionRefusal(withDetached, {
        source: "off",
        target: "b",
        sourceHandle: FLOW_THEN_HANDLE,
        targetHandle: FLOW_DO_HANDLE,
      }),
    ).toBe(FLOW_EDIT_DETACHED)
  })

  it("refuses invalid handles", () => {
    expect(
      flowConnectionRefusal(base, {
        source: "a",
        target: "b",
        sourceHandle: "flow-do",
        targetHandle: FLOW_DO_HANDLE,
      }),
    ).toBe(FLOW_EDIT_HANDLE)
  })
})

describe("auto-flow with connectInputAndAttach", () => {
  it("wires data and flow from Inputs", () => {
    const withDetached = {
      ...manifest([step("after")], {
        execution: { accepts: { type: "object", properties: { seed: { type: "string" } } } },
      } as Partial<ExecutionManifest>),
      detached: [{ ...step("off"), accepts: { type: "object", properties: { value: { type: "string" } } } }],
    }
    const wired = connectInputAndAttach(withDetached, {
      sourceNodeId: EXECUTION_ACCEPTS_NODE_ID,
      sourceHandle: "seed",
      targetStepId: "off",
      targetHandle: "value",
    })
    expect(wired.ok).toBe(true)
    if (!wired.ok) return
    expect(wired.manifest.steps[0]?.id).toBe("off")
    expect(hasIncomingFlow(wired.manifest, "off")).toBe(true)
  })

  it("skips auto-flow when do already has a line", () => {
    const base = manifest([step("a"), step("b")], {
      execution: { accepts: { type: "object", properties: { seed: { type: "string" } } } },
    } as Partial<ExecutionManifest>)
    expect(hasIncomingFlow(base, "b")).toBe(true)
    expect(
      autoFlowParamsForAttach(base, EXECUTION_ACCEPTS_NODE_ID, "seed", "b"),
    ).toBeUndefined()
  })
})

describe("flowDeletePreview", () => {
  it("refuses deleting the sole root step", () => {
    const base = manifest([step("only")])
    const edge = flowEdges(base)[0]!
    expect(flowDeletePreview(base, edge).ok).toBe(false)
  })
})

describe("flowEdgeAtPointInDocument", () => {
  it("misses when the pointer is far from any line", () => {
    const base = manifest([step("a"), step("b")])
    const encoded = executionToReactFlow(base)
    const lines = flowEdges(base)
    const hit = flowEdgeAtPointInDocument(encoded, lines, { x: -5000, y: -5000 })
    expect(hit).toBeUndefined()
  })
})

describe("autoFlowParamsForAttach structure sources", () => {
  it("does not auto-flow from an if header", () => {
    const base = manifest([
      { type: "if", id: "g", expression: "true", then: [step("x")] },
      step("off"),
    ])
    expect(autoFlowParamsForAttach(base, "g", "order", "off")).toBeUndefined()
  })
})

describe("flowEdgeId", () => {
  it("matches derived edges after edits", () => {
    const base = manifest([step("a"), step("b")])
    const edge = flowEdges(base)[0]!
    expect(edge.id).toBe(flowEdgeId(edge.source, edge.sourceHandle!, edge.target))
  })
})

describe("placementForFlowOrigin", () => {
  it("maps each flow out handle and refuses do", () => {
    const base = manifest([
      step("a"),
      {
        type: "loop",
        id: "each-order",
        mode: "forEach",
        as: "order",
        input: { items: { $ref: "state.orders" } },
        steps: [step("body")],
      },
      {
        type: "if",
        id: "gate",
        expression: "true",
        then: [step("t")],
        else: [step("e")],
      },
      {
        type: "parallel",
        id: "fan",
        paths: [[step("p1")], [step("p2")]],
      },
    ])
    expect(placementForFlowOrigin(base, EXECUTION_ACCEPTS_NODE_ID, FLOW_THEN_HANDLE)).toEqual({
      kind: "before",
      nodeId: "a",
    })
    expect(placementForFlowOrigin(base, "a", FLOW_THEN_HANDLE)).toEqual({ kind: "after", nodeId: "a" })
    expect(placementForFlowOrigin(base, "each-order", FLOW_THEN_HANDLE)).toEqual({ kind: "after", nodeId: "each-order" })
    expect(placementForFlowOrigin(base, "each-order", FLOW_EACH_HANDLE)).toEqual({ kind: "loop-body", loopId: "each-order" })
    expect(placementForFlowOrigin(base, "gate", FLOW_IF_THEN_HANDLE)).toEqual({ kind: "then-side", ifId: "gate" })
    expect(placementForFlowOrigin(base, "gate", FLOW_ELSE_HANDLE)).toEqual({ kind: "else-side", ifId: "gate" })
    expect(placementForFlowOrigin(base, "fan", `${FLOW_PATH_HANDLE_PREFIX}2`)).toEqual({
      kind: "path-side",
      parallelId: "fan",
      pathIndex: 1,
    })
    expect(placementForFlowOrigin(base, "ship", FLOW_DO_HANDLE)).toBeUndefined()
    expect(placementForFlowOrigin(base, "missing", FLOW_THEN_HANDLE)).toBeUndefined()
  })

  it("uses top when Inputs then has no steps", () => {
    const empty = manifest([])
    expect(placementForFlowOrigin(empty, EXECUTION_ACCEPTS_NODE_ID, FLOW_THEN_HANDLE)).toEqual({ kind: "top" })
  })
})