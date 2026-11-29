import { describe, expect, it } from "vitest"
import {
  parsePositionOverrides,
  placeWithOverrides,
  positionStorageKey,
  prunePositionOverrides,
} from "../../src/graph/positions.js"
import type { ReactFlowDocument, ReactFlowNode } from "../../src/graph/types.js"

function step(id: string, x: number, y: number): ReactFlowNode {
  return {
    id,
    type: "ecp-step",
    position: { x, y },
    style: { width: 260 },
    data: { label: id, uses: "test", inputs: [], outputs: [] },
  }
}

describe("positionStorageKey", () => {
  it("builds path and id keys", () => {
    expect(positionStorageKey({ kind: "path", path: "/tmp/a.ecp.json" })).toBe(
      "ecp.app.positions.v1:path:/tmp/a.ecp.json",
    )
    expect(positionStorageKey({ kind: "id", id: "exec_1" })).toBe("ecp.app.positions.v1:id:exec_1")
  })
})

describe("parsePositionOverrides", () => {
  it("keeps valid points", () => {
    expect(parsePositionOverrides(JSON.stringify({ a: { x: 1, y: 2 } }))).toEqual({ a: { x: 1, y: 2 } })
  })

  it("returns empty for malformed payloads", () => {
    for (const raw of [null, "", "{", "[]", "null", '{"a":{"x":1}}', '{"a":{"x":1,"y":"2"}}']) {
      expect(parsePositionOverrides(raw)).toEqual({})
    }
  })
})

describe("placeWithOverrides", () => {
  it("moves overridden nodes and leaves the rest and the edges alone", () => {
    const document: ReactFlowDocument = {
      nodes: [step("a", 0, 0), step("b", 400, 0)],
      edges: [],
    }
    const placed = placeWithOverrides(document, { a: { x: 100, y: 50 } })
    expect(placed.nodes.find((node) => node.id === "a")!.position).toEqual({ x: 100, y: 50 })
    expect(placed.nodes.find((node) => node.id === "b")!.position).toEqual({ x: 400, y: 0 })
    expect(placed.edges).toBe(document.edges)
    expect(document.nodes[0]!.position).toEqual({ x: 0, y: 0 })
  })

  it("ignores overrides for unknown ids", () => {
    const document: ReactFlowDocument = { nodes: [step("a", 0, 0)], edges: [] }
    const placed = placeWithOverrides(document, { missing: { x: 9, y: 9 } })
    expect(placed.nodes[0]!.position).toEqual({ x: 0, y: 0 })
  })
})

describe("prunePositionOverrides", () => {
  it("drops removed ids and keeps pending inserts", () => {
    const previous = new Set(["a", "b"])
    const next = new Set(["a"])
    const overrides = {
      a: { x: 0, y: 0 },
      b: { x: 1, y: 1 },
      pending: { x: 2, y: 2 },
    }
    expect(prunePositionOverrides(overrides, previous, next)).toEqual({
      a: { x: 0, y: 0 },
      pending: { x: 2, y: 2 },
    })
  })

  it("keeps everything when no id was removed", () => {
    const ids = new Set(["a", "b"])
    const overrides = { a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }
    expect(prunePositionOverrides(overrides, ids, ids)).toEqual(overrides)
  })
})
