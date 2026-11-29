import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  documentBounds,
  documentMaxY,
  EXECUTION_ACCEPTS_NODE_ID,
  executionToReactFlow,
  nodeBodyMetrics,
  TREE_GAP_X,
  translateDocumentNodes,
  type ReactFlowDocument,
  type ReactFlowNode,
} from "../../src/graph/index.js"

const echo = "@executioncontrolprotocol/test.echo"
const patternsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../examples/patterns")
const patternNames = readdirSync(patternsDir).filter((name) => name.endsWith(".ecp.json")).sort()

function loadPattern(name: string): ExecutionManifest {
  return JSON.parse(readFileSync(path.join(patternsDir, name), "utf8")) as ExecutionManifest
}

function step(id: string): Node {
  return { id, uses: echo, input: { value: id } }
}

function manifestOf(...steps: Node[]): ExecutionManifest {
  return { schema: "@executioncontrolprotocol.execution", version: "2.0", steps } as ExecutionManifest
}

interface Box {
  x: number
  y: number
  width: number
  height: number
  cy: number
  right: number
  bottom: number
}

function boxes(doc: ReactFlowDocument): Map<string, Box> {
  const out = new Map<string, Box>()
  for (const node of doc.nodes) {
    const { width, height } = nodeBodyMetrics(node)
    out.set(node.id, {
      x: node.position.x,
      y: node.position.y,
      width,
      height,
      cy: node.position.y + height / 2,
      right: node.position.x + width,
      bottom: node.position.y + height,
    })
  }
  return out
}

function get(map: Map<string, Box>, id: string): Box {
  const box = map.get(id)
  expect(box, id).toBeDefined()
  return box!
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom
}

describe("tree layout: no overlap", () => {
  it.each(patternNames)("%s: no two nodes overlap", (name) => {
    const map = boxes(executionToReactFlow(loadPattern(name)))
    const ids = [...map.keys()]
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        expect(overlaps(map.get(ids[i]!)!, map.get(ids[j]!)!), `${ids[i]} vs ${ids[j]}`).toBe(false)
      }
    }
  })

  it.each(patternNames)("%s: node style carries the body metrics width and height", (name) => {
    for (const node of executionToReactFlow(loadPattern(name)).nodes) {
      const { width, height } = nodeBodyMetrics(node)
      expect(node.style?.width).toBe(width)
      expect(node.style?.height).toBe(height)
    }
  })
})

describe("tree layout: sequence and centerline", () => {
  it("puts Inputs, steps and Outputs on one horizontal line on branch", () => {
    const map = boxes(executionToReactFlow(loadPattern("branch.ecp.json")))
    const line = get(map, EXECUTION_ACCEPTS_NODE_ID).cy
    for (const id of ["start", "by-tier", "done"]) expect(Math.abs(get(map, id).cy - line), id).toBeLessThan(4)
  })

  it("lays a chain left to right with the standard gap", () => {
    const map = boxes(executionToReactFlow(manifestOf(step("a"), step("b"), step("c"))))
    expect(get(map, "a").right + TREE_GAP_X).toBe(get(map, "b").x)
    expect(get(map, "b").right + TREE_GAP_X).toBe(get(map, "c").x)
  })
})

describe("tree layout: if", () => {
  const doc = executionToReactFlow(loadPattern("if-in-loop.ecp.json"))
  const map = boxes(doc)

  it("puts then above the control and else below it", () => {
    const control = get(map, "express")
    expect(get(map, "pick-fast").cy).toBeLessThan(control.cy)
    expect(get(map, "pick-standard").cy).toBeGreaterThan(control.cy)
  })

  it("puts both sides to the right of the control, in one column", () => {
    const control = get(map, "express")
    expect(get(map, "pick-fast").x).toBeGreaterThan(control.right)
    expect(get(map, "pick-fast").x).toBe(get(map, "pick-standard").x)
  })

  it("puts the join (the successor) on the centerline, right of both sides", () => {
    const control = get(map, "express")
    const ship = get(map, "ship")
    expect(ship.x).toBeGreaterThan(get(map, "pick-fast").right)
    expect(ship.x).toBeGreaterThan(get(map, "pick-standard").right)
    expect(Math.abs(ship.cy - control.cy)).toBeLessThan(2)
  })

  it("keeps the if-in-loop body to the right of the loop, and the loop's successor right of the body", () => {
    const loop = get(map, "each-order")
    expect(get(map, "express").x).toBeGreaterThan(loop.right)
    expect(get(map, "notify").x).toBeGreaterThan(get(map, "ship").right)
  })

  it("takes no row for an empty side: a lone then goes above the control", () => {
    const lone = boxes(executionToReactFlow(manifestOf({ type: "if", id: "g", expression: "true", then: [step("t")] }, step("z"))))
    expect(get(lone, "t").cy).toBeLessThan(get(lone, "g").cy)
    expect(Math.abs(get(lone, "z").cy - get(lone, "g").cy)).toBeLessThan(2)
  })

  it("puts a lone else below the control", () => {
    const lone = boxes(
      executionToReactFlow(manifestOf({ type: "if", id: "g", expression: "true", then: [], else: [step("e")] }, step("z"))),
    )
    expect(get(lone, "e").cy).toBeGreaterThan(get(lone, "g").cy)
  })

  it("takes no sides at all when both sides are empty, and still lays the successor out", () => {
    const empty = boxes(executionToReactFlow(manifestOf({ type: "if", id: "g", expression: "true", then: [] }, step("z"))))
    expect(get(empty, "z").x).toBeGreaterThan(get(empty, "g").right)
    expect(Math.abs(get(empty, "z").cy - get(empty, "g").cy)).toBeLessThan(2)
  })

  it("reserves more room between sides that hold nested controls", () => {
    const nestedDoc = executionToReactFlow(loadPattern("branch.ecp.json"))
    const nested = boxes(nestedDoc)
    const outer = get(nested, "by-tier")
    expect(get(nested, "gold-offer").cy).toBeLessThan(outer.cy)
    expect(get(nested, "by-tier-silver").cy).toBeGreaterThan(outer.cy)
    expect(get(nested, "silver-offer").cy).toBeLessThan(get(nested, "by-tier-silver").cy)
    expect(get(nested, "default-offer").cy).toBeGreaterThan(get(nested, "by-tier-silver").cy)
  })
})

describe("tree layout: parallel", () => {
  it("stacks three paths with the middle one on the centerline and the join after them", () => {
    const map = boxes(executionToReactFlow(loadPattern("parallel.ecp.json")))
    const fan = get(map, "research")
    const paths = ["search-web", "search-docs", "search-issues"].map((id) => get(map, id))
    expect(paths[0]!.cy).toBeLessThan(paths[1]!.cy)
    expect(paths[1]!.cy).toBeLessThan(paths[2]!.cy)
    expect(Math.abs(paths[1]!.cy - fan.cy)).toBeLessThan(2)
    for (const box of paths) expect(box.x).toBeGreaterThan(fan.right)
    const summary = get(map, "summary")
    for (const box of paths) expect(summary.x).toBeGreaterThan(box.right)
    expect(Math.abs(summary.cy - fan.cy)).toBeLessThan(2)
  })

  it("places two paths symmetrically around the centerline", () => {
    const map = boxes(
      executionToReactFlow(manifestOf({ type: "parallel", id: "fan", paths: [[step("p1")], [step("p2")]] }, step("z"))),
    )
    const fan = get(map, "fan")
    expect(fan.cy - get(map, "p1").cy).toBeCloseTo(get(map, "p2").cy - fan.cy, 5)
  })

  it("keeps every path of a nested parallel clear of the others", () => {
    const map = boxes(executionToReactFlow(loadPattern("nested-parallel.ecp.json")))
    const work = get(map, "work")
    expect(get(map, "depth").cy).toBeLessThan(work.cy + 1)
    expect(get(map, "each-file").cy).toBeGreaterThan(get(map, "depth").cy)
  })
})

describe("tree layout: loop", () => {
  it("puts the body to the right of the loop and the loop's successor right of the body", () => {
    const map = boxes(executionToReactFlow(loadPattern("loop-foreach.ecp.json")))
    const loop = get(map, "each-name")
    const greet = get(map, "greet")
    const report = get(map, "report")
    expect(greet.x).toBeGreaterThan(loop.right)
    expect(report.x).toBeGreaterThan(greet.right)
    expect(Math.abs(greet.cy - loop.cy)).toBeLessThan(2)
  })

  it("lays an empty loop as a single node followed directly by the successor", () => {
    const map = boxes(
      executionToReactFlow(manifestOf({ type: "loop", id: "L", mode: "forEach", as: "i", input: { items: [] }, steps: [] }, step("z"))),
    )
    expect(get(map, "z").x).toBe(get(map, "L").right + TREE_GAP_X)
  })
})

describe("tree layout: detached roots", () => {
  it("stacks each detached root below the main tree", () => {
    const doc = executionToReactFlow({ ...manifestOf(step("a"), step("b")), detached: [step("d1"), step("d2")] })
    const map = boxes(doc)
    const mainBottom = Math.max(get(map, "a").bottom, get(map, "b").bottom, get(map, EXECUTION_ACCEPTS_NODE_ID).bottom)
    expect(get(map, "d1").y).toBeGreaterThan(mainBottom)
    expect(get(map, "d2").y).toBeGreaterThan(get(map, "d1").bottom)
  })
})

describe("document helpers", () => {
  const nodes: ReactFlowNode[] = [
    { id: "a", type: "ecp-step", position: { x: 10, y: 20 }, style: { width: 230 }, data: { inputs: [], outputs: [] } as never },
    { id: "b", type: "ecp-step", position: { x: 300, y: 50 }, style: { width: 230 }, data: { inputs: [], outputs: [] } as never },
  ]

  it("documentBounds spans every node with its body size", () => {
    const bounds = documentBounds(nodes)
    const { height } = nodeBodyMetrics(nodes[1]!)
    expect(bounds).toEqual({ minX: 10, minY: 20, maxX: 300 + 230, maxY: 50 + height })
  })

  it("documentMaxY is the bottom edge, and zero for an empty document", () => {
    expect(documentMaxY(nodes)).toBe(documentBounds(nodes).maxY)
    expect(documentMaxY([])).toBe(0)
  })

  it("translateDocumentNodes shifts every node and leaves the input untouched", () => {
    const doc: ReactFlowDocument = { nodes, edges: [] }
    const moved = translateDocumentNodes(doc, 5, -7)
    expect(moved.nodes.map((n) => n.position)).toEqual([
      { x: 15, y: 13 },
      { x: 305, y: 43 },
    ])
    expect(nodes[0]!.position).toEqual({ x: 10, y: 20 })
  })
})
