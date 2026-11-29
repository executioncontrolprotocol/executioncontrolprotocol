import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { describe, expect, it } from "vitest"
import {
  executionToReactFlow,
  FLOW_THEN_HANDLE,
  LOOP_THEN_DETOUR_GAP,
  loopBodyBottomY,
  loopThenDetourY,
  manifestNodeIdsInList,
} from "../../src/graph/index.js"

const echo = "@executioncontrolprotocol/test.echo"

function step(id: string): Node {
  return { id, uses: echo, input: { value: id } }
}

function forEach(id: string, steps: Node[]): Node {
  return { type: "loop", id, mode: "forEach", as: "item", input: { items: [1] }, steps }
}

function makeManifest(steps: Node[]): ExecutionManifest {
  return { schema: "@executioncontrolprotocol.execution", version: "2.0", steps } as ExecutionManifest
}

describe("loop then detour", () => {
  it("sets detourY below every body node", () => {
    const manifest = makeManifest([forEach("loop", [step("a"), step("b")]), step("after")])
    const doc = executionToReactFlow(manifest)
    const nodesById = new Map(doc.nodes.map((node) => [node.id, node]))
    const loop = manifest.steps[0]!
    const bodyIds = manifestNodeIdsInList(loop.type === "loop" ? loop.steps : [])
    const bottom = loopBodyBottomY(bodyIds, nodesById)
    expect(bottom).toBeDefined()
    const detourY = loopThenDetourY(bottom!)
    for (const id of bodyIds) {
      const node = nodesById.get(id)!
      expect(detourY).toBeGreaterThanOrEqual(node.position.y + 1)
    }
    expect(detourY - bottom!).toBe(LOOP_THEN_DETOUR_GAP)

    const loopEdge = doc.edges.find(
      (edge) => edge.data.kind === "flow" && edge.source === "loop" && edge.sourceHandle === FLOW_THEN_HANDLE,
    )
    expect(loopEdge?.data.kind).toBe("flow")
    if (loopEdge?.data.kind === "flow") {
      expect(loopEdge.data.detourY).toBe(detourY)
    }
  })

  it("omits detourY when the loop body is empty", () => {
    const manifest = makeManifest([forEach("loop", []), step("after")])
    const doc = executionToReactFlow(manifest)
    const loopEdge = doc.edges.find(
      (edge) => edge.data.kind === "flow" && edge.source === "loop" && edge.sourceHandle === FLOW_THEN_HANDLE,
    )
    expect(loopEdge?.data.kind).toBe("flow")
    if (loopEdge?.data.kind === "flow") {
      expect(loopEdge.data.detourY).toBeUndefined()
    }
  })
})