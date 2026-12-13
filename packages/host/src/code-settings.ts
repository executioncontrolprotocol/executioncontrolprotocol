import type { CodeLimits } from "@executioncontrolprotocol/code-sandbox"
import type { CreateLocalHostOptions } from "./create-local-host.js"

function intFlag(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}

/**
 * Code-mode ceiling and budgets, set only by whoever starts the host. Agents cannot change them.
 * @category Host
 */
export function codeSettings(env: NodeJS.ProcessEnv): Pick<CreateLocalHostOptions, "codeMaxTier" | "codeLimits"> {
  const tier = intFlag(env.ECP_CODE_MAX_TIER)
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
    ...(tier === 1 || tier === 2 ? { codeMaxTier: tier } : {}),
    ...(Object.keys(limits).length > 0 ? { codeLimits: limits } : {}),
  }
}
