import type { ExecutionManifest, IfNode, LoopNode, Node, ParallelNode, StepNode } from "@executioncontrolprotocol/protocol"
import { extractDataEdges, OUTPUT_HANDLE_ID } from "./extract-data-edges.js"
import {
  acceptsPropertyKeys,
  acceptsReactFlowNode,
  EXECUTION_ACCEPTS_NODE_ID,
  EXECUTION_RETURNS_NODE_ID,
  isStepNode,
  returnsReactFlowNode,
} from "./io-from-schema.js"
import { jsonSchemaObjectProperties } from "./json-schema.js"
import { flowEdges, joinTargetIds } from "./flow-edges.js"
import { annotateLoopThenDetours, loopsInManifest } from "./loop-then-detour.js"
import {
  documentBounds,
  treeLayoutReactFlowDocument,
  translateDocumentNodes,
  TREE_DETACHED_GAP,
} from "./tree-layout.js"
import { loopsCrossedBetween, typeLabelCrossingLoops } from "./loop-export-type.js"
import { ensureInputPort, ensureOutputPort, portsForStep } from "./ports-from-schema.js"
import { refPathsFromValue } from "./markers.js"
import { portsFromJsonSchemaObject } from "./io-from-schema.js"
import type {
  CapabilitySchemaIndex,
  ReactFlowDocument,
  ReactFlowEdge,
  ReactFlowEncodeOptions,
  ReactFlowIfData,
  ReactFlowLoopItemsData,
  ReactFlowNode,
  ReactFlowParallelData,
  ReactFlowPort,
  ReactFlowStepData,
} from "./types.js"
import {
  EMPTY_INPUT_PORT_ID,
  LOOP_COUNT_HANDLE,
  LOOP_INDEX_HANDLE,
  LOOP_ITEM_HANDLE,
  LOOP_ITEMS_HANDLE,
} from "./types.js"

interface EncodeContext {
  manifest: ExecutionManifest
  capabilitySchemas: CapabilitySchemaIndex | undefined
  capabilityMeta: Record<string, { contract?: "step"; code?: "script" | "expression"; summary?: string }> | undefined
}

function withEmptyInputPort(inputs: ReactFlowPort[]): ReactFlowPort[] {
  if (inputs.some((port) => port.id === EMPTY_INPUT_PORT_ID)) return inputs
  return [...inputs, { id: EMPTY_INPUT_PORT_ID, name: "", typeLabel: "unknown", required: false }]
}

function stepUsesMultiCardinal(step: StepNode, ctx: EncodeContext): boolean {
  if (step.accepts !== undefined) return true
  const meta = ctx.capabilityMeta?.[step.uses]
  return meta?.contract === "step" && meta?.code === "script"
}

function loopMode(node: LoopNode): "for" | "forEach" {
  return node.mode
}

function renderStep(node: StepNode, ctx: EncodeContext): ReactFlowNode {
  const ports = portsForStep(node, ctx.capabilitySchemas?.[node.uses])
  if (stepUsesMultiCardinal(node, ctx)) ports.inputs = withEmptyInputPort(ports.inputs)
  const summary = ctx.capabilityMeta?.[node.uses]?.summary
  const data: ReactFlowStepData = {
    label: node.label ?? node.id,
    uses: node.uses,
    ...(summary ? { summary } : {}),
    ...(node.as !== undefined ? { as: node.as } : {}),
    ...(node.mode !== undefined ? { mode: node.mode } : {}),
    ...(node.config !== undefined ? { config: node.config } : {}),
    inputs: ports.inputs,
    outputs: ports.outputs,
  }
  return { id: node.id, type: "ecp-step", position: { x: 0, y: 0 }, data }
}

function ifPorts(node: IfNode): { inputs: ReactFlowPort[]; outputs: ReactFlowPort[] } {
  const inputs = portsFromJsonSchemaObject(node.accepts)
  if (node.input) {
    for (const [key, value] of Object.entries(node.input)) {
      const paths = refPathsFromValue(value)
      const port = inputs.find((p) => p.id === key) ?? { id: key, name: key, typeLabel: "unknown" }
      if (paths && paths.length > 0) {
        port.binding = "ref"
        port.refPath = paths.map((ref) => (ref.startsWith("state.") ? ref.slice(6) : ref)).join(", ")
        if (paths.length > 1) port.refBranchCount = paths.length
      }
    }
  }
  return { inputs: withEmptyInputPort(inputs), outputs: [] }
}

function ifReactFlowNode(node: IfNode): ReactFlowNode {
  const ports = ifPorts(node)
  const data: ReactFlowIfData = {
    controlKind: "if",
    label: node.label ?? node.id,
    ...(node.expression !== undefined ? { expression: node.expression } : {}),
    ...(node.expression === undefined && node.script?.source !== undefined ? { script: node.script.source } : {}),
    inputs: ports.inputs,
    outputs: ports.outputs,
  }
  return { id: node.id, type: "ecp-if", position: { x: 0, y: 0 }, data }
}

function parallelPorts(_node: ParallelNode): { inputs: ReactFlowPort[]; outputs: ReactFlowPort[] } {
  return { inputs: [], outputs: [] }
}

function parallelReactFlowNode(node: ParallelNode): ReactFlowNode {
  const ports = parallelPorts(node)
  const data: ReactFlowParallelData = {
    controlKind: "parallel",
    label: node.label ?? node.id,
    pathCount: node.paths.length,
    ...(node.maxConcurrency !== undefined ? { maxConcurrency: node.maxConcurrency } : {}),
    inputs: ports.inputs,
    outputs: ports.outputs,
  }
  return { id: node.id, type: "ecp-parallel", position: { x: 0, y: 0 }, data }
}

function loopReactFlowNode(node: LoopNode): ReactFlowNode {
  const mode = loopMode(node)
  const inputs: ReactFlowPort[] = []
  const outputs: ReactFlowPort[] = []
  if (mode === "forEach") {
    inputs.push({ id: LOOP_ITEMS_HANDLE, name: "items", typeLabel: "array" })
    if (node.as) {
      outputs.push({ id: LOOP_ITEM_HANDLE, name: "item", typeLabel: "unknown" })
      outputs.push({ id: LOOP_INDEX_HANDLE, name: "index", typeLabel: "integer" })
    }
  } else if (mode === "for") {
    inputs.push({ id: LOOP_COUNT_HANDLE, name: "count", typeLabel: "integer" })
    if (node.as) outputs.push({ id: LOOP_INDEX_HANDLE, name: "index", typeLabel: "integer" })
  }
  const data: ReactFlowLoopItemsData = {
    controlKind: mode,
    label: node.label ?? node.id,
    ...(node.as !== undefined ? { as: node.as } : {}),
    ...(mode === "forEach" ? { concurrency: node.concurrency ?? 1, onError: node.onError ?? "fail" } : {}),
    inputs,
    outputs,
  }
  return { id: node.id, type: "ecp-loop", position: { x: 0, y: 0 }, data }
}

function renderNodes(nodes: readonly Node[], ctx: EncodeContext): ReactFlowNode[] {
  const out: ReactFlowNode[] = []
  for (const node of nodes) {
    if (isStepNode(node)) {
      out.push(renderStep(node, ctx))
    } else if (node.type === "if") {
      out.push(ifReactFlowNode(node), ...renderNodes(node.then, ctx), ...renderNodes(node.else ?? [], ctx))
    } else if (node.type === "parallel") {
      out.push(parallelReactFlowNode(node))
      for (const path of node.paths) out.push(...renderNodes(path, ctx))
    } else if (node.type === "loop") {
      out.push(loopReactFlowNode(node), ...renderNodes(node.steps, ctx))
    }
  }
  return out
}

function returnsSourceHandle(node: ReactFlowNode): string {
  if (node.type === "ecp-loop") {
    const data = node.data as ReactFlowLoopItemsData
    return data.outputs[0]?.id ?? LOOP_ITEM_HANDLE
  }
  const data = node.data as ReactFlowStepData
  if (data.outputs.some((port) => port.id === OUTPUT_HANDLE_ID)) return OUTPUT_HANDLE_ID
  return data.outputs[0]?.id ?? OUTPUT_HANDLE_ID
}

function lastWriterByKey(nodes: ReactFlowNode[]): Map<string, ReactFlowNode> {
  const out = new Map<string, ReactFlowNode>()
  for (const node of nodes) {
    if (node.type === "ecp-step") {
      const as = (node.data as ReactFlowStepData).as
      if (as) out.set(as, node)
    }
  }
  return out
}

function extractReturnsEdges(manifest: ExecutionManifest, stepNodes: ReactFlowNode[]): ReactFlowEdge[] {
  const fields = jsonSchemaObjectProperties(manifest.execution?.returns)
  if (fields.length === 0) return []
  const acceptsKeys = acceptsPropertyKeys(manifest)
  const writers = lastWriterByKey(stepNodes)
  const edges: ReactFlowEdge[] = []
  fields.forEach((field, i) => {
    const writer = writers.get(field.name)
    if (writer) {
      edges.push({
        id: `data-returns-${i}-${writer.id}-${field.name}`,
        source: writer.id,
        target: EXECUTION_RETURNS_NODE_ID,
        sourceHandle: returnsSourceHandle(writer),
        targetHandle: field.name,
        data: { kind: "data", inputPath: field.name, statePath: `state.${field.name}` },
      })
      return
    }
    if (!acceptsKeys.has(field.name)) return
    edges.push({
      id: `data-returns-${i}-${EXECUTION_ACCEPTS_NODE_ID}-${field.name}`,
      source: EXECUTION_ACCEPTS_NODE_ID,
      target: EXECUTION_RETURNS_NODE_ID,
      sourceHandle: field.name,
      targetHandle: field.name,
      data: { kind: "data", inputPath: field.name, statePath: `state.${field.name}` },
    })
  })
  return edges
}

function applyLoopCrossingTypes(manifest: ExecutionManifest, nodes: ReactFlowNode[], edges: ReactFlowEdge[]): void {
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  for (const edge of edges) {
    if (edge.data.kind !== "data") continue
    const target = nodesById.get(edge.target)
    if (!target || target.type !== "ecp-step") continue
    const loopsCrossed = loopsCrossedBetween(manifest, edge.target, edge.source)
    if (loopsCrossed <= 0) continue
    const data = target.data as ReactFlowStepData
    const handle = edge.targetHandle
    if (!handle) continue
    const port = data.inputs.find((p) => p.id === handle)
    if (port) port.typeLabel = typeLabelCrossingLoops(port.typeLabel, loopsCrossed)
  }
}

function ensureEdgePorts(nodesById: Map<string, ReactFlowNode>, edges: ReactFlowEdge[]): void {
  for (const edge of edges) {
    const source = nodesById.get(edge.source)
    const target = nodesById.get(edge.target)
    const portLists = (node: ReactFlowNode | undefined): ReactFlowPort[] | undefined => {
      if (!node) return undefined
      if (node.type === "ecp-step") return (node.data as ReactFlowStepData).outputs
      if (node.type === "ecp-loop") return (node.data as ReactFlowLoopItemsData).outputs
      if (node.type === "ecp-if") return (node.data as ReactFlowIfData).outputs
      if (node.type === "ecp-parallel") return (node.data as ReactFlowParallelData).outputs
      if (node.type === "ecp-io") return (node.data as { outputs: ReactFlowPort[] }).outputs
      return undefined
    }
    const inputLists = (node: ReactFlowNode | undefined): ReactFlowPort[] | undefined => {
      if (!node) return undefined
      if (node.type === "ecp-step") return (node.data as ReactFlowStepData).inputs
      if (node.type === "ecp-loop") return (node.data as ReactFlowLoopItemsData).inputs
      if (node.type === "ecp-if") return (node.data as ReactFlowIfData).inputs
      if (node.type === "ecp-parallel") return (node.data as ReactFlowParallelData).inputs
      if (node.type === "ecp-io") return (node.data as { inputs: ReactFlowPort[] }).inputs
      return undefined
    }
    if (edge.sourceHandle) ensureOutputPort(portLists(source) ?? [], edge.sourceHandle)
    if (edge.targetHandle) ensureInputPort(inputLists(target) ?? [], edge.targetHandle)
  }
}

/**
 * Convert an execution manifest into a positioned React Flow document.
 * @category App
 */
export function executionToReactFlow(
  manifest: ExecutionManifest,
  options?: ReactFlowEncodeOptions,
): ReactFlowDocument {
  const flow = flowEdges(manifest)
  const joins = joinTargetIds(flow)
  const ctx: EncodeContext = {
    manifest,
    capabilitySchemas: options?.capabilitySchemas,
    capabilityMeta: options?.capabilityMeta,
  }
  const steps = Array.isArray(manifest.steps) ? manifest.steps : []
  const acceptsNode = acceptsReactFlowNode(manifest)
  const returnsNode = returnsReactFlowNode(manifest)
  const bodyNodes = renderNodes(steps, ctx)

  const nodes: ReactFlowNode[] = [acceptsNode, ...bodyNodes]
  if (returnsNode) nodes.push(returnsNode)
  const nodesById = new Map(nodes.map((node) => [node.id, node]))

  const outputPortIds = new Map<string, string[]>()
  const inputPortIds = new Map<string, string[]>()
  for (const node of bodyNodes) {
    if (node.type === "ecp-step") {
      const data = node.data as ReactFlowStepData
      outputPortIds.set(node.id, data.outputs.map((port) => port.id))
      inputPortIds.set(node.id, data.inputs.map((port) => port.id))
    } else if (node.type === "ecp-loop" || node.type === "ecp-if" || node.type === "ecp-parallel") {
      const data = node.data as { inputs: ReactFlowPort[]; outputs: ReactFlowPort[] }
      outputPortIds.set(node.id, data.outputs.map((port) => port.id))
      inputPortIds.set(node.id, data.inputs.map((port) => port.id))
    }
  }

  const acceptsKeys = acceptsPropertyKeys(manifest)
  const dataEdges: ReactFlowEdge[] = [
    ...extractDataEdges(steps, acceptsKeys, outputPortIds, inputPortIds),
    ...extractReturnsEdges(manifest, bodyNodes),
  ]
  ensureEdgePorts(nodesById, dataEdges)
  applyLoopCrossingTypes(manifest, nodes, dataEdges)

  const laid = treeLayoutReactFlowDocument(
    { nodes, edges: [] },
    steps,
    options,
    returnsNode ? { acceptsId: acceptsNode.id, returnsId: returnsNode.id } : { acceptsId: acceptsNode.id },
  )
  let flowNodes = laid.nodes.map((node) =>
    joins.has(node.id) ? { ...node, data: { ...node.data, flowJoinTarget: true } } : node,
  )

  // Each detached root is its own tree, stacked below the main flow with no flow lines between them.
  let nextTop = documentBounds(flowNodes).maxY + TREE_DETACHED_GAP
  const mainMinX = documentBounds(flowNodes).minX
  for (const root of manifest.detached ?? []) {
    const rootNodes = renderNodes([root], ctx)
    const rootLayout = treeLayoutReactFlowDocument({ nodes: rootNodes, edges: [] }, [root], options)
    const bounds = documentBounds(rootLayout.nodes)
    const placed = translateDocumentNodes(rootLayout, mainMinX - bounds.minX, nextTop - bounds.minY).nodes.map(
      (node): ReactFlowNode => ({
        ...node,
        data: { ...node.data, detached: true, ...(joins.has(node.id) ? { flowJoinTarget: true } : {}) },
      }),
    )
    flowNodes = [...flowNodes, ...placed]
    nextTop += bounds.maxY - bounds.minY + TREE_DETACHED_GAP
  }

  const loops = loopsInManifest(steps)
  const edges = annotateLoopThenDetours(loops, flowNodes, [...flow, ...dataEdges])

  return { nodes: flowNodes, edges }
}
