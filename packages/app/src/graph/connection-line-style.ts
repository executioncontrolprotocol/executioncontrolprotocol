import {
  FLOW_EACH_HANDLE,
  FLOW_ELSE_HANDLE,
  FLOW_IF_THEN_HANDLE,
  isFlowHandle,
} from "./flow-handles.js"
import { isDataHandle } from "./data-connect.js"

/** Stroke while a connection drag is refused. @category App */
export const CONNECTION_LINE_INVALID_STROKE = "#f8514966"

/** Stroke width while a connection drag is refused. @category App */
export const CONNECTION_LINE_INVALID_WIDTH = 2

/** Default sequence flow line stroke during a valid drag. @category App */
export const CONNECTION_LINE_FLOW_STROKE = "#9aa4b0"

/** Default flow line width during a valid drag. @category App */
export const CONNECTION_LINE_FLOW_WIDTH = 3

/** Data branch stroke during a valid drag. @category App */
export const CONNECTION_LINE_DATA_STROKE = "#22d3ee"

/** Data branch width during a valid drag. @category App */
export const CONNECTION_LINE_DATA_WIDTH = 1.6

const IF_THEN_STROKE = "#3fb950"
const IF_ELSE_STROKE = "#f85149"
const LOOP_EACH_STROKE = "#a371f7"

/**
 * Props used to pick stroke colour while the user drags a connection line.
 * @category App
 */
export interface ConnectionLineStrokeInput {
  /** React Flow connection validity from `isValidConnection`. */
  connectionStatus: "valid" | "invalid" | null
  /** Handle id on the source port. */
  sourceHandleId: string | null | undefined
  /**
   * React Flow node type of the drag origin (`ecp-if` tints `flow-then` green).
   */
  fromNodeType?: string | null
}

/**
 * Stroke and width for the in-progress connection line (pure: no React Flow types).
 * @category App
 */
export function connectionLineStroke(input: ConnectionLineStrokeInput): {
  stroke: string
  strokeWidth: number
} {
  if (input.connectionStatus === "invalid") {
    return { stroke: CONNECTION_LINE_INVALID_STROKE, strokeWidth: CONNECTION_LINE_INVALID_WIDTH }
  }

  const handle = input.sourceHandleId
  if (isDataHandle(handle)) {
    return { stroke: CONNECTION_LINE_DATA_STROKE, strokeWidth: CONNECTION_LINE_DATA_WIDTH }
  }

  if (!isFlowHandle(handle)) {
    return { stroke: CONNECTION_LINE_FLOW_STROKE, strokeWidth: CONNECTION_LINE_FLOW_WIDTH }
  }

  if (handle === FLOW_ELSE_HANDLE) {
    return { stroke: IF_ELSE_STROKE, strokeWidth: CONNECTION_LINE_FLOW_WIDTH }
  }
  if (handle === FLOW_EACH_HANDLE) {
    return { stroke: LOOP_EACH_STROKE, strokeWidth: CONNECTION_LINE_FLOW_WIDTH }
  }
  if (handle === FLOW_IF_THEN_HANDLE && input.fromNodeType === "ecp-if") {
    return { stroke: IF_THEN_STROKE, strokeWidth: CONNECTION_LINE_FLOW_WIDTH }
  }

  return { stroke: CONNECTION_LINE_FLOW_STROKE, strokeWidth: CONNECTION_LINE_FLOW_WIDTH }
}