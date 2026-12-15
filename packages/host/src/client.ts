/**
 * Lightweight host client surface for warm HTTP paths (no engine / QuickJS).
 * @category Host
 */
export { readHostJson } from "./client/read-host-json.js"
export { checkHealth, hostHeaderFor } from "./client/check-health.js"
export type { HostHealth } from "./client/check-health.js"
export { HostClient } from "./client/host-client.js"
export {
  checkHostConfigValue,
  checkHostSetting,
  HOST_CONFIG_FILE,
  HOST_SETTINGS,
  readHostConfig,
  resolveHostConfig,
  writeHostConfig,
} from "./host-config.js"
export type { HostConfigFile, HostConfigValue, HostSettingValue } from "./host-config.js"
