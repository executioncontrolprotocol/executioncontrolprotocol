import { randomUUID } from "node:crypto"
import type { RetrieveInput } from "@executioncontrolprotocol/protocol"
import type { CodeApprovals, CodeTier } from "./types.js"

/**
 * A pending or decided approval, as shown to the person approving.
 * @category Code mode
 */
export interface CodeApprovalRecord {
  /** Approval id the agent repeats in its next call. */
  id: string
  /** Requested tier. */
  tier: CodeTier
  /** The exact script the person is approving. */
  script: string
  /** The reads that run before the script. */
  reads: RetrieveInput[]
  /** pending until a person decides. */
  status: "pending" | "approved" | "denied"
  /** ISO-8601 creation time. */
  createdAt: string
  /** ISO-8601 expiry. */
  expiresAt: string
}

/**
 * Host-side approval store: a person decides, the agent cannot.
 * @category Code mode
 */
export interface CodeApprovalStore extends CodeApprovals {
  /** Pending and decided records that have not expired or been used. */
  list(): CodeApprovalRecord[]
  /** Approve a pending record. False when unknown, expired or not pending. */
  approve(id: string): boolean
  /** Deny a pending record. False when unknown, expired or not pending. */
  deny(id: string): boolean
}

/**
 * Create an in-memory approval store. Each approval is bound to a digest of the script, reads and tier,
 * works once and expires.
 * @param ttlMs How long a request stays valid. Default 10 minutes.
 * @param now Clock, for tests.
 * @category Code mode
 */
export function createCodeApprovals(ttlMs = 10 * 60 * 1000, now: () => number = Date.now): CodeApprovalStore {
  const entries = new Map<string, CodeApprovalRecord & { digest: string; expires: number }>()
  const sweep = (): void => {
    for (const [id, entry] of entries) if (entry.expires <= now()) entries.delete(id)
  }
  return {
    request({ tier, digest, script, reads }) {
      sweep()
      for (const entry of entries.values()) {
        if (entry.digest === digest && entry.status === "pending") return entry.id
      }
      const id = randomUUID().slice(0, 8)
      const expires = now() + ttlMs
      entries.set(id, {
        id,
        tier,
        script,
        reads,
        status: "pending",
        createdAt: new Date(now()).toISOString(),
        expiresAt: new Date(expires).toISOString(),
        digest,
        expires,
      })
      return id
    },
    check(id, digest) {
      sweep()
      const entry = entries.get(id)
      if (!entry) return "unknown"
      if (entry.digest !== digest) return "mismatch"
      if (entry.status === "approved") {
        entries.delete(id)
        return "approved"
      }
      if (entry.status === "denied") {
        entries.delete(id)
        return "denied"
      }
      return "pending"
    },
    list() {
      sweep()
      return [...entries.values()].map(({ digest: _digest, expires: _expires, ...record }) => record)
    },
    approve(id) {
      sweep()
      const entry = entries.get(id)
      if (!entry || entry.status !== "pending") return false
      entry.status = "approved"
      return true
    },
    deny(id) {
      sweep()
      const entry = entries.get(id)
      if (!entry || entry.status !== "pending") return false
      entry.status = "denied"
      return true
    },
  }
}
