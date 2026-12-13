import { readFileSync } from "node:fs"
import { Command, Flags } from "@oclif/core"
import type { CodeInput } from "@executioncontrolprotocol/code-sandbox"
import { discoverOps } from "../../lib/host-discovery.js"
import { hostUnavailableEnvelope, isHostUnavailableError } from "../../lib/host-unavailable.js"
import { parseJsonFlag, readStdin, resolvePath } from "../../lib/input.js"
import { finishOperation, writeEnvelope } from "../../lib/output.js"

/**
 * `ecp code`
 * @category CLI
 */
export default class Code extends Command {
  static override description =
    "Run a JavaScript function body in the code-mode sandbox over retrieve results; prints only the returned value."

  static override examples = [
    {
      description: "Counts failed steps of a run without printing the run.",
      command:
        "<%= config.bin %> code --reads '[{\"type\":\"run\",\"id\":\"<runId>\",\"include\":[\"steps\"]}]' --script 'return reads[0].data.item.steps.filter((s) => !s.ok).length'",
    },
    {
      description: "Reads the script from a file and lets it call ecp.retrieve itself.",
      command: "<%= config.bin %> code --file summarise.js --json",
    },
  ]

  static override flags = {
    script: Flags.string({ description: "Script source (a function body that ends with `return <value>`)." }),
    file: Flags.string({ description: "Read the script from this file; use - for stdin." }),
    reads: Flags.string({
      description: "JSON array of retrieve inputs resolved before the script starts (raw JSON, @file, or - for stdin).",
    }),
    tier: Flags.integer({
      description: "0 retrieve only (default), 1 adds commit of executions, 2 adds execute of stored executions. Needs a host ceiling and a person's approval.",
      options: ["0", "1", "2"],
      default: 0,
    }),
    approval: Flags.string({ description: "Approval id from an earlier refused call that a person has approved." }),
    out: Flags.string({ description: "Write the full JSON result to this file and print a one-line summary." }),
    json: Flags.boolean({
      description: "Print one JSON object on stdout: { ok: true, data } on success, { ok: false, error } on failure.",
      default: false,
    }),
    "no-start-host": Flags.boolean({
      description: "Do not start a background host when one is not already running.",
      default: false,
    }),
  }

  override async run(): Promise<void> {
    const { flags } = await this.parse(Code)
    if ((flags.script === undefined) === (flags.file === undefined)) {
      this.error("Pass exactly one of --script or --file.", { exit: 2 })
    }
    const script =
      flags.script ?? (flags.file === "-" ? await readStdin() : readFileSync(resolvePath(flags.file as string), "utf8"))
    const reads = (await parseJsonFlag(flags.reads)) as CodeInput["reads"]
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
      const envelope = await ops.code({ script, reads, tier: flags.tier as 0 | 1 | 2, ...(flags.approval ? { approval: flags.approval } : {}) })
      finishOperation(envelope, {
        json: flags.json,
        out: flags.out,
        human: (data) => {
          const { value, hostCalls, durationMs } = data as { value: unknown; hostCalls: unknown[]; durationMs: number }
          process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
          process.stderr.write(`${hostCalls.length} host call(s), ${durationMs} ms\n`)
        },
      })
    } finally {
      await ops.close()
    }
  }
}
