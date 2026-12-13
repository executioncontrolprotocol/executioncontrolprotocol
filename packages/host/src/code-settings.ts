import type { CodeAccess, CodeLimits } from "@executioncontrolprotocol/code-sandbox"
import type { CreateLocalHostOptions } from "./create-local-host.js"

const ACCESS_VALUES: readonly CodeAccess[] = ["read", "write", "execute"]

function intFlag(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}

/**
 * Code-mode access and budgets, set only by whoever starts the host. Agents cannot change them.
 * @category Host
 */
export function codeSettings(env: NodeJS.ProcessEnv): Pick<CreateLocalHostOptions, "codeAccess" | "codeLimits"> {
  const access = ACCESS_VALUES.find((value) => value === env.ECP_CODE_ACCESS)
  const limits: Partial<CodeLimits> = {}
  const wallMs = intFlag(env.ECP_CODE_WALL_MS)
  const maxCommits = intFlag(env.ECP_CODE_MAX_COMMITS)
  const maxExecutes = intFlag(env.ECP_CODE_MAX_EXECUTES)
  const maxHostCalls = intFlag(env.ECP_CODE_MAX_HOST_CALLS)
  if (wallMs !== undefined) limits.wallMs = wallMs
  if (maxCommits !== undefined) limits.maxCommits = maxCommits
  if (maxExecutes !== undefined) limits.maxExecutes = maxExecutes
  if (maxHostCalls !== undefined) limits.maxHostCalls = maxHostCalls
  return {
    ...(access && access !== "read" ? { codeAccess: access } : {}),
    ...(Object.keys(limits).length > 0 ? { codeLimits: limits } : {}),
  }
}
