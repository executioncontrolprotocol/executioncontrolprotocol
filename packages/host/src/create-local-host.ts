import { mkdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import {
  createEnvironment,
  type CaptureOneDelegate,
  type Host,
  type ResolvedHostSettings,
  type ServiceClass,
  type ServiceLookup,
} from "@executioncontrolprotocol/engine"
import { CodeSandboxRunner, type CodeLimits } from "@executioncontrolprotocol/code-sandbox"
import { JsonFormatter, ToonFormatter } from "@executioncontrolprotocol/formatters"
import {
  LocalArtifactStore,
  LocalPluginRegistration,
  LocalScratchSpace,
  LocalSecrets,
  LocalStorage,
  createCaptureOneDelegate,
} from "@executioncontrolprotocol/local"
import {
  ArtifactStore,
  Auth,
  Endpoint,
  EditorSchemaFiles,
  ExpressionEngine,
  Formatter,
  PluginAdapter,
  ScratchSpace,
  SecretsProvider,
  StorageProvider,
  type ArtifactStore as ArtifactStoreService,
  type Auth as AuthService,
  type Endpoint as EndpointService,
  type EditorSchemaFiles as EditorSchemaFilesService,
  type ExpressionEngine as ExpressionEngineService,
  type Formatter as FormatterService,
  type HostSettings,
  type PluginAdapter as PluginAdapterService,
  type RunRecord,
  type ScratchSpace as ScratchSpaceService,
  type SecretsProvider as SecretsProviderService,
  type StorageProvider as StorageProviderService,
  CodeRunner,
  type CodeAccess,
  type CodeRunnerService,
} from "@executioncontrolprotocol/protocol"
import { QuickJsExpressionEngine } from "@executioncontrolprotocol/quickjs"
import { LocalTokenAuth } from "./auth/local-token-auth.js"
import {
  computeEditorSchemaHash,
  EDITOR_SCHEMA_SHUTDOWN_WAIT_MS,
  writeEditorSchemaFiles,
  type EditorSchemaWriteResult,
} from "./editor-schema.js"
import { LocalEditorSchemaFiles, type EditorSchemaWriteRef } from "./editor-schema-files.js"
import { HttpApiEndpoint } from "./http/http-api-endpoint.js"
import { generateHostToken } from "./token.js"

const require = createRequire(import.meta.url)

/**
 * Absolute package root of the bundled core plugin (`@executioncontrolprotocol/core`).
 * @category Host
 */
export function resolveBundledCorePluginRoot(): string {
  return path.dirname(require.resolve("@executioncontrolprotocol/core/ecp.manifest.json"))
}

/**
 * Prepend the bundled core plugin to host `extraPlugins`, without duplicating the same root.
 * @category Host
 */
export function mergeCoreExtraPlugins(extraPlugins?: string[]): string[] {
  const coreRoot = path.resolve(resolveBundledCorePluginRoot())
  const merged = [...(extraPlugins ?? [])]
  if (!merged.some((entry) => path.resolve(entry) === coreRoot)) merged.unshift(coreRoot)
  return merged
}

/**
 * Options for {@link createLocalHost}.
 * @category Host
 */
export interface CreateLocalHostOptions {
  /** Absolute `ECP_HOME`. */
  home: string
  /** `in-process` skips HTTP; `server` binds Auth + HttpApiEndpoint. */
  mode?: "in-process" | "server"
  /** Listen port when `mode` is `server`. `0` picks an ephemeral port. */
  port?: number
  /** Bearer token when `mode` is `server`. Generated when omitted. */
  token?: string
  /** Extra plugin package roots (tests). */
  extraPlugins?: string[]
  /** Log level. */
  logLevel?: HostSettings["logLevel"]
  /** Override default step timeout. */
  defaultStepTimeoutMs?: number
  /** Override default concurrency. */
  defaultMaxConcurrency?: number
  /** When true, admin shutdown calls `process.exit(0)`. */
  exitOnShutdown?: boolean
  /** Absolute path to the App `dist/web` bundle (server mode). */
  appRoot?: string
  /** What code-mode scripts may do: `read` (default), `write` (commit executions) or `execute`. */
  codeAccess?: CodeAccess
  /** Code-mode limit overrides. */
  codeLimits?: Partial<CodeLimits>
}

/**
 * Startup timing breakdown recorded on the host.
 * @category Host
 */
export interface LocalHostTiming {
  /** Milliseconds spent constructing and starting services. */
  startMs: number
  /** Milliseconds spent marking leftover runs interrupted. */
  interruptMs: number
  /** Milliseconds spent on editor schema work at start (in-process: full write; server: hash only). */
  schemaMs: number
}

/**
 * Local host with disk services, optionally listening on HTTP.
 * @category Host
 */
export interface LocalHost extends Host {
  /** Startup timing. */
  readonly timing: LocalHostTiming
  /** Stable schema hash written at startup. */
  readonly schemaHash: string
  /**
   * Resolves when editor files are written (server: may finish after ready; in-process: before return).
   * @category Host
   */
  readonly editorSchemas: Promise<EditorSchemaWriteResult>
  /** Bound HTTP URL when `mode` is `server`. */
  readonly url?: string
  /** Token used by the HTTP API when `mode` is `server`. */
  readonly token?: string
  /** Resolves when `/v1/admin/shutdown` completes (server mode). */
  whenShutdown(): Promise<void>
}

/**
 * Compose the local host and run the startup sequence.
 * @category Host
 */
export async function createLocalHost(options: CreateLocalHostOptions): Promise<LocalHost> {
  const mode = options.mode ?? "in-process"
  const started = Date.now()
  const extraPlugins = mergeCoreExtraPlugins(options.extraPlugins)
  await mkdir(options.home, { recursive: true })

  const writeTextFile = async (filePath: string, text: string): Promise<void> => {
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, text, "utf8")
  }

  const token = mode === "server" ? (options.token ?? generateHostToken()) : undefined
  const port = mode === "server" ? (options.port ?? 0) : undefined

  const editorWriteRef: EditorSchemaWriteRef = {
    promise: Promise.resolve({ ms: 0 }),
  }

  let env = createEnvironment()
    .use(LocalPluginRegistration as ServiceClass<PluginAdapterService>, PluginAdapter, {
      options: {
        dataDir: path.join(options.home, "plugins"),
        extraPlugins,
      },
    })
    .use(LocalStorage as ServiceClass<StorageProviderService>, StorageProvider)
    .use(LocalArtifactStore as ServiceClass<ArtifactStoreService>, ArtifactStore)
    .use(LocalScratchSpace as ServiceClass<ScratchSpaceService>, ScratchSpace)
    .use(LocalSecrets as ServiceClass<SecretsProviderService>, SecretsProvider)
    .use(QuickJsExpressionEngine as ServiceClass<ExpressionEngineService>, ExpressionEngine)
    .use(JsonFormatter as ServiceClass<FormatterService>, Formatter, { default: true })
    .use(ToonFormatter as ServiceClass<FormatterService>, Formatter)
    .use(LocalEditorSchemaFiles as ServiceClass<EditorSchemaFilesService>, EditorSchemaFiles, {
      options: { writeRef: editorWriteRef },
    })
    .use(CodeSandboxRunner as ServiceClass<CodeRunnerService>, CodeRunner, {
      options: { access: options.codeAccess ?? "read", ...(options.codeLimits ? { limits: options.codeLimits } : {}) },
    })

  if (mode === "server") {
    const listenPort = port ?? 0
    env = env
      .use(LocalTokenAuth as ServiceClass<AuthService>, Auth, {
        options: { token: token!, port: listenPort },
      })
      .use(HttpApiEndpoint as ServiceClass<EndpointService>, Endpoint, {
        options: {
          port: listenPort,
          token: token!,
          exitOnShutdown: options.exitOnShutdown === true,
          ...(options.appRoot ? { appRoot: options.appRoot } : {}),
        },
      })
  }

  const host = await env.start({
    home: options.home,
    mode,
    extraPlugins,
    logLevel: options.logLevel,
    defaultStepTimeoutMs: options.defaultStepTimeoutMs,
    defaultMaxConcurrency: options.defaultMaxConcurrency,
    writeTextFile,
    createCaptureOutput: (lookup: ServiceLookup, settings: ResolvedHostSettings): CaptureOneDelegate =>
      createCaptureOneDelegate(lookup, settings.files),
  } as HostSettings & {
    writeTextFile: typeof writeTextFile
    createCaptureOutput: (lookup: ServiceLookup, settings: ResolvedHostSettings) => CaptureOneDelegate
  })

  const startMs = Date.now() - started

  const interruptStarted = Date.now()
  await markInterruptedRuns(host.settings, host.services.get(StorageProvider))
  const interruptMs = Date.now() - interruptStarted

  const schemaStarted = Date.now()
  const schemaHash = await computeEditorSchemaHash(host)
  const hashMs = Date.now() - schemaStarted

  const logEditorError = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`editor schema write failed: ${message}`)
  }

  let editorSchemas: Promise<EditorSchemaWriteResult>
  let schemaMs: number

  if (mode === "server") {
    schemaMs = hashMs
    editorSchemas = writeEditorSchemaFiles(host, { onError: logEditorError })
    editorWriteRef.promise = editorSchemas
  } else {
    const writeStarted = Date.now()
    editorSchemas = writeEditorSchemaFiles(host, { onError: logEditorError })
    editorWriteRef.promise = editorSchemas
    await editorSchemas
    schemaMs = Date.now() - writeStarted
  }

  let url: string | undefined
  let whenShutdown = async (): Promise<void> => undefined
  let endpoint: HttpApiEndpoint | undefined
  if (mode === "server") {
    endpoint = host.services.get(Endpoint, HttpApiEndpoint.id) as HttpApiEndpoint
    const auth = host.services.get(Auth) as LocalTokenAuth
    auth.setPort(endpoint.port)
    endpoint.bindOperations(host.operations)
    endpoint.setEditorSchemaGate(() => editorSchemas)
    endpoint.markReady()
    url = endpoint.url
    whenShutdown = () => endpoint!.whenShutdown()
  }

  const baseStop = host.stop.bind(host)
  const stop = async (): Promise<void> => {
    try {
      await Promise.race([editorSchemas, delay(EDITOR_SCHEMA_SHUTDOWN_WAIT_MS)])
    } catch {
      // write errors are already logged
    }
    await baseStop()
  }

  return {
    services: host.services,
    operations: host.operations,
    settings: host.settings,
    stop,
    timing: { startMs, interruptMs, schemaMs },
    schemaHash,
    editorSchemas,
    url,
    token,
    whenShutdown,
  }
}

async function markInterruptedRuns(
  settings: ResolvedHostSettings,
  storage: StorageProviderService,
): Promise<void> {
  void settings
  const running = await storage.runs.list({ status: "running" }, 10_000)
  for (const record of running) {
    const endedAt = new Date().toISOString()
    await storage.runs.update(record.id, {
      status: "interrupted",
      endedAt,
      durationMs: Date.parse(endedAt) - Date.parse(record.startedAt),
    } as Partial<RunRecord>)
    await storage.runs.appendEvent(record.id, {
      seq: 1,
      type: "run.interrupted",
      at: endedAt,
      data: { reason: "host-restart" },
    })
  }
}
