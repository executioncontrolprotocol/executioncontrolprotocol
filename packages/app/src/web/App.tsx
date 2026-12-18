import { useCallback, useEffect, useMemo, useState } from "react"
import { ShieldAlert } from "lucide-react"
import {
  AppHostClient,
  fragmentWithoutToken,
  resolveLaunch,
  type AppLaunchParams,
} from "../client/index.js"
import { registerEcpWebMcpTools, type ModelContextLike } from "../client/webmcp.js"
import { HomeView, type OpenTarget } from "./components/HomeView.js"
import { Workspace } from "./components/Workspace.js"
import type { ExecutionSource } from "./hooks/useExecutionDocument.js"

function readLaunch(): AppLaunchParams {
  const params = resolveLaunch(window.location.hash, window.sessionStorage)
  const nextHash = fragmentWithoutToken(params)
  if (window.location.hash !== nextHash) {
    const url = `${window.location.pathname}${window.location.search}${nextHash}`
    window.history.replaceState(null, "", url)
  }
  return params
}

function Unauthorized() {
  return (
    <main
      data-testid="unauthorized"
      className="flex flex-1 flex-col items-center justify-center gap-3 p-canvas-padding text-center"
    >
      <ShieldAlert className="h-8 w-8 text-error" aria-hidden="true" />
      <h2 className="font-display text-lg font-semibold text-on-surface">Not authorized</h2>
      <p className="max-w-md text-sm text-on-surface-variant">
        The host rejected this page or no token was given. Open the App with{" "}
        <code className="font-mono">ecp app</code>, which adds the host token to the address.
      </p>
    </main>
  )
}

function sourceOf(open: string | undefined, id: string | undefined): ExecutionSource | undefined {
  if (open) return { kind: "path", path: open }
  if (id) return { kind: "id", id }
  return undefined
}

/**
 * Root component. Reads the launch fragment (the token goes to `sessionStorage`), then shows
 * the home view or the execution workspace, or the unauthorised screen when there is no token
 * or the host answers 401.
 * @category App
 */
export function App() {
  const [launch, setLaunch] = useState<AppLaunchParams>(readLaunch)
  const [unauthorized, setUnauthorized] = useState(false)
  const markUnauthorized = useCallback(() => setUnauthorized(true), [])

  const client = useMemo(
    () =>
      launch.token
        ? new AppHostClient(window.location.origin, launch.token, { onUnauthorized: markUnauthorized })
        : undefined,
    [launch.token, markUnauthorized],
  )

  // Expose the host operations to browser agents through WebMCP when the browser supports it.
  useEffect(() => {
    if (!client) return
    const controller = new AbortController()
    registerEcpWebMcpTools((document as Document & { modelContext?: ModelContextLike }).modelContext, client, controller.signal)
    return () => controller.abort()
  }, [client])

  useEffect(() => {
    const onNavigate = () => setLaunch(readLaunch())
    window.addEventListener("popstate", onNavigate)
    window.addEventListener("hashchange", onNavigate)
    return () => {
      window.removeEventListener("popstate", onNavigate)
      window.removeEventListener("hashchange", onNavigate)
    }
  }, [])

  const navigate = useCallback((target: OpenTarget) => {
    setLaunch((current) => {
      const next: AppLaunchParams = {
        ...(current.token ? { token: current.token } : {}),
        ...(current.dir ? { dir: current.dir } : {}),
        ...(target.open ? { open: target.open } : {}),
        ...(target.id && !target.open ? { id: target.id } : {}),
      }
      const url = `${window.location.pathname}${window.location.search}${fragmentWithoutToken(next)}`
      window.history.pushState(null, "", url)
      return next
    })
  }, [])

  const { open, id } = launch
  const source = useMemo(() => sourceOf(open, id), [open, id])
  const sourceKey = source ? (source.kind === "path" ? `path:${source.path}` : `id:${source.id}`) : ""
  const authorized = Boolean(client) && !unauthorized

  return (
    <div className="flex h-full flex-col">
      {!authorized || !client ? (
        <Unauthorized />
      ) : source ? (
        <Workspace key={sourceKey} client={client} source={source} onUnauthorized={markUnauthorized} />
      ) : (
        <HomeView client={client} dir={launch.dir} onOpen={navigate} />
      )}
      <footer className="status-footer">
        <span className="font-mono text-label text-on-surface-variant">Execution Control Protocol</span>
      </footer>
    </div>
  )
}
