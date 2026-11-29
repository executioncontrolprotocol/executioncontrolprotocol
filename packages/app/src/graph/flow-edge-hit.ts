import { getBezierPath, Position } from "@xyflow/react"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { executionToReactFlow } from "./execution-to-reactflow.js"
import { loopThenDetourPath } from "./flow-edge-path.js"
import type { ReactFlowFlowEdge } from "./flow-edges.js"
import { flowEdges } from "./flow-edges.js"
import { FLOW_THEN_HANDLE } from "./flow-handles.js"
import { flowPortsForNode } from "./flow-handles.js"
import { nodeBodyMetrics, nodeHeaderHeight } from "./node-body-metrics.js"
import { NODE_FLOW_PAD_TOP, NODE_PORT_ROW_HEIGHT } from "./node-body-metrics.js"
import type { ReactFlowDocument, ReactFlowNode } from "./types.js"

const HIT_DISTANCE_PX = 12

function distancePointToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)))
  const x = x1 + t * dx
  const y = y1 + t * dy
  return Math.hypot(px - x, py - y)
}

function samplePathD(path: string, samples = 48): Array<{ x: number; y: number }> {
  if (typeof document === "undefined") return []
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  const pathEl = document.createElementNS("http://www.w3.org/2000/svg", "path")
  pathEl.setAttribute("d", path)
  svg.appendChild(pathEl)
  const total = pathEl.getTotalLength()
  const points: Array<{ x: number; y: number }> = []
  for (let index = 0; index <= samples; index += 1) {
    const point = pathEl.getPointAtLength((total * index) / samples)
    points.push({ x: point.x, y: point.y })
  }
  return points
}

function distanceToPath(
  path: string,
  x: number,
  y: number,
  fallback?: { from: { x: number; y: number }; to: { x: number; y: number } },
): number {
  const points = samplePathD(path)
  if (points.length === 0 && fallback) {
    return distancePointToSegment(x, y, fallback.from.x, fallback.from.y, fallback.to.x, fallback.to.y)
  }
  let min = Number.POSITIVE_INFINITY
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!
    const b = points[index]!
    min = Math.min(min, distancePointToSegment(x, y, a.x, a.y, b.x, b.y))
  }
  return min
}

function flowHandleRow(node: ReactFlowNode, handleId: string, side: "source" | "target"): number {
  const flow = flowPortsForNode(node)
  const list = side === "source" ? flow.outs : flow.ins
  const index = list.findIndex((port) => port.id === handleId)
  return index >= 0 ? index : 0
}

function handleCenter(node: ReactFlowNode, handleId: string, side: "source" | "target"): { x: number; y: number } {
  const metrics = nodeBodyMetrics(node)
  const width = node.style?.width ?? metrics.width
  const row = flowHandleRow(node, handleId, side)
  const y =
    node.position.y +
    nodeHeaderHeight(node) +
    NODE_FLOW_PAD_TOP +
    row * NODE_PORT_ROW_HEIGHT +
    NODE_PORT_ROW_HEIGHT / 2
  const x = side === "source" ? node.position.x + width : node.position.x
  return { x, y }
}

function pathForFlowEdge(document: ReactFlowDocument, edge: ReactFlowFlowEdge): string {
  const source = document.nodes.find((node) => node.id === edge.source)
  const target = document.nodes.find((node) => node.id === edge.target)
  if (!source || !target) return ""
  const sourcePoint = handleCenter(source, edge.sourceHandle ?? "", "source")
  const targetPoint = handleCenter(target, edge.targetHandle ?? "", "target")
  const detourY = edge.data.detourY
  if (detourY !== undefined && edge.sourceHandle === FLOW_THEN_HANDLE) {
    return loopThenDetourPath(sourcePoint.x, sourcePoint.y, targetPoint.x, targetPoint.y, detourY)
  }
  const [path] = getBezierPath({
    sourceX: sourcePoint.x,
    sourceY: sourcePoint.y,
    sourcePosition: Position.Right,
    targetX: targetPoint.x,
    targetY: targetPoint.y,
    targetPosition: Position.Left,
  })
  return path
}

function distanceAlongFlowEdge(document: ReactFlowDocument, edge: ReactFlowFlowEdge, x: number, y: number): number {
  const source = document.nodes.find((node) => node.id === edge.source)
  const target = document.nodes.find((node) => node.id === edge.target)
  if (!source || !target) return Number.POSITIVE_INFINITY
  const from = handleCenter(source, edge.sourceHandle ?? "", "source")
  const to = handleCenter(target, edge.targetHandle ?? "", "target")
  const path = pathForFlowEdge(document, edge)
  return distanceToPath(path, x, y, { from, to })
}

/**
 * The derived flow line under `point` in flow coordinates, if any.
 * @category App
 */
export function flowEdgeAtPoint(
  manifest: ExecutionManifest,
  point: { x: number; y: number },
): ReactFlowFlowEdge | undefined {
  const document = executionToReactFlow(manifest)
  const edges = flowEdges(manifest).map((flow) => {
    const published = document.edges.find((entry) => entry.id === flow.id)
    return published ? ({ ...flow, data: published.data } as ReactFlowFlowEdge) : flow
  })

  let best: ReactFlowFlowEdge | undefined
  let bestDistance = HIT_DISTANCE_PX
  for (const edge of edges) {
    const distance = distanceAlongFlowEdge(document, edge, point.x, point.y)
    if (!Number.isFinite(distance)) continue
    if (distance <= bestDistance) {
      bestDistance = distance
      best = edge
    }
  }
  return best
}

/**
 * Flow edge at a point when the caller already has a laid-out document.
 * @category App
 */
export function flowEdgeAtPointInDocument(
  document: ReactFlowDocument,
  flowLines: readonly ReactFlowFlowEdge[],
  point: { x: number; y: number },
): ReactFlowFlowEdge | undefined {
  let best: ReactFlowFlowEdge | undefined
  let bestDistance = HIT_DISTANCE_PX
  for (const edge of flowLines) {
    const distance = distanceAlongFlowEdge(document, edge, point.x, point.y)
    if (!Number.isFinite(distance)) continue
    if (distance <= bestDistance) {
      bestDistance = distance
      best = edge
    }
  }
  return best
}