import { Args, Command, Flags } from "@oclif/core"
import { readHostConfig, writeHostConfig } from "@executioncontrolprotocol/host/client"
import { ecpHome } from "../../../lib/home.js"
import { writeEnvelope } from "../../../lib/output.js"

/**
 * `ecp config host unset`
 * @category CLI
 */
export default class ConfigHostUnset extends Command {
  static override description = "Remove a host setting so the default applies; exit 2 when it is not set."

  static override args = {
    key: Args.string({ required: true, description: "Setting name, for example code.access." }),
  }

  static override examples = [
    {
      description: "Returns code mode to read-only access after the next host restart.",
      command: "<%= config.bin %> config host unset code.access",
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
    const { args, flags } = await this.parse(ConfigHostUnset)
    const fail = (code: string, message: string): never =>
      writeEnvelope(
        { ok: false, error: { code, message } },
        { json: flags.json, human: () => this.error(message, { exit: 2 }), exitCode: 2 },
      )
    const home = ecpHome()
    let config
    try {
      config = readHostConfig(home)
    } catch (error) {
      return fail("ECP_REQUEST_INVALID", error instanceof Error ? error.message : String(error))
    }
    if (!(args.key in config.settings)) return fail("ECP_NOT_FOUND", `Host setting ${args.key} is not set.`)
    delete config.settings[args.key]
    writeHostConfig(home, config)
    writeEnvelope(
      { ok: true, data: { key: args.key, unset: true, restartRequired: true } },
      { json: flags.json, human: () => this.log(`unset ${args.key}. Apply with: ecp host restart`), exitCode: 0 },
    )
  }
}
