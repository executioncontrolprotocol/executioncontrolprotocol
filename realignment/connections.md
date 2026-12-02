# Connections: connectors, OAuth and an encrypted store

**Status:** design agreed 2026-12-01; implementation plan next. **Origin:** the step from ECP 1.0 towards a hosted
runtime. Plugins need accounts that log in through a browser (OAuth), not just API keys, and the host needs somewhere
safe to keep tokens that it refreshes on its own. This is built for the local host first; the hosted runtime swaps
services, not semantics.

## Principles

1. **Plugins say how they authenticate; the host does the authenticating.** A plugin declares connectors (auth
   modes, endpoints, parameters, scopes). It never runs an OAuth flow, stores a token or refreshes one.
2. **Manifests never hold credentials or name accounts.** Config objects reference a connection with
   `{ "$connection": "google/work" }`, the way they reference secrets with `$secret`. Executions stay portable.
3. **A plugin receives only an access token.** It doesn't see refresh tokens, client secrets or the store.
4. **Custody is a binding.** Where tokens live (local encrypted store, later a hosted vault) is decided by the host's
   services, never by a manifest or a plugin.
5. **Same semantics local and hosted.** Everything here runs on one machine with the host on localhost. A hosted
   deployment replaces the storage and key services and the callback address; nothing in plugins or manifests changes.

## Vocabulary

| Word | Meaning |
| --- | --- |
| **Connector** | A plugin's declaration of how to reach an external account: an auth **mode**, its endpoints, the parameters a user supplies, and the scopes each capability needs. Data, shipped in the plugin manifest. |
| **Mode** | The auth mechanism. `oauth2` (authorization code + PKCE) is the first. Later: `oauth2-client-credentials`, `basic`, `api-key`. |
| **Connection** | One authorized account for a connector, e.g. `google/work`. Owned by the host: parameters, granted scopes, account identity, encrypted tokens and expiry, status. |
| **Default connection** | `<connector>/default`. Used when a config doesn't name a `$connection`. |

## Decisions (2026-12-01)

1. **Connectors are declared by plugins** per auth mode, with a zod schema for the parameters the user supplies.
   Parameters may use `$secret` (e.g. a client secret), resolved only when the host talks to the token endpoint.
2. **`oauth2` (authorization code + PKCE) is the first mode.** The OAuth client ID is a **required connection
   parameter** for now (bring your own client); a plugin may ship a default client later where the provider allows.
3. **Configs reference connections with `$connection`.** If a capability needs a connector and its config names none,
   the host uses `<connector>/default`.
4. **Scopes:** the plugin declares the scopes each capability needs. A connection grants a chosen set (default: all
   declared). Capabilities whose scopes a connection lacks are unavailable on it; validation says so before a run.
   The host records the scopes the provider actually granted, which can be fewer than requested.
5. **The plugin gets only the access token.** The host refreshes an expired access token before handing it over.
   When a provider rejects a token anyway (revoked, replaced), the plugin fails with `ECP_CONNECTION_UNAUTHORIZED`
   and the agent refreshes or re-authorizes the connection and retries the run.
6. **Redirect to the host itself.** The OAuth callback is the host's own HTTP server: locally
   `http://127.0.0.1:<port>/v1/oauth/callback`; hosted, its public address.
7. **No always-on requirement.** Tokens are refreshed on use (and checked on host start). The host can shut down
   between runs; an expired refresh token makes the connection `needs-reauth` and the next use says how to fix it.
8. **One encrypted SQLite database for every serializable object** the host stores: saved executions, config objects,
   connections, and run data (run records, step records, events, state, loop partials, the manifest that ran). Run
   **artifacts stay on disk** behind `ArtifactStore`; `*.ecp.json` files the user edits stay files.
9. **Whole-file encryption** (SQLCipher) with a random 256-bit key, generated on first start and stored as the secret
   `ecp/database-key` (OS keychain, falling back to `ECP_SECRET_ECP_DATABASE_KEY`). The key is never read from the
   database itself.
10. **Secrets stay in the OS keychain by default.** A new host settings file can switch the secrets store to the
    database. The database key always stays in the keychain or the environment, whatever that setting says.
11. **No migration.** The database starts empty. Existing file-based configs are re-created with the CLI; old runs
    stay on disk but aren't listed.
12. **CLI under `ecp config`:** `ecp config connections add | list | show | test | refresh | reauth | remove`, beside
    `ecp config secrets`. Host API and MCP expose the same through `retrieve` / `commit` with `type: "connection"`.

## Plugin declaration

```ts
definePlugin({
  id: "@executioncontrolprotocol/google-drive",
  connectors: {
    google: oauth2({
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      pkce: true,
      // What the user supplies; values may be $secret references.
      params: z.object({ clientId: z.string(), clientSecret: z.string().optional() }),
      // Named scope groups; capabilities ask for groups, connections grant groups.
      scopes: {
        read: ["https://www.googleapis.com/auth/drive.readonly"],
        write: ["https://www.googleapis.com/auth/drive.file"],
      },
      // Optional: how to name the account after consent (e.g. an email from a userinfo endpoint).
      identity: { url: "https://openidconnect.googleapis.com/v1/userinfo", field: "email" },
    }),
  },
  capabilities: {
    list: capability({ connector: "google", scopes: ["read"], /* accepts, returns, handler */ }),
    upload: capability({ connector: "google", scopes: ["write"], /* … */ }),
  },
})
```

- The plugin manifest (`ecp.manifest.json` / `ecp.schema.json`) carries the connector: mode, endpoints, parameter
  schema, scope groups, and each capability's `connector` + `scopes`.
- A handler reads its token from its resolved config like any other value (`config.auth` is the access token string)
  or through a small SDK helper; it never handles refresh.

## Connection object

Stored in the database (one row per connection):

| Field | Notes |
| --- | --- |
| `id` | `<connector>/<name>`, e.g. `google/work`, `google/default` |
| `plugin`, `connector`, `mode` | From the plugin manifest |
| `params` | Validated against the connector's parameter schema; may contain `$secret` references |
| `scopes` | Scope groups granted (requested set) and the provider scopes actually granted |
| `account` | Identity after consent (e.g. email), for display |
| `status` | `pending` · `ok` · `needs-reauth` · `error` |
| `token` | Encrypted with the database: access token, refresh token, token type, `expiresAt`, `obtainedAt` |
| `version`, timestamps | Same optimistic-version rules as configs |

`retrieve { type: "connection" }` returns everything except `token`, plus which capabilities each connection can use.

## Resolution at run time

1. A step's config contains `{ "$connection": "google/work" }` (or nothing, and the capability needs connector
   `google`: the host uses `google/default`).
2. Validation (L3) checks the connection exists, belongs to the capability's connector and grants the capability's
   scopes: `ECP_CONNECTION_MISSING`, `ECP_CONNECTION_SCOPE`.
3. Just before the call, the host loads the connection. If `expiresAt` is within 60 s (or past), it refreshes:
   one in-flight refresh per connection (a lock in the host, plus a database transaction so a one-off CLI process
   can't refresh at the same time); the new access token, and a rotated refresh token if the provider sends one, are
   saved atomically.
4. The plugin receives the access token. Run records and logs redact it like any secret.
5. If refresh fails with `invalid_grant` (revoked or expired refresh token), the connection becomes `needs-reauth`
   and the step fails with `ECP_CONNECTION_REAUTH`, whose suggestion is `ecp config connections reauth google/work`.
6. If the provider rejects the token during the call, the plugin fails with `ECP_CONNECTION_UNAUTHORIZED`. The agent
   calls `commit { type: "connection", id, action: "refresh" }`; if that fails, it gets a consent URL to hand to the
   person (`action: "reauth"`), then retries the run.

## OAuth flow (oauth2 mode)

1. `ecp config connections add google --name work --param clientId=… [--param clientSecret='{"$secret":"…"}']
   [--scopes read]` (or `commit { type: "connection", … }` over the API / MCP) creates the connection as `pending`.
2. The host creates a PKCE verifier and a single-use `state` (10-minute expiry) and builds the authorization URL with
   `redirect_uri = http://127.0.0.1:<host port>/v1/oauth/callback` and the requested scopes.
3. The CLI opens the browser (or prints the URL with `--no-browser`); over MCP the agent receives the URL to give the
   person. The agent never sees credentials.
4. The provider redirects to the host's callback. That route needs no host token (the browser doesn't have it); it is
   protected by the `state` match, PKCE and the expiry, and accepts each `state` once.
5. The host exchanges the code, resolves `$secret` parameters at that moment, stores the tokens, the granted scopes
   and the account identity, sets `ok`, and shows a "you can close this tab" page. `add` returns when the connection
   leaves `pending` (or times out).

Provider notes to verify against current documentation before the first plugin ships: Google "Desktop app" clients
accept loopback redirects on any port; apps left in **Testing** get refresh tokens that expire after 7 days (switch to
**In production**); unverified apps show a warning and have a user cap; broad Drive scopes need verification
(`drive.file` is the light option). A hosted deployment will want a separate "Web application" client with fixed
`https` redirects.

## Refresh without an always-on host

- **On use** (step 3 above) is the only required refresh. Access tokens last about an hour; refresh tokens last far
  longer (Google: until revoked or about six months unused; Microsoft: sliding with use).
- **On host start**, a cheap sweep marks connections whose tokens are known to be dead (`needs-reauth`), without
  calling providers unless needed.
- **Optional, later:** a keep-alive refresh for providers whose refresh tokens expire after inactivity, run only while
  the host is up.

## Storage: one encrypted database

- **What moves in:** saved executions, config objects, connections, run records, step records, events, state, loop
  partials and the copy of the manifest a run used. One `StorageProvider` / `RunStore` implementation on SQLite;
  writes that belong together (a step record and the state after it) commit in one transaction.
- **What stays on disk:** run artifacts (`ArtifactStore`), `*.ecp.json` execution files and their scripts, plugins,
  logs, generated editor schema files, `host.json`.
- **Change notifications** (`StorageProvider.watch`) come from the writer, not `fs.watch`: the host is the single
  writer; one-off CLI commands that run in-process notify through the host when one is running.
- **Size:** state and step outputs keep the existing caps; large values already go to artifacts or `output.path`.
- **Library:** a SQLite build with SQLCipher support (e.g. `better-sqlite3-multiple-ciphers`), WAL mode. Node's
  built-in `node:sqlite` can't encrypt a whole file.
- **Hosted later:** a Postgres implementation of the same services, with the key from a cloud key service.

## Encryption and the database key

- **Key:** 256 random bits, created on first start, saved as secret `ecp/database-key` through the secrets service
  (OS keychain; fallback env `ECP_SECRET_ECP_DATABASE_KEY`). No human password.
- **No keychain and no env:** the host refuses to create the database and names the variable to set.
- **Threat model, stated plainly:** encryption at rest protects against the file being copied off the machine, backups
  and sync folders, other OS users and casual browsing of `$ECP_HOME`. It cannot hide the data from the same OS user
  on the same machine, because the ECP process running as that user must read the key.
- **Losing the key** makes tokens and run history unreadable. Connections can be re-authorized; document it, and offer
  `ecp host key export` for backups.

## Host settings file

`$ECP_HOME/settings.json`, non-secret, validated against a schema, read at host start (`ecp host reload` applies
changes). First setting:

```json
{ "secrets": { "store": "keychain" } }
```

`store` is `keychain` (default) or `database`. Edited with `ecp config settings get | set`. Later settings: the storage
backend for hosted mode, a fixed OAuth callback port for providers that require an exact redirect URI.

## Surfaces

| Surface | What it does |
| --- | --- |
| CLI | `ecp config connections add <connector> [--name] [--param k=v] [--scopes] [--no-browser]`, `list`, `show <id>`, `test <id>` (refresh if needed, then a cheap identity call), `refresh <id>`, `reauth <id>`, `remove <id>`; `ecp config settings get / set` |
| Host API / MCP | `retrieve { type: "connection" }` (no tokens; usable capabilities); `commit { type: "connection", … }` with `action`: `create` (returns the consent URL), `refresh`, `reauth`, `delete` |
| App | Not in the first PRs; later a Connections panel reading the same API |

## Error codes (new)

| Code | When |
| --- | --- |
| `ECP_CONNECTION_MISSING` | A capability needs a connector and no named or default connection exists |
| `ECP_CONNECTION_SCOPE` | The connection doesn't grant the capability's scopes |
| `ECP_CONNECTION_REAUTH` | Refresh failed (`invalid_grant`); the person must consent again |
| `ECP_CONNECTION_UNAUTHORIZED` | The provider rejected the token during a call (plugin-raised) |
| `ECP_CONNECTION_PENDING` | The connection hasn't finished its first consent |
| `ECP_STORE_LOCKED` | The database key is missing or wrong |

## PR breakdown

1. **Encrypted SQLite storage.** Database key via the secrets service; executions, configs and runs in the database;
   artifacts unchanged; `settings.json` with `secrets.store`; no migration.
2. **Connectors in the protocol and plugin SDK.** Connector declarations, `oauth2` mode, parameter schemas, scope
   groups, capability `connector` / `scopes`, the `$connection` marker and its validation, manifest generation.
3. **Connections and the OAuth flow.** Connection store, callback route, PKCE and `state`, refresh with locking, the
   new error codes, `ecp config connections`, `retrieve` / `commit` `type: "connection"`.
4. **First OAuth plugin: Google Drive** (list, download, upload) and an example that uses it.
5. **Later:** Postgres storage and a cloud key service for hosted; an App Connections panel; more modes.

## Open questions for the implementation plan

- Exact database schema (tables per object type vs one documents table with JSON columns) and how run queries map
  onto it.
- How a one-off CLI command without a running host shares the database safely (WAL plus `BEGIN IMMEDIATE`, or always
  go through an auto-started host).
- Whether `ecp config connections add` waits for the browser with a timeout or returns immediately and lets
  `show` poll.
