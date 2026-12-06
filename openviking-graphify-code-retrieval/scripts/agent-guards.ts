import type { Plugin } from "@opencode-ai/plugin"
import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import {
  explorationGuardTransition,
  conceptCalleeRecoveryReadHints,
  isFilesystemDiscoveryCommand,
  normalizeRecoveryCallTarget,
  repairInvalidRegexPattern,
  shouldActivateExploration,
  splitSourceLines,
  mergeObservedSourceRanges,
  packetObservedSourceRanges,
  type ObservedSourceRange,
} from "./query-shape.ts"

const activeSessions = new Set<string>()
const artifactSessions = new Set<string>()
const relationshipCalls = new Map<string, number>()
type BaselineRecoveryState = { scope: string[]; nativeCalls: number; nativeCallTarget: number }
const baselineRecoverySessions = new Map<string, BaselineRecoveryState>()
const terminalSessions = new Set<string>()
type VerifiedRange = { repositoryPath: string; start: number; end: number }
const terminalVerifiedRanges = new Map<string, VerifiedRange[]>()
// Separate ledger for reporting; read guards use the same actual source rows.
const observedSourceRanges = new Map<string, ObservedSourceRange[]>()
const recoveryReadPaths = new Map<string, Set<string>>()
const terminalRecoveryReadHints = new Map<string, ReturnType<typeof conceptCalleeRecoveryReadHints>>()
const finalizedSessions = new Set<string>()
const validatedDrafts = new Map<string, { draft: string; sha256: string; commitToken: string }>()
const pendingDrafts = new Map<string, string>()
const completedToolCalls = new Set<string>()

function callKey(input: any): string {
  return `${String(input?.sessionID ?? "")}:${String(input?.callID ?? "current")}`
}

function completedCallKey(input: any): string | undefined {
  const sessionID = String(input?.sessionID ?? "")
  const callID = String(input?.callID ?? "")
  return sessionID && callID ? `${sessionID}:${callID}` : undefined
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

function applyCitationPathRewrites(value: string, rewrites: any): string {
  let draft = value
  if (!Array.isArray(rewrites)) return draft
  for (const rewrite of rewrites) {
    const from = String(rewrite?.from ?? "")
    const to = String(rewrite?.to ?? "")
    if (!from || !to || from.startsWith("/") || to.startsWith("/") || from.includes("..") || to.includes("..")) continue
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    draft = draft.replace(
      new RegExp(`(^|[\\s\\x60\\[(])${escaped}(?=[:#\\s\\x60\\])},.;]|$)`, "gim"),
      (_match, prefix: string) => `${prefix}${to}`,
    )
  }
  return draft
}

function applyEvidenceIdRewrites(value: string, rewrites: any): string {
  let draft = value
  if (!Array.isArray(rewrites)) return draft
  for (const rewrite of rewrites) {
    const from = String(rewrite?.from ?? "")
    const to = String(rewrite?.to ?? "")
    if (!/^\[E\d+\]$/i.test(from) || !/^`[^`]+:\d+(?:-\d+)?`$/.test(to)) continue
    draft = draft.split(from).join(to)
  }
  return draft
}

function parseToolResult(output: any): any {
  try {
    return typeof output?.output === "string" ? JSON.parse(output.output) : output?.output
  } catch {
    return undefined
  }
}

// The plugin may change recovery metadata after the tool fitted its packet.
// Keep the final serialized measurement honest without dropping source.
function serializeBudgetedResult(result: any): string {
  const budget = result?.output_budget
  const requested = Number(budget?.requested_chars)
  if (!budget || typeof budget !== "object" || !Number.isFinite(requested) || requested < 0) {
    return JSON.stringify(result)
  }
  let serialized = JSON.stringify(result)
  do {
    budget.returned_chars = serialized.length
    budget.within_budget = serialized.length <= requested
    serialized = JSON.stringify(result)
  } while (budget.returned_chars !== serialized.length || budget.within_budget !== (serialized.length <= requested))
  return serialized
}

function canonicalSourcePath(value: unknown): string {
  const normalized = String(value ?? "").replace(/\\/g, "/")
  return process.platform === "win32" ? normalized.toLowerCase() : normalized
}

// Recognize the native file-read envelope, not request bounds or metadata
// previews. Unknown/error/directory formats contribute no source coverage.
function nativeReadRange(input: any, output: any): VerifiedRange | undefined {
  if (input.tool !== "read" || typeof input.args?.filePath !== "string"
    || typeof output?.output !== "string") return undefined
  const envelope = output.output.match(/^<path>([^<>\r\n]+)<\/path>\r?\n<type>file<\/type>\r?\n<content>\r?\n([\s\S]*?)\r?\n<\/content>(?:\s|$)/)
  if (!envelope) return undefined
  const repositoryPath = canonicalSourcePath(envelope[1])
  if (repositoryPath !== canonicalSourcePath(input.args.filePath)) return undefined
  const body = envelope[2].replace(/\r\n/g, "\n")
  const footer = body.match(/\n\n\((?:End of file - total (\d+) lines|Showing lines (\d+)-(\d+) of (\d+)\. Use offset=(\d+) to continue\.)\)$/)
  if (!footer) return undefined
  const rows = body.slice(0, footer.index).split("\n")
  let start = 0
  let end = 0
  for (const row of rows) {
    const label = row.match(/^(\d+): /)
    if (!label) return undefined
    const line = Number(label[1])
    if (!Number.isSafeInteger(line) || line <= 0 || (end && line !== end + 1)) return undefined
    if (!start) start = line
    end = line
  }
  const total = Number(footer[1] ?? footer[4])
  if (!Number.isSafeInteger(total) || end > total) return undefined
  if (footer[1] ? end !== total
    : start !== Number(footer[2]) || end !== Number(footer[3]) || Number(footer[5]) !== end + 1) return undefined
  return { repositoryPath, start, end }
}

function terminalRanges(result: any): VerifiedRange[] {
  // A locator's bounds are not acquisition coverage. Use the same actual
  // source rows as the observed ledger before refusing a recovery read.
  return packetObservedSourceRanges(result ?? {}).map(range => ({ ...range,
    repositoryPath: canonicalSourcePath(range.repositoryPath),
  }))
}

async function redundantVerifiedRead(sessionID: string, tool: string, args: any): Promise<string | undefined> {
  const ranges = terminalVerifiedRanges.get(sessionID)
  if (!ranges?.length) return undefined
  const requests = tool === "read"
    ? [{ path: args?.filePath, start: args?.offset ?? 1, end: args?.limit == null ? undefined : Number(args?.offset ?? 1) + Number(args.limit) - 1 }]
    : tool === "ov_read_windows"
      ? (Array.isArray(args?.items) ? args.items.map((item: any) => ({ path: item?.uri, start: item?.start, end: item?.end })) : [])
      : []
  for (const request of requests) {
    const sourcePath = canonicalSourcePath(request.path)
    const start = Number(request.start)
    const unbounded = request.end === undefined
    const matching = ranges.filter((item) => sourcePath === item.repositoryPath || sourcePath.endsWith(`/${item.repositoryPath}`))
    let end = unbounded ? Math.max(0, ...matching.map((item) => item.end)) : Number(request.end)
    let wholeFileRead = false
    if (!unbounded && tool === "read" && matching.length && (start === 1 || end - start + 1 >= 80)) {
      try {
        const fileInfo = await stat(String(request.path))
        if (fileInfo.isFile() && fileInfo.size <= 1_000_000) {
          const source = await readFile(String(request.path), "utf8")
          const sourceLines = splitSourceLines(source).length
          // A limit reaching EOF is still a whole-file read, even when the
          // supplied excerpts make up only a small part of that file.
          wholeFileRead = start === 1 && end >= sourceLines
          end = Math.min(end, sourceLines)
        }
      } catch {
        // A missing or oversized local file keeps the original conservative request range.
      }
    }
    if (!sourcePath || !Number.isInteger(start) || !Number.isInteger(end) || end < start) continue
    const intersections = ranges
      .filter((item) => sourcePath === item.repositoryPath || sourcePath.endsWith(`/${item.repositoryPath}`))
      .map((item) => ({ start: Math.max(start, item.start), end: Math.min(end, item.end) }))
      .filter((item) => item.end >= item.start)
      .sort((left, right) => left.start - right.start)
    let covered = 0
    let through = start - 1
    for (const item of intersections) {
      covered += Math.max(0, item.end - Math.max(item.start, through + 1) + 1)
      through = Math.max(through, item.end)
    }
    const requestedLines = end - start + 1
    // Without an end, a read cannot isolate missing lines. Use the same
    // any-overlap rule as an explicit whole-file read, not a 20-line loophole.
    // Explicit bounded reads containing new evidence remain available.
    const duplicate = unbounded
      ? covered > 0
      : (wholeFileRead && covered > 0) || covered === requestedLines || (requestedLines >= 80 && covered * 3 >= requestedLines)
    if (duplicate) {
      const coverage = unbounded ? `${covered} lines in an unbounded read` : `${covered}/${end - start + 1} lines`
      // Only correct a rejected request, never execute or silently rewrite it.
      // Keep case-sensitive repository identity on Linux.
      const matchingPath = (file: string) => {
        const relative = canonicalSourcePath(file)
        return sourcePath === relative || sourcePath.endsWith(`/${relative}`)
      }
      const suggestions = tool === "read" ? (terminalRecoveryReadHints.get(sessionID) ?? [])
        .filter(hint => matchingPath(hint.repositoryPath)
          && (unbounded || (hint.end >= start && hint.start <= end)))
        .flatMap(hint => {
          let gaps = [{ start: hint.start, end: hint.end }]
          for (const range of matching) {
            gaps = gaps.flatMap(gap => range.end < gap.start || range.start > gap.end ? [gap] : [
              ...(range.start > gap.start ? [{ start: gap.start, end: range.start - 1 }] : []),
              ...(range.end < gap.end ? [{ start: range.end + 1, end: gap.end }] : []),
            ])
          }
          return gaps.map(gap => ({ ...hint, ...gap }))
        })
        .map(hint => ({ symbol: hint.symbol, tool: "read", input: {
          filePath: String(request.path), offset: hint.start, limit: hint.end - hint.start + 1,
        } })) : []
      const correction = suggestions.length
        ? `Known same-file body gaps (optional; read only if the original question needs that callee's effect): ${JSON.stringify(suggestions)}. These are not a complete recovery plan; locate other missing bounds with scoped native search.`
        : "For a specific unsupported requested fact, use native OpenCode read with filePath, offset and limit for its missing lines."
      return `Verified packet already covers ${coverage} in ${sourcePath} (${intersections.map((item) => `${item.start}-${item.end}`).join(", ")}). ${correction} Do not reread supplied source or restart ov_* tools.`
    }
  }
  return undefined
}

function beginBaselineRecovery(
  sessionID: string,
  rawScope: unknown[],
  preferredTarget?: unknown,
): BaselineRecoveryState {
  const scope = rawScope.map((item) => String(item).trim()).filter(Boolean)
  const normalizedScope = scope.length ? [...new Set(scope)] : ["Unresolved requirements of the current question"]
  const state = {
    scope: normalizedScope,
    nativeCalls: 0,
    nativeCallTarget: normalizeRecoveryCallTarget(preferredTarget, normalizedScope.length),
  }
  baselineRecoverySessions.set(sessionID, state)
  return state
}

function recordObservedNativeRange(sessionID: string, returned: VerifiedRange) {
  const previous = observedSourceRanges.get(sessionID) ?? []
  const matches = [...new Set(previous.map(range => range.repositoryPath))].filter(file => {
    const canonical = canonicalSourcePath(file)
    return returned.repositoryPath === canonical || returned.repositoryPath.endsWith(`/${canonical}`)
  })
  // No basename inference, workspace guess, or ambiguous suffix adoption.
  if (matches.length !== 1) return
  const repositoryPath = matches[0]
  observedSourceRanges.set(sessionID, mergeObservedSourceRanges(
    [...previous, { repositoryPath, start: returned.start, end: returned.end }], process.platform !== "win32"))
  const paths = recoveryReadPaths.get(sessionID) ?? new Set<string>()
  paths.add(canonicalSourcePath(repositoryPath))
  recoveryReadPaths.set(sessionID, paths)
}

function observedRecoveryIntervals(sessionID: string): string {
  const touched = recoveryReadPaths.get(sessionID)
  const files = new Map<string, number[][]>()
  for (const range of observedSourceRanges.get(sessionID) ?? []) {
    if (!touched?.has(canonicalSourcePath(range.repositoryPath))) continue
    const intervals = files.get(range.repositoryPath) ?? []
    intervals.push([range.start, range.end])
    files.set(range.repositoryPath, intervals)
  }
  const disjoint = [...files].filter(([, intervals]) => intervals.length > 1)
  return disjoint.length
    ? `\nOBSERVED_SOURCE_RANGES: ${JSON.stringify(Object.fromEntries(disjoint))}. Acquisition only, not claim proof; separate intervals are not a continuous citation.`
    : ""
}

function appendRecoveryStopTarget(sessionID: string, output: any, recovery: BaselineRecoveryState) {
  const remaining = recovery.scope.join("; ")
  const answer = "Answer the original requested facts with source citations and necessary qualifications or gaps. Keep retrieval bookkeeping internal unless the user requested it."
  const directive = recovery.nativeCalls === recovery.nativeCallTarget
    ? `RECOVERY_TARGET_REACHED: ${recovery.nativeCallTarget} ordinary repository calls have completed. ${answer} Continue only if one explicitly named requested clause remains unsupported; use the minimum additional calls and disclose the gap.`
    : `RECOVERY_TARGET_EXCEEDED: ${recovery.nativeCalls}/${recovery.nativeCallTarget} ordinary repository calls used. Stop broad exploration. ${answer} Only one explicitly named unsupported clause may justify a minimum additional call. Remaining recovery scope: ${remaining}`
  output.output = `${String(output.output ?? "")}\n\n${directive}${observedRecoveryIntervals(sessionID)}`
}

function clearSession(sessionID: string) {
  activeSessions.delete(sessionID)
  artifactSessions.delete(sessionID)
  relationshipCalls.delete(sessionID)
  baselineRecoverySessions.delete(sessionID)
  terminalSessions.delete(sessionID)
  terminalVerifiedRanges.delete(sessionID)
  observedSourceRanges.delete(sessionID)
  recoveryReadPaths.delete(sessionID)
  terminalRecoveryReadHints.delete(sessionID)
  finalizedSessions.delete(sessionID)
  validatedDrafts.delete(sessionID)
  for (const key of [...pendingDrafts.keys()]) {
    if (key.startsWith(`${sessionID}:`)) pendingDrafts.delete(key)
  }
  for (const key of [...completedToolCalls]) {
    if (key.startsWith(`${sessionID}:`)) completedToolCalls.delete(key)
  }
}

export const OpenVikingBudget: Plugin = async () => ({
  event: async ({ event }) => {
    const value = event as any
    if (value?.type === "session.idle" || value?.type === "session.deleted") {
      clearSession(String(value?.properties?.sessionID ?? ""))
    }
  },
  "tool.execute.before": async (input, output) => {
    // Terminal recovery must be checked before onboarding early returns or
    // ov_begin state changes. A rejected restart must not erase its own guard.
    const baselineRecovery = baselineRecoverySessions.get(input.sessionID)
    if (baselineRecovery && input.tool.startsWith("ov_")) {
      throw new Error("PARTIAL_FINAL recovery uses ordinary OpenCode tools only. Read only original requested facts still unproven, with filePath, offset=start and limit=end-start+1 for unshown lines; do not re-enter ov_* tools, including begin, index or graph inspection.")
    }
    const redundantRead = await redundantVerifiedRead(input.sessionID, input.tool, output.args)
    if (redundantRead) throw new Error(redundantRead)
    if (terminalSessions.has(input.sessionID) && input.tool.startsWith("ov_")) {
      throw new Error("CONTEXT_READY sealed OpenViking discovery for this turn. Verify claims in the supplied source ranges; use ordinary repository tools only for a specific fact those ranges cannot establish.")
    }
    if (input.tool === "skill" && output.args?.name === "openviking-graphify-code-retrieval") {
      return
    }

    // Repository/index inspection must not lock the user into a route that is unavailable.
    if (input.tool === "ov_index_repository" || input.tool === "ov_graph_repository") return
    if (input.tool === "ov_begin") {
      terminalSessions.delete(input.sessionID)
      terminalVerifiedRanges.delete(input.sessionID)
      observedSourceRanges.delete(input.sessionID)
      recoveryReadPaths.delete(input.sessionID)
      terminalRecoveryReadHints.delete(input.sessionID)
    }
    if (shouldActivateExploration(
      input.tool,
      terminalSessions.has(input.sessionID),
      baselineRecoverySessions.has(input.sessionID),
    )) activeSessions.add(input.sessionID)
    if (!activeSessions.has(input.sessionID)) return

    if (input.tool === "ov_begin") {
      if (output.args?.artifact_mode === true) artifactSessions.add(input.sessionID)
      else artifactSessions.delete(input.sessionID)
      if ((output.args?.task ?? "code-retrieval") === "code-retrieval" && output.args?.artifact_mode !== true && output.args?.graph_mode !== "required") {
        relationshipCalls.set(input.sessionID, 0)
      } else relationshipCalls.delete(input.sessionID)
      baselineRecoverySessions.delete(input.sessionID)
      finalizedSessions.delete(input.sessionID)
      validatedDrafts.delete(input.sessionID)
    }
    if (input.tool === "ov_validate_report" || input.tool === "ov_submit_report") {
      pendingDrafts.set(callKey(input), String(output.args?.draft ?? ""))
    }

    if (input.tool === "grep" && baselineRecovery && typeof output.args?.pattern === "string") {
      output.args.pattern = repairInvalidRegexPattern(output.args.pattern).pattern
    }
    if (input.tool === "read" && !baselineRecovery) {
      throw new Error("OpenViking exploration mode: use ov_read_window or batch ov_verify. If the budget is exhausted, call ov_budget and ov_finalize_evidence; do not bypass the budget.")
    }
    if ((input.tool === "grep" || input.tool === "glob") && !baselineRecovery) {
      throw new Error("OpenViking exploration mode: use ov_grep, ov_map, or scoped ov_local_search.")
    }
    if (input.tool === "bash" && /(^|[;&|]\s*|\s)(?:\S*\/)?ov(?:\s|$)/.test(String(output.args?.command ?? ""))) {
      throw new Error("OpenViking exploration mode: use native ov_* tools instead of invoking the ov CLI through bash.")
    }
    if (
      input.tool === "bash" &&
      isFilesystemDiscoveryCommand(String(output.args?.command ?? "")) &&
      !baselineRecovery
    ) {
      throw new Error(
        "OpenViking exploration mode: use native ov_* tools. Windows PowerShell/cmd and Unix filesystem discovery are both blocked. If no required OpenViking route remains, report the explicit evidence gaps.",
      )
    }
  },
  "tool.execute.after": async (input, output) => {
    // OpenCode can discover the same plugin through both XDG_CONFIG_HOME and
    // OPENCODE_CONFIG_DIR. Its hooks then run twice against shared module state.
    // Count and transform each completed tool call exactly once.
    const completedKey = completedCallKey(input)
    if (completedKey) {
      if (completedToolCalls.has(completedKey)) return
      completedToolCalls.add(completedKey)
    }
    const result = parseToolResult(output)
    if (baselineRecoverySessions.has(input.sessionID) || terminalSessions.has(input.sessionID)) {
      const returned = nativeReadRange(input, output)
      if (returned) {
        terminalVerifiedRanges.set(input.sessionID, [...(terminalVerifiedRanges.get(input.sessionID) ?? []), returned])
        recordObservedNativeRange(input.sessionID, returned)
      }
    }
    if (input.tool === "ov_retrieve_concept_context" && result?.route_stage === "index-inspection"
      && result.status !== "PARTIAL_FINAL") {
      // An index onboarding/error response did not start repository exploration.
      activeSessions.delete(input.sessionID)
      relationshipCalls.delete(input.sessionID)
      return
    }
    if (input.tool.startsWith("ov_") && result?.status === "EVIDENCE_PAGE") {
      observedSourceRanges.set(input.sessionID, mergeObservedSourceRanges(
        [...(observedSourceRanges.get(input.sessionID) ?? []), ...packetObservedSourceRanges(result)], process.platform !== "win32"))
      const previous = terminalVerifiedRanges.get(input.sessionID) ?? []
      terminalVerifiedRanges.set(input.sessionID, [...previous, ...terminalRanges(result)])
      activeSessions.add(input.sessionID)
      return
    }
    const guardTransition = input.tool.startsWith("ov_")
      ? explorationGuardTransition(result, artifactSessions.has(input.sessionID))
      : "continue"
    if (guardTransition === "release") {
      observedSourceRanges.set(input.sessionID, mergeObservedSourceRanges(
        [...(observedSourceRanges.get(input.sessionID) ?? []), ...packetObservedSourceRanges(result)], process.platform !== "win32"))
      activeSessions.delete(input.sessionID)
      relationshipCalls.delete(input.sessionID)
      baselineRecoverySessions.delete(input.sessionID)
      terminalSessions.add(input.sessionID)
      terminalVerifiedRanges.set(input.sessionID, [...(terminalVerifiedRanges.get(input.sessionID) ?? []), ...terminalRanges(result)])
      terminalRecoveryReadHints.set(input.sessionID, conceptCalleeRecoveryReadHints(result))
      return
    }
    if (guardTransition === "baseline-recovery") {
      observedSourceRanges.set(input.sessionID, mergeObservedSourceRanges(
        [...(observedSourceRanges.get(input.sessionID) ?? []), ...packetObservedSourceRanges(result)], process.platform !== "win32"))
      terminalSessions.delete(input.sessionID)
      const suppliedRanges = terminalRanges(result)
      if (suppliedRanges.length) terminalVerifiedRanges.set(input.sessionID, suppliedRanges)
      else terminalVerifiedRanges.delete(input.sessionID)
      terminalRecoveryReadHints.set(input.sessionID, conceptCalleeRecoveryReadHints(result))
      const explicitScope = result?.quality_floor?.recovery_scope
      const fallbackScope = result?.answer_packet?.unresolved_topics
      const scope = Array.isArray(explicitScope) ? explicitScope : Array.isArray(fallbackScope) ? fallbackScope : []
      activeSessions.add(input.sessionID)
      const recovery = beginBaselineRecovery(
        input.sessionID,
        scope,
        result?.quality_floor?.recovery_budget?.ordinary_repository_call_target,
      )
      if (result && typeof result === "object") {
        result.quality_floor = {
          ...(result.quality_floor ?? {}),
          recovery_budget: {
            ...(result.quality_floor?.recovery_budget ?? {}),
            ordinary_repository_call_target: recovery.nativeCallTarget,
            hard_limit: false,
            exception: result.quality_floor?.recovery_budget?.exception
              ?? "one explicitly named requested clause that remains unsupported",
          },
        }
        // Preserve the tool's authoritative handoff rather than appending a
        // second policy. Minimal legacy results still need one fallback.
        const suppliedDirective = typeof result.directive === "string" ? result.directive.trim() : ""
        if (!suppliedDirective || suppliedDirective === String(result.status)) {
          result.directive = "PARTIAL_FINAL: reuse verified source. Recover original requested facts still unproven with ordinary repository tools; do not restart ov_* discovery. Disclose remaining gaps."
        }
        output.output = serializeBudgetedResult(result)
      }
    }
    if (!activeSessions.has(input.sessionID)) return
    const recovery = baselineRecoverySessions.get(input.sessionID)
    if (recovery && ["read", "grep"].includes(input.tool)) {
      recovery.nativeCalls += 1
      if (recovery.nativeCalls >= recovery.nativeCallTarget) appendRecoveryStopTarget(input.sessionID, output, recovery)
    }
    // Legacy manual local routes get a bounded opportunity to gather evidence;
    // then release ordinary source inspection without sacrificing completeness.
    const count = relationshipCalls.get(input.sessionID)
    if (count !== undefined && input.tool.startsWith("ov_") && input.tool !== "ov_begin" && input.tool !== "ov_index_repository"
      && input.tool !== "ov_continue_concept_evidence" && !baselineRecoverySessions.has(input.sessionID)) {
      relationshipCalls.set(input.sessionID, count + 1)
      if (count + 1 >= 4 && result && typeof result === "object") {
        const scope = ["Remaining implementation, relationship, boundary and test requirements of the current question"]
        const recovery = beginBaselineRecovery(input.sessionID, scope)
        result.status = "PARTIAL_FINAL"
        delete result.required_next_tool
        delete result.required_next_input
        result.quality_floor = {
          baseline_recovery_required: true,
          recovery_scope: scope,
          recovery_budget: {
            ordinary_repository_call_target: recovery.nativeCallTarget,
            hard_limit: false,
            exception: "one explicitly named requested clause that remains unsupported",
          },
        }
        result.directive = `PARTIAL_FINAL: the bounded local retrieval phase has ended. Reuse verified evidence and use ordinary OpenCode grep/read to complete the unanswered requirements. Stop at ${recovery.nativeCallTarget} ordinary repository calls unless one explicitly named requested clause still lacks evidence. Do not call further ov_* or report tools.`
        output.output = serializeBudgetedResult(result)
      }
    }
    if (input.tool === "ov_finalize_evidence") {
      if (result?.passed === true) {
        finalizedSessions.add(input.sessionID)
        validatedDrafts.delete(input.sessionID)
      } else {
        finalizedSessions.delete(input.sessionID)
      }
    }
    if (input.tool === "ov_submit_report") {
      if (result?.evidence_finalized === true) finalizedSessions.add(input.sessionID)
      else finalizedSessions.delete(input.sessionID)
    }
    if (input.tool === "ov_validate_report" || input.tool === "ov_submit_report") {
      const key = callKey(input)
      const submittedDraft = pendingDrafts.get(key) ?? ""
      pendingDrafts.delete(key)
      const evidenceExpandedDraft = applyEvidenceIdRewrites(submittedDraft, result?.evidence_id_rewrites)
      const draft = applyCitationPathRewrites(evidenceExpandedDraft, result?.citation_path_rewrites)
      const expectedCommitToken = `REPORT_COMMIT:${sha256(draft)}`
      if (
        result?.passed === true
        && result?.report_fingerprint === sha256(draft)
        && result?.commit_token === expectedCommitToken
      ) {
        validatedDrafts.set(input.sessionID, {
          draft,
          sha256: result.report_fingerprint,
          commitToken: expectedCommitToken,
        })
      } else {
        validatedDrafts.delete(input.sessionID)
      }
    }
  },
  "experimental.text.complete": async (input, output) => {
    if (!activeSessions.has(input.sessionID) || !finalizedSessions.has(input.sessionID)) return
    const validated = validatedDrafts.get(input.sessionID)
    if (!validated) {
      output.text = "REPORT_VALIDATION_REQUIRED: evidence is finalized, but the complete answer has not passed ov_validate_report."
      return
    }
    const submitted = String(output.text ?? "")
    if (submitted.trim() === validated.commitToken || sha256(submitted) !== validated.sha256) {
      output.text = validated.draft
    }
  },
})
