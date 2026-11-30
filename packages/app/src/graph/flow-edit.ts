import type { Connection } from "@xyflow/react"
import type { ExecutionManifest, IfNode, LoopNode, Node, ParallelNode } from "@executioncontrolprotocol/protocol"
import {
  FLOW_DO_HANDLE,
  FLOW_EACH_HANDLE,
  FLOW_ELSE_HANDLE,
  FLOW_IF_THEN_HANDLE,
  FLOW_PATH_HANDLE_PREFIX,
  FLOW_THEN_HANDLE,
  isFlowHandle,
} from "./flow-handles.js"
import { flowEdges, type ReactFlowFlowEdge } from "./flow-edges.js"
import { EXECUTION_ACCEPTS_NODE_ID, EXECUTION_RETURNS_NODE_ID } from "./io-from-schema.js"
import {
  cloneManifest,
  finalizeManifest,
  findNodePlacement,
  manifestDetached,
  nodeContainsId,
} from "./manifest-walk.js"
import { isStepNode } from "./io-from-schema.js"
import { locateNode as locateManifestNode } from "./manifest-walk.js"
import {
  STRUCTURE_EDIT_STEP_NOT_FOUND,
  type StructureEditResult,
} from "./structure-edit.js"
import type { AddStepPlacement } from "./add-step.js"
import { LOOP_INDEX_HANDLE, LOOP_ITEM_HANDLE } from "./types.js"
import type { ReactFlowEdge } from "./types.js"

/** @category App */
export const FLOW_EDIT_HANDLE = "That handle cannot start a flow line here, or the target has no do port"

/** @category App */
export const FLOW_EDIT_IO = "Flow cannot end on Inputs or Outputs"

/** @category App */
export const FLOW_EDIT_SELF = "A node cannot connect to itself"

/** @category App */
export const FLOW_EDIT_CYCLE = "The flow line would create a cycle"

/** @category App */
export const FLOW_EDIT_DETACHED = "Draw from a flow port on a node that is in the execution flow"

/** @category App */
export const FLOW_EDIT_LAST_STEP = "The execution must keep at least one step in the main flow"

/** @category App */
export const FLOW_EDIT_JOIN = "The flow lines would break the if or parallel join rules"

/**
 * Target of a drawn flow line.
 * @category App
 */
export interface ConnectFlowParams {
  /** Source node id (or Inputs). */
  sourceId: string
  /** Flow out handle on the source. */
  sourceHandle: string
  /** Target node id (or Outputs). */
  targetId: string
}

interface InsertSlot {
  parent: Node[]
  index: number
}

function isDetachedRoot(manifest: ExecutionManifest, nodeId: string): boolean {
  const list = manifest.detached
  if (!Array.isArray(list)) return false
  return list.some((node) => node.id === nodeId)
}

function appendDetachedNodes(manifest: ExecutionManifest, moved: Node[]): ExecutionManifest {
  const existing = Array.isArray(manifest.detached) ? manifest.detached : []
  const cloned = moved.map((node) => structuredClone(node))
  const detached = [...existing, ...cloned]
  if (detached.length === 0) {
    const { detached: detachedOmit, ...rest } = manifest
    void detachedOmit
    return rest
  }
  return { ...manifest, detached }
}

function dropEmptyDetached(manifest: ExecutionManifest): ExecutionManifest {
  const list = manifest.detached
  if (!Array.isArray(list) || list.length > 0) return manifest
  const { detached: detachedOmit, ...rest } = manifest
  void detachedOmit
  return rest
}

function removeEmptyElse(ifNode: IfNode): void {
  if (ifNode.else && ifNode.else.length === 0) delete ifNode.else
}

/** Drop empty `else` lists on every `if` in `nodes`, at any depth. */
function removeEmptyElseDeep(nodes: readonly Node[]): void {
  for (const node of nodes) {
    if (isStepNode(node)) continue
    if (node.type === "if") {
      removeEmptyElse(node)
      removeEmptyElseDeep(node.then)
      removeEmptyElseDeep(node.else ?? [])
    } else if (node.type === "loop") {
      removeEmptyElseDeep(node.steps)
    } else if (node.type === "parallel") {
      for (const path of node.paths) removeEmptyElseDeep(path)
    }
  }
}

/** Whether a flow out handle is valid on `nodeId` in `manifest`. */
function validFlowOut(manifest: ExecutionManifest, nodeId: string, handle: string): boolean {
  if (nodeId === EXECUTION_ACCEPTS_NODE_ID) return handle === FLOW_THEN_HANDLE
  if (nodeId === EXECUTION_RETURNS_NODE_ID) return false
  const hit = locateManifestNode(manifest, nodeId)
  if (!hit) return false
  const node = hit.node
  if (isStepNode(node)) return handle === FLOW_THEN_HANDLE
  if (node.type === "loop") return handle === FLOW_EACH_HANDLE || handle === FLOW_THEN_HANDLE
  if (node.type === "if") return handle === FLOW_IF_THEN_HANDLE || handle === FLOW_ELSE_HANDLE
  if (node.type === "parallel") {
    if (!handle.startsWith(FLOW_PATH_HANDLE_PREFIX)) return false
    const n = Number.parseInt(handle.slice(FLOW_PATH_HANDLE_PREFIX.length), 10)
    return Number.isInteger(n) && n >= 1 && n <= node.paths.length
  }
  return false
}

function resolveInsertSlot(
  draft: ExecutionManifest,
  sourceId: string,
  sourceHandle: string,
): InsertSlot | { ok: false; reason: string } {
  if (sourceId === EXECUTION_ACCEPTS_NODE_ID && sourceHandle === FLOW_THEN_HANDLE) {
    return { parent: draft.steps, index: 0 }
  }

  const sourceHit = locateManifestNode(draft, sourceId)
  if (!sourceHit) return { ok: false, reason: STRUCTURE_EDIT_STEP_NOT_FOUND }
  const sourceNode = sourceHit.node

  if (isStepNode(sourceNode) && sourceHandle === FLOW_THEN_HANDLE) {
    return { parent: sourceHit.parent, index: sourceHit.index + 1 }
  }
  if (sourceNode.type === "loop") {
    if (sourceHandle === FLOW_EACH_HANDLE) {
      const loop = sourceNode as LoopNode
      return { parent: loop.steps, index: 0 }
    }
    if (sourceHandle === FLOW_THEN_HANDLE) {
      return { parent: sourceHit.parent, index: sourceHit.index + 1 }
    }
  }
  if (sourceNode.type === "if") {
    const ifNode = sourceNode as IfNode
    if (sourceHandle === FLOW_IF_THEN_HANDLE) {
      return { parent: ifNode.then, index: 0 }
    }
    if (sourceHandle === FLOW_ELSE_HANDLE) {
      ifNode.else = ifNode.else ?? []
      return { parent: ifNode.else, index: 0 }
    }
  }
  if (sourceNode.type === "parallel" && sourceHandle.startsWith(FLOW_PATH_HANDLE_PREFIX)) {
    const parallel = sourceNode as ParallelNode
    const pathIndex =
      Number.parseInt(sourceHandle.slice(FLOW_PATH_HANDLE_PREFIX.length), 10) - 1
    const path = parallel.paths[pathIndex]
    if (!path) return { ok: false, reason: FLOW_EDIT_HANDLE }
    return { parent: path, index: 0 }
  }

  return { ok: false, reason: FLOW_EDIT_HANDLE }
}

function extractChain(
  draft: ExecutionManifest,
  targetId: string,
): { chain: Node[]; fromDetachedList: boolean } | undefined {
  const hit = findNodePlacement(draft.steps, targetId)
  if (hit) {
    const chain = hit.parent.splice(hit.index)
    return { chain, fromDetachedList: false }
  }
  const detached = manifestDetached(draft)
  if (!detached) return undefined
  const hitD = findNodePlacement(detached, targetId)
  if (!hitD) return undefined
  const fromDetachedList = hitD.parent === detached
  const chain = fromDetachedList ? hitD.parent.splice(hitD.index, 1) : hitD.parent.splice(hitD.index)
  return { chain, fromDetachedList }
}

/**
 * Whether `nodeId` receives an incoming derived flow line.
 * @category App
 */
export function hasIncomingFlow(manifest: ExecutionManifest, nodeId: string): boolean {
  return flowEdges(manifest).some(
    (edge) => edge.target === nodeId && edge.targetHandle === FLOW_DO_HANDLE,
  )
}

/** Join and side-consistency rules on derived flow edges (no duplicate flow outs). */
function flowJoinRulesHold(manifest: ExecutionManifest): boolean {
  const edges = flowEdges(manifest)
  const bySourceHandle = new Set<string>()
  for (const edge of edges) {
    const key = `${edge.source}:${edge.sourceHandle}`
    if (bySourceHandle.has(key)) return false
    bySourceHandle.add(key)
  }
  return true
}

/**
 * Refusal reason for an invalid flow drop during a drag, if any.
 * @category App
 */
export function flowConnectionRefusal(
  manifest: ExecutionManifest,
  connection: Connection,
): string | undefined {
  const source = connection.source
  const target = connection.target
  const sourceHandle = connection.sourceHandle
  const targetHandle = connection.targetHandle
  if (!source || !target || !sourceHandle || !targetHandle) return FLOW_EDIT_HANDLE
  if (!isFlowHandle(sourceHandle) || targetHandle !== FLOW_DO_HANDLE) return FLOW_EDIT_HANDLE
  if (target === EXECUTION_ACCEPTS_NODE_ID || target === EXECUTION_RETURNS_NODE_ID) return FLOW_EDIT_IO
  if (!validFlowOut(manifest, source, sourceHandle)) return FLOW_EDIT_HANDLE
  if (isDetachedRoot(manifest, source)) return FLOW_EDIT_DETACHED
  const targetHit = locateManifestNode(manifest, target)
  if (!targetHit) return FLOW_EDIT_HANDLE
  return refuseConnectDryRun(manifest, { sourceId: source, sourceHandle, targetId: target })
}

function refuseConnectDryRun(manifest: ExecutionManifest, params: ConnectFlowParams): string | undefined {
  if (params.sourceId === params.targetId) return FLOW_EDIT_SELF
  const rootId = params.targetId
  const hit = locateManifestNode(manifest, rootId)
  if (!hit) return FLOW_EDIT_HANDLE
  for (let index = hit.index; index < hit.parent.length; index += 1) {
    const node = hit.parent[index]!
    if (node.id === params.sourceId || nodeContainsId(node, params.sourceId)) {
      return FLOW_EDIT_CYCLE
    }
  }
  const simulated = applyConnectFlow(cloneManifest(manifest), params)
  if (!simulated.ok) return simulated.reason
  if (!flowJoinRulesHold(simulated.manifest)) return FLOW_EDIT_JOIN
  return undefined
}

function applyConnectFlow(draft: ExecutionManifest, params: ConnectFlowParams): StructureEditResult {
  const rootId = params.targetId
  const extracted = extractChain(draft, rootId)
  if (!extracted || extracted.chain.length === 0) {
    return { ok: false, reason: STRUCTURE_EDIT_STEP_NOT_FOUND }
  }
  const slot = resolveInsertSlot(draft, params.sourceId, params.sourceHandle)
  if ("ok" in slot) return slot
  slot.parent.splice(slot.index, 0, ...extracted.chain)
  removeEmptyElseDeep(draft.steps)
  removeEmptyElseDeep(manifestDetached(draft) ?? [])
  const next = dropEmptyDetached(draft)
  if (next.steps.length === 0) return { ok: false, reason: FLOW_EDIT_LAST_STEP }
  return finalizeManifest(next)
}

/**
 * Move the target chain to the slot for a drawn flow line. One gesture, one tree edit.
 * @category App
 */
export function connectFlow(
  manifest: ExecutionManifest,
  params: ConnectFlowParams,
): StructureEditResult {
  const refusal = flowConnectionRefusal(manifest, {
    source: params.sourceId,
    target: params.targetId,
    sourceHandle: params.sourceHandle,
    targetHandle: FLOW_DO_HANDLE,
  })
  if (refusal) return { ok: false, reason: refusal }

  const applied = applyConnectFlow(cloneManifest(manifest), params)
  if (!applied.ok) return applied
  if (!flowJoinRulesHold(applied.manifest)) return { ok: false, reason: FLOW_EDIT_JOIN }
  return applied
}

/**
 * Detach the suffix of a derived flow line into `detached` entries.
 * @category App
 */
export function deleteFlow(manifest: ExecutionManifest, edge: ReactFlowEdge): StructureEditResult {
  if (edge.data.kind !== "flow") {
    return { ok: false, reason: STRUCTURE_EDIT_STEP_NOT_FOUND }
  }

  const targetId = edge.target
  const isJoin = edge.data.joinTarget === true

  const draft = cloneManifest(manifest)
  const hit = locateManifestNode(draft, targetId)
  if (!hit) return { ok: false, reason: STRUCTURE_EDIT_STEP_NOT_FOUND }

  if (hit.parent === draft.steps && hit.index === 0 && hit.parent.length === 1 && isJoin === false) {
    return { ok: false, reason: FLOW_EDIT_LAST_STEP }
  }

  const tail = hit.parent.splice(hit.index)
  let next: ExecutionManifest = appendDetachedNodes(draft, tail)

  removeEmptyElseDeep(next.steps)

  if (next.steps.length === 0) {
    return { ok: false, reason: FLOW_EDIT_LAST_STEP }
  }

  next = dropEmptyDetached(next)
  return finalizeManifest(next)
}

/**
 * Whether a selected flow line can be deleted.
 * @category App
 */
export function flowDeletePreview(
  manifest: ExecutionManifest,
  edge: ReactFlowEdge,
): { ok: true; label: string } | { ok: false; reason: string } {
  const result = deleteFlow(manifest, edge)
  if (!result.ok) return { ok: false, reason: result.reason }
  const targetId = edge.target
  const hit = locateManifestNode(manifest, targetId)
  const label = hit?.node && isStepNode(hit.node) ? hit.node.id : targetId
  return { ok: true, label }
}

/**
 * Build {@link ConnectFlowParams} for auto-flow after a data attach, when the target `do` is unconnected.
 * @category App
 */
export function autoFlowParamsForAttach(
  manifest: ExecutionManifest,
  sourceNodeId: string,
  sourceHandle: string,
  targetId: string,
): ConnectFlowParams | undefined {
  if (hasIncomingFlow(manifest, targetId)) return undefined
  if (sourceNodeId === EXECUTION_ACCEPTS_NODE_ID) {
    return { sourceId: EXECUTION_ACCEPTS_NODE_ID, sourceHandle: FLOW_THEN_HANDLE, targetId }
  }
  if (sourceHandle === LOOP_ITEM_HANDLE || sourceHandle === LOOP_INDEX_HANDLE) {
    return { sourceId: sourceNodeId, sourceHandle: FLOW_EACH_HANDLE, targetId }
  }
  const hit = locateManifestNode(manifest, sourceNodeId)
  if (hit?.node.type === "if" || hit?.node.type === "parallel") return undefined
  return { sourceId: sourceNodeId, sourceHandle: FLOW_THEN_HANDLE, targetId }
}

/**
 * Build {@link ConnectFlowParams} from a React Flow connection between flow ports.
 * @category App
 */
export function connectFlowTarget(connection: Connection): ConnectFlowParams | undefined {
  const source = connection.source
  const target = connection.target
  const sourceHandle = connection.sourceHandle
  const targetHandle = connection.targetHandle
  if (!source || !target || !sourceHandle || !targetHandle) return undefined
  if (!isFlowHandle(sourceHandle) || targetHandle !== FLOW_DO_HANDLE) return undefined
  return { sourceId: source, sourceHandle, targetId: target }
}

/**
 * Whether a flow connection is allowed.
 * @category App
 */
export function isValidFlowConnection(manifest: ExecutionManifest, connection: Connection): boolean {
  return flowConnectionRefusal(manifest, connection) === undefined
}

/**
 * Insertion placement when dropping on an existing flow line.
 * @category App
 */
export function placementForFlowEdge(
  _manifest: ExecutionManifest,
  edge: ReactFlowFlowEdge,
): AddStepPlacement {
  return { kind: "before", nodeId: edge.target }
}

/**
 * Insertion placement when drawing from a flow out handle onto empty canvas.
 * Refuses `do` and unknown handles.
 * @category App
 */
export function placementForFlowOrigin(
  manifest: ExecutionManifest,
  nodeId: string,
  handleId: string,
): AddStepPlacement | undefined {
  if (handleId === FLOW_DO_HANDLE || !isFlowHandle(handleId)) return undefined
  const draft = cloneManifest(manifest)
  const slot = resolveInsertSlot(draft, nodeId, handleId)
  if ("ok" in slot) return undefined

  if (nodeId === EXECUTION_ACCEPTS_NODE_ID && handleId === FLOW_THEN_HANDLE) {
    const first = draft.steps[0]
    if (!first) return { kind: "top" }
    return { kind: "before", nodeId: first.id }
  }
  const sourceHit = locateManifestNode(draft, nodeId)
  if (!sourceHit) return undefined
  const sourceNode = sourceHit.node

  if (isStepNode(sourceNode) && handleId === FLOW_THEN_HANDLE) {
    return { kind: "after", nodeId: sourceNode.id }
  }
  if (sourceNode.type === "loop") {
    if (handleId === FLOW_EACH_HANDLE) return { kind: "loop-body", loopId: sourceNode.id }
    if (handleId === FLOW_THEN_HANDLE) return { kind: "after", nodeId: sourceNode.id }
  }
  if (sourceNode.type === "if") {
    if (handleId === FLOW_IF_THEN_HANDLE) return { kind: "then-side", ifId: sourceNode.id }
    if (handleId === FLOW_ELSE_HANDLE) return { kind: "else-side", ifId: sourceNode.id }
  }
  if (sourceNode.type === "parallel" && handleId.startsWith(FLOW_PATH_HANDLE_PREFIX)) {
    const pathIndex =
      Number.parseInt(handleId.slice(FLOW_PATH_HANDLE_PREFIX.length), 10) - 1
    return { kind: "path-side", parallelId: sourceNode.id, pathIndex }
  }
  return undefined
}