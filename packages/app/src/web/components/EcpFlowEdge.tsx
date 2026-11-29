import { BaseEdge, getBezierPath, type EdgeProps } from "@xyflow/react"
import { loopThenDetourPath } from "../../graph/flow-edge-path.js"
import type { FlowEdgeTint, ReactFlowFlowEdgeData } from "../../graph/types.js"

const TINT_STROKE: Record<FlowEdgeTint, string> = {
  sequence: "#9aa4b0",
  then: "#3fb950",
  else: "#f85149",
  loop: "#a371f7",
  parallel: "#9aa4b0",
}

/**
 * Derived manifest flow line between flow ports.
 * @category App
 */
export function EcpFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps) {
  const payload = data as ReactFlowFlowEdgeData | undefined
  const tint = payload?.tint ?? "sequence"
  const detourY = payload?.detourY
  const path =
    detourY !== undefined
      ? loopThenDetourPath(sourceX, sourceY, targetX, targetY, detourY)
      : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })[0]
  return (
    <BaseEdge
      id={id}
      path={path}
      data-testid={`ecp-flow-edge-${id}`}
      data-tint={tint}
      interactionWidth={36}
      style={{
        stroke: TINT_STROKE[tint],
        strokeWidth: selected ? 4 : 3,
        opacity: 0.85,
      }}
    />
  )
}