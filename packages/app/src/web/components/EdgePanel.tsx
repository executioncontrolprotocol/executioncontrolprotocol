import { GitBranch, Unplug, Trash2 } from "lucide-react"
import type { ExecutionManifest } from "@executioncontrolprotocol/protocol"
import {
  connectorDeletePreview,
  deleteConnector,
  flowDeletePreview,
  type ReactFlowDataEdgeData,
  type ReactFlowEdge,
  type StructureEditResult,
} from "../../graph/index.js"

/**
 * Props for {@link EdgePanel}.
 * @category App
 */
export interface EdgePanelProps {
  /** Open execution manifest. */
  manifest?: ExecutionManifest
  /** Selected branch or flow line. */
  edge?: ReactFlowEdge
  /** True while a run is busy or a replay is selected. */
  readOnly?: boolean
  /** Persist a manifest edit (one saved edit, one undo step). */
  applyManifestEdit?: (edit: (manifest: ExecutionManifest) => StructureEditResult) => Promise<boolean>
  /** Called after the branch or flow line was deleted. */
  onDeleted?: () => void
}

/**
 * Inspector for a selected data branch or flow line: its ports and delete / detach.
 * @category App
 */
export function EdgePanel({ manifest, edge, readOnly = false, applyManifestEdit, onDeleted }: EdgePanelProps) {
  if (!edge) {
    return (
      <section data-testid="edge-panel" className="space-y-2 text-[12px] text-on-surface-variant">
        <p>Select a branch or flow line to inspect its ports.</p>
      </section>
    )
  }

  if (edge.data.kind === "flow") {
    const preview = manifest ? flowDeletePreview(manifest, edge) : undefined
    const canDelete = !readOnly && applyManifestEdit !== undefined && preview?.ok === true
    const reason = readOnly ? "The execution is read-only while a run is shown" : preview && !preview.ok ? preview.reason : undefined
  const detachLabel = preview?.ok === true ? `Detach ${preview.label}` : "Detach"
    return (
      <section data-testid="edge-panel" data-edge-id={edge.id} className="space-y-4">
        <header className="space-y-1">
          <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-on-surface">
            <GitBranch className="h-4 w-4 text-primary" aria-hidden="true" />
            Flow line
          </h3>
        </header>
        <div className="space-y-2 text-[12px]">
          <p className="font-mono text-label uppercase text-on-surface-variant">Source port</p>
          <p className="font-mono text-[11px] text-on-surface" data-testid="edge-source-port">
            {edge.source} / {edge.sourceHandle ?? "(default)"}
          </p>
          <p className="font-mono text-label uppercase text-on-surface-variant">Target port</p>
          <p className="font-mono text-[11px] text-on-surface" data-testid="edge-target-port">
            {edge.target} / {edge.targetHandle ?? "flow-do"}
          </p>
        </div>
        <button
          type="button"
          data-testid="edge-delete"
          disabled={!canDelete}
          title={canDelete ? undefined : reason}
          className="inline-flex items-center gap-1.5 rounded border border-outline-variant px-3 py-1.5 text-[12px] text-on-surface enabled:hover:bg-surface-container-highest disabled:opacity-50"
          onClick={() => {
            if (!applyManifestEdit) return
            void applyManifestEdit((current) => deleteConnector(current, edge)).then((ok) => {
              if (ok) onDeleted?.()
            })
          }}
        >
          <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
          {detachLabel}
        </button>
      </section>
    )
  }

  const data = edge.data as ReactFlowDataEdgeData
  const preview = manifest ? connectorDeletePreview(manifest, edge) : undefined
  const canDelete = !readOnly && applyManifestEdit !== undefined && preview?.ok === true
  const reason = readOnly ? "The execution is read-only while a run is shown" : preview && !preview.ok ? preview.reason : undefined

  return (
    <section data-testid="edge-panel" data-edge-id={edge.id} className="space-y-4">
      <header className="space-y-1">
        <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-on-surface">
          <GitBranch className="h-4 w-4 text-primary" aria-hidden="true" />
          Branch
        </h3>
      </header>
      <div className="space-y-2 text-[12px]">
        <p className="font-mono text-label uppercase text-on-surface-variant">Source port</p>
        <p className="font-mono text-[11px] text-on-surface" data-testid="edge-source-port">
          {edge.source} / {edge.sourceHandle ?? "(default)"}
        </p>
        <p className="font-mono text-label uppercase text-on-surface-variant">Target port</p>
        <p className="font-mono text-[11px] text-on-surface" data-testid="edge-target-port">
          {edge.target} / {edge.targetHandle ?? data.bindingPath}
        </p>
      </div>
      <button
        type="button"
        data-testid="edge-delete"
        disabled={!canDelete}
        title={canDelete ? undefined : reason}
        className="inline-flex items-center gap-1.5 rounded border border-outline-variant px-3 py-1.5 text-[12px] text-on-surface enabled:hover:bg-surface-container-highest disabled:opacity-50"
        onClick={() => {
          if (!applyManifestEdit) return
          void applyManifestEdit((current) => deleteConnector(current, edge)).then((ok) => {
            if (ok) onDeleted?.()
          })
        }}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        Delete
      </button>
    </section>
  )
}