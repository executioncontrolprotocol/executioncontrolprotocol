import { Command, Flags } from "@oclif/core"
import type { CodeApprovalRecord } from "@executioncontrolprotocol/code-sandbox"
import { discoverOps } from "../../lib/host-discovery.js"
import { finishOperation } from "../../lib/output.js"

/**
 * `ecp code approvals`
 * @category CLI
 */
export default class CodeApprovals extends Command {
  static override description =
    "List pending code-mode requests with the exact script, tier and reads a person is asked to approve."

  static override examples = [
    {
      description: "Shows pending scripts to review.",
      command: "<%= config.bin %> code approvals",
    },
  ]

  static override flags = { json: Flags.boolean({ description: "Print the envelope as JSON.", default: false }) }

  override async run(): Promise<void> {
    const { flags } = await this.parse(CodeApprovals)
    const ops = await discoverOps({ autoStart: false })
    try {
      if (!ops.codeApprovals) this.error("Code approvals need a running host (start one with ecp host start).", { exit: 4 })
      const envelope = await ops.codeApprovals()
      finishOperation(envelope, {
        json: flags.json,
        human: (data) => {
          const { approvals } = data as { approvals: CodeApprovalRecord[] }
          if (approvals.length === 0) process.stdout.write("No code-mode requests.\n")
          for (const a of approvals) {
            process.stdout.write(
              `${a.id}  tier ${a.tier}  ${a.status}  expires ${a.expiresAt}\n${a.reads.length} read(s)\n${a.script}\n\n`,
            )
          }
        },
      })
    } finally {
      await ops.close()
    }
  }
}
