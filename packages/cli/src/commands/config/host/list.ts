import path from "node:path"
import { Command, Flags } from "@oclif/core"
import { HOST_CONFIG_FILE, HOST_SETTINGS, readHostConfig } from "@executioncontrolprotocol/host/client"
import { ecpHome } from "../../../lib/home.js"
import { writeEnvelope } from "../../../lib/output.js"

/**
 * `ecp config host list`
 * @category CLI
 */
export default class ConfigHostList extends Command {
  static override description = "List every host setting with its stored value, or default when unset."

  static override examples = [
    {
      description: "Shows what code mode may do on this host and the budgets in force after the next restart.",
      command: "<%= config.bin %> config host list",
    },
  ]

  static override flags = {
    json: Flags.boolean({
      description:
        "Print one JSON object on stdout: { ok: true, data } on success, { ok: false, error } on failure (exit code non-zero).",
      default: false,
    }),
  }

  override async run(): Promise<void> {
    const { flags } = await this.parse(ConfigHostList)
    const home = ecpHome()
    let config
    try {
      config = readHostConfig(home)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return writeEnvelope(
        { ok: false, error: { code: "ECP_REQUEST_INVALID", message } },
        { json: flags.json, human: () => this.error(message, { exit: 2 }), exitCode: 2 },
      )
    }
    const settings = Object.entries(HOST_SETTINGS).map(([key, setting]) => ({
      key,
      ...(key in config.settings ? { value: config.settings[key] } : {}),
      description: setting.description,
    }))
    writeEnvelope(
      { ok: true, data: { file: path.join(home, HOST_CONFIG_FILE), settings } },
      {
        json: flags.json,
        human: () => {
          for (const row of settings) {
            this.log(`${row.key} = ${"value" in row ? JSON.stringify(row.value) : "default"}  (${row.description})`)
          }
        },
        exitCode: 0,
      },
    )
  }
}
