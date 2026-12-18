import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { CodeLimits } from "@executioncontrolprotocol/code-sandbox"
import type { CodeAccess, EnvRef } from "@executioncontrolprotocol/protocol"

/**
 * Host settings file in `$ECP_HOME`. Written only by `ecp config host`, never by MCP or the HTTP API.
 * `host.json` is separate: the supervisor's live discovery file (ports, token), rewritten on every start.
 * @category Host
 */
export const HOST_CONFIG_FILE = "host.config.json"

/**
 * A stored setting: a literal, or `{ "$env": "NAME" }` read from the host's environment at start.
 * @category Host
 */
export type HostConfigValue = string | number | boolean | EnvRef

/**
 * A setting after `$env` references are read.
 * @category Host
 */
export type HostSettingValue = string | number | boolean

/**
 * Contents of `host.config.json`. Keys are dotted setting names such as `code.access`.
 * @category Host
 */
export interface HostConfigFile {
  /** Always `@executioncontrolprotocol.host-config`. */
  schema: "@executioncontrolprotocol.host-config"
  /** Always `1.0`. */
  version: "1.0"
  /** Settings by key. */
  settings: Record<string, HostConfigValue>
}

type Setting = { description: string } & (
  | { kind: "enum"; values: readonly string[] }
  | { kind: "int"; min: number }
  | { kind: "bool" }
)

/**
 * Every setting the host reads from `host.config.json`.
 * @category Host
 */
export const HOST_SETTINGS: Readonly<Record<string, Setting>> = {
  "host.autoStart": {
    kind: "bool",
    description: "Whether CLI commands start a background host when none is running (default true; false runs in-process).",
  },
  "host.idleMinutes": {
    kind: "int",
    min: 0,
    description: "Stop the host after this many idle minutes (default 15; 0 = never). ecp host start --idle-minutes overrides it.",
  },
  "host.logLevel": { kind: "enum", values: ["debug", "info", "warn", "error"], description: "Host log level (default info)." },
  "host.timing": { kind: "bool", description: "Print the per-phase timing breakdown to stderr (default false)." },
  "code.access": {
    kind: "enum",
    values: ["read", "write", "execute"],
    description: "What code mode scripts may do: read (default), write (commit executions) or execute (run stored executions).",
  },
  "code.wallMs": { kind: "int", min: 1000, description: "Wall-clock cap for one code mode script in ms (default 120000)." },
  "code.maxCommits": { kind: "int", min: 0, description: "ecp.commit calls allowed per script (default 20)." },
  "code.maxExecutes": { kind: "int", min: 0, description: "ecp.execute calls allowed per script (default 10)." },
  "code.maxHostCalls": { kind: "int", min: 1, description: "ecp calls allowed per script (default 50)." },
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

function isEnvRef(value: unknown): value is EnvRef {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof (value as EnvRef).$env === "string"
  )
}

/**
 * Check a literal (not an `$env` reference) for a setting. Returns a problem sentence, or the normalised value.
 * @category Host
 */
export function checkHostSetting(
  key: string,
  raw: string | number | boolean,
): { ok: true; value: HostSettingValue } | { ok: false; message: string } {
  const setting = HOST_SETTINGS[key]
  if (!setting) {
    return { ok: false, message: `Unknown host setting ${key}. Known: ${Object.keys(HOST_SETTINGS).join(", ")}.` }
  }
  if (setting.kind === "enum") {
    const text = String(raw)
    return setting.values.includes(text)
      ? { ok: true, value: text }
      : { ok: false, message: `${key} must be one of ${setting.values.join(", ")}.` }
  }
  if (setting.kind === "bool") {
    if (raw === true || raw === "true" || raw === "1") return { ok: true, value: true }
    if (raw === false || raw === "false" || raw === "0") return { ok: true, value: false }
    return { ok: false, message: `${key} must be true or false.` }
  }
  if (typeof raw === "boolean") return { ok: false, message: `${key} must be an integer of at least ${setting.min}.` }
  const number = typeof raw === "number" ? raw : raw.trim() === "" ? Number.NaN : Number(raw)
  return Number.isInteger(number) && number >= setting.min
    ? { ok: true, value: number }
    : { ok: false, message: `${key} must be an integer of at least ${setting.min}.` }
}

/**
 * Check a stored value: a valid literal or an `$env` reference with a valid variable name.
 * @category Host
 */
export function checkHostConfigValue(key: string, value: unknown): string | undefined {
  if (!HOST_SETTINGS[key]) return `Unknown host setting ${key}. Known: ${Object.keys(HOST_SETTINGS).join(", ")}.`
  if (isEnvRef(value)) return ENV_NAME.test(value.$env) ? undefined : `${key}: $env must name an environment variable.`
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    return `${key} must be a string, a number, a boolean or { "$env": NAME }.`
  }
  const checked = checkHostSetting(key, value)
  return checked.ok ? undefined : checked.message
}

/**
 * Read `host.config.json`. A missing file is an empty config; an invalid one throws, so a host never starts
 * with settings it misread.
 * @category Host
 */
export function readHostConfig(home: string): HostConfigFile {
  const file = path.join(home, HOST_CONFIG_FILE)
  const empty: HostConfigFile = { schema: "@executioncontrolprotocol.host-config", version: "1.0", settings: {} }
  if (!existsSync(file)) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const settings = (parsed as { settings?: unknown })?.settings ?? {}
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
    throw new Error(`${file}: settings must be an object.`)
  }
  for (const [key, value] of Object.entries(settings)) {
    const problem = checkHostConfigValue(key, value)
    if (problem) throw new Error(`${file}: ${problem}`)
  }
  return { ...empty, settings: settings as Record<string, HostConfigValue> }
}

/**
 * Write `host.config.json` atomically.
 * @category Host
 */
export function writeHostConfig(home: string, config: HostConfigFile): void {
  mkdirSync(home, { recursive: true })
  const file = path.join(home, HOST_CONFIG_FILE)
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`)
  renameSync(temp, file)
}

/**
 * Resolve each setting against the environment. An `$env` reference to an unset variable leaves the
 * setting at its default; one set to an invalid value throws.
 * @category Host
 */
export function resolveHostConfig(config: HostConfigFile, env: NodeJS.ProcessEnv): Record<string, HostSettingValue> {
  const resolved: Record<string, HostSettingValue> = {}
  for (const [key, value] of Object.entries(config.settings)) {
    let literal: HostSettingValue
    if (isEnvRef(value)) {
      const fromEnv = env[value.$env]
      if (fromEnv === undefined || fromEnv === "") continue
      literal = fromEnv
    } else literal = value
    const checked = checkHostSetting(key, literal)
    if (!checked.ok) throw new Error(`host.config.json ${key}: ${checked.message}`)
    resolved[key] = checked.value
  }
  return resolved
}

/**
 * Code-mode access and budgets from resolved host settings. Agents cannot change them.
 * @category Host
 */
export function codeSettings(resolved: Record<string, HostSettingValue>): {
  codeAccess?: CodeAccess
  codeLimits?: Partial<CodeLimits>
} {
  const limits: Partial<CodeLimits> = {}
  if (resolved["code.wallMs"] !== undefined) limits.wallMs = resolved["code.wallMs"] as number
  if (resolved["code.maxCommits"] !== undefined) limits.maxCommits = resolved["code.maxCommits"] as number
  if (resolved["code.maxExecutes"] !== undefined) limits.maxExecutes = resolved["code.maxExecutes"] as number
  if (resolved["code.maxHostCalls"] !== undefined) limits.maxHostCalls = resolved["code.maxHostCalls"] as number
  const access = resolved["code.access"] as CodeAccess | undefined
  return {
    ...(access && access !== "read" ? { codeAccess: access } : {}),
    ...(Object.keys(limits).length > 0 ? { codeLimits: limits } : {}),
  }
}
