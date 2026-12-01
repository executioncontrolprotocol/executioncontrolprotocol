import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react"
import { Maximize, Minus, Plus, Redo2, Undo2, Workflow } from "lucide-react"
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type Connection,
  type NodeChange,
  type FinalConnectionState,
} from "@xyflow/react"
import type { ExecutionManifest, ValidationIssue } from "@executioncontrolprotocol/protocol"
import {
  appendEmptyParallelPath,
  connectFlow,
  connectFlowTarget,
  connectInputAndAttach,
  connectInputTarget,
  dataConnectionRefusal,
  deleteConnector,
  deleteStep,
  FLOW_DO_HANDLE,
  FLOW_EDIT_HANDLE,
  flowConnectionRefusal,
  flowEdgeAtPointInDocument,
  flowEdges,
  isValidFlowConnection,
  placementForFlowEdge,
  placementForFlowOrigin,
  ifSidesByNodeId,
  isDataHandle,
  isFlowEdgeUntaken,
  isFlowHandle,
  isUntakenSide,
  isStructureHeaderSelection,
  isValidDataConnection,
  placementForConnectionOrigin,
  portOnDocument,
  removeStructure,
  unwrapStructure,
  wrapSelectionIds,
  wrapSteps,
  CONNECTION_EDIT_INCOMPATIBLE,
  type AddStepPlacement,
  type IfSideRef,
  type PositionOverrides,
  type ReactFlowDocument,
  type ReactFlowPort,
  type ReactFlowStepData,
  type ReactFlowStepStatus,
  type StructureEditResult,
  type RunGraphState,
} from "../../graph/index.js"
import { EXECUTION_ACCEPTS_NODE_ID, EXECUTION_RETURNS_NODE_ID } from "../../graph/io-from-schema.js"
import { findNodePlacement } from "../../graph/manifest-walk.js"
import { openCanvasContextMenu } from "../lib/canvas-context-menu.js"
import { CanvasMenu, type CanvasMenuState } from "./CanvasMenu.js"
import { EcpConnectionLine } from "./EcpConnectionLine.js"
import { EcpDataEdge } from "./EcpDataEdge.js"
import { EcpFlowEdge } from "./EcpFlowEdge.js"
import { EcpControlNode, type EcpControlNodeData } from "./EcpControlNode.js"
import { EcpIoNode } from "./EcpIoNode.js"
import { EdgeMenuContext, type EdgeMenuContextValue } from "./edge-menu-context.js"
import { EcpStepNode, type EcpStepNodeData } from "./EcpStepNode.js"
import { CanvasEditContext } from "./canvas-edit-context.js"
import type { CapabilityOriginPort } from "./CapabilityMenu.js"

const nodeTypes = {
  "ecp-step": EcpStepNode,
  "ecp-io": EcpIoNode,
  "ecp-loop": EcpControlNode,
  "ecp-if": EcpControlNode,
  "ecp-parallel": EcpControlNode,
}
const edgeTypes = { "ecp-data": EcpDataEdge, "ecp-flow": EcpFlowEdge }
const EDGE_INTERACTION_WIDTH = 36
const FIT_VIEW_OPTIONS = { padding: 0.2, maxZoom: 1.2 }

/**
 * Selected data branch on the canvas.
 * @category App
 */
export interface SelectedEdge {
  /** Published edge id. */
  edgeId: string
}

/**
 * Request to bring a node into view. `nonce` changes on every request.
 * @category App
 */
export interface FocusRequest {
  /** Node id. */
  id: string
  /** Changes per request so the same node can be focused twice. */
  nonce: number
}

/**
 * Props for {@link GraphCanvas}.
 * @category App
 */
export interface GraphCanvasProps {
  /** Encoded, laid-out execution (with position overrides applied). */
  document: ReactFlowDocument
  /** Fit key from the pre-override dagre document. */
  layoutKey: string
  /** Open execution manifest (for menus). */
  manifest: ExecutionManifest
  /** Run statuses to overlay (live or replayed). */
  run: RunGraphState
  /** Node id to its error-severity validation issues. */
  nodeErrors: Record<string, ValidationIssue[]>
  /** Selected node or structure id. */
  selectedId?: string
  /** Multi-selected step ids (Shift / modifier click). */
  selectedStepIds: readonly string[]
  /** True while a run is busy or a replay is selected. */
  readOnly: boolean
  /** Allow step drags for position overrides only (run replay). */
  positionDragOnly?: boolean
  /** Selected data branch, when any. */
  selectedEdge?: SelectedEdge
  /** Called with the clicked node id, or undefined when the pane is clicked. */
  onSelect: (id: string | undefined) => void
  /** Update step multi-selection. */
  onSelectSteps: (ids: string[]) => void
  /** Called with the clicked edge, or undefined when the pane is clicked. */
  onSelectEdge: (selection: SelectedEdge | undefined) => void
  /** Persist a manifest edit (save path). */
  applyEdit: (edit: (manifest: ExecutionManifest) => StructureEditResult) => Promise<boolean>
  /** Bring this node into view. */
  focus?: FocusRequest
  /** Close the context menu when the canvas pans or zooms. */
  onMenuDismiss?: () => void
  /** Open the capability picker (phase 4+). */
  onOpenCapabilityMenu?: (
    clientX: number,
    clientY: number,
    placement: AddStepPlacement,
    origin?: CapabilityOriginPort,
    originPort?: ReactFlowPort,
    flowPosition?: { x: number; y: number },
  ) => void
  /** Persist drag stop positions to browser storage. */
  onPositionDragStop: (updates: PositionOverrides) => void
  /** Clear overrides and storage for this execution. */
  onAutoLayout: () => void
  /** Skip the next layout-driven fit (cursor-placed step). */
  suppressNextFitRef?: MutableRefObject<boolean>
  /** Undo the last committed edit. */
  onUndo: () => void
  /** Redo the last undone edit. */
  onRedo: () => void
  /** Undo control disabled (read-only or empty stack). */
  undoDisabled: boolean
  /** Redo control disabled. */
  redoDisabled: boolean
}

function topLevelPlacement(manifest: ExecutionManifest, selectedId: string | undefined): AddStepPlacement {
  if (!selectedId) return { kind: "top" }
  if (selectedId === EXECUTION_ACCEPTS_NODE_ID || selectedId === EXECUTION_RETURNS_NODE_ID) return { kind: "top" }
  if (!findNodePlacement(manifest.steps, selectedId)) return { kind: "top" }
  return { kind: "top", after: selectedId }
}

function findStepNode(document: ReactFlowDocument, nodeId: string): boolean {
  return document.nodes.some((node) => node.id === nodeId && node.type === "ecp-step")
}

function stepStatus(run: RunGraphState, id: string): ReactFlowStepStatus | undefined {
  const step = run.steps[id]
  if (step) return step.status
  return run.status === "running" ? "pending" : undefined
}

function connectedHandles(document: ReactFlowDocument): {
  targets: Map<string, string[]>
  sources: Map<string, string[]>
} {
  const targets = new Map<string, string[]>()
  const sources = new Map<string, string[]>()
  for (const edge of document.edges) {
    if (edge.data.kind !== "data") continue
    if (edge.targetHandle) targets.set(edge.target, [...(targets.get(edge.target) ?? []), edge.targetHandle])
    if (edge.sourceHandle) sources.set(edge.source, [...(sources.get(edge.source) ?? []), edge.sourceHandle])
  }
  return { targets, sources }
}

function buildNodes(
  document: ReactFlowDocument,
  run: RunGraphState,
  nodeErrors: Record<string, ValidationIssue[]>,
  selectedId: string | undefined,
  selectedStepIds: readonly string[],
  readOnly: boolean,
  positionDragOnly: boolean,
  ifSides: ReadonlyMap<string, readonly IfSideRef[]>,
): Node[] {
  const { targets, sources } = connectedHandles(document)
  const dataConnectable = !readOnly
  const nodeDraggable = !readOnly || positionDragOnly
  const choices = run.choices
  return document.nodes.map((node) => {
    const connected = {
      connectedTargetHandles: targets.get(node.id) ?? [],
      connectedSourceHandles: sources.get(node.id) ?? [],
    }
    let data: Record<string, unknown>
    if (node.type === "ecp-step") {
      const runStep = run.steps[node.id]
      const issues = nodeErrors[node.id] ?? []
      let status = stepStatus(run, node.id)
      if (isUntakenSide(ifSides.get(node.id), choices)) status = "skipped"
      const stepData = node.data as ReactFlowStepData
      const step: EcpStepNodeData = {
        ...stepData,
        ...connected,
        ...(status ? { status } : {}),
        ...(runStep?.round !== undefined ? { round: runStep.round } : {}),
        ...(runStep?.item !== undefined ? { item: runStep.item } : {}),
        ...(issues.length > 0 ? { invalid: true } : {}),
      }
      const message = runStep?.status === "failed" ? runStep.message : issues[0]?.message
      if (message) step.errorMessage = message
      step.dataConnectable = dataConnectable
      data = step as unknown as Record<string, unknown>
    } else if (node.type === "ecp-loop") {
      const loopRun = run.loopItems[node.id]
      const loopRound = run.loops[node.id]
      const loopNode: EcpControlNodeData = {
        ...(node.data as EcpControlNodeData),
        dataConnectable,
        ...connected,
        ...(loopRun ? { done: loopRun.done, count: loopRun.count } : {}),
        ...(loopRound ? { round: loopRound.round } : {}),
      }
      data = loopNode as unknown as Record<string, unknown>
    } else if (node.type === "ecp-if") {
      const choice = run.choices[node.id]
      data = {
        ...node.data,
        ...connected,
        dataConnectable,
        ...(choice !== undefined ? { choiceSide: choice } : {}),
      }
    } else {
      data = { ...node.data, ...connected, dataConnectable }
    }
    const nodeDimmed = isUntakenSide(ifSides.get(node.id), choices)
    const stepSelected = node.type === "ecp-step" && selectedStepIds.includes(node.id)
    const structureSelected =
      selectedId === node.id &&
      (node.type === "ecp-loop" || node.type === "ecp-if" || node.type === "ecp-parallel")
    return {
      id: node.id,
      type: node.type,
      position: node.position,
      data,
      selected: stepSelected || structureSelected || (node.type === "ecp-io" && selectedId === node.id),
      zIndex: 1000,
      connectable: dataConnectable,
      deletable: false,
      draggable: nodeDraggable,
      className: nodeDimmed ? "ecp-rf-node--dimmed" : undefined,
      ...(node.style?.width !== undefined ? { style: { width: node.style.width, height: node.style.height } } : {}),
    }
  })
}

function buildEdges(
  document: ReactFlowDocument,
  run: RunGraphState,
  ifSides: ReadonlyMap<string, readonly IfSideRef[]>,
  selectedEdge?: SelectedEdge,
): Edge[] {
  const edges: Edge[] = []
  for (const edge of document.edges) {
    if (edge.data.kind === "data") {
      if (!edge.sourceHandle || !edge.targetHandle) continue
      const selected = edge.id === selectedEdge?.edgeId
      edges.push({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: "ecp-data",
        data: { ...edge.data },
        className: `ecp-rf-edge--data${selected ? " ecp-rf-edge--selected" : ""}`,
        interactionWidth: EDGE_INTERACTION_WIDTH,
        zIndex: 500,
        selectable: true,
        selected,
      })
      continue
    }
    if (edge.data.kind === "flow") {
      const dimmed = isFlowEdgeUntaken(edge, ifSides, run.choices)
      const selected = edge.id === selectedEdge?.edgeId
      edges.push({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: "ecp-flow",
        data: { ...edge.data },
        className: `ecp-rf-edge--flow${dimmed ? " ecp-rf-edge--dimmed" : ""}${selected ? " ecp-rf-edge--selected" : ""}`,
        zIndex: selected ? 550 : 400,
        interactionWidth: EDGE_INTERACTION_WIDTH,
        selectable: true,
        selected,
        deletable: false,
        focusable: true,
      })
    }
  }
  return edges
}

function FocusNode({ focus }: { focus?: FocusRequest }) {
  const { fitView } = useReactFlow()
  useEffect(() => {
    if (!focus) return
    const frame = requestAnimationFrame(() => {
      void fitView({ nodes: [{ id: focus.id }], duration: 200, padding: 0.6, maxZoom: 1.2 })
    })
    return () => cancelAnimationFrame(frame)
  }, [fitView, focus])
  return null
}

function CaptureFlowProjection() {
  const { screenToFlowPosition } = useReactFlow()
  const holder = useContext(FlowProjectionRefContext)
  useEffect(() => {
    if (holder) holder.current = screenToFlowPosition
  }, [holder, screenToFlowPosition])
  return null
}

const FlowProjectionRefContext = createContext<
  React.MutableRefObject<((position: { x: number; y: number }) => { x: number; y: number }) | undefined> | undefined
>(undefined)

function FitGraphOnLayout({
  layoutKey,
  suppressNextFitRef,
}: {
  layoutKey: string
  suppressNextFitRef?: MutableRefObject<boolean>
}) {
  const { fitView } = useReactFlow()
  const lastKey = useRef<string | undefined>(undefined)
  const initialMount = useRef(true)
  useEffect(() => {
    if (layoutKey === lastKey.current) return
    const first = initialMount.current
    initialMount.current = false
    lastKey.current = layoutKey
    if (!first && suppressNextFitRef?.current) {
      suppressNextFitRef.current = false
      return
    }
    const frame = requestAnimationFrame(() => {
      void fitView(FIT_VIEW_OPTIONS)
    })
    return () => cancelAnimationFrame(frame)
  }, [fitView, layoutKey, suppressNextFitRef])

  useEffect(() => {
    const onResize = (): void => {
      requestAnimationFrame(() => {
        void fitView(FIT_VIEW_OPTIONS)
      })
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [fitView])

  return null
}

/**
 * View-only React Flow canvas of an execution with run and validation overlays. Reloads
 * keep the viewport; measured node sizes carry over while node ids persist.
 * @category App
 */
export function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasBody {...props} />
    </ReactFlowProvider>
  )
}

/** Canvas controls: zoom, fit, undo / redo and auto layout, all lucide line icons in one style. */
function CanvasControls({
  onUndo,
  onRedo,
  undoDisabled,
  redoDisabled,
  onAutoLayout,
}: {
  onUndo: () => void
  onRedo: () => void
  undoDisabled: boolean
  redoDisabled: boolean
  onAutoLayout: () => void
}) {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  return (
    <Controls showZoom={false} showFitView={false} showInteractive={false}>
      <ControlButton onClick={() => void zoomIn({ duration: 150 })} title="Zoom in" aria-label="Zoom in" data-testid="canvas-zoom-in">
        <Plus aria-hidden="true" />
      </ControlButton>
      <ControlButton onClick={() => void zoomOut({ duration: 150 })} title="Zoom out" aria-label="Zoom out" data-testid="canvas-zoom-out">
        <Minus aria-hidden="true" />
      </ControlButton>
      <ControlButton
        onClick={() => void fitView(FIT_VIEW_OPTIONS)}
        title="Fit view"
        aria-label="Fit view"
        data-testid="canvas-fit-view"
      >
        <Maximize aria-hidden="true" />
      </ControlButton>
      <ControlButton onClick={onUndo} disabled={undoDisabled} title="Undo" aria-label="Undo" data-testid="canvas-undo">
        <Undo2 aria-hidden="true" />
      </ControlButton>
      <ControlButton onClick={onRedo} disabled={redoDisabled} title="Redo" aria-label="Redo" data-testid="canvas-redo">
        <Redo2 aria-hidden="true" />
      </ControlButton>
      <ControlButton
        onClick={() => {
          onAutoLayout()
          void fitView(FIT_VIEW_OPTIONS)
        }}
        title="Auto layout"
        aria-label="Auto layout"
        data-testid="canvas-auto-layout"
      >
        <Workflow aria-hidden="true" />
      </ControlButton>
    </Controls>
  )
}

function GraphCanvasBody({
  document,
  layoutKey,
  manifest,
  run,
  nodeErrors,
  selectedId,
  selectedStepIds,
  readOnly,
  positionDragOnly = false,
  selectedEdge,
  onSelect,
  onSelectSteps,
  onSelectEdge,
  applyEdit,
  focus,
  onOpenCapabilityMenu,
  onMenuDismiss,
  onPositionDragStop,
  onAutoLayout,
  suppressNextFitRef,
  onUndo,
  onRedo,
  undoDisabled,
  redoDisabled,
}: GraphCanvasProps) {
  const ifSides = useMemo(() => ifSidesByNodeId(manifest), [manifest])
  const built = useMemo(
    () => buildNodes(document, run, nodeErrors, selectedId, selectedStepIds, readOnly, positionDragOnly, ifSides),
    [document, run, nodeErrors, selectedId, selectedStepIds, readOnly, positionDragOnly, ifSides],
  )
  const edges = useMemo(() => buildEdges(document, run, ifSides, selectedEdge), [document, run, ifSides, selectedEdge])
  const [menu, setMenu] = useState<CanvasMenuState | undefined>(undefined)
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | undefined>(undefined)
  const screenToFlowRef = useRef<
    ((position: { x: number; y: number }) => { x: number; y: number }) | undefined
  >(undefined)
  const [nodes, setNodes] = useState<Node[]>(built)

  useEffect(() => {
    setNodes((previous) => {
      const measured = new Map(previous.map((node) => [node.id, node.measured]))
      const dragging = new Map(
        previous.filter((node) => node.dragging === true).map((node) => [node.id, node.position] as const),
      )
      const merged = built.map((node) => {
        const size = measured.get(node.id)
        const dragPos = dragging.get(node.id)
        let next = size ? { ...node, measured: size } : node
        if (dragPos) next = { ...next, position: dragPos, dragging: true }
        return next
      })
      return merged
    })
  }, [built])

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const kept = changes.filter((change) => change.type === "dimensions" || change.type === "position")
    if (kept.length === 0) return
    setNodes((current) => applyNodeChanges(kept, current))
  }, [])

  const onNodeDragStop = useCallback(
    (_event: MouseEvent | TouchEvent, _node: Node, dragged: Node[]) => {
      if (readOnly && !positionDragOnly) return
      const updates: PositionOverrides = {}
      for (const node of dragged) updates[node.id] = { x: node.position.x, y: node.position.y }
      if (Object.keys(updates).length > 0) onPositionDragStop(updates)
    },
    [onPositionDragStop, positionDragOnly, readOnly],
  )

  const closeMenu = useCallback(() => setMenu(undefined), [])

  const edgeMenu = useMemo<EdgeMenuContextValue>(
    () => ({
      hoveredEdgeId,
      selectedEdgeId: selectedEdge?.edgeId,
      openMenu: (edgeId, clientX, clientY) => {
        setMenu({ kind: "edge", edgeId, clientX, clientY })
      },
    }),
    [hoveredEdgeId, selectedEdge?.edgeId],
  )

  const derivedFlow = useMemo(() => flowEdges(manifest), [manifest])

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return
      const flowTarget = connectFlowTarget(connection)
      if (flowTarget) {
        void applyEdit((current) => connectFlow(current, flowTarget))
        return
      }
      const target = connectInputTarget(connection)
      if (!target) return
      void applyEdit((current) => connectInputAndAttach(current, target))
    },
    [applyEdit],
  )

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      if (readOnly) return false
      const c = connection as Connection
      if (!c.source || !c.target) return false
      if (isFlowHandle(c.sourceHandle) || isFlowHandle(c.targetHandle)) {
        return isValidFlowConnection(manifest, c)
      }
      return isValidDataConnection(manifest, document, c)
    },
    [document, manifest, readOnly],
  )

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (readOnly) return
      if (state.isValid === true) return
      const fromHandle = state.fromHandle
      const fromNode = state.fromNode
      if (!fromHandle || !fromNode) return
      if (isFlowHandle(fromHandle.id)) {
        if (state.toNode != null && state.isValid === false) {
          const reason =
            flowConnectionRefusal(manifest, {
              source: fromNode.id,
              target: state.toNode.id,
              sourceHandle: fromHandle.id ?? "",
              targetHandle: state.toHandle?.id ?? FLOW_DO_HANDLE,
            }) ?? FLOW_EDIT_HANDLE
          void applyEdit(() => ({ ok: false, reason }))
          return
        }
        if (state.toNode == null && onOpenCapabilityMenu) {
          const placement = placementForFlowOrigin(manifest, fromNode.id, fromHandle.id ?? "")
          if (!placement) return
          const clientX = "clientX" in event ? event.clientX : event.changedTouches[0]?.clientX ?? 0
          const clientY = "clientY" in event ? event.clientY : event.changedTouches[0]?.clientY ?? 0
          const project = screenToFlowRef.current
          const flowPosition = project ? project({ x: clientX, y: clientY }) : undefined
          onOpenCapabilityMenu(clientX, clientY, placement, undefined, undefined, flowPosition)
        }
        return
      }
      if (!isDataHandle(fromHandle.id)) return

      if (state.toNode != null && state.isValid === false) {
        const reason =
          dataConnectionRefusal(manifest, document, {
            source: fromHandle.type === "source" ? fromNode.id : state.toNode.id,
            target: fromHandle.type === "source" ? state.toNode.id : fromNode.id,
            sourceHandle: fromHandle.type === "source" ? (fromHandle.id ?? "") : (state.toHandle?.id ?? ""),
            targetHandle: fromHandle.type === "source" ? (state.toHandle?.id ?? "") : (fromHandle.id ?? ""),
          }) ?? CONNECTION_EDIT_INCOMPATIBLE
        void applyEdit(() => ({ ok: false, reason }))
        return
      }

      if (state.toNode == null && onOpenCapabilityMenu) {
        const clientX = "clientX" in event ? event.clientX : event.changedTouches[0]?.clientX ?? 0
        const clientY = "clientY" in event ? event.clientY : event.changedTouches[0]?.clientY ?? 0
        const side = fromHandle.type === "source" ? "output" : "input"
        const origin: CapabilityOriginPort = { nodeId: fromNode.id, handleId: fromHandle.id ?? "", side }
        const placement = placementForConnectionOrigin(manifest, origin)
        const originPort =
          portOnDocument(
            document,
            fromNode.id,
            fromHandle.id ?? "",
            side === "output" ? "output" : "input",
          ) ?? ({ id: fromHandle.id ?? "", name: fromHandle.id ?? "", typeLabel: "unknown" } satisfies ReactFlowPort)
        const project = screenToFlowRef.current
        const flowPosition = project ? project({ x: clientX, y: clientY }) : undefined
        onOpenCapabilityMenu(clientX, clientY, placement, origin, originPort, flowPosition)
      }
    },
    [applyEdit, document, manifest, onOpenCapabilityMenu, readOnly],
  )

  const canvasEdit = useMemo(() => ({ manifest, document }), [document, manifest])

  return (
    <EdgeMenuContext.Provider value={edgeMenu}>
    <FlowProjectionRefContext.Provider value={screenToFlowRef}>
    <CanvasEditContext.Provider value={canvasEdit}>
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={onNodeDragStop}
      onMove={(event) => {
        // Only a pan / zoom the user makes closes menus; programmatic moves (fit view after a load or an edit) have no
        // event and must not close a menu the user just opened.
        if (!event) return
        closeMenu()
        onMenuDismiss?.()
      }}
      onNodeClick={(event, node) => {
        onSelectEdge(undefined)
        if (node.type === "ecp-step") {
          const additive = event.shiftKey || event.metaKey || event.ctrlKey
          if (additive) {
            if (!selectedStepIds.includes(node.id)) onSelectSteps([...selectedStepIds, node.id])
            onSelect(node.id)
          } else {
            onSelectSteps([node.id])
            onSelect(node.id)
          }
          return
        }
        onSelectSteps([])
        if (node.type === "ecp-loop" || node.type === "ecp-if" || node.type === "ecp-parallel" || node.type === "ecp-io") {
          onSelect(node.id)
        }
      }}
      onNodeContextMenu={(event, node) => {
        if (node.type === "ecp-io") {
          openCanvasContextMenu({ kind: "io" }, event)
          return
        }
        if (openCanvasContextMenu({ kind: "node", nodeId: node.id }, event) === "node") {
          setMenu({ kind: "node", nodeId: node.id, clientX: event.clientX, clientY: event.clientY })
        }
      }}
      onEdgeMouseEnter={(_, edge) => {
        if (edge.type === "ecp-data" || edge.type === "ecp-flow") setHoveredEdgeId(edge.id)
      }}
      onEdgeMouseLeave={() => setHoveredEdgeId(undefined)}
      onEdgeContextMenu={(event, edge) => {
        if (edge.type !== "ecp-data" && edge.type !== "ecp-flow") return
        if (openCanvasContextMenu({ kind: "edge" }, event) === "edge") {
          if (
            edge.type === "ecp-flow" &&
            !readOnly &&
            onOpenCapabilityMenu
          ) {
            const flowEdgeRecord = derivedFlow.find((entry) => entry.id === edge.id)
            if (flowEdgeRecord) {
              onOpenCapabilityMenu(
                event.clientX,
                event.clientY,
                placementForFlowEdge(manifest, flowEdgeRecord),
              )
              return
            }
          }
          setMenu({
            kind: "edge",
            edgeId: edge.id,
            clientX: event.clientX,
            clientY: event.clientY,
          })
        }
      }}
      onConnect={onConnect}
      onConnectEnd={onConnectEnd}
      isValidConnection={isValidConnection}
      connectionLineComponent={EcpConnectionLine}
      onPaneContextMenu={(event) => {
        openCanvasContextMenu({ kind: "pane" }, event)
        const project = screenToFlowRef.current
        if (!project || readOnly || !onOpenCapabilityMenu) return
        const flow = project({ x: event.clientX, y: event.clientY })
        const hitFlow = flowEdgeAtPointInDocument(document, derivedFlow, flow)
        const placement = hitFlow
          ? placementForFlowEdge(manifest, hitFlow)
          : topLevelPlacement(manifest, selectedId)
        onOpenCapabilityMenu(event.clientX, event.clientY, placement, undefined, undefined, flow)
      }}
      onEdgeClick={(_, edge) => {
        if (edge.type !== "ecp-data" && edge.type !== "ecp-flow") return
        onSelect(undefined)
        onSelectSteps([])
        onSelectEdge({ edgeId: edge.id })
      }}
      onPaneClick={() => {
        onSelect(undefined)
        onSelectSteps([])
        onSelectEdge(undefined)
        closeMenu()
        onMenuDismiss?.()
      }}
      deleteKeyCode={null}
      nodesDraggable
      nodesConnectable={!readOnly}
      elementsSelectable
      edgesFocusable
      minZoom={0.1}
      proOptions={{ hideAttribution: true }}
      colorMode="dark"
    >
      <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="var(--color-surface-container-highest)" />
      <CanvasControls
        onUndo={onUndo}
        onRedo={onRedo}
        undoDisabled={undoDisabled}
        redoDisabled={redoDisabled}
        onAutoLayout={onAutoLayout}
      />
      <FocusNode focus={focus} />
      <FitGraphOnLayout layoutKey={layoutKey} suppressNextFitRef={suppressNextFitRef} />
      <CaptureFlowProjection />
    </ReactFlow>
    </CanvasEditContext.Provider>
    </FlowProjectionRefContext.Provider>
    {menu ? (
      <CanvasMenu
        state={menu}
        readOnly={readOnly}
        manifest={manifest}
        edges={document.edges}
        selectedStepIds={selectedStepIds}
        onClose={closeMenu}
        onConfigure={() => {
          if (menu.kind === "node") {
            onSelectEdge(undefined)
            onSelectSteps(findStepNode(document, menu.nodeId) ? [menu.nodeId] : [])
            onSelect(menu.nodeId)
          } else {
            onSelect(undefined)
            onSelectSteps([])
            onSelectEdge({ edgeId: menu.edgeId })
          }
          closeMenu()
        }}
        onDeleteConnector={() => {
          if (menu.kind !== "edge") return
          const edge = document.edges.find((entry) => entry.id === menu.edgeId)
          if (!edge) return
          void applyEdit((current) => deleteConnector(current, edge)).then((ok) => {
            if (ok) closeMenu()
          })
        }}
        onWrap={(kind) => {
          if (menu.kind !== "node") return
          const ids = wrapSelectionIds(selectedStepIds, menu.nodeId)
          void applyEdit((current) => wrapSteps(current, ids, kind)).then((ok) => {
            if (ok) closeMenu()
          })
        }}
        onDelete={() => {
          if (menu.kind !== "node") return
          const nodeId = menu.nodeId
          void applyEdit((current) =>
            isStructureHeaderSelection(current, nodeId) ? unwrapStructure(current, nodeId) : deleteStep(current, nodeId),
          ).then((ok) => {
            if (ok) closeMenu()
          })
        }}
        onDeleteWithNodes={() => {
          if (menu.kind !== "node") return
          const nodeId = menu.nodeId
          void applyEdit((current) => removeStructure(current, nodeId)).then((ok) => {
            if (ok) closeMenu()
          })
        }}
        onOpenCapabilityMenu={
          onOpenCapabilityMenu
            ? (clientX, clientY, placement) => {
                closeMenu()
                onOpenCapabilityMenu(clientX, clientY, placement)
              }
            : undefined
        }
        onAppendEmptyPath={(parallelId) => {
          void applyEdit((current) => appendEmptyParallelPath(current, parallelId)).then((ok) => {
            if (ok) closeMenu()
          })
        }}
      />
    ) : null}
    </EdgeMenuContext.Provider>
  )
}
