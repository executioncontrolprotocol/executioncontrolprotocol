import { BaseEdge, getBezierPath, type ConnectionLineComponentProps } from "@xyflow/react"
import { connectionLineStroke } from "../../graph/connection-line-style.js"

/**
 * Connection line while dragging between handles: invalid red, otherwise flow or data tint.
 * @category App
 */
export function EcpConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  fromNode,
  fromHandle,
  connectionStatus,
}: ConnectionLineComponentProps) {
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  })
  const { stroke, strokeWidth } = connectionLineStroke({
    connectionStatus,
    sourceHandleId: fromHandle.id,
    fromNodeType: fromNode.type,
  })
  return (
    <BaseEdge
      path={path}
      data-testid="ecp-connection-line"
      style={{ stroke, strokeWidth, opacity: connectionStatus === "invalid" ? 1 : 0.85 }}
    />
  )
}