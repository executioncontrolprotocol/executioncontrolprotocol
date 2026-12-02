import type {
  CapabilityEntry,
  CommitData,
  CommitInput,
  ConfigObject,
  ExecuteData,
  ExecuteInput,
  ExecutionItem,
  ExecutionScripts,
  ExecutionManifest,
  ExpressionEngine as ExpressionEngineService,
  EditorSchemaFiles as EditorSchemaFilesService,
  Formatter as FormatterService,
  OperationError,
  OperationResponse,
  PluginSchemaDocument,
  RetrieveData,
  RetrieveInput,
  RunRecord,
  StorageProvider as StorageProviderService,
  ValidationIssue,
  ValidationResult,
} from "@executioncontrolprotocol/protocol"
import {
  EditorSchemaFiles,
  ExpressionEngine,
  Formatter,
  IMPLEMENTATION_IDS,
  PluginAdapter,
  SCHEMA_DOCUMENT_INLINE_MAX_BYTES,
  SecretsProvider,
  StorageProvider,
} from "@executioncontrolprotocol/protocol"
import type { CaptureOneDelegate } from "../execute/capture-output.js"
import type { ActiveRun } from "../execute/run.js"
import { startExecution } from "../execute/run.js"
import { resolveScriptPath, scriptKeysOf, type ScriptReader } from "../execute/script-path.js"
import type { Operations, ResolvedHostSettings, ServiceLookup } from "../container/environment.js"
import { VERSION } from "../version.js"
import { closeMatches } from "../schema/suggest.js"
import { canonicalJson, sha256Hex } from "../schema/canonical.js"
import { HostSchemaSet, loadExecutionText, validateExecutionLayers } from "../validate/validate.js"
import { matchCandidates } from "./match.js"
import { applyPatch } from "./patch.js"

const DEFAULT_JSON_FORMATTER = IMPLEMENTATION_IDS.jsonFormatter
const DEFAULT_LIST_LIMIT = 10
const MAX_LIST_LIMIT = 100
const CANCEL_WAIT_MS = 10_000

/**
 * Options for {@link createOperations}.
 * @category Operations
 */
export interface OperationsOptions {
  /** Write `output.path` files. Injected by the host; never `node:fs` here. */
  writeTextFile?: (path: string, text: string) => Promise<void>
  /** Host settings used for timeouts and concurrency. */
  settings?: ResolvedHostSettings
  /** Host process id recorded on runs (defaults to `process.pid`). */
  hostPid?: number
  /** Override run id creation. */
  createRunId?: () => string
  /** Build output capture delegate for runs. */
  createCaptureOutput?: (services: ServiceLookup, settings: ResolvedHostSettings) => CaptureOneDelegate
}

interface LiveRun {
  handle: ActiveRun
  controller: AbortController
  promise: Promise<void>
}

interface SchemaCache {
  key: string
  schemas: HostSchemaSet
}

/**
 * Build retrieve / execute / commit against the service lookup.
 * @category Operations
 */
export function createOperations(services: ServiceLookup, options: OperationsOptions = {}): Operations {
  const live = new Map<string, LiveRun>()
  const createRunId = options.createRunId ?? defaultRunId
  const schemaCache: { current?: SchemaCache } = {}

  return {
    retrieve: (input) => retrieve(services, input, options),
    execute: (input) => execute(services, input, options, live, createRunId, schemaCache),
    commit: (input) => commit(services, input, schemaCache),
  }
}

async function getHostSchemaSet(
  services: ServiceLookup,
  cache: { current?: SchemaCache },
): Promise<HostSchemaSet> {
  const plugins = services.get(PluginAdapter)
  const fingerprints =
    typeof plugins.schemaFingerprints === "function" ? plugins.schemaFingerprints() : []
  const key = fingerprints
    .map((item) => `${item.pluginId}@${item.version}:${item.hash}`)
    .sort()
    .join("|")
  if (cache.current?.key === key) return cache.current.schemas
  const schemas = await HostSchemaSet.create(plugins.capabilities(), {
    loadPluginSchema: (pluginId) => plugins.loadPluginSchema(pluginId),
    schemaFingerprints: fingerprints,
  })
  cache.current = { key, schemas }
  return schemas
}

async function validateWithHostCache(
  services: ServiceLookup,
  cache: { current?: SchemaCache },
  manifest: unknown,
  extra: {
    configs?: ConfigObject[]
    input?: Record<string, unknown>
    executionDir?: string
    readText?: ScriptReader
  } = {},
): Promise<ValidationResult> {
  return (await validateWithHostCacheLayers(services, cache, manifest, extra)).result
}

async function validateWithHostCacheLayers(
  services: ServiceLookup,
  cache: { current?: SchemaCache },
  manifest: unknown,
  extra: {
    configs?: ConfigObject[]
    input?: Record<string, unknown>
    executionDir?: string
    readText?: ScriptReader
  } = {},
): Promise<{ result: ValidationResult; blocksDraft: boolean }> {
  const plugins = services.get(PluginAdapter)
  const schemas = await getHostSchemaSet(services, cache)
  return validateExecutionLayers(manifest, {
    capabilities: plugins.capabilities(),
    loadPluginSchema: (pluginId) => plugins.loadPluginSchema(pluginId),
    schemaFingerprints: typeof plugins.schemaFingerprints === "function" ? plugins.schemaFingerprints() : [],
    schemaSet: schemas,
    configs: extra.configs,
    input: extra.input,
    ...(extra.executionDir ? { executionDir: extra.executionDir } : {}),
    ...(extra.readText ? { readText: extra.readText } : {}),
  })
}

/** Text written for path-addressed execution files (key order preserved). */
function executionManifestText(manifest: ExecutionManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function executionWarnings(issues: ValidationIssue[]): ValidationIssue[] {
  return issues.filter((issue) => issue.severity === "warning")
}

function missingPathStorage(): OperationResponse<never> {
  return fail("ECP_REQUEST_INVALID", "This host has no path-addressed executions.")
}


/**
 * Assemble a full {@link CapabilityEntry} from a light row and a schema document.
 * @category Operations
 */
export function assembleCapabilityEntry(
  light: CapabilityEntry,
  document: PluginSchemaDocument | undefined,
): CapabilityEntry {
  if (!document) return light
  const name = light.id.includes(".") ? light.id.slice(light.id.lastIndexOf(".") + 1) : light.id
  const accepts = document.$defs[`${name}.accepts`] ?? light.accepts
  const returns = document.$defs[`${name}.returns`] ?? light.returns
  const configSchema = document.$defs.config ?? light.configSchema
  return {
    ...light,
    ...(accepts ? { accepts } : {}),
    ...(returns ? { returns } : {}),
    ...(configSchema ? { configSchema } : {}),
  }
}

async function retrieve(
  services: ServiceLookup,
  input: RetrieveInput,
  options: OperationsOptions,
): Promise<OperationResponse<RetrieveData>> {
  try {
    if (input.id !== undefined && input.query !== undefined) {
      return fail("ECP_REQUEST_INVALID", "Pass id or query, not both.")
    }
    if (input.id !== undefined && input.path !== undefined) {
      return fail("ECP_REQUEST_INVALID", "Pass id or path, not both.")
    }
    if (input.path !== undefined && input.query !== undefined) {
      return fail("ECP_REQUEST_INVALID", "Pass path or query, not both.")
    }
    const limit = clampLimit(input.limit)
    const payload = await loadRetrievePayload(services, input, limit)
    if (!payload.ok) return payload

    const formatId = input.format ?? DEFAULT_JSON_FORMATTER
    if (formatId !== DEFAULT_JSON_FORMATTER) {
      const formatter = findFormatter(services, formatId)
      if (!formatter) {
        return fail("ECP_NOT_FOUND", `Formatter ${formatId} was not found.`, {
          suggestions: services.getAll(Formatter).map((_, index) => `formatter-${index}`),
        })
      }
      const text = formatter.format(payload.data)
      if (input.output?.path) {
        return writeOutput(options, input.type, input.output.path, text, `Formatted ${input.type} as ${formatId}.`)
      }
      return ok({ type: input.type, format: formatId, text })
    }

    if (input.output?.path) {
      const text = JSON.stringify(payload.data, null, 2)
      return writeOutput(options, input.type, input.output.path, text, `Wrote ${input.type} JSON.`)
    }
    return ok(payload.data)
  } catch (error) {
    return fromThrown(error)
  }
}

async function loadRetrievePayload(
  services: ServiceLookup,
  input: RetrieveInput,
  limit: number,
): Promise<OperationResponse<RetrieveData>> {
  const plugins = services.get(PluginAdapter)
  const storage = services.get(StorageProvider)

  if (input.include?.includes("scripts") && input.type !== "execution") {
    return fail("ECP_REQUEST_INVALID", "include scripts applies only to execution retrieve.")
  }
  if (input.filter?.dir !== undefined && input.type !== "execution") {
    return fail("ECP_REQUEST_INVALID", "filter.dir applies only to execution retrieve.")
  }

  if (input.type === "capability") {
    const all = plugins.capabilities()
    if (input.id) {
      const light = all.find((capability) => capability.id === input.id)
      if (!light) {
        return fail("ECP_NOT_FOUND", `Capability ${input.id} was not found.`, {
          suggestions: closeMatches(input.id, all.map((capability) => capability.id)),
        })
      }
      const document = await plugins.loadPluginSchema(light.plugin)
      const item = assembleCapabilityEntry(light, document)
      return ok({ type: "capability", item })
    }
    if (input.query) {
      const hits = matchCandidates(
        input.query,
        all.map((capability) => ({
          id: capability.id,
          summary: capability.summary,
          description: [capability.description, ...capability.useCases].join(" "),
        })),
        limit,
      )
      return ok({
        type: "capability",
        items: hits.map((hit) => {
          const capability = all.find((item) => item.id === hit.id)
          return {
            id: hit.id,
            summary: capability?.summary,
            plugin: capability?.plugin,
            score: hit.score,
            ...(capability?.contract !== undefined ? { contract: capability.contract } : {}),
            ...(capability?.code !== undefined ? { code: capability.code } : {}),
          }
        }),
        total: hits.length,
      })
    }
    // Spec 05 / CapabilitySummary: listing stays light (no accepts/returns embeds).
    const items = [...all]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map((capability) => ({
        id: capability.id,
        plugin: capability.plugin,
        summary: capability.summary,
        ...(capability.contract !== undefined ? { contract: capability.contract } : {}),
        ...(capability.code !== undefined ? { code: capability.code } : {}),
      }))
    return ok({ type: "capability", items, total: all.length })
  }

  if (input.type === "execution") {
    const dir = input.filter?.dir
    if (dir !== undefined) {
      if (input.id || input.path || input.query) {
        return fail("ECP_REQUEST_INVALID", "filter.dir cannot be combined with id, path, or query.")
      }
      if (input.include?.includes("scripts")) {
        return fail("ECP_REQUEST_INVALID", "include scripts applies only when retrieving one execution.")
      }
      if (!storage.executionFiles) return missingPathStorage()
      const rows = await storage.executionFiles.list(dir)
      const sorted = [...rows].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      return ok({ type: "execution", items: sorted.slice(0, limit), total: sorted.length })
    }

    if (input.path) {
      if (!storage.executionFiles) return missingPathStorage()
      if (!input.path.endsWith(".ecp.json")) {
        return fail("ECP_REQUEST_INVALID", "Execution paths must end with .ecp.json.")
      }
      let stat: { text: string; version: string; updatedAt: string }
      try {
        stat = await storage.executionFiles.stat(input.path)
      } catch (error) {
        return fromThrown(error)
      }
      const loaded = loadExecutionText(stat.text)
      if (loaded.issues.length > 0) {
        return fail("ECP_EXECUTION_LOAD", loaded.issues[0]?.message ?? "Execution text is not JSON.", {
          issues: loaded.issues,
        })
      }
      const manifest = loaded.manifest as ExecutionManifest
      const executionDir = dirnameOf(input.path) ?? "."
      const validation = await validateWithHostCache(services, {}, manifest, {
        configs: await storage.listConfigs(),
        ...scriptAccess(storage, executionDir),
      })
      const item: ExecutionItem = {
        path: input.path,
        version: stat.version,
        manifest,
        issues: validation.issues,
        warnings: executionWarnings(validation.issues),
        updatedAt: stat.updatedAt,
      }
      if (input.include?.includes("scripts")) await attachScripts(storage, executionDir, manifest, item)
      return ok({ type: "execution", item })
    }

    if (input.id) {
      const stored = await storage.getExecution(input.id)
      if (!stored) {
        const ids = (await storage.listExecutions()).map((row) => row.id)
        return fail("ECP_NOT_FOUND", `Execution ${input.id} was not found.`, { suggestions: closeMatches(input.id, ids) })
      }
      const executionDir = storage.storedExecutionDir(stored.id)
      const validation = await validateWithHostCache(services, {}, stored.manifest, {
        configs: await storage.listConfigs(),
        ...scriptAccess(storage, executionDir),
      })
      const item: ExecutionItem = {
        id: stored.id,
        version: stored.version,
        manifest: stored.manifest,
        issues: validation.issues,
        warnings: stored.warnings.length > 0 ? stored.warnings : executionWarnings(validation.issues),
        updatedAt: stored.updatedAt,
      }
      if (input.include?.includes("scripts")) await attachScripts(storage, executionDir, stored.manifest, item)
      return ok({ type: "execution", item })
    }

    if (input.include?.includes("scripts")) {
      return fail("ECP_REQUEST_INVALID", "include scripts applies only when retrieving one execution.")
    }

    const listed = await storage.listExecutions()
    if (input.query) {
      const full = await Promise.all(listed.map(async (row) => storage.getExecution(row.id)))
      const candidates = full
        .filter((item): item is NonNullable<typeof item> => item !== undefined)
        .map((item) => ({
          id: item.id,
          summary: item.manifest.execution?.label,
          description: item.manifest.execution?.description,
        }))
      const hits = matchCandidates(input.query, candidates, limit)
      return ok({
        type: "execution",
        items: hits.map((hit) => listed.find((row) => row.id === hit.id)).filter(Boolean),
        total: hits.length,
      })
    }
    return ok({ type: "execution", items: listed.slice(0, limit), total: listed.length })
  }

  if (input.type === "config") {
    const listed = await storage.listConfigs(input.filter?.plugin)
    if (input.id) {
      const item = await storage.getConfig(input.id)
      if (!item) {
        return fail("ECP_NOT_FOUND", `Config ${input.id} was not found.`, {
          suggestions: closeMatches(
            input.id,
            listed.map((row) => row.id),
          ),
        })
      }
      return ok({ type: "config", item })
    }
    if (input.query) {
      const hits = matchCandidates(
        input.query,
        listed.map((item) => ({ id: item.id, summary: item.plugin })),
        limit,
      )
      return ok({
        type: "config",
        items: hits.map((hit) => listed.find((row) => row.id === hit.id)).filter(Boolean),
        total: hits.length,
      })
    }
    return ok({ type: "config", items: listed.slice(0, limit), total: listed.length })
  }

  if (input.type === "run") {
    if (input.id) {
      const include = input.include?.filter((part): part is "steps" | "events" | "state" => part !== "manifest")
      const item = await storage.runs.get(input.id, include)
      if (!item) {
        const ids = (await storage.runs.list({}, 100)).map((row) => row.id)
        return fail("ECP_NOT_FOUND", `Run ${input.id} was not found.`, { suggestions: closeMatches(input.id, ids) })
      }
      if (input.include?.includes("manifest")) {
        item.manifest = await storage.runs.getManifest(input.id)
      }
      return ok({ type: "run", item })
    }
    const items = await storage.runs.list(
      {
        executionId: input.filter?.executionId,
        status: input.filter?.status,
        clientRequestId: input.filter?.clientRequestId,
      },
      limit,
    )
    return ok({ type: "run", items, total: items.length })
  }

  if (input.type === "plugin") {
    const all = plugins.plugins()
    if (input.id) {
      const item = all.find((plugin) => plugin.id === input.id || plugin.package === input.id)
      if (!item) {
        return fail("ECP_NOT_FOUND", `Plugin ${input.id} was not found.`, {
          suggestions: closeMatches(
            input.id,
            all.flatMap((plugin) => [plugin.id, plugin.package]),
          ),
        })
      }
      return ok({ type: "plugin", item })
    }
    const items = [...all].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limit)
    return ok({ type: "plugin", items, total: all.length })
  }

  if (input.type === "schema") {
    if (input.query) {
      return fail("ECP_REQUEST_INVALID", "query is not supported for type schema.")
    }
    if (input.filter && Object.keys(input.filter).length > 0) {
      return fail("ECP_REQUEST_INVALID", "filter is not supported for type schema.")
    }
    let editorFiles: EditorSchemaFilesService
    try {
      editorFiles = services.get(EditorSchemaFiles)
    } catch {
      return fail("ECP_INTERNAL", "Editor schema files are not available on this host.")
    }
    const includeDocument = input.include?.includes("document") === true
    let resolvedPluginId: string | undefined
    if (input.id) {
      const all = plugins.plugins()
      const item = all.find((plugin) => plugin.id === input.id || plugin.package === input.id)
      if (!item) {
        return fail("ECP_NOT_FOUND", `Plugin ${input.id} was not found.`, {
          suggestions: closeMatches(
            input.id,
            all.flatMap((plugin) => [plugin.id, plugin.package]),
          ),
        })
      }
      resolvedPluginId = item.id
    }
    await editorFiles.ensureCurrent()
    let stats: { id: string; path: string; bytes: number }
    try {
      stats = await editorFiles.stat(resolvedPluginId)
    } catch {
      const target = resolvedPluginId ?? "root"
      return fail("ECP_NOT_FOUND", `Editor schema ${target} is not on disk.`)
    }
    if (
      includeDocument &&
      stats.bytes > SCHEMA_DOCUMENT_INLINE_MAX_BYTES &&
      !input.output?.path
    ) {
      return fail(
        "ECP_REQUEST_INVALID",
        `Schema document is ${stats.bytes} bytes; inline responses are capped at ${SCHEMA_DOCUMENT_INLINE_MAX_BYTES} bytes. Set output.path or use --out.`,
        {
          suggestions: ["ecp retrieve --type schema --include document --out <file>"],
        },
      )
    }
    const item: Record<string, unknown> = {
      id: stats.id,
      path: stats.path,
      bytes: stats.bytes,
    }
    if (includeDocument) {
      item.document = await editorFiles.read(stats.path)
    }
    return ok({ type: "schema", item })
  }

  const formatters = services.getAll(Formatter)
  const items = formatters.map((formatter, index) => ({
    id: index === 0 ? DEFAULT_JSON_FORMATTER : `formatter-${index}`,
    mediaType: formatter.mediaType,
    default: index === 0,
  }))
  if (input.id) {
    const item = items.find((row) => row.id === input.id)
    if (!item) {
      return fail("ECP_NOT_FOUND", `Formatter ${input.id} was not found.`, {
        suggestions: closeMatches(
          input.id,
          items.map((row) => row.id),
        ),
      })
    }
    return ok({ type: "formatter", item })
  }
  return ok({ type: "formatter", items: items.slice(0, limit), total: items.length })
}

async function execute(
  services: ServiceLookup,
  input: ExecuteInput,
  options: OperationsOptions,
  live: Map<string, LiveRun>,
  createRunId: () => string,
  schemaCache: { current?: SchemaCache },
): Promise<OperationResponse<ExecuteData>> {
  try {
    const modes = [input.execution !== undefined, input.resume !== undefined, input.cancel !== undefined].filter(Boolean)
    if (modes.length !== 1) return fail("ECP_REQUEST_INVALID", "Pass exactly one of execution, resume, or cancel.")

    if (input.cancel) return cancelRun(input.cancel, live)
    if (input.resume) return resumeRun(services, input, options, live, schemaCache)

    const loaded = await loadExecution(services, input.execution!)
    if (!loaded.ok) return loaded
    let manifest = loaded.manifest
    if (loaded.patch) {
      try {
        manifest = applyPatch(manifest, loaded.patch)
      } catch (error) {
        return fromThrown(error)
      }
    }

    const storage = services.get(StorageProvider)
    const configs = await storage.listConfigs()
    const validation = await validateWithHostCache(services, schemaCache, manifest, {
      configs,
      input: input.mode === "validate" || input.mode === undefined ? input.input : input.input,
      ...scriptAccess(storage, executionDirOf(storage, loaded.ref)),
    })
    if (validation.issues.some((issue) => issue.severity === "error")) {
      const first = validation.issues.find((issue) => issue.severity === "error")
      const code =
        first?.code === "ECP_EXECUTION_LOAD" || first?.code === "ECP_INPUT_INVALID" ? first.code : "ECP_MANIFEST_INVALID"
      const message =
        code === "ECP_EXECUTION_LOAD" || code === "ECP_INPUT_INVALID"
          ? (first?.message ?? "The execution is invalid.")
          : "The execution is invalid."
      return {
        ok: false,
        error: {
          code,
          message,
          issues: validation.issues,
          path: first?.path,
        },
      }
    }

    if (input.mode === "validate") {
      return ok({ validation })
    }

    if (input.clientRequestId) {
      const existing = await services.get(StorageProvider).runs.list({ clientRequestId: input.clientRequestId }, 1)
      const found = existing[0]
      if (found) {
        const detail = await services.get(StorageProvider).runs.get(found.id, ["steps"])
        return ok({
          runId: found.id,
          status: found.status,
          validation,
          result: found.result ?? undefined,
          error: found.error ?? undefined,
          steps:
            detail?.steps?.map((step) => ({
              nodeId: step.nodeId,
              ...(step.round === null || step.round === undefined ? {} : { round: step.round }),
              status: step.status,
              durationMs: step.durationMs,
            })) ?? [],
          warnings: found.warnings,
        })
      }
    }

    return startAndAwait(services, manifest, input, validation, options, live, createRunId, loaded.ref, schemaCache)
  } catch (error) {
    return fromThrown(error)
  }
}

async function cancelRun(runId: string, live: Map<string, LiveRun>): Promise<OperationResponse<ExecuteData>> {
  const active = live.get(runId)
  if (!active) {
    return fail("ECP_NOT_FOUND", `Run ${runId} is not running.`)
  }
  active.handle.cancel()
  await Promise.race([active.promise, delay(CANCEL_WAIT_MS)])
  const status = (await active.promise.then(() => "cancelled").catch(() => "cancelled")) as "cancelled"
  live.delete(runId)
  return ok({
    runId,
    status,
    validation: emptyValidation(),
    steps: [],
  })
}

async function resumeRun(
  services: ServiceLookup,
  input: ExecuteInput,
  options: OperationsOptions,
  live: Map<string, LiveRun>,
  schemaCache: { current?: SchemaCache },
): Promise<OperationResponse<ExecuteData>> {
  const storage = services.get(StorageProvider)
  const runId = input.resume!
  const detail = await storage.runs.get(runId, ["state", "steps"])
  if (!detail) return fail("ECP_NOT_FOUND", `Run ${runId} was not found.`)
  if (detail.status !== "interrupted") {
    return fail("ECP_REQUEST_INVALID", `Run ${runId} has status ${detail.status}; only interrupted runs can resume.`)
  }
  const manifest = await storage.runs.getManifest(runId)
  if (!manifest) return fail("ECP_NOT_FOUND", `Manifest for run ${runId} was not found.`)
  const ref = {
    path: detail.execution.path ?? null,
    id: detail.execution.id,
    stored: !detail.execution.path && detail.execution.id !== undefined && (await storage.getExecution(detail.execution.id)) !== undefined,
  }
  const validation = await validateWithHostCache(services, schemaCache, manifest, {
    configs: await storage.listConfigs(),
    input: detail.input,
    ...scriptAccess(storage, executionDirOf(storage, ref)),
  })
  return startAndAwait(
    services,
    manifest,
    { ...input, input: detail.state ?? detail.input, clientRequestId: detail.clientRequestId },
    validation,
    options,
    live,
    () => runId,
    ref,
    schemaCache,
    detail.cursor,
    true,
  )
}

async function startAndAwait(
  services: ServiceLookup,
  manifest: ExecutionManifest,
  input: ExecuteInput,
  validation: ValidationResult,
  options: OperationsOptions,
  live: Map<string, LiveRun>,
  createRunId: () => string,
  ref: ExecutionRef,
  schemaCache: { current?: SchemaCache },
  cursor?: RunRecord["cursor"],
  resuming = false,
): Promise<OperationResponse<ExecuteData>> {
  const storage = services.get(StorageProvider)
  const plugins = services.get(PluginAdapter)
  const expression = services.get(ExpressionEngine)
  const secrets = services.has(SecretsProvider) ? services.get(SecretsProvider) : undefined
  const runId = createRunId()
  const startedAt = new Date().toISOString()
  const runInput = input.input ?? {}
  const manifestHash = await sha256Hex(canonicalJson(manifest))
  const record: RunRecord = {
    schema: "@executioncontrolprotocol.run",
    version: "1.0",
    id: runId,
    execution: {
      path: ref.path,
      id: ref.id,
      manifestHash,
    },
    status: "running",
    input: runInput,
    result: null,
    error: null,
    startedAt,
    plugins: Object.fromEntries(plugins.plugins().map((plugin) => [plugin.id, plugin.version])),
    host: {
      version: VERSION,
      pid: options.hostPid ?? process.pid,
      mode: options.settings?.mode ?? "in-process",
    },
    clientRequestId: input.clientRequestId,
    cursor,
    warnings: validation.issues.filter((issue) => issue.severity === "warning"),
    publishes: [],
  }
  if (!resuming) await storage.runs.create(record, manifest)
  else await storage.runs.update(runId, { status: "running", cursor })

  const configs = await storage.listConfigs()
  const controller = new AbortController()
  const schemas = await getHostSchemaSet(services, schemaCache)
  const light = plugins.capabilities()
  const documentByPlugin = new Map<string, PluginSchemaDocument | undefined>()
  for (const pluginId of [...new Set(light.map((entry) => entry.plugin))]) {
    documentByPlugin.set(pluginId, await plugins.loadPluginSchema(pluginId))
  }
  const capabilities = light.map((entry) => assembleCapabilityEntry(entry, documentByPlugin.get(entry.plugin)))
  const lookupCapability = (capabilityId: string): CapabilityEntry | undefined => {
    const entry = plugins.capabilities().find((item) => item.id === capabilityId)
    if (!entry) return undefined
    return assembleCapabilityEntry(entry, documentByPlugin.get(entry.plugin))
  }
  const access = scriptAccess(storage, executionDirOf(storage, ref))
  const captureOutput =
    options.createCaptureOutput && options.settings
      ? options.createCaptureOutput(services, options.settings)
      : undefined
  const handle = startExecution(manifest, runInput, {
    capabilities,
    expression: expression as ExpressionEngineService,
    configs,
    getSecret: secrets ? (key) => secrets.get(key) : undefined,
    getEnv: (name) => process.env[name],
    ...access,
    maxConcurrency: options.settings?.defaultMaxConcurrency,
    defaultStepTimeoutMs: options.settings?.defaultStepTimeoutMs,
    signal: controller.signal,
    cursor,
    runId,
    store: storage.runs,
    schemas,
    lookupCapability,
    ...(captureOutput ? { captureOutput } : {}),
    call: async (request, signal, store) => plugins.call({ ...request, store }, signal),
  })

  const settled = handle.outcome.then(async (outcome) => {
    await storage.runs.update(runId, {
      status: outcome.status,
      result: outcome.result,
      error: outcome.error ?? null,
      endedAt: new Date().toISOString(),
      cursor: outcome.cursor,
    })
    live.delete(runId)
  })
  live.set(runId, { handle, controller, promise: settled.then(() => undefined) })

  if (input.wait === false) {
    return ok({
      runId,
      status: "running",
      validation,
      steps: [],
      warnings: record.warnings,
    })
  }

  const timeoutMs = input.waitTimeoutMs
  const outcome =
    timeoutMs === undefined
      ? await handle.outcome
      : await Promise.race([
          handle.outcome,
          delay(timeoutMs).then(() => undefined),
        ])
  if (!outcome) {
    return ok({
      runId,
      status: "running",
      validation,
      steps: [],
      warnings: record.warnings,
    })
  }
  await settled

  const data: ExecuteData = {
    runId,
    status: outcome.status,
    validation,
    result: outcome.result,
    error: outcome.error,
    steps: outcome.steps,
    warnings: record.warnings,
  }
  if (input.output?.path) {
    const text = JSON.stringify(data, null, 2)
    if (!options.writeTextFile) return fail("ECP_REQUEST_INVALID", "output.path requires a writeTextFile host option.")
    await options.writeTextFile(input.output.path, text)
  }
  return ok(data)
}

async function loadExecution(
  services: ServiceLookup,
  execution: NonNullable<ExecuteInput["execution"]>,
): Promise<
  | { ok: true; manifest: ExecutionManifest; patch?: import("@executioncontrolprotocol/protocol").PatchOp[]; ref: ExecutionRef }
  | { ok: false; error: OperationError }
> {
  if (isExecutionLike(execution)) {
    return { ok: true, manifest: execution, ref: { path: null, id: execution.execution?.id } }
  }
  if ("path" in execution) {
    if (!execution.path.endsWith(".ecp.json")) {
      return fail("ECP_REQUEST_INVALID", "Execution paths must end with .ecp.json.")
    }
    try {
      const text = await services.get(StorageProvider).readExecutionFile(execution.path)
      const loaded = loadExecutionText(text)
      if (loaded.issues.length > 0) {
        return { ok: false, error: { code: "ECP_EXECUTION_LOAD", message: loaded.issues[0]?.message ?? "Load failed.", issues: loaded.issues } }
      }
      if (!isRecord(loaded.manifest)) {
        return fail("ECP_EXECUTION_LOAD", "Execution file did not contain an execution object.")
      }
      return { ok: true, manifest: loaded.manifest as unknown as ExecutionManifest, ref: { path: execution.path } }
    } catch (error) {
      return fromThrown(error)
    }
  }
  if ("id" in execution) {
    const stored = await services.get(StorageProvider).getExecution(execution.id)
    if (!stored) {
      const ids = (await services.get(StorageProvider).listExecutions()).map((row) => row.id)
      return fail("ECP_NOT_FOUND", `Execution ${execution.id} was not found.`, { suggestions: closeMatches(execution.id, ids) })
    }
    const patch = "patch" in execution ? execution.patch : undefined
    return { ok: true, manifest: stored.manifest, patch, ref: { path: null, id: execution.id, stored: true } }
  }
  return fail("ECP_REQUEST_INVALID", "execution must be a manifest, { id }, { path }, or { id, patch }.")
}

async function commit(
  services: ServiceLookup,
  input: CommitInput,
  schemaCache: { current?: SchemaCache },
): Promise<OperationResponse<CommitData>> {
  try {
    if (input.type !== "execution" && input.type !== "config") {
      return fail("ECP_REQUEST_INVALID", `Type ${String(input.type)} is read-only.`)
    }
    if (input.action === "update" && input.object !== undefined && input.patch !== undefined) {
      return fail("ECP_REQUEST_INVALID", "Pass object or patch, not both.")
    }
    if ((input.action === "update" || input.action === "delete") && input.ifVersion === undefined) {
      return fail("ECP_REQUEST_INVALID", "ifVersion is required for update and delete.")
    }
    if (input.draft === true && (input.type !== "execution" || input.action === "delete")) {
      return fail("ECP_REQUEST_INVALID", "draft applies only to execution create or update.")
    }
    if (input.scripts !== undefined && (input.type !== "execution" || input.action === "delete")) {
      return fail("ECP_REQUEST_INVALID", "scripts applies only to execution create or update.")
    }
    if (input.id !== undefined && input.path !== undefined) {
      return fail("ECP_REQUEST_INVALID", "Pass id or path, not both.")
    }
    if (input.path !== undefined && input.action === "create") {
      return fail("ECP_REQUEST_INVALID", "create does not accept path.")
    }
    if (input.path !== undefined && input.action !== "create" && typeof input.ifVersion !== "string") {
      return fail("ECP_REQUEST_INVALID", "ifVersion for a path must be a string.")
    }
    if (
      input.path === undefined &&
      input.action !== "create" &&
      (typeof input.ifVersion !== "number" || !Number.isInteger(input.ifVersion) || (input.ifVersion as number) < 1)
    ) {
      return fail("ECP_REQUEST_INVALID", "ifVersion for a stored id must be an integer.")
    }
    if (input.path !== undefined && !services.get(StorageProvider).executionFiles) {
      return missingPathStorage()
    }

    const storage = services.get(StorageProvider)
    if (input.type === "execution") {
      return await commitExecution(services, storage, input, schemaCache)
    }
    return await commitConfig(services, storage, input)
  } catch (error) {
    return fromThrown(error)
  }
}

async function commitExecution(
  services: ServiceLookup,
  storage: StorageProviderService,
  input: CommitInput,
  schemaCache: { current?: SchemaCache },
): Promise<OperationResponse<CommitData>> {
  const files = storage.executionFiles

  if (input.action === "delete") {
    if (input.path) {
      if (!files) return missingPathStorage()
      if (!input.path.endsWith(".ecp.json")) {
        return fail("ECP_REQUEST_INVALID", "Execution paths must end with .ecp.json.")
      }
      try {
        await files.remove(input.path, input.ifVersion as string)
      } catch (error) {
        return fromThrown(error)
      }
      return ok({ type: "execution", version: null })
    }
    if (!input.id) return fail("ECP_REQUEST_INVALID", "id is required for delete.")
    await storage.deleteExecution(input.id, input.ifVersion as number)
    return ok({ type: "execution", id: input.id, version: null })
  }

  let manifest: ExecutionManifest
  let id = input.id
  if (input.action === "create") {
    if (!isManifest(input.object)) return fail("ECP_REQUEST_INVALID", "create requires an execution object.")
    manifest = input.object
    id = id ?? manifest.execution?.id
    if (!id) return fail("ECP_REQUEST_INVALID", "create requires id or execution.id.")
  } else if (input.path) {
    if (!files) return missingPathStorage()
    if (!input.path.endsWith(".ecp.json")) {
      return fail("ECP_REQUEST_INVALID", "Execution paths must end with .ecp.json.")
    }
    let currentText: string
    try {
      currentText = (await files.stat(input.path)).text
    } catch (error) {
      return fromThrown(error)
    }
    const loaded = loadExecutionText(currentText)
    if (loaded.issues.length > 0) {
      return fail("ECP_EXECUTION_LOAD", loaded.issues[0]?.message ?? "Execution text is not JSON.", {
        issues: loaded.issues,
      })
    }
    const currentManifest = loaded.manifest as ExecutionManifest
    if (input.patch) {
      try {
        manifest = applyPatch(currentManifest, input.patch)
      } catch (error) {
        return fromThrown(error)
      }
    } else if (isManifest(input.object)) {
      manifest = input.object
    } else {
      return fail("ECP_REQUEST_INVALID", "update requires object or patch.")
    }
  } else {
    if (!id) return fail("ECP_REQUEST_INVALID", "id is required for update.")
    const current = await storage.getExecution(id)
    if (!current) return fail("ECP_NOT_FOUND", `Execution ${id} was not found.`)
    if (input.patch) {
      try {
        manifest = applyPatch(current.manifest, input.patch)
      } catch (error) {
        return fromThrown(error)
      }
    } else if (isManifest(input.object)) {
      manifest = input.object
    } else {
      return fail("ECP_REQUEST_INVALID", "update requires object or patch.")
    }
  }

  const executionDir = input.path ? (dirnameOf(input.path) ?? ".") : storage.storedExecutionDir(id!)
  if (input.scripts !== undefined && !executionDir) {
    return fail("ECP_REQUEST_INVALID", "This host keeps no script files for stored executions.")
  }
  const validationRun = await validateWithHostCacheLayers(services, schemaCache, manifest, {
    configs: await storage.listConfigs(),
    ...scriptAccess(storage, executionDir, input.scripts),
  })
  const validation = validationRun.result
  const strictErrors = validation.issues.some((issue) => issue.severity === "error")
  if (!input.draft && strictErrors) {
    return {
      ok: false,
      error: {
        code: "ECP_MANIFEST_INVALID",
        message: "The execution is invalid.",
        issues: validation.issues,
      },
    }
  }
  if (input.draft && validationRun.blocksDraft) {
    return {
      ok: false,
      error: {
        code: "ECP_MANIFEST_INVALID",
        message: "The execution is invalid.",
        issues: validation.issues,
      },
    }
  }

  const warnings = validation.issues.filter((issue) => issue.severity === "warning")

  if (input.path && files) {
    const text = executionManifestText(manifest)
    try {
      const { version } = await files.write(input.path, text, {
        ifVersion: input.ifVersion as string | undefined,
        scripts: input.scripts,
      })
      const data: CommitData = { type: "execution", version, warnings }
      if (input.draft) data.issues = validation.issues
      return ok(data)
    } catch (error) {
      return fromThrown(error)
    }
  }

  const { version } = await storage.putExecution(id!, manifest, {
    create: input.action === "create",
    ifVersion: typeof input.ifVersion === "number" ? input.ifVersion : undefined,
    warnings,
    ...(input.scripts ? { scripts: input.scripts } : {}),
  })
  const data: CommitData = { type: "execution", id: id!, version, warnings }
  if (input.draft) data.issues = validation.issues
  return ok(data)
}

async function commitConfig(
  services: ServiceLookup,
  storage: StorageProviderService,
  input: CommitInput,
): Promise<OperationResponse<CommitData>> {
  if (input.action === "delete") {
    if (!input.id) return fail("ECP_REQUEST_INVALID", "id is required for delete.")
    await storage.deleteConfig(input.id, input.ifVersion as number)
    return ok({ type: "config", id: input.id, version: null })
  }

  let config: ConfigObject
  if (input.action === "create") {
    if (!isConfig(input.object)) return fail("ECP_REQUEST_INVALID", "create requires a config object.")
    config = input.object
  } else {
    if (!input.id) return fail("ECP_REQUEST_INVALID", "id is required for update.")
    const current = await storage.getConfig(input.id)
    if (!current) return fail("ECP_NOT_FOUND", `Config ${input.id} was not found.`)
    if (input.patch) {
      try {
        config = applyPatch(current, input.patch)
      } catch (error) {
        return fromThrown(error)
      }
    } else if (isConfig(input.object)) {
      config = { ...input.object, id: input.id }
    } else {
      return fail("ECP_REQUEST_INVALID", "update requires object or patch.")
    }
  }

  const plugins = services.get(PluginAdapter)
  const schema = plugins.configSchema(config.plugin)
  if (!schema) {
    const known = plugins.plugins().some((plugin) => plugin.id === config.plugin)
    if (!known) {
      return fail(
        "ECP_PLUGINS_MISSING",
        `Plugin ${config.plugin} is not installed. Install it before committing this config.`,
      )
    }
  } else {
    const issue = validateConfigValues(schema, config.values)
    if (issue) return { ok: false, error: issue }
  }

  const { version } = await storage.putConfig(config, {
    create: input.action === "create",
    ifVersion: typeof input.ifVersion === "number" ? input.ifVersion : undefined,
  })
  return ok({ type: "config", id: config.id, version })
}

function validateConfigValues(schema: Record<string, unknown>, values: unknown): OperationError | undefined {
  const normalized = normalizeSecrets(values)
  if (schema.type === "object" && !isRecord(normalized)) {
    return { code: "ECP_REQUEST_INVALID", message: "Config values must be an object." }
  }
  if (isRecord(schema.properties) && isRecord(normalized)) {
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : []
    for (const key of required) {
      if (normalized[key] === undefined) {
        return { code: "ECP_REQUEST_INVALID", message: `Config is missing ${key}.`, path: `/values/${key}` }
      }
    }
    for (const [key, child] of Object.entries(schema.properties)) {
      if (normalized[key] === undefined || !isRecord(child)) continue
      if (child.type === "string" && typeof normalized[key] !== "string") {
        return { code: "ECP_REQUEST_INVALID", message: `Config ${key} must be a string.`, path: `/values/${key}` }
      }
    }
  }
  return undefined
}

/** Non-empty stand-in so plugin config schemas with `minLength` accept `$secret`/`$env` refs. */
const SECRET_PLACEHOLDER = "*"

function normalizeSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeSecrets(item))
  if (!isRecord(value)) return value
  if (typeof value.$secret === "string" || typeof value.$env === "string") return SECRET_PLACEHOLDER
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalizeSecrets(child)]))
}

async function writeOutput(
  options: OperationsOptions,
  type: RetrieveInput["type"],
  path: string,
  text: string,
  summary: string,
): Promise<OperationResponse<RetrieveData>> {
  if (!options.writeTextFile) return fail("ECP_REQUEST_INVALID", "output.path requires a writeTextFile host option.")
  await options.writeTextFile(path, text)
  return ok({
    type,
    written: { path, bytes: text.length },
    summary,
  })
}

function findFormatter(services: ServiceLookup, id: string): FormatterService | undefined {
  const all = services.getAll(Formatter)
  if (id === DEFAULT_JSON_FORMATTER) return all[0]
  const match = /^formatter-(\d+)$/.exec(id)
  if (!match) return undefined
  return all[Number(match[1])]
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIST_LIMIT
  if (!Number.isFinite(limit) || limit < 1) return DEFAULT_LIST_LIMIT
  return Math.min(Math.floor(limit), MAX_LIST_LIMIT)
}

function defaultRunId(): string {
  const stamp = new Date().toISOString().replaceAll(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")
  const suffix = Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, "0")
  return `run-${stamp}-${suffix}`
}

function emptyValidation(): ValidationResult {
  return { valid: true, issues: [], manifestHash: "", schemaHash: "" }
}

function ok<T>(data: T): OperationResponse<T> {
  return { ok: true, data }
}

function fail(code: string, message: string, extra: Partial<OperationError> = {}): { ok: false; error: OperationError } {
  return { ok: false, error: { code, message, ...extra } }
}

function fromThrown(error: unknown): { ok: false; error: OperationError } {
  if (isRecord(error) && typeof error.code === "string") {
    return fail(error.code, error instanceof Error ? error.message : String(error.message ?? error.code), {
      suggestions: Array.isArray(error.suggestions) ? (error.suggestions as string[]) : undefined,
    })
  }
  return fail("ECP_INTERNAL", error instanceof Error ? error.message : "Unexpected error.")
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isManifest(value: unknown): value is ExecutionManifest {
  return isRecord(value) && value.schema === "@executioncontrolprotocol.execution"
}

function isExecutionLike(value: unknown): value is ExecutionManifest {
  return isRecord(value) && typeof value.schema === "string"
}

function isConfig(value: unknown): value is ConfigObject {
  return isRecord(value) && value.schema === "@executioncontrolprotocol.config" && typeof value.id === "string"
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Parent directory of an absolute execution path (POSIX or Windows). */
function dirnameOf(filePath: string | null | undefined): string | undefined {
  if (!filePath) return undefined
  const unix = filePath.lastIndexOf("/")
  const win = filePath.lastIndexOf("\\")
  const index = Math.max(unix, win)
  if (index <= 0) return undefined
  return filePath.slice(0, index)
}

/** Where a run's manifest came from. `stored` marks an id that names a stored execution (not an inline manifest's own id). */
interface ExecutionRef {
  path: string | null
  id?: string
  stored?: boolean
}

/**
 * The execution folder: the `.ecp.json` directory for a path, the stored execution's folder for an
 * id, none for an inline manifest.
 */
function executionDirOf(storage: StorageProviderService, ref: ExecutionRef): string | undefined {
  if (ref.path) return dirnameOf(ref.path) ?? "."
  if (ref.stored && ref.id) return storage.storedExecutionDir(ref.id)
  return undefined
}

/**
 * `executionDir` and a script reader bound to it, for validation and the executor. `overlay` holds
 * scripts a commit is about to write (relative path → text), read in place of the files on disk.
 */
function scriptAccess(
  storage: StorageProviderService,
  executionDir: string | undefined,
  overlay?: Record<string, string>,
): { executionDir?: string; readText?: ScriptReader } {
  if (!executionDir) return {}
  const pending = new Map<string, string>()
  for (const [key, text] of Object.entries(overlay ?? {})) {
    const resolved = resolveScriptPath(executionDir, key)
    if (resolved.ok) pending.set(resolved.absolute, text)
  }
  return {
    executionDir,
    readText: async (absolutePath) => pending.get(absolutePath) ?? storage.readScriptFile(executionDir, absolutePath),
  }
}

/** Fill `scripts` and `scriptErrors` on a retrieved execution. */
async function attachScripts(
  storage: StorageProviderService,
  executionDir: string | undefined,
  manifest: ExecutionManifest,
  item: ExecutionItem,
): Promise<void> {
  let read: ExecutionScripts = { scripts: {}, errors: {} }
  if (executionDir) {
    read = await storage.readScripts(executionDir, manifest)
  } else {
    for (const key of scriptKeysOf(manifest)) {
      const resolved = resolveScriptPath(undefined, key)
      if (!resolved.ok) read.errors[key] = resolved.message
    }
  }
  item.scripts = read.scripts
  if (Object.keys(read.errors).length > 0) item.scriptErrors = read.errors
}
