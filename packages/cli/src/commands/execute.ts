import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { Args, Command, Flags } from "@oclif/core"
import type { ExecuteExecution, ExecuteInput, RetrieveInput } from "@executioncontrolprotocol/protocol"
import { discoverOps } from "../lib/host-discovery.js"
import { hostUnavailableEnvelope, isHostUnavailableError } from "../lib/host-unavailable.js"
import { writeEnvelope } from "../lib/output.js"
import { parseJsonFlag, positionalPathOrId, readStdin, resolvePath } from "../lib/input.js"
import { finishOperation, printExecuteHuman } from "../lib/output.js"

/**
 * `ecp execute`
 * @category CLI
 */
export default class Execute extends Command {
  static override description =
    "Validate or run an execution file or stored id, or run a code mode script (--script); use retrieve to inspect and commit to save manifests."

  static override args = {
    target: Args.string({ description: "Path to a .ecp.json file or a stored execution id." }),
  }

  static override examples = [
    {
      description: "Validates the manifest without running steps; exit 0 when validation passes.",
      command: "<%= config.bin %> execute ./flow.ecp.json --validate",
    },
    {
      description: "Runs a code mode script over a run's steps and prints only the returned value.",
      command:
        "<%= config.bin %> execute --reads '[{\"type\":\"run\",\"id\":\"<runId>\",\"include\":[\"steps\"]}]' --script 'return reads[0].data.item.steps.filter((s) => s.status === \"failed\").length'",
    },
  ]

  static override flags = {
    input: Flags.string({ description: "Run input as JSON text, @file, or - (stdin)." }),
    validate: Flags.boolean({ description: "Validate only; do not start a run.", default: false }),
    "no-wait": Flags.boolean({
      description: "Start the run and return immediately with runId (default waits for completion).",
      default: false,
    }),
    script: Flags.string({
      description: "Run a code mode script (an async function body ending with return <value>) as a code run.",
      exclusive: ["script-file", "resume", "cancel", "validate", "input"],
    }),
    "script-file": Flags.string({
      description: "Read the code mode script from this file; use - for stdin.",
      exclusive: ["script", "resume", "cancel", "validate", "input"],
    }),
    reads: Flags.string({
      description: "Code mode: JSON array of retrieve inputs resolved before the script starts (raw JSON, @file, or -).",
    }),
    resume: Flags.string({ description: "Resume an interrupted run by run id." }),
    cancel: Flags.string({ description: "Cancel a running run by run id." }),
    out: Flags.string({ description: "Write the full run result JSON to this file." }),
    json: Flags.boolean({
      description:
        "Print one JSON object on stdout: { ok: true, data } on success, { ok: false, error } on failure (exit code non-zero).",
      default: false,
    }),
    "no-start-host": Flags.boolean({
      description: "Do not start a background host when one is not already running.",
      default: false,
    }),
  }

  override async run(): Promise<void> {
    const { args, flags } = await this.parse(Execute)
    let ops
    try {
      ops = await discoverOps({ autoStart: !flags["no-start-host"] })
    } catch (error) {
      if (isHostUnavailableError(error)) {
        writeEnvelope(hostUnavailableEnvelope(error), {
          json: flags.json,
          human: () => this.error(error.message, { exit: 4 }),
          exitCode: 4,
        })
      }
      throw error
    }
    try {
      const input = await buildExecuteInput(args.target, flags)
      const envelope = await ops.execute(input)
      finishOperation(envelope, {
        json: flags.json,
        out: flags.out,
        human: printExecuteHuman,
      })
    } finally {
      await ops.close()
    }
  }
}

async function buildExecuteInput(
  target: string | undefined,
  flags: {
    input?: string
    script?: string
    "script-file"?: string
    reads?: string
    validate: boolean
    "no-wait": boolean
    resume?: string
    cancel?: string
    out?: string
  },
): Promise<ExecuteInput> {
  if (flags.cancel) return { cancel: flags.cancel }
  if (flags.resume) return { resume: flags.resume }
  if (flags.script !== undefined || flags["script-file"] !== undefined) {
    if (target) {
      throw Object.assign(new Error("ECP_REQUEST_INVALID: pass either a path/id or --script, not both."), {
        code: "ECP_REQUEST_INVALID",
      })
    }
    const file = flags["script-file"]
    const script = flags.script ?? (file === "-" ? await readStdin() : readFileSync(resolvePath(file as string), "utf8"))
    const reads = (await parseJsonFlag(flags.reads)) as RetrieveInput[] | undefined
    return {
      code: { script, ...(reads ? { reads } : {}) },
      wait: !flags["no-wait"],
      // Makes a resend after a dropped connection return the same code run instead of running the script twice.
      clientRequestId: randomUUID(),
      output: flags.out ? { path: flags.out } : undefined,
    }
  }
  if (!target) {
    throw Object.assign(new Error("ECP_REQUEST_INVALID: pass a path/id, --script, --resume, or --cancel."), {
      code: "ECP_REQUEST_INVALID",
    })
  }
  const ref = positionalPathOrId(target)
  const parsedInput = await parseJsonFlag(flags.input)
  const execution: ExecuteExecution = "path" in ref ? { path: ref.path } : { id: ref.id }
  return {
    execution,
    input: parsedInput as Record<string, unknown> | undefined,
    mode: flags.validate ? "validate" : "run",
    wait: !flags["no-wait"],
    output: flags.out ? { path: flags.out } : undefined,
  }
}