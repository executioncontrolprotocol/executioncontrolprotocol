import type { ReactFlowControlData, ReactFlowNode } from "./types.js"

/** Flow in-port on every executable node (`do`). @category App */
export const FLOW_DO_HANDLE = "flow-do"

/** Continuation out on steps, loops, and Inputs (`then`). @category App */
export const FLOW_THEN_HANDLE = "flow-then"

/** `if` then-side start (same id as {@link FLOW_THEN_HANDLE}; only the `if` node tints it). @category App */
export const FLOW_IF_THEN_HANDLE = "flow-then"

/** `if` else-side start. @category App */
export const FLOW_ELSE_HANDLE = "flow-else"

/** Loop body entry (`each`). @category App */
export const FLOW_EACH_HANDLE = "flow-each"

/** Prefix for `parallel` path outs (`flow-path-1`, `flow-path-2`, ...). @category App */
export const FLOW_PATH_HANDLE_PREFIX = "flow-path-"

/** Prefix shared by every flow handle id. @category App */
export const FLOW_HANDLE_PREFIX = "flow-"

/**
 * Whether a handle id is a flow port. Data handle ids never start with `flow-`.
 * @category App
 */
export function isFlowHandle(handleId: string | null | undefined): boolean {
  if (!handleId) return false
  return handleId.startsWith(FLOW_HANDLE_PREFIX)
}

/**
 * Handle id of the 1-based `parallel` path out.
 * @category App
 */
export function flowPathHandle(pathNumber: number): string {
  return `${FLOW_PATH_HANDLE_PREFIX}${pathNumber}`
}

/** Handle colour family for a flow port. @category App */
export type FlowPortTone = "plain" | "then" | "else" | "each"

/**
 * One flow port row entry on a node body.
 * @category App
 */
export interface FlowPortSpec {
  /** Handle id (`flow-do`, `flow-then`, ...). */
  id: string
  /** Label shown beside the handle (`do`, `then`, `else`, `each`, `path 2`). */
  label: string
  /** Handle and label colour family. */
  tone: FlowPortTone
}

/**
 * Flow ports of a node: ins on the left, outs on the right.
 * @category App
 */
export interface FlowPortLayout {
  /** In ports (left). */
  ins: FlowPortSpec[]
  /** Out ports (right). */
  outs: FlowPortSpec[]
}

const DO_PORT: FlowPortSpec = { id: FLOW_DO_HANDLE, label: "do", tone: "plain" }
const THEN_PORT: FlowPortSpec = { id: FLOW_THEN_HANDLE, label: "then", tone: "plain" }

/**
 * Flow ports per node type (graph model: Flow table).
 * @category App
 */
export function flowPortsForNode(node: Pick<ReactFlowNode, "type" | "data">): FlowPortLayout {
  switch (node.type) {
    case "ecp-step":
      return { ins: [DO_PORT], outs: [THEN_PORT] }
    case "ecp-if":
      return {
        ins: [DO_PORT],
        outs: [
          { id: FLOW_IF_THEN_HANDLE, label: "then", tone: "then" },
          { id: FLOW_ELSE_HANDLE, label: "else", tone: "else" },
        ],
      }
    case "ecp-loop":
      return {
        ins: [DO_PORT],
        outs: [{ id: FLOW_EACH_HANDLE, label: "each", tone: "each" }, THEN_PORT],
      }
    case "ecp-parallel": {
      const count = Math.max(1, (node.data as ReactFlowControlData).pathCount ?? 1)
      const outs: FlowPortSpec[] = []
      for (let n = 1; n <= count; n += 1) outs.push({ id: flowPathHandle(n), label: `path ${n}`, tone: "plain" })
      return { ins: [DO_PORT], outs }
    }
    case "ecp-io": {
      const kind = (node.data as { kind?: string }).kind
      return kind === "accepts" ? { ins: [], outs: [THEN_PORT] } : { ins: [DO_PORT], outs: [] }
    }
    default:
      return { ins: [], outs: [] }
  }
}

/**
 * Reason shown when a flow line is drawn or removed: flow editing is not available yet, and the drop edits nothing.
 * @category App
 */
export const FLOW_EDIT_DEFERRED = "Flow lines follow the manifest order; drawing and deleting them is not available yet"
