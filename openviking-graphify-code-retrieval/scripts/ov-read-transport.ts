// Optional HTTP fast path for the exact read-only CLI shapes emitted by ov.ts.
// No response cache, writes, hidden retry, config migration or new dependency.
type JsonObject = Record<string, any>
type ReadRequest = { method: "GET" | "POST"; endpoint: string; query?: Record<string, string>; body?: JsonObject }

export function mapReadCommand(command: string[]): ReadRequest | undefined {
  const [operation, argument] = command
  if (command.at(-2) !== "-o" || command.at(-1) !== "json") return undefined
  if (operation === "status" && command.length === 3) {
    return { method: "GET", endpoint: "/api/v1/observer/system" }
  }
  if (["stat", "read"].includes(operation) && command.length === 4 && argument?.startsWith("viking://")) {
    return { method: "GET", endpoint: operation === "stat" ? "/api/v1/fs/stat" : "/api/v1/content/read",
      query: operation === "read" ? { uri: argument, offset: "0", limit: "-1" } : { uri: argument } }
  }
  const validLimit = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
  if (operation === "grep" && command.length === 8 && !argument.startsWith("-")
    && command[2] === "-u" && command[3].startsWith("viking://") && command[4] === "-n" && validLimit(command[5])) {
    return { method: "POST", endpoint: "/api/v1/search/grep",
      body: { uri: command[3], pattern: argument, case_insensitive: false, node_limit: Number(command[5]) } }
  }
  if (operation === "ls" && command.length === 4 && argument?.startsWith("viking://")) {
    return { method: "GET", endpoint: "/api/v1/fs/ls", query: { uri: argument, node_limit: "256" } }
  }
  const fileLevel = command.length === 12 && command[8] === "--level" && command[9] === "2"
  if (operation === "find" && (command.length === 10 || fileLevel) && !argument.startsWith("-")
    && command[2] === "--context-type" && command[3] === "resource"
    && command[4] === "-u" && command[5].startsWith("viking://") && command[6] === "-n" && validLimit(command[7])) {
    return { method: "POST", endpoint: "/api/v1/search/find",
      body: { query: argument, context_type: ["resource"], target_uri: command[5], limit: Number(command[7]),
        ...(fileLevel ? { level: [2] } : {}) } }
  }
  // In particular: task operations, writes/imports and any unknown
  // flags remain with the CLI until their semantics have been verified.
  return undefined
}

const supportedConfigKeys = new Set([
  "url", "api_key", "root_api_key", "account", "user", "actor_peer_id", "timeout",
  "output", "echo_command", "show_progress", "verbose", "profile", "upload", "plugin",
  "extra_headers", "extra_header", "gateway_token", "auth_mode",
])
function connectionConfig(value: unknown): { base: string; headers: Headers; timeoutMs: number } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const config = value as JsonObject
  if (Object.keys(config).some((key) => !supportedConfigKeys.has(key))) return undefined
  // The CLI owns alternate authentication, gateways and profiled requests.
  if (config.gateway_token || (config.auth_mode && config.auth_mode !== "api_key") || config.profile) return undefined
  if (typeof config.url !== "string" || !config.url.trim()) return undefined
  const url = new URL(config.url)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined
  const timeout = config.timeout ?? 60
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0) return undefined
  const headers = new Headers({ Accept: "application/json" })
  for (const [field, header] of [
    ["api_key", "X-API-Key"], ["account", "X-OpenViking-Account"],
    ["user", "X-OpenViking-User"], ["actor_peer_id", "X-OpenViking-Actor-Peer"],
  ]) {
    if (config[field] != null && typeof config[field] !== "string") return undefined
    if (config[field]) headers.set(header, config[field])
  }
  const extra = config.extra_headers ?? config.extra_header ?? {}
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return undefined
  for (const [header, text] of Object.entries(extra)) {
    if (typeof text !== "string") return undefined
    headers.set(header, text)
  }
  return { base: url.href.replace(/\/+$/, ""), headers, timeoutMs: timeout * 1000 }
}

export function createOpenVikingReadTransport(
  readConfig: () => Promise<unknown>,
  fetchImpl: typeof fetch = globalThis.fetch,
) {
  return async (command: string[], timeoutMs: number): Promise<JsonObject | undefined> => {
    const request = mapReadCommand(command)
    if (!request) return undefined
    let config: ReturnType<typeof connectionConfig>
    try {
      // Reread the CLI config on every call, including credential/server changes.
      // An unsupported/malformed config falls back BEFORE any HTTP request.
      config = connectionConfig(await readConfig())
    } catch { return undefined }
    if (!config) return undefined
    const url = new URL(`${config.base}${request.endpoint}`)
    for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value)
    const headers = new Headers(config.headers)
    if (request.body) headers.set("Content-Type", "application/json")
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, config.timeoutMs))
    try {
      const response = await fetchImpl(url, {
        method: request.method, headers, redirect: "error", signal: controller.signal,
        ...(request.body ? { body: JSON.stringify(request.body) } : {}),
      })
      // Do not echo remote error bodies, credentials or endpoint configuration.
      if (!response.ok) throw new Error(`OpenViking HTTP ${command[0]} failed (${response.status})`)
      const data = await response.json() as JsonObject
      if (!data || typeof data !== "object" || Array.isArray(data) || data.status !== "ok"
        || data.error != null || !Object.hasOwn(data, "result")) {
        throw new Error(`OpenViking HTTP ${command[0]} returned an invalid success envelope`)
      }
      return { ok: true, result: data.result }
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`OpenViking HTTP ${command[0]} timed out`)
      if (error instanceof Error && /^OpenViking HTTP /.test(error.message)) throw error
      throw new Error(`OpenViking HTTP ${command[0]} request failed`)
    } finally { clearTimeout(timer) }
  }
}
