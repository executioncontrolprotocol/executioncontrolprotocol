import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import { detachedNodeIds } from "./connection-edit.js"
import type { PositionOverrides } from "./positions.js"
import type { ReactFlowDocument } from "./types.js"

/**
 * Node ids that entered the detached set after a manifest edit.
 * @category App
 */
export function nodeIdsNewlyDetached(before: ExecutionManifest, after: ExecutionManifest): Set<string> {
  const previous = detachedNodeIds(before)
  const next = detachedNodeIds(after)
  const out = new Set<string>()
  for (const id of next) {
    if (!previous.has(id)) out.add(id)
  }
  return out
}

/**
 * Node ids that left the detached set after a manifest edit (reconnected to the flow).
 * @category App
 */
export function nodeIdsLeavingDetached(before: ExecutionManifest, after: ExecutionManifest): Set<string> {
  const previous = detachedNodeIds(before)
  const next = detachedNodeIds(after)
  const out = new Set<string>()
  for (const id of previous) {
    if (!next.has(id)) out.add(id)
  }
  return out
}

/**
 * Current canvas positions for the listed node ids.
 * @category App
 */
export function positionOverridesForNodeIds(
  document: ReactFlowDocument,
  nodeIds: Iterable<string>,
): PositionOverrides {
  const wanted = new Set(nodeIds)
  const out: PositionOverrides = {}
  for (const node of document.nodes) {
    if (wanted.has(node.id)) {
      out[node.id] = { x: node.position.x, y: node.position.y }
    }
  }
  return out
}

/**
 * Remove override entries for the listed node ids.
 * @category App
 */
export function dropPositionOverridesForIds(
  overrides: PositionOverrides,
  nodeIds: Iterable<string>,
): PositionOverrides {
  const drop = new Set(nodeIds)
  if (drop.size === 0) return overrides
  const next: PositionOverrides = { ...overrides }
  for (const id of drop) delete next[id]
  return next
}

/**
 * Position overrides to apply after a structural manifest edit that may detach or reconnect nodes.
 * @category App
 */
export function positionOverridesAfterStructuralEdit(
  before: ExecutionManifest,
  after: ExecutionManifest,
  document: ReactFlowDocument,
  current: PositionOverrides,
): PositionOverrides {
  let next = dropPositionOverridesForIds(current, nodeIdsLeavingDetached(before, after))
  const pinned = positionOverridesForNodeIds(document, nodeIdsNewlyDetached(before, after))
  next = { ...next, ...pinned }
  return next
}