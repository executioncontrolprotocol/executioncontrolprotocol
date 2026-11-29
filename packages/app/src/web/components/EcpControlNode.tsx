import type { NodeProps } from "@xyflow/react"
import type { ReactFlowControlData, ReactFlowNode } from "../../graph/index.js"
import { DataSection, FlowSection, NodeCard, NodeHeader } from "./node-body.js"

/**
 * Data for {@link EcpControlNode}: the encoded control node plus run overlays.
 * @category App
 */
export interface EcpControlNodeData extends ReactFlowControlData {
  /** When true, flow and data ports accept connection gestures. */
  dataConnectable?: boolean
  /** Input port ids with an incoming data edge. */
  connectedTargetHandles?: string[]
  /** Output port ids with an outgoing data edge. */
  connectedSourceHandles?: string[]
  /** Taken side from `if.select` during a run overlay (`null` = neither). */
  choiceSide?: "then" | "else" | null
  /** Items finished so far (`for each`). */
  done?: number
  /** Item count (`for each`). */
  count?: number
  /** Current round (`for`, 0-based). */
  round?: number
}

const KIND_GLYPH: Record<ReactFlowControlData["controlKind"], string> = {
  if: "\u2442",
  forEach: "\u21BB",
  for: "\u21BB",
  parallel: "\u21C9",
}

const KIND_CAPABILITY: Record<ReactFlowControlData["controlKind"], string> = {
  if: "core \u00B7 if",
  forEach: "core \u00B7 for each",
  for: "core \u00B7 for",
  parallel: "core \u00B7 parallel",
}

const NODE_TYPE: Record<ReactFlowControlData["controlKind"], ReactFlowNode["type"]> = {
  if: "ecp-if",
  forEach: "ecp-loop",
  for: "ecp-loop",
  parallel: "ecp-parallel",
}

/**
 * The definition line of a control node: `if` condition, `for each` settings, `parallel` max concurrency (only
 * when set). A `for` loop has none.
 * @category App
 */
export function controlDefinition(node: ReactFlowControlData): string | undefined {
  if (node.controlKind === "if") {
    if (node.expression) return node.expression
    if (node.script !== undefined) return `script: ${node.script.trim().split("\n")[0] ?? ""}`
    return undefined
  }
  if (node.controlKind === "forEach") {
    const onError = node.onError === "continue" ? "continue" : "stop"
    return `concurrency ${node.concurrency ?? 1} \u00B7 on error: ${onError}`
  }
  if (node.controlKind === "parallel" && node.maxConcurrency !== undefined) {
    return `max concurrency ${node.maxConcurrency}`
  }
  return undefined
}

/**
 * Unified React Flow node for `if`, `loop`, and `parallel`: title with kind glyph, `core · <kind>`, definition,
 * FLOW (`do` and the outs), DATA (none for `parallel`).
 * @category App
 */
export function EcpControlNode({ id, data, selected }: NodeProps) {
  const node = data as unknown as EcpControlNodeData
  const targets = new Set(node.connectedTargetHandles ?? [])
  const sources = new Set(node.connectedSourceHandles ?? [])
  const connectable = node.dataConnectable ?? false
  const isLoop = node.controlKind === "for" || node.controlKind === "forEach"
  const legacyTestId =
    node.controlKind === "if" ? `ecp-if-${id}` : node.controlKind === "parallel" ? `ecp-parallel-${id}` : `ecp-loop-${id}`
  const flowNode = { type: NODE_TYPE[node.controlKind], data: node }
  const hasChips = node.detached || node.round !== undefined || (node.controlKind === "forEach" && node.count !== undefined)

  return (
    <NodeCard
      node={flowNode}
      tone={isLoop ? "loop" : "control"}
      className={[
        "ecp-rf-node",
        isLoop ? "ecp-rf-control--loop" : node.controlKind === "parallel" ? "ecp-rf-control--parallel" : "",
        selected ? "ecp-rf-node--selected" : "",
        node.detached ? "ecp-rf-node--detached" : "",
        node.choiceSide === "then" ? "ecp-rf-if--then" : "",
        node.choiceSide === "else" ? "ecp-rf-if--else" : "",
        node.choiceSide === null ? "ecp-rf-if--none" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-testid={legacyTestId}
      data-selected={selected ? "true" : "false"}
      data-control-kind={node.controlKind}
      data-choice-side={node.choiceSide ?? ""}
    >
      <NodeHeader
        title={
          <>
            <span className="ecp-control-glyph">{KIND_GLYPH[node.controlKind]}</span> {node.label}
          </>
        }
        titleTooltip={node.label}
        capability={KIND_CAPABILITY[node.controlKind]}
        capabilityTone={isLoop ? "loop" : "default"}
        definition={controlDefinition(node)}
        chips={
          hasChips ? (
            <>
              {node.controlKind === "forEach" && node.count !== undefined ? (
                <span className="ecp-node-chip" data-testid="ecp-loop-progress">
                  {node.done ?? 0} / {node.count}
                </span>
              ) : null}
              {node.round !== undefined ? (
                <span className="ecp-node-chip" data-testid="ecp-loop-round">
                  round {node.round + 1}
                </span>
              ) : null}
              {node.detached ? (
                <span className="ecp-rf-detached-badge" data-testid={`ecp-detached-${id}`}>
                  disconnected
                </span>
              ) : null}
            </>
          ) : undefined
        }
      />
      <FlowSection nodeId={id} node={flowNode} join={node.flowJoinTarget === true} connectable={connectable} />
      <DataSection
        nodeId={id}
        inputs={node.inputs}
        outputs={node.outputs}
        connectable={connectable}
        targets={targets}
        sources={sources}
      />
    </NodeCard>
  )
}
