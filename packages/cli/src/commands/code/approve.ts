import { Args, Command, Flags } from "@oclif/core"
import { discoverOps } from "../../lib/host-discovery.js"
import { finishOperation } from "../../lib/output.js"

/**
 * `ecp code approve`
 * @category CLI
 */
export default class CodeApprove extends Command {
  static override description = "Approve a pending code-mode request. Review the script first with ecp code approvals."

  static override examples = [
    {
      description: "Approves the request the agent was refused with.",
      command: "<%= config.bin %> code approve 5b1c0a",
    },
  ]

  static override args = { id: Args.string({ description: "Approval id from the refused code call.", required: true }) }

  static override flags = { json: Flags.boolean({ description: "Print the envelope as JSON.", default: false }) }

  override async run(): Promise<void> {
    const { args, flags } = await this.parse(CodeApprove)
    const ops = await discoverOps({ autoStart: false })
    try {
      if (!ops.decideCodeApproval) this.error("Code approvals need a running host (start one with ecp host start).", { exit: 4 })
      const envelope = await ops.decideCodeApproval(args.id, "approve")
      finishOperation(envelope, {
        json: flags.json,
        human: (data) => process.stdout.write(`Code request ${(data as { id: string }).id} ${(data as { status: string }).status}.\n`),
      })
    } finally {
      await ops.close()
    }
  }
}
