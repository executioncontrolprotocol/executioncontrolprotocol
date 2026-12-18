import type { ExecutionManifest } from "./manifest.js"
import type {
  CapabilityEntry,
  ConfigObject,
  LoopPartialFile,
  RunDetail,
  RunFilter,
  RunRecord,
  StepRecord,
  StorageChange,
  StoredExecution,
  StoredExecutionSummary,
} from "./objects.js"
import type { RunCodeInfo, RunEvent } from "./objects.js"
import type {
  CommitData,
  CommitInput,
  ExecuteCode,
  ExecuteData,
  ExecuteInput,
  OperationResponse,
  RetrieveData,
  RetrieveInput,
} from "./operations.js"
import type { ValidationIssue } from "./validation.js"
import type { FileStepNotes } from "./handler-files.js"
import { DEFAULT_FILE_MAX_BYTES_SETTINGS, type FileMaxBytesSettings } from "./file-limits.js"
import type { ArtifactFileRef, HandlerContextInit, HandlerStore, PluginSchemaDocument } from "./plugins.js"

/**
 * Token for one service interface. `multiple` allows more than one implementation.
 * @category Services
 */
export interface ServiceToken<T> {
  /** Stable id. */
  readonly id: string
  /** Whether more than one implementation may be registered. */
  readonly multiple: boolean
  /** Phantom type. Present only so the token carries `T`. */
  readonly __type?: T
}

/**
 * Optional lifecycle hooks. `start` runs after every constructor; `stop` runs
 * in reverse registration order.
 * @category Services
 */
export interface Lifecycle {
  /** Called once the container has constructed every service. */
  start?(): Promise<void>
  /** Called when the host shuts down. */
  stop?(): Promise<void>
}

/**
 * Thrown when expression evaluation fails. `code` is an `ECP_EXPR_*` code.
 * @category Services
 */
export interface ExpressionError extends Error {
  /** Catalogue code. */
  code: "ECP_EXPR_FAILED" | "ECP_EXPR_TIMEOUT" | "ECP_EXPR_RESULT_INVALID"
}

/**
 * Thrown when transform script evaluation fails. `code` is an `ECP_SCRIPT_*` catalogue code.
 * @category Services
 */
export interface ScriptError extends Error {
  /** Catalogue code. */
  code: "ECP_SCRIPT_FAILED" | "ECP_SCRIPT_TIMEOUT" | "ECP_OUTPUT_INVALID"
}

/**
 * Reads manifests and calls capabilities. Must not import plugin code until `call`.
 * @category Services
 */
export interface PluginAdapter extends Lifecycle {
  /**
   * Light capability rows from manifests (no `accepts` / `returns` embeds).
   * Full entries are assembled lazily for `retrieve --id` and validation.
   */
  capabilities(): CapabilityEntry[]
  /** Installed plugins, including ones whose manifest failed. */
  plugins(): PluginInfo[]
  /** Config schema for a plugin, when it declares one. */
  configSchema(pluginId: string): JsonSchema | undefined
  /**
   * Load the plugin's {@link PluginSchemaDocument} when available.
   * Returns `undefined` when the plugin is missing or its manifest failed.
   * Missing or invalid `ecp.schema.json` marks the plugin `manifestOk: false`.
   */
  loadPluginSchema(pluginId: string): Promise<PluginSchemaDocument | undefined>
  /**
   * Light-manifest schema fingerprints for `schemaHash` and host-lifetime cache invalidation.
   * Does not read `ecp.schema.json`.
   */
  schemaFingerprints(): readonly PluginSchemaFingerprint[]
  /** Import the plugin if needed and invoke the capability. */
  call(request: CapabilityCall, signal: AbortSignal): Promise<unknown>
}

/**
 * Plugin schema document identity used in {@link ValidationResult.schemaHash}.
 * @category Plugins
 */
export interface PluginSchemaFingerprint {
  /** Plugin id. */
  pluginId: string
  /** Plugin package version. */
  version: string
  /** Hash of `ecp.schema.json` from the light manifest. */
  hash: string
}

/**
 * Plugin row returned by {@link PluginAdapter.plugins}.
 * @category Services
 */
export interface PluginInfo {
  /** npm package name. */
  package: string
  /** Plugin id. */
  id: string
  /** Package version. */
  version: string
  /** Where it was loaded from. */
  source: "user" | "link" | "core"
  /** Registered capability ids. Empty when `manifestOk` is false. */
  capabilities: string[]
  /** True after the plugin module has been imported. */
  loaded: boolean
  /** False when the manifest is missing, invalid or duplicates a capability id. */
  manifestOk: boolean
  /** Why the manifest was rejected. */
  issues?: ValidationIssue[]
}

/**
 * One capability invocation.
 * @category Services
 */
export interface CapabilityCall {
  /** Capability id. */
  capabilityId: string
  /** Resolved and validated input. */
  input: unknown
  /** Resolved config, secrets included. Absent when the plugin has no config. */
  config: Record<string, unknown> | undefined
  /** Values the host passes into the handler context. */
  context: HandlerContextInit
  /** Staged writes for this step. Present when the host builds a full handler context. */
  store?: HandlerStore
  /** Optional sink for `ctx.usage.record` (executor writes these onto the step record). */
  usage?: {
    /** Append one usage entry. */
    record(entry: { kind: string; amount: number; unit: string; detail?: unknown }): void
  }
  /** Directory of the execution file for resolving relative `file` refs and `$script` paths. */
  executionDir?: string
  /** Sniff corrections and other per-step file notes written onto the step record. */
  fileNotes?: FileStepNotes
}

/**
 * JSON Schema object. Plugins author these with zod and export JSON Schema.
 * @category Services
 */
export type JsonSchema = Record<string, unknown>

/**
 * Path-addressed execution files on disk. Optional on {@link StorageProvider}; absent hosts
 * refuse `path`, `filter.dir`, and commit `path`.
 * @category Services
 */
export interface ExecutionFiles {
  /** Read an execution file with its opaque version and mtime. */
  stat(absolutePath: string): Promise<{ text: string; version: string; updatedAt: string }>
  /** Recompute the version for text and manifest without reading from disk. */
  versionOf(absolutePath: string, text: string, manifest: ExecutionManifest): Promise<string>
  /**
   * Write the execution file and optional scripts atomically per file. Scripts are written first,
   * then the execution file. There is no rollback on partial failure; a failed write can leave
   * script files updated while the execution file is still at the previous version.
   */
  write(
    absolutePath: string,
    text: string,
    opts?: { ifVersion?: string; scripts?: Record<string, string> },
  ): Promise<{ version: string }>
  /** Delete an execution file when `ifVersion` matches. Does not remove script files. */
  remove(absolutePath: string, ifVersion: string): Promise<void>
  /** List `*.ecp.json` under `dir` with versions (depth 3, max 200). */
  list(dir: string): Promise<Array<{ path: string; version: string }>>
}

/**
 * Script files referenced by a manifest, read from its execution folder.
 * @category Services
 */
export interface ExecutionScripts {
  /** Manifest path → text for every script that could be read. */
  scripts: Record<string, string>
  /** Manifest path → reason for every script that could not be read. */
  errors: Record<string, string>
}

/**
 * Persisted executions, configs, runs and the files they reference.
 * @category Services
 */
export interface StorageProvider extends Lifecycle {
  /** Load one execution. */
  getExecution(id: string): Promise<StoredExecution | undefined>
  /** List executions, most recently updated first. */
  listExecutions(): Promise<StoredExecutionSummary[]>
  /**
   * Create or replace an execution. `scripts` (relative path → text) are written into the stored
   * execution's folder; hosts without one reject them with `ECP_REQUEST_INVALID`. With
   * `replaceScripts`, other files in that folder are removed so it holds exactly `scripts`.
   */
  putExecution(
    id: string,
    manifest: ExecutionManifest,
    opts: {
      ifVersion?: number
      create?: boolean
      warnings?: ValidationIssue[]
      scripts?: Record<string, string>
      replaceScripts?: boolean
    },
  ): Promise<{ version: number }>
  /** Delete an execution at a known version, with its folder. */
  deleteExecution(id: string, ifVersion: number): Promise<void>
  /**
   * The folder that holds a stored execution's script files (its execution folder), or undefined
   * when this host keeps no files for stored executions.
   */
  storedExecutionDir(id: string): string | undefined
  /**
   * The manifest file of a stored execution, for watching; undefined when this host keeps no
   * files for stored executions.
   */
  storedExecutionFile(id: string): string | undefined
  /** Load one config. */
  getConfig(id: string): Promise<ConfigObject | undefined>
  /** List configs, optionally for one plugin id or short name. */
  listConfigs(plugin?: string): Promise<ConfigObject[]>
  /** Create or replace a config. */
  putConfig(config: ConfigObject, opts: { ifVersion?: number; create?: boolean }): Promise<{ version: number }>
  /** Delete a config at a known version. */
  deleteConfig(id: string, ifVersion: number): Promise<void>
  /** Read an execution file for `{ path }` executions. */
  readExecutionFile(absolutePath: string): Promise<string>
  /**
   * Read a script file that must live inside `executionDir`. Implementations re-check containment
   * after following symlinks and reject an escape with `ECP_SCRIPT_INVALID`; a missing file is
   * `ECP_NOT_FOUND`.
   */
  readScriptFile(executionDir: string, absolutePath: string): Promise<string>
  /** Read every script file a manifest references from its execution folder. */
  readScripts(executionDir: string, manifest: ExecutionManifest): Promise<ExecutionScripts>
  /** Run records, events and state. */
  readonly runs: RunStore
  /** Subscribe to store changes. The return value unsubscribes. */
  watch(listener: (change: StorageChange) => void): () => void
  /** Path-addressed execution IO, when this host supports paths. */
  executionFiles?: ExecutionFiles
}

/**
 * Run records under a {@link StorageProvider}.
 * @category Services
 */
/**
 * Stat for one artifact in a run.
 * @category Services
 */
export interface ArtifactStat {
  /** File name under `artifacts/`. */
  name: string
  /** Size in bytes. */
  sizeBytes: number
  /** Media type, when known. */
  mediaType?: string
}

/**
 * Run artifact storage: the only way run files are written and read. The local host stores them on disk; a hosted
 * deployment can back this with object storage. URIs are `ecp://runs/<runId>/artifacts/<name>` whatever the backing
 * store ({@link artifactUri}).
 *
 * Every implementation must reject unsafe run ids and names with `ECP_INPUT_INVALID`
 * ({@link assertSafeRunId}, {@link assertSafeArtifactName}), and `put` must write a stream without holding the
 * whole file in memory. A `put` is atomic: readers never see a partial artifact.
 * @category Services
 */
export interface ArtifactStore extends Lifecycle {
  /** Store bytes or a stream and return the artifact ref. Overwrites an artifact of the same name. */
  put(
    runId: string,
    name: string,
    body: ReadableStream<Uint8Array> | Uint8Array,
    options?: { mediaType?: string },
  ): Promise<ArtifactFileRef>
  /** Open a read stream. `ECP_NOT_FOUND` when missing. */
  getStream(runId: string, name: string): Promise<ReadableStream<Uint8Array>>
  /** Read full contents. `ECP_NOT_FOUND` when missing. */
  getBytes(runId: string, name: string): Promise<Uint8Array>
  /** Stat one artifact; `undefined` when missing. */
  stat(runId: string, name: string): Promise<ArtifactStat | undefined>
  /** List artifacts for a run. */
  list(runId: string): Promise<ArtifactStat[]>
  /** Remove all artifacts for a run. */
  deleteRun(runId: string): Promise<void>
  /** Canonical URI for a stored name. */
  uri(runId: string, name: string): string
  /**
   * Optional. The artifact's path on this machine, for stores whose bytes are local disk files, so
   * `files.path()` can skip a scratch copy. Stores without local files omit it; callers then copy to scratch.
   */
  localPath?(runId: string, name: string): string | undefined
}

/**
 * Per-step scratch directories for temporary local copies (`files.path()` on a file that isn't already local).
 * Removed when the step settles. Names follow the same rules as artifact names.
 * @category Services
 */
export interface ScratchSpace extends Lifecycle {
  /** Write bytes into the step scratch dir and return the absolute path. */
  writeBytes(runId: string, stepId: string, name: string, bytes: Uint8Array): Promise<string>
  /** Write a stream into the step scratch dir without buffering it, and return the absolute path. */
  writeStream(runId: string, stepId: string, name: string, body: ReadableStream<Uint8Array>): Promise<string>
  /** Copy an on-disk file into scratch. */
  copyFromPath(runId: string, stepId: string, sourcePath: string, name: string): Promise<string>
  /** Remove the step scratch directory. */
  releaseStep(runId: string, stepId: string): Promise<void>
}

export interface RunStore {
  /** Create a run and store the manifest copy used to resume (code runs have none). */
  create(record: RunRecord, manifest?: ExecutionManifest): Promise<void>
  /** Merge fields into a run record. */
  update(id: string, patch: Partial<RunRecord>): Promise<void>
  /** Write one step record. */
  writeStep(runId: string, step: StepRecord): Promise<void>
  /** Persist state after a committed step. */
  writeState(runId: string, state: unknown): Promise<void>
  /** Append one event. */
  appendEvent(runId: string, event: RunEvent): Promise<void>
  /** Load a run, with the requested detail sections. */
  get(id: string, include?: Array<"steps" | "events" | "state">): Promise<RunDetail | undefined>
  /** Manifest copy stored with the run. */
  getManifest(id: string): Promise<ExecutionManifest | undefined>
  /** List runs, most recent first. */
  list(filter: RunFilter, limit: number): Promise<RunRecord[]>
  /** Read partial results for an outer `forEach` loop. */
  readLoopPartial?(runId: string, nodeId: string): Promise<LoopPartialFile | undefined>
  /** Atomically persist partial results for an outer `forEach` loop. */
  writeLoopPartial?(runId: string, nodeId: string, file: LoopPartialFile): Promise<void>
}

/**
 * Injectable clock for run-time throttling (tests use a manual clock).
 * @category Environment
 */
export interface RunClock {
  /** Current time in milliseconds. */
  now(): number
  /** Sleep until `ms` elapses or `signal` aborts. */
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

/**
 * Secret values. Executions never contain them. Configs hold `{ "$secret": key }`.
 * @category Services
 */
export interface SecretsProvider {
  /** Resolve one key. */
  get(key: string): Promise<string | undefined>
  /** Set one key. CLI only. */
  set(key: string, value: string): Promise<void>
  /** Delete one key. Returns whether it existed. */
  delete(key: string): Promise<boolean>
  /** Key names only. */
  list(): Promise<string[]>
}

/**
 * Evaluates `expr` and `$expr` in a sandbox.
 * @category Services
 */
export interface ExpressionEngine extends Lifecycle {
  /**
   * Evaluate one expression over a frozen `input` object.
   * Throws {@link ExpressionError}.
   */
  evaluateExpression(source: string, input: unknown): Promise<unknown>
  /**
   * Evaluate one transform script body against a frozen input object.
   * Throws {@link ScriptError}.
   */
  evaluateScript(source: string, input: unknown): Promise<unknown>
}

/**
 * Renders a retrieve or execute payload as text.
 * @category Services
 */
export interface Formatter {
  /** Media type of {@link Formatter.format}. */
  readonly mediaType: string
  /** Render a JSON value. */
  format(value: unknown): string
}

/**
 * A network or in-process surface the host exposes.
 * @category Services
 */
export interface Endpoint extends Lifecycle {
  /** Bound URL, once listening. */
  readonly url?: string
}

/**
 * Caller authentication. The MVP implementation checks the local token.
 * @category Services
 */
export interface Auth {
  /** `local` when the request is allowed. */
  authenticate(request: { headers: Record<string, string | undefined> }): Promise<{ principal: "local" } | undefined>
}

/**
 * Settings passed to `environment.start`. Numeric fields fall back to the MVP
 * defaults when omitted: step timeout 600000 ms, concurrency 4, expression
 * timeout 50 ms, 32 MiB memory, 1 MiB result.
 * @category Services
 */
export interface HostSettings {
  /** `ECP_HOME`. */
  home: string
  /** `server` listens; `in-process` does not. Default `in-process`. */
  mode?: "server" | "in-process"
  /** Capability timeout when the manifest does not set one. Default 600000. */
  defaultStepTimeoutMs?: number
  /** Default parallel concurrency. Default 4. */
  defaultMaxConcurrency?: number
  /** QuickJS limits. */
  expression?: {
    /** Evaluation budget in milliseconds. Default 50. */
    timeoutMs: number
    /** Memory limit in bytes. Default 32 MiB. */
    memoryBytes: number
    /** Maximum JSON result size in bytes. Default 1 MiB. */
    maxResultBytes: number
  }
  /** QuickJS limits for transform scripts (`code: "script"`). */
  transform?: {
    /** Evaluation budget in milliseconds. Default 1000. */
    timeoutMs: number
    /** Memory limit in bytes. Default 32 MiB. */
    memoryBytes: number
    /** Maximum JSON result size in bytes. Default 4 MiB. */
    maxResultBytes: number
  }
  /** Extra plugin roots for tests. */
  extraPlugins?: string[]
  /** Log level. */
  logLevel?: "debug" | "info" | "warn" | "error"
  /**
   * File service size caps. Numbers default to {@link DEFAULT_FILE_MAX_BYTES_SETTINGS};
   * partial objects merge on top of those defaults.
   */
  files?: {
    maxBytes?: Partial<FileMaxBytesSettings>
  }
}

/**
 * Resolved file caps for one host instance.
 * @category Services
 */
export function resolveFileMaxBytes(settings?: HostSettings["files"]): FileMaxBytesSettings {
  const partial = settings?.maxBytes ?? {}
  return {
    bytes: partial.bytes ?? DEFAULT_FILE_MAX_BYTES_SETTINGS.bytes,
    stream: partial.stream ?? DEFAULT_FILE_MAX_BYTES_SETTINGS.stream,
    path: partial.path ?? DEFAULT_FILE_MAX_BYTES_SETTINGS.path,
    url: partial.url ?? DEFAULT_FILE_MAX_BYTES_SETTINGS.url,
    capture: partial.capture ?? DEFAULT_FILE_MAX_BYTES_SETTINGS.capture,
  }
}

/**
 * Stat for one editor schema file on disk.
 * @category Services
 */
export interface EditorSchemaFileStat {
  /** `"root"` or the plugin id. */
  id: string
  /** Absolute path on the host machine. */
  path: string
  /** File size in bytes. */
  bytes: number
}

/**
 * Host-written editor schema files under `$ECP_HOME/schema`.
 * @category Services
 */
export interface EditorSchemaFiles {
  /** Await the host startup editor write (no-op when already settled). */
  ensureCurrent(): Promise<void>
  /**
   * Stat the root editor schema when `pluginId` is omitted; otherwise stat that plugin's editor file.
   * Throws when the path is still missing after {@link ensureCurrent}.
   */
  stat(pluginId?: string): Promise<EditorSchemaFileStat>
  /** Read and parse JSON at `absolutePath` (from {@link stat}). */
  read(absolutePath: string): Promise<Record<string, unknown>>
}

/** Token for {@link PluginAdapter}. @category Services */
export const PluginAdapter: ServiceToken<PluginAdapter> = {
  id: "@executioncontrolprotocol/plugin-adapter",
  multiple: false,
}

/** Token for {@link EditorSchemaFiles}. @category Services */
export const EditorSchemaFiles: ServiceToken<EditorSchemaFiles> = {
  id: "@executioncontrolprotocol/editor-schema-files",
  multiple: false,
}

/** Token for {@link StorageProvider}. @category Services */
export const StorageProvider: ServiceToken<StorageProvider> = {
  id: "@executioncontrolprotocol/storage",
  multiple: false,
}

/** Token for {@link ArtifactStore}. @category Services */
export const ArtifactStore: ServiceToken<ArtifactStore> = {
  id: "@executioncontrolprotocol/artifact-store",
  multiple: false,
}

/** Token for {@link ScratchSpace}. @category Services */
export const ScratchSpace: ServiceToken<ScratchSpace> = {
  id: "@executioncontrolprotocol/scratch-space",
  multiple: false,
}

/** Token for {@link SecretsProvider}. @category Services */
export const SecretsProvider: ServiceToken<SecretsProvider> = {
  id: "@executioncontrolprotocol/secrets",
  multiple: false,
}

/**
 * Operations a code run may call. The engine binds them so executions a script starts record it as their parent.
 * @category Services
 */
export interface CodeRunOperations {
  /** `retrieve`. */
  retrieve(input: RetrieveInput): Promise<OperationResponse<RetrieveData>>
  /** `commit`. */
  commit(input: CommitInput): Promise<OperationResponse<CommitData>>
  /** `execute`. */
  execute(input: ExecuteInput): Promise<OperationResponse<ExecuteData>>
}

/**
 * One code run to perform.
 * @category Services
 */
export interface CodeRunRequest {
  /** Run id, already allocated. */
  runId: string
  /** The script and its reads. */
  code: ExecuteCode
  /** Aborts the script (`execute({ cancel })`). */
  signal: AbortSignal
  /** Operations the script's `ecp` API calls. */
  operations: CodeRunOperations
}

/**
 * How a code run ended.
 * @category Services
 */
export interface CodeRunOutcome {
  /** Final status. */
  status: "completed" | "failed" | "cancelled"
  /** The script's return value, when completed. */
  value?: unknown
  /** Why it failed. */
  error?: ValidationIssue
  /** Access used, host calls and warnings. */
  code: Omit<RunCodeInfo, "script" | "reads">
}

/**
 * Runs code mode scripts. Registered by the host, never reachable from inside an execution.
 * @category Services
 */
export interface CodeRunner {
  /** Whether another script may start now. */
  available(): boolean
  /** Run one script to the end. Never throws for script failures. */
  run(request: CodeRunRequest): Promise<CodeRunOutcome>
}

/** Token for {@link CodeRunner}. @category Services */
export const CodeRunner: ServiceToken<CodeRunner> = {
  id: "@executioncontrolprotocol/code-runner",
  multiple: false,
}

/** Token for {@link ExpressionEngine}. @category Services */
export const ExpressionEngine: ServiceToken<ExpressionEngine> = {
  id: "@executioncontrolprotocol/expression-engine",
  multiple: false,
}

/** Token for {@link Formatter}. Multiple formatters may be registered. @category Services */
export const Formatter: ServiceToken<Formatter> = {
  id: "@executioncontrolprotocol/formatter",
  multiple: true,
}

/** Token for {@link Endpoint}. @category Services */
export const Endpoint: ServiceToken<Endpoint> = {
  id: "@executioncontrolprotocol/endpoint",
  multiple: true,
}

/** Token for {@link Auth}. @category Services */
export const Auth: ServiceToken<Auth> = {
  id: "@executioncontrolprotocol/auth",
  multiple: false,
}

/**
 * Implementation ids of the MVP service classes. The class id is not the token id.
 * @category Services
 */
export const IMPLEMENTATION_IDS = {
  localPlugins: "@executioncontrolprotocol/local.plugins",
  localStorage: "@executioncontrolprotocol/local.storage",
  localArtifactStore: "@executioncontrolprotocol/local.artifact-store",
  localScratchSpace: "@executioncontrolprotocol/local.scratch-space",
  memoryArtifactStore: "@executioncontrolprotocol/testing.artifact-store",
  localSecrets: "@executioncontrolprotocol/local.secrets",
  quickjs: "@executioncontrolprotocol/quickjs",
  jsonFormatter: "@executioncontrolprotocol/formatters.json",
  toonFormatter: "@executioncontrolprotocol/formatters.toon",
  httpEndpoint: "@executioncontrolprotocol/host.http",
  localTokenAuth: "@executioncontrolprotocol/host.token",
  editorSchemaFiles: "@executioncontrolprotocol/host.editor-schema-files",
} as const
