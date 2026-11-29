import type { ExecutionManifest, Node } from "@executioncontrolprotocol/protocol"
import { FLOW_ELSE_HANDLE, FLOW_IF_THEN_HANDLE } from "./flow-handles.js"
import type { ReactFlowEdge } from "./types.js"

/**
 * One `if` side a node sits under.
 * @category App
 */
export interface IfSideRef {
  /** The `if` node id. */
  ifId: string
  /** Which side of that `if`. */
  side: "then" | "else"
}

/**
 * Taken side per `if` id from `if.select` run events (`null` = neither side ran).
 * @category App
 */
export type IfChoices = Readonly<Record<string, "then" | "else" | null>>

function collect(list: readonly Node[], stack: readonly IfSideRef[], out: Map<string, IfSideRef[]>): void {
  for (const node of list) {
    if (stack.length > 0) out.set(node.id, [...stack])
    if (node.type === "if") {
      collect(node.then, [...stack, { ifId: node.id, side: "then" }], out)
      collect(node.else ?? [], [...stack, { ifId: node.id, side: "else" }], out)
    } else if (node.type === "parallel") {
      for (const path of node.paths) collect(path, stack, out)
    } else if (node.type === "loop") {
      collect(node.steps, stack, out)
    }
  }
}

/**
 * For every node nested under an `if` side (at any depth, including through loops and parallel paths), the sides
 * it sits under, outermost first. Nodes outside every `if` side are absent.
 * @category App
 */
export function ifSidesByNodeId(manifest: ExecutionManifest): Map<string, IfSideRef[]> {
  const out = new Map<string, IfSideRef[]>()
  collect(Array.isArray(manifest.steps) ? manifest.steps : [], [], out)
  for (const root of manifest.detached ?? []) collect([root], [], out)
  return out
}

/**
 * Whether any of `sides` is the untaken side of an `if` that has a run choice.
 * @category App
 */
export function isUntakenSide(sides: readonly IfSideRef[] | undefined, choices: IfChoices): boolean {
  if (!sides) return false
  return sides.some((entry) => {
    if (!(entry.ifId in choices)) return false
    const choice = choices[entry.ifId]
    return choice !== null && choice !== undefined && choice !== entry.side
  })
}

/**
 * Whether a flow edge belongs to an untaken `if` side: it starts at that side's handle on the `if`, or starts at a
 * node inside that side (so the line into the join dims with its side).
 * @category App
 */
export function isFlowEdgeUntaken(
  edge: Pick<ReactFlowEdge, "source" | "sourceHandle">,
  sidesByNode: ReadonlyMap<string, readonly IfSideRef[]>,
  choices: IfChoices,
): boolean {
  const own: IfSideRef[] = []
  if (edge.sourceHandle === FLOW_IF_THEN_HANDLE) own.push({ ifId: edge.source, side: "then" })
  else if (edge.sourceHandle === FLOW_ELSE_HANDLE) own.push({ ifId: edge.source, side: "else" })
  // A step's `then` handle shares the id of the `if` then handle; it only counts when the source is an `if`.
  const ownSides = own.filter((entry) => entry.ifId in choices)
  return isUntakenSide([...ownSides, ...(sidesByNode.get(edge.source) ?? [])], choices)
}
