import { Args, Command, Flags } from "@oclif/core"
import { checkHostSetting, HOST_SETTINGS, readHostConfig, writeHostConfig } from "@executioncontrolprotocol/host/client"
import { ecpHome } from "../../../lib/home.js"
import { writeEnvelope } from "../../../lib/output.js"

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * `ecp config host set`
 * @category CLI
 */
export default class ConfigHostSet extends Command {
  static override description =
    "Set a host setting in $ECP_HOME/host.config.json, as a value or as an environment variable read when the host starts."

  static override args = {
    key: Args.string({ required: true, description: "Setting name, for example code.access. See ecp config host list." }),
    value: Args.string({ description: "Value to store. Omit when using --env." }),
  }

  static override examples = [
    {
      description: "Lets code mode scripts commit and run stored executions on this host.",
      command: "<%= config.bin %> config host set code.access execute",
    },
    {
      description: "Reads the code mode wall-clock cap from the CODE_WALL_MS environment variable when the host starts.",
      command: "<%= config.bin %> config host set code.wallMs --env CODE_WALL_MS",
    },
  ]

  static override flags = {
    env: Flags.string({ description: "Store { \"$env\": NAME }: the host reads this environment variable at start." }),
    json: Flags.boolean({
      description:
        "Print one JSON object on stdout: { ok: true, data } on success, { ok: false, error } on failure (exit code non-zero).",
      default: false,
    }),
  }

  override async run(): Promise<void> {
    const { args, flags } = await this.parse(ConfigHostSet)
    const refuse = (message: string): never =>
      writeEnvelope(
        { ok: false, error: { code: "ECP_REQUEST_INVALID", message } },
        { json: flags.json, human: () => this.error(message, { exit: 2 }), exitCode: 2 },
      )
    if ((args.value === undefined) === (flags.env === undefined)) refuse("Pass exactly one of a value or --env NAME.")
    let stored: string | number | boolean | { $env: string }
    if (flags.env !== undefined) {
      if (!ENV_NAME.test(flags.env)) refuse(`--env must be an environment variable name, not ${flags.env}.`)
      if (!(args.key in HOST_SETTINGS)) refuse(`Unknown host setting ${args.key}. Known: ${Object.keys(HOST_SETTINGS).join(", ")}.`)
      stored = { $env: flags.env }
    } else {
      const checked = checkHostSetting(args.key, args.value as string)
      if (!checked.ok) return refuse(checked.message)
      stored = checked.value
    }
    const home = ecpHome()
    let config
    try {
      config = readHostConfig(home)
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error))
    }
    config.settings[args.key] = stored
    writeHostConfig(home, config)
    writeEnvelope(
      { ok: true, data: { key: args.key, value: stored, restartRequired: true } },
      {
        json: flags.json,
        human: () => this.log(`set ${args.key} = ${JSON.stringify(stored)}. Apply with: ecp host restart`),
        exitCode: 0,
      },
    )
  }
}
