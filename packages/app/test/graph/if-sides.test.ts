import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  connectorDeletePreview,
  deleteConnector,
  executionToReactFlow,
  FLOW_EDIT_DEFERRED,
  flowEdges,
  ifSidesByNodeId,
  isFlowEdgeUntaken,
  isUntakenSide,
} from "../../src/graph/index.js"

const echo = "@executioncontrolprotocol/test.echo"
const step = (id: string): Node => ({ id, uses: echo, input: { value: id } })

const manifest = {
  schema: "@executioncontrolprotocol.execution",
  version: "2.0",
  steps: [
    {
      type: "if",
      id: "outer",
      expression: "true",
      then: [
        { type: "loop", id: "each", mode: "forEach", as: "i", input: { items: [] }, steps: [step("in-loop")] },
        { type: "if", id: "inner", expression: "true", then: [step("deep")], else: [] },
      ],
      else: [{ type: "parallel", id: "fan", paths: [[step("p1")], [step("p2")]] }],
    },
    step("after"),
  ],
  detached: [{ type: "if", id: "loose", expression: "true", then: [step("loose-then")] }],
} as ExecutionManifest

describe("ifSidesByNodeId", () => {
  const sides = ifSidesByNodeId(manifest)

  it("lists the sides a node sits under, outermost first, through loops and parallel paths", () => {
    expect(sides.get("in-loop")).toEqual([{ ifId: "outer", side: "then" }])
    expect(sides.get("deep")).toEqual([
      { ifId: "outer", side: "then" },
      { ifId: "inner", side: "then" },
    ])
    expect(sides.get("p1")).toEqual([{ ifId: "outer", side: "else" }])
    expect(sides.get("fan")).toEqual([{ ifId: "outer", side: "else" }])
  })

  it("leaves nodes outside every side absent, including an if itself at the root", () => {
    expect(sides.has("outer")).toBe(false)
    expect(sides.has("after")).toBe(false)
  })

  it("covers detached roots", () => {
    expect(sides.get("loose-then")).toEqual([{ ifId: "loose", side: "then" }])
  })

  it("is empty when there is no if", () => {
    expect(ifSidesByNodeId({ ...manifest, steps: [step("a")], detached: undefined } as ExecutionManifest).size).toBe(0)
  })
})

describe("isUntakenSide", () => {
  const sides = ifSidesByNodeId(manifest)

  it("is true only for the side that did not run", () => {
    expect(isUntakenSide(sides.get("in-loop"), { outer: "else" })).toBe(true)
    expect(isUntakenSide(sides.get("in-loop"), { outer: "then" })).toBe(false)
    expect(isUntakenSide(sides.get("p1"), { outer: "then" })).toBe(true)
  })

  it("is false when neither side ran, when the if has no choice yet, and for nodes outside every side", () => {
    expect(isUntakenSide(sides.get("in-loop"), { outer: null })).toBe(false)
    expect(isUntakenSide(sides.get("in-loop"), {})).toBe(false)
    expect(isUntakenSide(undefined, { outer: "then" })).toBe(false)
  })

  it("dims a node when any enclosing if took the other side", () => {
    expect(isUntakenSide(sides.get("deep"), { outer: "then", inner: "else" })).toBe(true)
    expect(isUntakenSide(sides.get("deep"), { outer: "else", inner: "then" })).toBe(true)
    expect(isUntakenSide(sides.get("deep"), { outer: "then", inner: "then" })).toBe(false)
  })
})

describe("isFlowEdgeUntaken", () => {
  const sides = ifSidesByNodeId(manifest)
  const edges = flowEdges(manifest)
  const dimmed = (choices: Record<string, "then" | "else" | null>): string[] =>
    edges
      .filter((edge) => isFlowEdgeUntaken(edge, sides, choices))
      .map((edge) => `${edge.source}/${edge.sourceHandle}>${edge.target}`)

  it("dims the untaken side's lines including the line into the join, and nothing else", () => {
    const out = dimmed({ outer: "then" })
    expect(out).toContain("outer/flow-else>fan")
    expect(out).toContain("fan/flow-path-1>p1")
    expect(out).toContain("p1/flow-then>after")
    expect(out).toContain("p2/flow-then>after")
    expect(out).not.toContain("outer/flow-then>each")
    expect(out.some((line) => line.startsWith("ecp:accepts"))).toBe(false)
  })

  it("dims the other side when else was taken", () => {
    const out = dimmed({ outer: "else" })
    expect(out).toContain("outer/flow-then>each")
    expect(out).toContain("each/flow-each>in-loop")
    expect(out).not.toContain("outer/flow-else>fan")
  })

  it("dims an empty side's own line from the if handle", () => {
    expect(dimmed({ inner: "then" })).toContain("inner/flow-else>after")
    expect(dimmed({ inner: "else" })).toContain("inner/flow-then>deep")
  })

  it("dims nothing when no if has a choice or neither side ran", () => {
    expect(dimmed({})).toEqual([])
    expect(dimmed({ outer: null, inner: null })).toEqual([])
  })

  it("does not take a step's then handle for an if side", () => {
    expect(dimmed({ after: "else" })).toEqual([])
  })
})

describe("flow lines are not editable yet", () => {
  const doc = executionToReactFlow(manifest)
  const flow = doc.edges.find((edge) => edge.data.kind === "flow")!

  it("refuses to delete a flow line and says why", () => {
    expect(deleteConnector(manifest, flow)).toMatchObject({ ok: false, reason: FLOW_EDIT_DEFERRED })
  })

  it("refuses a delete preview for a flow line", () => {
    expect(connectorDeletePreview(manifest, flow)).toMatchObject({ ok: false })
  })
})
