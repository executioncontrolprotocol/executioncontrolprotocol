import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  EXECUTION_ACCEPTS_NODE_ID,
  EXECUTION_RETURNS_NODE_ID,
  flowEdgeId,
  flowEdges,
  joinTargetIds,
  type ReactFlowFlowEdge,
} from "../../src/graph/index.js"

const echo = "@executioncontrolprotocol/test.echo"
const IN = EXECUTION_ACCEPTS_NODE_ID
const OUT = EXECUTION_RETURNS_NODE_ID

function step(id: string): Node {
  return { id, uses: echo, input: { value: id } }
}

function ifNode(id: string, then: Node[], otherwise?: Node[]): Node {
  return { type: "if", id, expression: "true", then, ...(otherwise ? { else: otherwise } : {}) }
}

function parallel(id: string, ...paths: Node[][]): Node {
  return { type: "parallel", id, paths }
}

function forEach(id: string, steps: Node[]): Node {
  return { type: "loop", id, mode: "forEach", as: "item", input: { items: [1] }, steps }
}

function manifest(steps: Node[], extra: Partial<ExecutionManifest> = {}): ExecutionManifest {
  return { schema: "@executioncontrolprotocol.execution", version: "2.0", steps, ...extra } as ExecutionManifest
}

const withOutputs = {
  execution: { returns: { type: "object", properties: { done: { type: "string" } } } },
} as unknown as Partial<ExecutionManifest>

/** `source/handle>target` per edge, in emission order. */
function lines(edges: readonly ReactFlowFlowEdge[]): string[] {
  return edges.map((edge) => `${edge.source}/${edge.sourceHandle}>${edge.target}`)
}

function find(edges: readonly ReactFlowFlowEdge[], source: string, handle: string, target: string): ReactFlowFlowEdge {
  const edge = edges.find((entry) => entry.id === flowEdgeId(source, handle, target))
  expect(edge, `${source}/${handle}>${target}`).toBeDefined()
  return edge!
}

describe("flowEdges: sequence", () => {
  it("chains Inputs to the first step and each step to the next", () => {
    const edges = flowEdges(manifest([step("a"), step("b"), step("c")]))
    expect(lines(edges)).toEqual([`${IN}/flow-then>a`, "a/flow-then>b", "b/flow-then>c"])
    expect(edges.every((edge) => edge.data.kind === "flow" && edge.targetHandle === "flow-do")).toBe(true)
    expect(edges.every((edge) => edge.data.tint === "sequence")).toBe(true)
    expect(edges.every((edge) => edge.data.joinTarget !== true)).toBe(true)
  })

  it("ends the chain at Outputs when the execution declares returns", () => {
    const edges = flowEdges(manifest([step("a"), step("b")], withOutputs))
    expect(lines(edges)).toEqual([`${IN}/flow-then>a`, "a/flow-then>b", `b/flow-then>${OUT}`])
  })

  it("draws no line off the last step when there are no returns", () => {
    const edges = flowEdges(manifest([step("a")]))
    expect(edges.some((edge) => edge.source === "a")).toBe(false)
  })

  it("joins Inputs straight to Outputs when there are no steps", () => {
    expect(lines(flowEdges(manifest([], withOutputs)))).toEqual([`${IN}/flow-then>${OUT}`])
  })

  it("draws nothing when there are no steps and no returns", () => {
    expect(flowEdges(manifest([]))).toEqual([])
  })

  it("is a pure function of the manifest", () => {
    const source = manifest([step("a"), ifNode("g", [step("t")], [step("e")]), step("z")], withOutputs)
    const snapshot = structuredClone(source)
    expect(flowEdges(source)).toEqual(flowEdges(source))
    expect(source).toEqual(snapshot)
  })

  it("gives every edge a unique id", () => {
    const edges = flowEdges(manifest([step("a"), ifNode("g", [], []), step("z")], withOutputs))
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(edges.length)
  })
})

describe("flowEdges: if", () => {
  const source = manifest([step("a"), ifNode("g", [step("t1"), step("t2")], [step("e")]), step("z")])
  const edges = flowEdges(source)

  it("starts each side at its own handle and sends the tails to the successor", () => {
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>a`,
      "a/flow-then>g",
      "g/flow-then>t1",
      "t1/flow-then>t2",
      "t2/flow-then>z",
      "g/flow-else>e",
      "e/flow-then>z",
    ])
  })

  it("has no line off the if itself", () => {
    expect(edges.some((edge) => edge.source === "g" && edge.sourceHandle === "flow-do")).toBe(false)
  })

  it("tints then green and else red, up to and including the line into the join", () => {
    expect(find(edges, "g", "flow-then", "t1").data.tint).toBe("then")
    expect(find(edges, "t1", "flow-then", "t2").data.tint).toBe("then")
    expect(find(edges, "t2", "flow-then", "z").data.tint).toBe("then")
    expect(find(edges, "g", "flow-else", "e").data.tint).toBe("else")
    expect(find(edges, "e", "flow-then", "z").data.tint).toBe("else")
    expect(find(edges, "a", "flow-then", "g").data.tint).toBe("sequence")
  })

  it("marks the successor as a join, and only the lines that arrive at it", () => {
    expect(joinTargetIds(edges)).toEqual(new Set(["z"]))
    expect(find(edges, "t2", "flow-then", "z").data.joinTarget).toBe(true)
    expect(find(edges, "e", "flow-then", "z").data.joinTarget).toBe(true)
    expect(find(edges, "a", "flow-then", "g").data.joinTarget).not.toBe(true)
  })

  it("draws an empty else straight from the else handle to the join", () => {
    const empty = flowEdges(manifest([ifNode("g", [step("t")], []), step("z")]))
    expect(lines(empty)).toContain("g/flow-else>z")
    expect(find(empty, "g", "flow-else", "z").data.tint).toBe("else")
    expect(find(empty, "g", "flow-else", "z").data.joinTarget).toBe(true)
  })

  it("treats a missing else like an empty else", () => {
    const missing = flowEdges(manifest([ifNode("g", [step("t")]), step("z")]))
    expect(lines(missing)).toEqual([`${IN}/flow-then>g`, "g/flow-then>t", "t/flow-then>z", "g/flow-else>z"])
  })

  it("draws an empty then straight from the then handle to the join", () => {
    const empty = flowEdges(manifest([ifNode("g", [], [step("e")]), step("z")]))
    expect(lines(empty)).toContain("g/flow-then>z")
    expect(find(empty, "g", "flow-then", "z").data.tint).toBe("then")
  })

  it("draws both handles to the join when both sides are empty", () => {
    const empty = flowEdges(manifest([ifNode("g", [], []), step("z")]))
    expect(lines(empty)).toEqual([`${IN}/flow-then>g`, "g/flow-then>z", "g/flow-else>z"])
  })

  it("joins at Outputs when the if is last in the root list", () => {
    const last = flowEdges(manifest([step("a"), ifNode("g", [step("t")], [step("e")])], withOutputs))
    expect(lines(last)).toEqual([
      `${IN}/flow-then>a`,
      "a/flow-then>g",
      "g/flow-then>t",
      `t/flow-then>${OUT}`,
      "g/flow-else>e",
      `e/flow-then>${OUT}`,
    ])
    expect(joinTargetIds(last)).toEqual(new Set([OUT]))
  })

  it("draws nothing past the sides when the if is last in the root list and there are no returns", () => {
    const last = flowEdges(manifest([ifNode("g", [step("t")], [step("e")])]))
    expect(lines(last)).toEqual([`${IN}/flow-then>g`, "g/flow-then>t", "g/flow-else>e"])
    expect(joinTargetIds(last).size).toBe(0)
  })
})

describe("flowEdges: nested if", () => {
  it("walks up to the outer join when the inner if is last in the outer side", () => {
    const edges = flowEdges(
      manifest([ifNode("outer", [ifNode("inner", [step("it")], [step("ie")])], [step("oe")]), step("z")]),
    )
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>outer`,
      "outer/flow-then>inner",
      "inner/flow-then>it",
      "it/flow-then>z",
      "inner/flow-else>ie",
      "ie/flow-then>z",
      "outer/flow-else>oe",
      "oe/flow-then>z",
    ])
    expect(joinTargetIds(edges)).toEqual(new Set(["z"]))
  })

  it("tints each side line by the if that owns it", () => {
    const edges = flowEdges(
      manifest([ifNode("outer", [ifNode("inner", [step("it")], [step("ie")])], [step("oe")]), step("z")]),
    )
    expect(find(edges, "outer", "flow-then", "inner").data.tint).toBe("then")
    expect(find(edges, "inner", "flow-then", "it").data.tint).toBe("then")
    expect(find(edges, "inner", "flow-else", "ie").data.tint).toBe("else")
    expect(find(edges, "outer", "flow-else", "oe").data.tint).toBe("else")
  })

  it("uses its own successor when the inner if is followed by a sibling", () => {
    const edges = flowEdges(
      manifest([ifNode("outer", [ifNode("inner", [step("it")], [step("ie")]), step("after")], [step("oe")]), step("z")]),
    )
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>outer`,
      "outer/flow-then>inner",
      "inner/flow-then>it",
      "it/flow-then>after",
      "inner/flow-else>ie",
      "ie/flow-then>after",
      "after/flow-then>z",
      "outer/flow-else>oe",
      "oe/flow-then>z",
    ])
    expect(joinTargetIds(edges)).toEqual(new Set(["after", "z"]))
  })

  it("draws an empty inner side to the outer join when the inner if is last", () => {
    const edges = flowEdges(manifest([ifNode("outer", [ifNode("inner", [step("it")], [])], [step("oe")]), step("z")]))
    expect(lines(edges)).toContain("inner/flow-else>z")
  })
})

describe("flowEdges: parallel", () => {
  const source = manifest([
    step("a"),
    parallel("fan", [step("p1")], [step("p2a"), step("p2b")], [step("p3")]),
    step("z"),
  ])
  const edges = flowEdges(source)

  it("starts every path at its handle and joins every tail at the successor", () => {
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>a`,
      "a/flow-then>fan",
      "fan/flow-path-1>p1",
      "p1/flow-then>z",
      "fan/flow-path-2>p2a",
      "p2a/flow-then>p2b",
      "p2b/flow-then>z",
      "fan/flow-path-3>p3",
      "p3/flow-then>z",
    ])
  })

  it("draws paths grey and marks the successor as the join", () => {
    expect(edges.filter((edge) => edge.source !== IN).every((edge) => edge.data.tint !== "then")).toBe(true)
    expect(find(edges, "fan", "flow-path-2", "p2a").data.tint).toBe("parallel")
    expect(joinTargetIds(edges)).toEqual(new Set(["z"]))
  })

  it("draws an empty path straight from its handle to the join", () => {
    const empty = flowEdges(manifest([parallel("fan", [step("p1")], []), step("z")]))
    expect(lines(empty)).toContain("fan/flow-path-2>z")
  })

  it("joins at Outputs when the parallel is last in the root list", () => {
    const last = flowEdges(manifest([parallel("fan", [step("p1")], [step("p2")])], withOutputs))
    expect(lines(last)).toContain(`p1/flow-then>${OUT}`)
    expect(lines(last)).toContain(`p2/flow-then>${OUT}`)
  })

  it("walks up to the enclosing if join when the parallel is last in a side", () => {
    const nested = flowEdges(manifest([ifNode("g", [parallel("fan", [step("p1")], [step("p2")])], [step("e")]), step("z")]))
    expect(lines(nested)).toContain("p1/flow-then>z")
    expect(lines(nested)).toContain("p2/flow-then>z")
    expect(find(nested, "p1", "flow-then", "z").data.tint).toBe("then")
    expect(find(nested, "fan", "flow-path-1", "p1").data.tint).toBe("parallel")
  })
})

describe("flowEdges: loop", () => {
  it("starts the body at each, and sends the loop's own then to the successor", () => {
    const edges = flowEdges(manifest([forEach("each", [step("b1"), step("b2")]), step("z")]))
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>each`,
      "each/flow-each>b1",
      "b1/flow-then>b2",
      "each/flow-then>z",
    ])
    expect(find(edges, "each", "flow-each", "b1").data.tint).toBe("loop")
    expect(find(edges, "b1", "flow-then", "b2").data.tint).toBe("loop")
  })

  it("keeps the loop's own then grey", () => {
    const edges = flowEdges(manifest([forEach("each", [step("b1")]), step("z")]))
    expect(find(edges, "each", "flow-then", "z").data.tint).toBe("sequence")
  })

  it("never lets the last body node join anything outside the loop", () => {
    const edges = flowEdges(manifest([forEach("each", [step("b1")]), step("z")], withOutputs))
    expect(edges.some((edge) => edge.source === "b1")).toBe(false)
    expect(lines(edges)).toContain(`z/flow-then>${OUT}`)
  })

  it("draws the loop's then to Outputs when the loop is last in the root list", () => {
    const edges = flowEdges(manifest([forEach("each", [step("b1")])], withOutputs))
    expect(lines(edges)).toContain(`each/flow-then>${OUT}`)
  })

  it("draws no body line and no then when an empty loop is last without returns", () => {
    const edges = flowEdges(manifest([forEach("each", [])]))
    expect(lines(edges)).toEqual([`${IN}/flow-then>each`])
  })

  it("stops the join walk-up at the loop body: an if last in the body has no join", () => {
    const edges = flowEdges(manifest([forEach("each", [ifNode("g", [step("t")], [step("e")])]), step("z")]))
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>each`,
      "each/flow-each>g",
      "g/flow-then>t",
      "g/flow-else>e",
      "each/flow-then>z",
    ])
    expect(joinTargetIds(edges).size).toBe(0)
  })

  it("joins an if inside a loop body to the next body step when it is not last", () => {
    const edges = flowEdges(manifest([forEach("each", [ifNode("g", [step("t")], [step("e")]), step("ship")])]))
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>each`,
      "each/flow-each>g",
      "g/flow-then>t",
      "t/flow-then>ship",
      "g/flow-else>e",
      "e/flow-then>ship",
    ])
    expect(joinTargetIds(edges)).toEqual(new Set(["ship"]))
  })

  it("keeps a loop body indigo on an if side, and tints the loop's then with the side into the join", () => {
    const edges = flowEdges(manifest([ifNode("g", [forEach("each", [step("b1"), step("b2")])], [step("e")]), step("z")]))
    expect(find(edges, "each", "flow-each", "b1").data.tint).toBe("loop")
    expect(find(edges, "b1", "flow-then", "b2").data.tint).toBe("loop")
    expect(find(edges, "each", "flow-then", "z").data.tint).toBe("then")
  })

  it("tints a loop's then by the list it sits in: side, loop body or main flow", () => {
    const notLast = flowEdges(manifest([ifNode("g", [step("t")], [forEach("each", [step("b")]), step("e2")]), step("z")]))
    expect(find(notLast, "each", "flow-then", "e2").data.tint).toBe("else")
    const nested = flowEdges(manifest([forEach("outer", [forEach("inner", [step("b")]), step("after")])]))
    expect(find(nested, "inner", "flow-then", "after").data.tint).toBe("loop")
    const root = flowEdges(manifest([forEach("each", [step("b")]), step("z")]))
    expect(find(root, "each", "flow-then", "z").data.tint).toBe("sequence")
  })

  it("walks a loop that is last in an if side up to the if's join", () => {
    const edges = flowEdges(manifest([ifNode("g", [forEach("each", [step("b1")])], [step("e")]), step("z")]))
    expect(lines(edges)).toContain("each/flow-then>z")
  })

  it("handles a loop inside a parallel path", () => {
    const edges = flowEdges(manifest([parallel("fan", [forEach("each", [step("b1")])], [step("p2")]), step("z")]))
    expect(lines(edges)).toContain("fan/flow-path-1>each")
    expect(lines(edges)).toContain("each/flow-each>b1")
    expect(lines(edges)).toContain("each/flow-then>z")
    expect(find(edges, "each", "flow-each", "b1").data.tint).toBe("loop")
  })
})

describe("flowEdges: detached roots", () => {
  it("walks each detached root as its own list with no join and no Inputs line", () => {
    const edges = flowEdges(
      manifest([step("a")], {
        detached: [step("d1"), ifNode("dg", [step("dt")], [step("de")])],
        ...withOutputs,
      }),
    )
    expect(lines(edges)).toEqual([
      `${IN}/flow-then>a`,
      `a/flow-then>${OUT}`,
      "dg/flow-then>dt",
      "dg/flow-else>de",
    ])
    expect(edges.some((edge) => edge.target === "d1" || edge.source === "d1")).toBe(false)
    expect(joinTargetIds(edges).size).toBe(0)
  })

  it("never joins a detached chain to the main chain", () => {
    const edges = flowEdges(manifest([step("a"), step("b")], { detached: [step("d")] }))
    expect(edges.every((edge) => edge.source !== "d" && edge.target !== "d")).toBe(true)
  })
})

describe("flowEdges: pattern examples", () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const patternsDir = path.resolve(here, "../../../../examples/patterns")
  const names = readdirSync(patternsDir).filter((name) => name.endsWith(".ecp.json")).sort()

  it.each(names)("%s: every edge targets a flow-do handle and ids are unique", (name) => {
    const edges = flowEdges(JSON.parse(readFileSync(path.join(patternsDir, name), "utf8")) as ExecutionManifest)
    expect(edges.length).toBeGreaterThan(0)
    expect(edges.every((edge) => edge.targetHandle === "flow-do")).toBe(true)
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(edges.length)
  })

  it("tints nested-foreach-branch: side colours into the join, nested structures in their own colours", () => {
    const edges = flowEdges(
      JSON.parse(readFileSync(path.join(patternsDir, "nested-foreach-branch.ecp.json"), "utf8")) as ExecutionManifest,
    )
    const tint = (source: string, handle: string, target: string) => find(edges, source, handle, target).data.tint
    expect(tint("shipping", "flow-then", "express-prep")).toBe("then")
    expect(tint("express-prep", "flow-path-1", "pick")).toBe("parallel")
    expect(tint("pick", "flow-then", "ship")).toBe("then")
    expect(tint("label-print", "flow-then", "ship")).toBe("then")
    expect(tint("shipping", "flow-else", "batch-wait")).toBe("else")
    expect(tint("batch-wait", "flow-each", "slot")).toBe("loop")
    expect(tint("batch-wait", "flow-then", "ship")).toBe("else")
    expect(tint("each-order", "flow-then", "notify")).toBe("sequence")
  })

  it("if-in-loop: the if joins at Ship, Ship ends the body, the loop continues to Notify", () => {
    const edges = flowEdges(JSON.parse(readFileSync(path.join(patternsDir, "if-in-loop.ecp.json"), "utf8")) as ExecutionManifest)
    expect(lines(edges)).toEqual(
      expect.arrayContaining([
        "each-order/flow-each>express",
        "express/flow-then>pick-fast",
        "pick-fast/flow-then>ship",
        "express/flow-else>pick-standard",
        "pick-standard/flow-then>ship",
        "each-order/flow-then>notify",
      ]),
    )
    expect(edges.some((edge) => edge.source === "ship")).toBe(false)
  })
})
