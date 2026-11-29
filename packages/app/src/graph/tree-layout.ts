import type { IfNode, LoopNode, Node, ParallelNode } from "@executioncontrolprotocol/protocol"
import { isStepNode } from "./io-from-schema.js"
import { NODE_CARD_WIDTH, nodeBodyMetrics } from "./node-body-metrics.js"
import type { ReactFlowDocument, ReactFlowEncodeOptions, ReactFlowNode } from "./types.js"

/** Default flow node width for tree layout (pixels). @category App */
export const TREE_NODE_WIDTH = NODE_CARD_WIDTH
/** Horizontal gap between blocks in a row (pixels). @category App */
export const TREE_GAP_X = 48
/** Vertical gap between sibling side rows (pixels). @category App */
export const TREE_GAP_Y = 28
/**
 * Horizontal gap between an `if` / `parallel` control and its sides, and between the sides and the join (flow
 * pixels).
 * @category App
 */
export const TREE_FORK_GAP = 96
/** Extra vertical gap per nested control level on either side of a side boundary (pixels). @category App */
export const TREE_NEST_GAP = 30
/** Height assumed for a node the document does not contain (pixels). @category App */
export const TREE_FALLBACK_HEIGHT = 160
/** Vertical gap between detached root trees (pixels). @category App */
export const TREE_DETACHED_GAP = 48

/**
 * Extent of a laid-out block: its width, and how far it reaches above and below its centerline (pixels).
 * @internal
 */
interface Extent {
  width: number
  top: number
  bottom: number
}

const EMPTY_EXTENT: Extent = { width: 0, top: 0, bottom: 0 }

function nestingDepth(list: readonly Node[]): number {
  let depth = 0
  for (const node of list) {
    if (node.type === "if") depth = Math.max(depth, 1 + Math.max(nestingDepth(node.then), nestingDepth(node.else ?? [])))
    else if (node.type === "parallel") depth = Math.max(depth, 1 + Math.max(0, ...node.paths.map(nestingDepth)))
    else if (node.type === "loop") depth = Math.max(depth, 1 + nestingDepth(node.steps))
  }
  return depth
}

/**
 * Vertical gap between two stacked side rows: `TREE_GAP_Y` plus a nest term per nested control level, so sides that
 * hold nested controls get more room.
 * @category App
 */
export function sideStackGap(above: readonly Node[] = [], below: readonly Node[] = []): number {
  return TREE_GAP_Y + TREE_NEST_GAP * (nestingDepth(above) + nestingDepth(below))
}

interface LayoutCtx {
  byId: Map<string, ReactFlowNode>
  positions: Map<string, { x: number; y: number }>
  nodeWidth: number
  nodeHeight: number
}

function measure(rf: ReactFlowNode | undefined, ctx: LayoutCtx): { width: number; height: number } {
  if (!rf) return { width: ctx.nodeWidth, height: ctx.nodeHeight }
  const metrics = nodeBodyMetrics(rf)
  return { width: metrics.width, height: metrics.height }
}

function setPos(ctx: LayoutCtx, id: string, x: number, y: number): void {
  ctx.positions.set(id, { x, y })
}

function layoutNodeBox(id: string, x: number, centerY: number, ctx: LayoutCtx): Extent & { height: number } {
  const { width, height } = measure(ctx.byId.get(id), ctx)
  setPos(ctx, id, x, centerY - height / 2)
  return { width, top: height / 2, bottom: height / 2, height }
}

/**
 * Lay out a row of manifest blocks left to right on one centerline. The block after an `if` / `parallel` is its
 * join, placed on the same centerline.
 */
function layoutRow(nodes: readonly Node[], startX: number, centerY: number, ctx: LayoutCtx): Extent {
  if (nodes.length === 0) return EMPTY_EXTENT
  let x = startX
  let top = 0
  let bottom = 0
  nodes.forEach((node, index) => {
    if (index > 0) x += TREE_GAP_X
    const extent = layoutBlock(node, x, centerY, ctx)
    x += extent.width
    top = Math.max(top, extent.top)
    bottom = Math.max(bottom, extent.bottom)
  })
  return { width: x - startX, top, bottom }
}

function layoutBlock(node: Node, x: number, centerY: number, ctx: LayoutCtx): Extent {
  if (isStepNode(node)) return layoutNodeBox(node.id, x, centerY, ctx)
  if (node.type === "if") return layoutIf(node, x, centerY, ctx)
  if (node.type === "parallel") return layoutParallel(node, x, centerY, ctx)
  if (node.type === "loop") return layoutLoop(node, x, centerY, ctx)
  return EMPTY_EXTENT
}

function measureRow(nodes: readonly Node[], ctx: LayoutCtx): Extent {
  const scratch: LayoutCtx = { ...ctx, positions: new Map() }
  return layoutRow(nodes, 0, 0, scratch)
}

/** Where a lone non-empty side sits relative to the centerline. */
type LoneSide = "above" | "below" | "center"

/**
 * Centerline offsets for stacked rows. An even count straddles the centerline (half above, half below); an odd
 * count puts the middle row on it; a single row goes where `lone` says.
 */
function stackOffsets(sizes: readonly Extent[], gaps: readonly number[], lone: LoneSide): number[] {
  const m = sizes.length
  const offsets = new Array<number>(m).fill(0)
  if (m === 0) return offsets
  if (m === 1) {
    if (lone === "above") offsets[0] = -TREE_GAP_Y / 2 - sizes[0]!.bottom
    else if (lone === "below") offsets[0] = TREE_GAP_Y / 2 + sizes[0]!.top
    return offsets
  }
  let upFrom: number
  let downFrom: number
  if (m % 2 === 1) {
    const mid = (m - 1) / 2
    offsets[mid] = 0
    upFrom = mid - 1
    downFrom = mid + 1
  } else {
    const lo = m / 2 - 1
    const hi = m / 2
    offsets[lo] = -gaps[lo]! / 2 - sizes[lo]!.bottom
    offsets[hi] = gaps[lo]! / 2 + sizes[hi]!.top
    upFrom = lo - 1
    downFrom = hi + 1
  }
  for (let i = upFrom; i >= 0; i -= 1) {
    offsets[i] = offsets[i + 1]! - sizes[i + 1]!.top - gaps[i]! - sizes[i]!.bottom
  }
  for (let i = downFrom; i < m; i += 1) {
    offsets[i] = offsets[i - 1]! + sizes[i - 1]!.bottom + gaps[i - 1]! + sizes[i]!.top
  }
  return offsets
}

/**
 * Lay out the non-empty sides of an `if` / `parallel` to the right of the control, stacked around its centerline.
 * Empty sides take no row. Returns the extent of the fork (control plus sides, including the gap before the join).
 */
function layoutFork(
  controlId: string,
  sides: readonly (readonly Node[])[],
  lone: LoneSide,
  x: number,
  centerY: number,
  ctx: LayoutCtx,
): Extent {
  const control = layoutNodeBox(controlId, x, centerY, ctx)
  const rows = sides.filter((side) => side.length > 0)
  if (rows.length === 0) return { width: control.width, top: control.top, bottom: control.bottom }

  const sizes = rows.map((row) => measureRow(row, ctx))
  const gaps = rows.slice(0, -1).map((row, i) => sideStackGap(row, rows[i + 1]))
  const offsets = stackOffsets(sizes, gaps, lone)

  const columnX = x + control.width + TREE_FORK_GAP
  let sidesWidth = 0
  let top = control.top
  let bottom = control.bottom
  rows.forEach((row, i) => {
    const rowCenter = centerY + offsets[i]!
    layoutRow(row, columnX, rowCenter, ctx)
    sidesWidth = Math.max(sidesWidth, sizes[i]!.width)
    top = Math.max(top, -offsets[i]! + sizes[i]!.top)
    bottom = Math.max(bottom, offsets[i]! + sizes[i]!.bottom)
  })
  return { width: control.width + TREE_FORK_GAP + sidesWidth + (TREE_FORK_GAP - TREE_GAP_X), top, bottom }
}

function layoutIf(node: IfNode, x: number, centerY: number, ctx: LayoutCtx): Extent {
  const thenEmpty = node.then.length === 0
  return layoutFork(node.id, [node.then, node.else ?? []], thenEmpty ? "below" : "above", x, centerY, ctx)
}

function layoutParallel(node: ParallelNode, x: number, centerY: number, ctx: LayoutCtx): Extent {
  return layoutFork(node.id, node.paths, "center", x, centerY, ctx)
}

function layoutLoop(node: LoopNode, x: number, centerY: number, ctx: LayoutCtx): Extent {
  const control = layoutNodeBox(node.id, x, centerY, ctx)
  if (node.steps.length === 0) return { width: control.width, top: control.top, bottom: control.bottom }
  const body = layoutRow(node.steps, x + control.width + TREE_GAP_X, centerY, ctx)
  return {
    width: control.width + TREE_GAP_X + body.width,
    top: Math.max(control.top, body.top),
    bottom: Math.max(control.bottom, body.bottom),
  }
}

/**
 * Assign positions from a manifest tree. Optionally includes Inputs / Outputs bookends on the same centerline.
 * @category App
 */
export function layoutManifestTree(
  roots: readonly Node[],
  nodes: readonly ReactFlowNode[],
  options?: ReactFlowEncodeOptions,
  io?: { acceptsId?: string; returnsId?: string },
): Map<string, { x: number; y: number }> {
  const ctx: LayoutCtx = {
    byId: new Map(nodes.map((node) => [node.id, node])),
    positions: new Map(),
    nodeWidth: options?.nodeWidth ?? TREE_NODE_WIDTH,
    nodeHeight: options?.nodeHeight ?? TREE_FALLBACK_HEIGHT,
  }

  const margin = 24
  const centerY = margin + ctx.nodeHeight / 2
  let x = margin

  if (io?.acceptsId) {
    const accepts = layoutNodeBox(io.acceptsId, x, centerY, ctx)
    x += accepts.width + TREE_GAP_X
  }

  const body = layoutRow(roots, x, centerY, ctx)
  x += body.width

  if (io?.returnsId) {
    if (roots.length > 0 || io.acceptsId) x += TREE_GAP_X
    layoutNodeBox(io.returnsId, x, centerY, ctx)
  }

  return ctx.positions
}

/**
 * Apply tree layout positions to a React Flow document.
 * @category App
 */
export function treeLayoutReactFlowDocument(
  doc: ReactFlowDocument,
  roots: readonly Node[],
  options?: ReactFlowEncodeOptions,
  io?: { acceptsId?: string; returnsId?: string },
): ReactFlowDocument {
  const positions = layoutManifestTree(roots, doc.nodes, options, io)
  const nodes = doc.nodes.map((node): ReactFlowNode => {
    const pos = positions.get(node.id)
    const { width, height } = nodeBodyMetrics(node)
    const laid = pos ?? node.position
    return {
      ...node,
      position: { x: laid.x, y: laid.y },
      style: { ...node.style, width, height },
    }
  })
  return { nodes, edges: doc.edges.map((edge) => ({ ...edge })) }
}

/**
 * Offset every position in a laid-out document (for detached rows).
 * @category App
 */
export function translateDocumentNodes(doc: ReactFlowDocument, dx: number, dy: number): ReactFlowDocument {
  const nodes = doc.nodes.map(
    (node): ReactFlowNode => ({ ...node, position: { x: node.position.x + dx, y: node.position.y + dy } }),
  )
  return { ...doc, nodes }
}

/**
 * Bounding box edges of a laid-out set of nodes (flow coordinates).
 * @category App
 */
export function documentBounds(nodes: readonly ReactFlowNode[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const { width, height } = nodeBodyMetrics(node)
    minX = Math.min(minX, node.position.x)
    minY = Math.min(minY, node.position.y)
    maxX = Math.max(maxX, node.position.x + width)
    maxY = Math.max(maxY, node.position.y + height)
  }
  return { minX, minY, maxX, maxY }
}

/**
 * Bottom edge (y + height) of all nodes in a document.
 * @category App
 */
export function documentMaxY(nodes: readonly ReactFlowNode[]): number {
  return nodes.length === 0 ? 0 : documentBounds(nodes).maxY
}
