import type {
  CodeAccess,
  CodeHostCall,
  CodeRunnerService,
  CodeRunOutcome,
  CodeRunRequest,
  EcpErrorCode,
} from "@executioncontrolprotocol/protocol"
import { createCodeOperation } from "./sandbox.js"
import type { CodeLimits } from "./types.js"

/**
 * Settings for {@link CodeSandboxRunner}, set only by whoever runs the host.
 * @category Code mode
 */
export interface CodeRunnerOptions {
  /** What scripts may do. Default `read`. */
  access?: CodeAccess
  /** Limit overrides. */
  limits?: Partial<CodeLimits>
  /** Scripts allowed to run at once. Default 4: each can hold a 64 MiB sandbox for minutes. */
  maxConcurrent?: number
}

const DEFAULT_MAX_CONCURRENT = 4

/**
 * The host's `CodeRunner` service: runs `execute({ code })` scripts in the QuickJS sandbox.
 * @category Code mode
 */
export class CodeSandboxRunner implements CodeRunnerService {
  /** Implementation id. */
  static readonly id = "@executioncontrolprotocol/code-sandbox"

  private running = 0
  private readonly options: CodeRunnerOptions

  /**
   * @param ctx Service context; `options` holds {@link CodeRunnerOptions}.
   */
  constructor(ctx: { options: unknown }) {
    this.options = (ctx.options ?? {}) as CodeRunnerOptions
  }

  /** Whether another script may start now. */
  available(): boolean {
    return this.running < (this.options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)
  }

  /** Run one script to the end. */
  async run(request: CodeRunRequest): Promise<CodeRunOutcome> {
    this.running += 1
    try {
      const operation = createCodeOperation(
        { ...request.operations, access: this.options.access ?? "read" },
        this.options.limits ?? {},
      )
      const out = await operation(request.code, { runId: request.runId, signal: request.signal })
      if (out.ok) {
        return {
          status: "completed",
          value: out.data.value,
          code: {
            access: out.data.access,
            hostCalls: out.data.hostCalls,
            ...(out.data.warnings ? { warnings: out.data.warnings } : {}),
          },
        }
      }
      const { code, message, suggestions, access, hostCalls } = out.error as typeof out.error & {
        access?: CodeAccess
        hostCalls?: CodeHostCall[]
      }
      return {
        status: code === "ECP_RUN_CANCELLED" ? "cancelled" : "failed",
        error: {
          code: code as EcpErrorCode,
          severity: "error",
          message,
          path: "/code/script",
          ...(suggestions ? { suggestions } : {}),
        },
        code: { access: access ?? "read", hostCalls: hostCalls ?? [] },
      }
    } finally {
      this.running -= 1
    }
  }
}
