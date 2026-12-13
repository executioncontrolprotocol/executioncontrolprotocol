/**
 * Code mode: a tool-layer sandbox for agent-written JavaScript. Executions never import this package.
 * @category Code mode
 */
export { createCodeOperation, DEFAULT_CODE_LIMITS } from "./sandbox.js"
export { createCodeApprovals } from "./approvals.js"
export type { CodeApprovalRecord, CodeApprovalStore } from "./approvals.js"
export type {
  CodeApprovals,
  CodeData,
  CodeHost,
  CodeHostCall,
  CodeInput,
  CodeLimits,
  CodeOperation,
  CodeTier,
  CommitFn,
  ExecuteFn,
  RetrieveFn,
} from "./types.js"
