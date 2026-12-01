import type { ExecutionManifest, IfNode, LoopNode, Node, ParallelNode } from "@executioncontrolprotocol/protocol"
import {
  FLOW_DO_HANDLE,
  FLOW_EACH_HANDLE,
  FLOW_ELSE_HANDLE,
  FLOW_IF_THEN_HANDLE,
  FLOW_THEN_HANDLE,
  flowPathHandle,
} from "./flow-handles.js"
import { EXECUTION_ACCEPTS_NODE_ID, EXECUTION_RETURNS_NODE_ID, returnsReactFlowNode } from "./io-from-schema.js"
import type { FlowEdgeTint, ReactFlowEdge, ReactFlowFlowEdgeData } from "./types.js"

/**
 * A published flow edge: a derived line from a flow out to a flow in.
 * @category App
 */
export interface ReactFlowFlowEdge extends ReactFlowEdge {
  /** Flow edge payload. */
  data: ReactFlowFlowEdgeData
}

/**
 * Tint, and tint of a list's closing line, while walking one manifest list.
 * @internal
 */
interface ListTint {
  /** Tint of lines between the nodes of this list and of the structure lines drawn inside it. */
  inner: FlowEdgeTint
  /** Tint of the line leaving the last node of the list (into the join). */
  tail: FlowEdgeTint
}

interface Walk {
  edges: ReactFlowFlowEdge[]
  joinTargets: Set<string>
}

/**
 * Edge id: `flow:<sourceId>:<sourceHandle>:<targetId>`.
 * @category App
 */
export function flowEdgeId(source: string, sourceHandle: string, target: string): string {
  return `flow:${source}:${sourceHandle}:${target}`
}

function push(walk: Walk, source: string, sourceHandle: string, target: string, tint: FlowEdgeTint): void {
  walk.edges.push({
    id: flowEdgeId(source, sourceHandle, target),
    source,
    sourceHandle,
    target,
    targetHandle: FLOW_DO_HANDLE,
    data: { kind: "flow", tint },
  })
}

function isSideTint(tint: FlowEdgeTint): boolean {
  return tint === "then" || tint === "else"
}

/**
 * Walk one manifest list. `exit` is where the last node's line goes (the enclosing join, Outputs, or nothing).
 * @internal
 */
function walkList(walk: Walk, list: readonly Node[], exit: string | undefined, tint: ListTint): void {
  list.forEach((node, index) => {
    const last = index === list.length - 1
    const next = last ? exit : list[index + 1]!.id
    walkNode(walk, node, next, tint, last)
  })
}

function walkNode(walk: Walk, node: Node, next: string | undefined, tint: ListTint, last: boolean): void {
  if (node.type === "if") {
    walkIf(walk, node, next)
    return
  }
  if (node.type === "parallel") {
    walkParallel(walk, node, next, tint)
    return
  }
  if (node.type === "loop") {
    walkLoop(walk, node, next, tint, last)
    return
  }
  if (next !== undefined) push(walk, node.id, FLOW_THEN_HANDLE, next, last ? tint.tail : tint.inner)
}

/** One `if` side or `parallel` path starting at `handle`. */
function walkSide(
  walk: Walk,
  structureId: string,
  handle: string,
  nodes: readonly Node[],
  join: string | undefined,
  sideTint: ListTint,
  startTint: FlowEdgeTint,
): void {
  if (nodes.length === 0) {
    if (join !== undefined) push(walk, structureId, handle, join, sideTint.tail)
    return
  }
  push(walk, structureId, handle, nodes[0]!.id, startTint)
  walkList(walk, nodes, join, sideTint)
}

function noteJoin(walk: Walk, join: string | undefined): void {
  if (join !== undefined) walk.joinTargets.add(join)
}

function walkIf(walk: Walk, node: IfNode, join: string | undefined): void {
  noteJoin(walk, join)
  walkSide(walk, node.id, FLOW_IF_THEN_HANDLE, node.then, join, { inner: "then", tail: "then" }, "then")
  walkSide(walk, node.id, FLOW_ELSE_HANDLE, node.else ?? [], join, { inner: "else", tail: "else" }, "else")
}

function walkParallel(walk: Walk, node: ParallelNode, join: string | undefined, outer: ListTint): void {
  noteJoin(walk, join)
  // Path interiors stay grey; the line from a path tail into an enclosing `if` side's join takes that side's colour.
  const tailTint: FlowEdgeTint = isSideTint(outer.inner) ? outer.inner : "parallel"
  node.paths.forEach((path, index) => {
    walkSide(walk, node.id, flowPathHandle(index + 1), path, join, { inner: "parallel", tail: tailTint }, "parallel")
  })
}

function walkLoop(walk: Walk, node: LoopNode, next: string | undefined, outer: ListTint, last: boolean): void {
  // A body is a new set of nodes: its lines are the loop's indigo, whatever side the loop sits on.
  if (node.steps.length > 0) {
    push(walk, node.id, FLOW_EACH_HANDLE, node.steps[0]!.id, "loop")
    walkList(walk, node.steps, undefined, { inner: "loop", tail: "loop" })
  }
  // The loop's own `then` belongs to the list the loop sits in, like a step's: an `if` side's colour all the way
  // into the join, the loop's indigo inside another loop body, grey on the main flow.
  if (next !== undefined) push(walk, node.id, FLOW_THEN_HANDLE, next, last ? outer.tail : outer.inner)
}

/**
 * Derive the flow lines of an execution from its tree (list order and nesting). Pure; never stored.
 *
 * - A step or loop sends `then` to the next node of its list; the last one sends it to the enclosing join.
 * - An `if` or `parallel` has no line off the structure; each side or path starts at its handle and its last node
 *   (or the empty side itself) ends at the join: the next sibling, else the enclosing structure's join (walk up),
 *   else Outputs for the root list. Walk-up stops at a loop body and at a detached root.
 * - Inputs starts the root list; Outputs is the join of the root list.
 * @category App
 */
export function flowEdges(manifest: ExecutionManifest): ReactFlowFlowEdge[] {
  const walk: Walk = { edges: [], joinTargets: new Set() }
  const steps = Array.isArray(manifest.steps) ? manifest.steps : []
  const returnsId = returnsReactFlowNode(manifest) ? EXECUTION_RETURNS_NODE_ID : undefined

  if (steps.length > 0) {
    push(walk, EXECUTION_ACCEPTS_NODE_ID, FLOW_THEN_HANDLE, steps[0]!.id, "sequence")
    walkList(walk, steps, returnsId, { inner: "sequence", tail: "sequence" })
  } else if (returnsId !== undefined) {
    push(walk, EXECUTION_ACCEPTS_NODE_ID, FLOW_THEN_HANDLE, returnsId, "sequence")
  }

  for (const root of manifest.detached ?? []) {
    walkList(walk, [root], undefined, { inner: "sequence", tail: "sequence" })
  }

  return walk.edges.map((edge) =>
    walk.joinTargets.has(edge.target) && edge.source !== EXECUTION_ACCEPTS_NODE_ID
      ? { ...edge, data: { ...edge.data, joinTarget: true } }
      : edge,
  )
}

/**
 * Ids of nodes whose `do` is a join (target of the sides of an `if` or the paths of a `parallel`).
 * @category App
 */
export function joinTargetIds(edges: readonly ReactFlowFlowEdge[]): Set<string> {
  const out = new Set<string>()
  for (const edge of edges) {
    if (edge.data.joinTarget) out.add(edge.target)
  }
  return out
}
