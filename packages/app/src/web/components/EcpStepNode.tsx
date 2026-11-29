import type { NodeProps } from "@xyflow/react"
import { AlertTriangle } from "lucide-react"
import { type ReactFlowStepData, type ReactFlowStepStatus } from "../../graph/index.js"
import { DataSection, FlowSection, NodeCard, NodeHeader } from "./node-body.js"

/**
 * Data for {@link EcpStepNode}: the encoded step plus run and validation overlays.
 * @category App
 */
export interface EcpStepNodeData extends ReactFlowStepData {
  /** When true, flow and data ports accept connection gestures. */
  dataConnectable?: boolean
  /** Run status, when a run is shown. */
  status?: ReactFlowStepStatus
  /** Loop round of the status, when inside a loop. */
  round?: number
  /** forEach item index of the status. */
  item?: number
  /** Failure message, or the first validation issue message. */
  errorMessage?: string
  /** True when validation reported an error on this node. */
  invalid?: boolean
  /** Input port ids with an incoming data edge. */
  connectedTargetHandles?: string[]
  /** Output port ids with an outgoing data edge. */
  connectedSourceHandles?: string[]
}

/**
 * React Flow node for a capability step: title, capability and definition, FLOW (`do` / `then`), DATA ports with
 * their bindings, and run / validation status.
 * @category App
 */
export function EcpStepNode({ id, data, selected }: NodeProps) {
  const step = data as unknown as EcpStepNodeData
  const connectable = step.dataConnectable ?? false
  const targets = new Set(step.connectedTargetHandles ?? [])
  const sources = new Set(step.connectedSourceHandles ?? [])
  const classes = [
    step.status && step.status !== "idle" ? `ecp-rf-node--${step.status}` : "",
    step.invalid ? "ecp-rf-node--invalid" : "",
    selected ? "ecp-rf-node--selected" : "",
    step.detached ? "ecp-rf-node--detached" : "",
  ]
    .filter(Boolean)
    .join(" ")
  const showError = Boolean(step.errorMessage) && (step.invalid || step.status === "failed")
  const hasChips = step.round !== undefined || step.item !== undefined || Boolean(step.detached)

  return (
    <NodeCard
      node={{ type: "ecp-step", data: step }}
      tone="step"
      className={`ecp-rf-node ${classes}`}
      data-testid={`ecp-step-${id}`}
      data-status={step.status ?? "idle"}
      data-selected={selected ? "true" : "false"}
      data-invalid={step.invalid ? "true" : "false"}
    >
      <NodeHeader
        title={step.label}
        capability={step.uses}
        definition={step.summary}
        chips={
          hasChips ? (
            <>
              {step.round !== undefined ? <span className="ecp-node-chip">round {step.round}</span> : null}
              {step.item !== undefined ? <span className="ecp-node-chip">item {step.item}</span> : null}
              {step.detached ? (
                <span className="ecp-rf-detached-badge" data-testid={`ecp-detached-${id}`}>
                  disconnected
                </span>
              ) : null}
            </>
          ) : undefined
        }
        corner={
          showError ? (
            <span data-testid="ecp-step-error" title={step.errorMessage}>
              <AlertTriangle className="h-3.5 w-3.5 text-error" aria-label={step.errorMessage} />
            </span>
          ) : undefined
        }
      />
      <FlowSection nodeId={id} node={{ type: "ecp-step", data: step }} join={step.flowJoinTarget === true} connectable={connectable} />
      <DataSection
        nodeId={id}
        inputs={step.inputs}
        outputs={step.outputs}
        connectable={connectable}
        targets={targets}
        sources={sources}
      />
    </NodeCard>
  )
}
