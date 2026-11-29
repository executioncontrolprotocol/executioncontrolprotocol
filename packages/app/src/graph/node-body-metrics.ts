import { flowPortsForNode } from "./flow-handles.js"
import type { ReactFlowNode, ReactFlowPort } from "./types.js"

/** Card width for steps and control nodes (pixels; flow-ports mockups). @category App */
export const NODE_CARD_WIDTH = 230

/** Card width for the Inputs and Outputs nodes (pixels). @category App */
export const NODE_IO_WIDTH = 180

/** Height from the card's top edge to the FLOW divider: title, capability line, definition line (pixels). @category App */
export const NODE_HEADER_HEIGHT = 66

/** Extra header height for one chip row (detached badge, run round / item, loop progress). @category App */
export const NODE_HEADER_CHIP_ROW_HEIGHT = 15

/** Height of one flow or data port row (pixels). @category App */
export const NODE_PORT_ROW_HEIGHT = 20

/** Space from the FLOW divider to the first flow row (pixels). @category App */
export const NODE_FLOW_PAD_TOP = 8

/** Space from the DATA divider to the first data row (pixels). @category App */
export const NODE_DATA_PAD_TOP = 10

/** Space under the last row of a section, before the next divider or the card edge (pixels). @category App */
export const NODE_SECTION_PAD_BOTTOM = 8

/** Handle circle diameter (pixels; `r = 5` in the mockups). @category App */
export const NODE_HANDLE_SIZE = 10

/**
 * Rows and size of a node body.
 * @category App
 */
export interface NodeBodyMetrics {
  /** Number of flow rows (the larger of ins and outs). */
  flowRows: number
  /** Number of data rows (the larger of inputs and outputs); `0` means no DATA section. */
  dataRows: number
  /** Card width (pixels). */
  width: number
  /** Card height (pixels). */
  height: number
  /** Header block height including chip rows when present (pixels). */
  headerHeight: number
}

/**
 * Height of the FLOW section: padding plus one row per flow row.
 * @category App
 */
export function flowSectionHeight(flowRows: number): number {
  return NODE_FLOW_PAD_TOP + flowRows * NODE_PORT_ROW_HEIGHT + NODE_SECTION_PAD_BOTTOM
}

/**
 * Height of the DATA section (`0` when there are no data rows).
 * @category App
 */
export function dataSectionHeight(dataRows: number): number {
  if (dataRows <= 0) return 0
  return NODE_DATA_PAD_TOP + dataRows * NODE_PORT_ROW_HEIGHT + NODE_SECTION_PAD_BOTTOM
}

/**
 * Total card height from row counts.
 * @category App
 */
export function nodeBodyHeight(flowRows: number, dataRows: number, headerHeight = NODE_HEADER_HEIGHT): number {
  return headerHeight + flowSectionHeight(flowRows) + dataSectionHeight(dataRows)
}

interface HeaderChipHints {
  detached?: boolean
  round?: number
  item?: number
  count?: number
  controlKind?: string
}

/**
 * Whether the node header shows a chip row (layout height; run overlays may add chips not reflected here).
 * @category App
 */
export function nodeHeaderHasChipRow(data: HeaderChipHints): boolean {
  return (
    Boolean(data.detached) ||
    data.round !== undefined ||
    data.item !== undefined ||
    (data.controlKind === "forEach" && data.count !== undefined)
  )
}

/**
 * Header height for a node body, including an optional chip row.
 * @category App
 */
export function nodeHeaderHeight(node: Pick<ReactFlowNode, "type" | "data">): number {
  return NODE_HEADER_HEIGHT + (nodeHeaderHasChipRow(node.data as HeaderChipHints) ? NODE_HEADER_CHIP_ROW_HEIGHT : 0)
}

/**
 * Y (from the card's top edge) of the centre of flow row `index`.
 * @category App
 */
export function flowRowCenterY(index: number): number {
  return NODE_HEADER_HEIGHT + NODE_FLOW_PAD_TOP + index * NODE_PORT_ROW_HEIGHT + NODE_PORT_ROW_HEIGHT / 2
}

/**
 * Y (from the card's top edge) of the centre of data row `index`.
 * @category App
 */
export function dataRowCenterY(flowRows: number, index: number): number {
  return (
    NODE_HEADER_HEIGHT +
    flowSectionHeight(flowRows) +
    NODE_DATA_PAD_TOP +
    index * NODE_PORT_ROW_HEIGHT +
    NODE_PORT_ROW_HEIGHT / 2
  )
}

interface PortLists {
  inputs?: ReactFlowPort[]
  outputs?: ReactFlowPort[]
}

/**
 * Rows, width and height for a React Flow node. Shared by the node components and by layout, so a handle's Y
 * and a flow line's end point agree.
 * @category App
 */
export function nodeBodyMetrics(node: Pick<ReactFlowNode, "type" | "data">): NodeBodyMetrics {
  const flow = flowPortsForNode(node)
  const flowRows = Math.max(flow.ins.length, flow.outs.length, 1)
  const data = node.data as PortLists
  const dataRows = Math.max(data.inputs?.length ?? 0, data.outputs?.length ?? 0)
  const headerHeight = nodeHeaderHeight(node)
  return {
    flowRows,
    dataRows,
    width: node.type === "ecp-io" ? NODE_IO_WIDTH : NODE_CARD_WIDTH,
    height: nodeBodyHeight(flowRows, dataRows, headerHeight),
    headerHeight,
  }
}
