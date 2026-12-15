import { readHostConfig, resolveHostConfig, type HostSettingValue } from "@executioncontrolprotocol/host/client"

/**
 * Host settings from `$ECP_HOME/host.config.json` with `$env` references read from this process. Throws when
 * the file or a value is invalid.
 * @category CLI
 */
export function hostSettings(home: string, env: NodeJS.ProcessEnv = process.env): Record<string, HostSettingValue> {
  return resolveHostConfig(readHostConfig(home), env)
}
