import { useState } from "react"
import { Upload } from "lucide-react"
import { UnauthorizedError, type AppHostClient } from "../../client/index.js"

/**
 * Commit button for a working copy: saves the file and every script it references into storage
 * as a new stored execution (`commit { action: "create", path }`) and shows the id storage assigned.
 * @category App
 */
export function CommitWorkingCopy({ client, path }: { client: AppHostClient; path: string }) {
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "busy" } | { kind: "done"; id: string } | { kind: "failed"; message: string }
  >({ kind: "idle" })

  const commit = async (): Promise<void> => {
    setState({ kind: "busy" })
    try {
      const response = await client.commit({ type: "execution", action: "create", path })
      if (response.ok && response.data.id) setState({ kind: "done", id: response.data.id })
      else setState({ kind: "failed", message: response.ok ? "Commit returned no id." : response.error.message })
    } catch (error) {
      if (error instanceof UnauthorizedError) return
      setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) })
    }
  }

  return (
    <div className="flex items-center gap-2">
      {state.kind === "done" ? (
        <span data-testid="workspace-commit-result" className="font-mono text-[11px] text-on-surface-variant">
          Committed as {state.id}
        </span>
      ) : null}
      {state.kind === "failed" ? (
        <span data-testid="workspace-commit-error" role="alert" className="max-w-[240px] truncate text-[11px] text-error">
          {state.message}
        </span>
      ) : null}
      <button
        type="button"
        data-testid="workspace-commit"
        disabled={state.kind === "busy"}
        title="Save this file and its scripts as a stored execution"
        className="inline-flex items-center gap-1 rounded border border-outline-variant px-2 py-1 text-[12px] text-on-surface enabled:hover:bg-surface-container-highest disabled:opacity-60"
        onClick={() => void commit()}
      >
        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
        Commit
      </button>
    </div>
  )
}
