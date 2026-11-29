import type { LoopNode, Node } from "@executioncontrolprotocol/protocol"
import { FLOW_THEN_HANDLE } from "./flow-handles.js"
import { nodeBodyMetrics } from "./node-body-metrics.js"
import type { ReactFlowEdge, ReactFlowNode } from "./types.js"

/** Gap below the loop body bottom before the loop `then` detour segment (pixels). @category App */
export const LOOP_THEN_DETOUR_GAP = 24

/**
 * Every manifest node id nested under a step list (loop body, `if` sides, parallel paths, nested loops).
 * @category App
 */
export function manifestNodeIdsInList(steps: readonly Node[]): string[] {
  const out: string[] = []
  const walk = (list: readonly Node[]): void => {
    for (const node of list) {
      out.push(node.id)
      if (node.type === "if") {
        walk(node.then)
        walk(node.else ?? [])
      } else if (node.type === "parallel") {
        for (const path of node.paths) walk(path)
      } else if (node.type === "loop") {
        walk(node.steps)
      }
    }
  }
  walk(steps)
  return out
}

/**
 * Bottom Y (flow coordinates) of the bounding box covering every laid-out node in `bodyIds`.
 * @category App
 */
export function loopBodyBottomY(bodyIds: readonly string[], nodesById: ReadonlyMap<string, ReactFlowNode>): number | undefined {
  let max = Number.NEGATIVE_INFINITY
  for (const id of bodyIds) {
    const node = nodesById.get(id)
    if (!node) continue
    const bottom = node.position.y + nodeBodyMetrics(node).height
    if (bottom > max) max = bottom
  }
  return Number.isFinite(max) ? max : undefined
}

/**
 * Absolute Y for the horizontal leg of a loop `then` detour.
 * @category App
 */
export function loopThenDetourY(bodyBottom: number): number {
  return bodyBottom + LOOP_THEN_DETOUR_GAP
}

/**
 * Attach `detourY` to each loop `then` flow edge when the loop body has at least one step and the nodes are laid out.
 * @category App
 */
export function annotateLoopThenDetours(
  loops: ReadonlyArray<{ id: string; steps: readonly Node[] }>,
  nodes: readonly ReactFlowNode[],
  edges: readonly ReactFlowEdge[],
): ReactFlowEdge[] {
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const detourByLoopId = new Map<string, number>()
  for (const loop of loops) {
    if (loop.steps.length === 0) continue
    const bottom = loopBodyBottomY(manifestNodeIdsInList(loop.steps), nodesById)
    if (bottom === undefined) continue
    detourByLoopId.set(loop.id, loopThenDetourY(bottom))
  }
  return edges.map((edge) => {
    if (edge.data.kind !== "flow" || edge.sourceHandle !== FLOW_THEN_HANDLE) return edge
    const detourY = detourByLoopId.get(edge.source)
    if (detourY === undefined) return edge
    return { ...edge, data: { ...edge.data, detourY } }
  })
}

/**
 * Every loop node in a step list (including nested).
 * @category App
 */
export function loopsInManifest(steps: readonly Node[]): LoopNode[] {
  const out: LoopNode[] = []
  const walk = (list: readonly Node[]): void => {
    for (const node of list) {
      if (node.type === "loop") {
        out.push(node)
        walk(node.steps)
      } else if (node.type === "if") {
        walk(node.then)
        walk(node.else ?? [])
      } else if (node.type === "parallel") {
        for (const path of node.paths) walk(path)
      }
    }
  }
  walk(steps)
  return out
}