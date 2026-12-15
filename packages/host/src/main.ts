#!/usr/bin/env node
import os from "node:os"
import path from "node:path"
import { setInterval as setIntervalNode, clearInterval as clearIntervalNode } from "node:timers"
import { pathToFileURL } from "node:url"
import { Endpoint } from "@executioncontrolprotocol/protocol"
import { createLocalHost } from "./create-local-host.js"
import { codeSettings, readHostConfig, resolveHostConfig } from "./host-config.js"
import { HttpApiEndpoint } from "./http/http-api-endpoint.js"

const EXIT_CLEAN = 0
const EXIT_CRASH = 1
const EXIT_ADDRINUSE = 70
const SUPERVISOR_POLL_MS = 2_000

/**
 * Host process entry: parse env, start server mode, handle signals.
 * @category Host
 */
export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const home = path.resolve(env.ECP_HOME ?? path.join(os.homedir(), ".ecp"))
  const port = Number(env.ECP_HOST_PORT ?? "0")
  const token = env.ECP_HOST_TOKEN
  if (!token) {
    console.error("ECP_HOST_TOKEN is required.")
    process.exit(EXIT_CRASH)
  }
  try {
    const settings = resolveHostConfig(readHostConfig(home), env)
    const host = await createLocalHost({
      home,
      mode: "server",
      port: Number.isFinite(port) ? port : 0,
      token,
      exitOnShutdown: true,
      ...codeSettings(settings),
      logLevel: (settings["host.logLevel"] as "debug" | "info" | "warn" | "error" | undefined) ?? "info",
    })
    if (settings["host.timing"] === true) {
      console.error(
        JSON.stringify({
          timing: host.timing,
          url: host.url,
          schemaHash: host.schemaHash,
        }),
      )
    }
    let stopping = false
    const shutdown = async (): Promise<void> => {
      if (stopping) return
      stopping = true
      try {
        const endpoint = host.services.get(Endpoint, HttpApiEndpoint.id) as HttpApiEndpoint
        await endpoint.drain(30_000)
        await host.stop()
      } catch {
        // best effort
      }
      process.exit(EXIT_CLEAN)
    }
    process.on("SIGINT", () => {
      void shutdown()
    })
    process.on("SIGTERM", () => {
      void shutdown()
    })

    const supervisorPidRaw = env.ECP_SUPERVISOR_PID
    const supervisorPid =
      supervisorPidRaw !== undefined && supervisorPidRaw !== ""
        ? Number(supervisorPidRaw)
        : Number.NaN
    let supervisorPoll: ReturnType<typeof setIntervalNode> | undefined
    if (Number.isFinite(supervisorPid) && supervisorPid > 0) {
      supervisorPoll = setIntervalNode(() => {
        if (stopping) return
        let alive = false
        try {
          process.kill(supervisorPid, 0)
          alive = true
        } catch {
          alive = false
        }
        if (!alive) {
          void shutdown()
        }
      }, SUPERVISOR_POLL_MS)
    }

    await host.whenShutdown()
    if (supervisorPoll) clearIntervalNode(supervisorPoll)
    process.exit(EXIT_CLEAN)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "EADDRINUSE") process.exit(EXIT_ADDRINUSE)
    console.error(error instanceof Error ? error.message : error)
    process.exit(EXIT_CRASH)
  }
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(path.resolve(entry)).href) {
  void main()
}
