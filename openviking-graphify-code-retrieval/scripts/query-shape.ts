// Full-file text only: a terminal newline closes the last physical row; it
// does not create another row. Do not use on numbered or sliced excerpts.
export function splitSourceLines(content: string): string[] {
  if (!content) return []
  const lines = content.split(/\r?\n/)
  if (lines[lines.length - 1] === "") lines.pop()
  return lines
}

export type ObservedSourceRange = { repositoryPath: string; start: number; end: number }

export function safeRelativeSourcePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const file = value.replace(/\\/g, "/").replace(/^\.\//, "")
  if (!file || file.startsWith("/") || /[:\r\n\x00]/.test(file)) return undefined
  if (file.split("/").some(part => !part || part === "." || part === "..")) return undefined
  return file
}

// Existing scalar graph metadata only; never decode an opaque ID.
function plainGraphEntityLocator(node: unknown) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return undefined
  const summary = node as Record<string, unknown>
  const repositoryPath = safeRelativeSourcePath(summary.file)
  if (!repositoryPath || !Number.isSafeInteger(summary.line) || Number(summary.line) < 1) return undefined
  const label = (value: unknown) => typeof value === "string" && value.trim()
    && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined
  const id = label(summary.id), name = label(summary.name)
  return {
    ...(id ? { node_id: id } : {}),
    // graphNodeSummary falls back to the ID when no name exists. Never
    // present that opaque fallback as a recovered entity name.
    ...(name && name !== id ? { name } : {}),
    ...(label(summary.qualified_name) ? { qualified_name: label(summary.qualified_name) } : {}),
    ...(label(summary.kind) ? { kind: label(summary.kind) } : {}),
    repository_path: repositoryPath,
    line: Number(summary.line),
    evidence_class: "graph-only-navigation",
  }
}

// A unique explicit method owner may help distinguish same-named methods.
// Both positions remain graph-only navigation, not delivered source proof.
export function graphEntityLocator(node: unknown) {
  const locator = plainGraphEntityLocator(node)
  if (!locator) return undefined
  const enclosing = (node as Record<string, unknown>).graph_enclosing_entity
  if (!enclosing || typeof enclosing !== "object" || Array.isArray(enclosing)) return locator
  const metadata = enclosing as Record<string, unknown>
  if (metadata.relation !== "method" || metadata.evidence_class !== "graph-only-navigation") return locator
  const owner = plainGraphEntityLocator(enclosing)
  if (!owner || owner.repository_path !== locator.repository_path || owner.line > locator.line
    || (owner.node_id && owner.node_id === locator.node_id)) return locator
  return { ...locator, enclosing_entity: { ...owner, relation: "method" } }
}

// Explicit cross-file sampling only. Input is already relevance/confidence
// ranked; preserve the best row per related entity file, then fill from that ranking. This
// selects navigation leads, not compiler identities or verified relations.
export function selectCrossFileGraphCandidates<T extends Record<string, any>>(
  ranked: T[], anchorFile: unknown, limit: number, caseSensitive = true,
) {
  const anchor = safeRelativeSourcePath(anchorFile)
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0
  const key = (file: string) => caseSensitive ? file : file.toLowerCase()
  if (!anchor) return { candidates: [] as T[], eligible: 0, status: "anchor-unresolved" }
  const eligible = ranked.flatMap(candidate => {
    // Relationship scope uses endpoint identity. Its verification window may
    // be a caller-local call site; that window does not prove callee behavior.
    const file = safeRelativeSourcePath(candidate.neighbor?.file)
    const sourceFile = safeRelativeSourcePath(candidate.edge_source?.file ?? candidate.neighbor?.file)
    const window = candidate.verification_window
    if (!file || !sourceFile || key(file) === key(anchor) || !window
      || !Number.isSafeInteger(window.target_line) || window.target_line < 1) return []
    return [{ candidate, file: key(file) }]
  })
  const files = new Set<string>(), selected: T[] = [], selectedRows = new Set<number>()
  for (const [index, row] of eligible.entries()) {
    if (selected.length >= cap) break
    if (files.has(row.file)) continue
    files.add(row.file); selectedRows.add(index); selected.push(row.candidate)
  }
  for (const [index, row] of eligible.entries()) {
    if (selected.length >= cap) break
    if (!selectedRows.has(index)) selected.push(row.candidate)
  }
  return { candidates: selected, eligible: eligible.length, status: "selected" }
}

// When sampling callers across a graph, give distinct source windows a chance
// before spending the sample on several sites in one file. Keep all files
// eligible and preserve their original ranking within each pass.
export function sampleGraphCallersByFile<T extends Record<string, any>>(
  ranked: T[], limit: number, caseSensitive = true,
): T[] {
  if (limit <= 1) return ranked.slice(0, limit)
  const files = new Set<string>()
  const first: T[] = []
  const remaining: T[] = []
  for (const candidate of ranked) {
    const uri = candidate.verification_window?.uri
    const normalized = typeof uri === "string" ? uri.replace(/\\/g, "/") : ""
    const file = caseSensitive ? normalized : normalized.toLowerCase()
    if (file && !files.has(file)) {
      files.add(file)
      first.push(candidate)
    } else {
      remaining.push(candidate)
    }
    if (first.length === limit) return first
  }
  return first.length > 1 ? [...first, ...remaining].slice(0, limit) : ranked.slice(0, limit)
}

// Acquisition bounds, not definition extents or semantic support. Merge only
// overlap/adjacency: never turn disjoint reads into their enclosing interval.
export function mergeObservedSourceRanges(ranges: ObservedSourceRange[], caseSensitive = true): ObservedSourceRange[] {
  const files = new Map<string, ObservedSourceRange[]>()
  for (const range of ranges) {
    const file = safeRelativeSourcePath(range.repositoryPath)
    if (!file || !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)
      || range.start < 1 || range.end < range.start) continue
    const key = caseSensitive ? file : file.toLowerCase()
    const group = files.get(key) ?? []
    group.push({ repositoryPath: group[0]?.repositoryPath ?? file, start: range.start, end: range.end })
    files.set(key, group)
  }
  return [...files.values()].flatMap(group => {
    const merged: ObservedSourceRange[] = []
    for (const range of group.sort((a, b) => a.start - b.start || a.end - b.end)) {
      const previous = merged.at(-1)
      if (previous && range.start <= previous.end + 1) previous.end = Math.max(previous.end, range.end)
      else merged.push({ ...range })
    }
    return merged
  })
}

export function packetObservedSourceRanges(packet: Record<string, any>): ObservedSourceRange[] {
  const owner = packet.answer_packet ?? packet.quality_floor?.recovery_plan
  const rows = [
    ...(Array.isArray(owner?.verified_range_evidence) ? owner.verified_range_evidence : []),
    ...(Array.isArray(packet.verified_context?.windows)
      ? packet.verified_context.windows.filter((row: Record<string, any>) => row?.citation_status === "verified-worktree-file") : []),
  ]
  return rows.flatMap((row: Record<string, any>) => {
    const file = safeRelativeSourcePath(row?.repository_path)
    const range = row?.line_range ?? row?.returned_range
    if (!file || !Number.isSafeInteger(range?.start) || !Number.isSafeInteger(range?.end)
      || range.start < 1 || range.end < range.start
      || (row.citation_status !== undefined && row.citation_status !== "verified-worktree-file")) return []
    const numbered = row.numbered_excerpt ?? row.numbered_content ?? row.content
    if (typeof numbered === "string" && numbered) {
      const labels = numbered.split(/\r?\n/).map(line => line.match(/^(\d+): ?(.*)$/))
      if (labels.some(label => !label)) return []
      const numbers = labels.map(label => Number(label![1]))
      if (numbers.some((line, index) => !Number.isSafeInteger(line) || line < range.start || line > range.end
        || (index > 0 && line <= numbers[index - 1]))) return []
      return mergeObservedSourceRanges(numbers.map(line => ({ repositoryPath: file, start: line, end: line })))
    }
    // This is an excerpt, not a full file: its last empty row can be actual
    // source. Do not apply splitSourceLines or inflate to metadata-only end.
    if (typeof row.source_excerpt !== "string" || !row.source_excerpt) return []
    const count = row.source_excerpt.split(/\r?\n/).length
    if (count > range.end - range.start + 1) return []
    return [{ repositoryPath: file, start: range.start, end: range.start + count - 1 }]
  })
}

// Agent-facing projection for a completed, current graph pass. Canonical
// repository paths and returned source range remain readable in place.
export function deduplicateVerifiedRelationshipPacket(packet: Record<string, any>) {
  const graph = packet?.graph_verification
  const verified = packet?.verified_context
  const sourceRoot = packet?.startup?.source_root
  if (packet?.status !== "PARTIAL_FINAL" || packet.blocked_stage || packet.required_next_tool || packet.required_next_input
    || graph?.used !== true || graph.freshness?.verified !== true
    || packet.startup?.freshness !== true || typeof sourceRoot !== "string" || !sourceRoot.startsWith("viking://")
    || !Array.isArray(verified?.windows) || !verified.windows.length || verified.errors?.length || verified.skipped?.length) return packet

  const presentEvidenceFirst = packet.startup.completed === true && !packet.quality_floor?.baseline_recovery_required
    && packet.query_shape?.fallback !== true && verified.windows.some(window =>
      window.evidence_type === "same-file-graph-call-window" && window.citation_status === "verified-worktree-file")
  if (!presentEvidenceFirst && graph.all_planned_windows_verified !== true) return packet

  let changed = false
  const prefix = sourceRoot.replace(/\/$/, "") + "/"
  const projectReference = (row: Record<string, any>) => {
    const file = safeRelativeSourcePath(row?.repository_path)
    if (!file || file !== row.repository_path || row.citation_status !== "verified-worktree-file"
      || row.uri !== prefix + file || row.truncated === true || row.next_window) return row
    const { uri, ...projected } = row
    changed = true
    return projected
  }
  const windows = verified.windows.map((window: Record<string, any>) => {
    const projected = projectReference(window)
    if (projected === window) return window
    const { requested_range, returned_range } = window
    if (!requested_range || !returned_range || JSON.stringify(requested_range) !== JSON.stringify(returned_range)) return projected
    const { requested_range: identicalRange, ...windowWithoutCopy } = projected
    return windowWithoutCopy
  })
  const symbols = Array.isArray(packet.symbols) ? packet.symbols.map((symbol: Record<string, any>) => ({
    ...symbol,
    ...(Array.isArray(symbol.definitions) ? { definitions: symbol.definitions.map(projectReference) } : {}),
    ...(Array.isArray(symbol.imports) ? { imports: symbol.imports.map(projectReference) } : {}),
    ...(Array.isArray(symbol.usages) ? { usages: symbol.usages.map(projectReference) } : {}),
  })) : packet.symbols

  let route = packet.route
  if (route?.preflight?.freshness && JSON.stringify(route.preflight.freshness) === JSON.stringify(graph.freshness)) {
    const { freshness, ...preflight } = route.preflight
    route = { ...route, preflight }
    changed = true
  }
  if (!changed && !presentEvidenceFirst) return packet
  let result: Record<string, any> = { ...packet, symbols, route, verified_context: { ...verified, windows } }
  if (presentEvidenceFirst) {
    // Keep the source, provenance, errors, limits and continuations. The full
    // retrieval tool still returns execution counters for diagnostics.
    const { status, verified_context, embedded_tools, external_round_trips_saved,
      internal_model_round_trips_avoided, retrieval_metrics, query_shape, ...remaining } = result
    result = { status, verified_context, ...remaining }
    const parts = result.startup.parts
    if (Array.isArray(parts) && parts.every(part => part.ok === true
      && (part.name !== "status" || (part.healthy === true && part.error_count === 0)))) {
      const { parts: completedChecks, ...startup } = result.startup
      result.startup = startup
    }
  }
  if (packet.output_budget && typeof packet.output_budget.requested_chars === "number") {
    const budget = { ...packet.output_budget, returned_chars: 0, within_budget: true }
    budget.strategies = [...(budget.strategies ?? []), "deduplicate-verified-locators",
      ...(presentEvidenceFirst ? ["source-before-execution-metrics"] : [])]
    delete budget.overflow_reason
    result.output_budget = budget
    const lengthWithCount = () => {
      const base = JSON.stringify(result).length
      return base - 1 + String(base - 1 + String(base).length).length
    }
    let returned = lengthWithCount()
    if (returned > budget.requested_chars) {
      budget.within_budget = false
      budget.overflow_reason = packet.output_budget.overflow_reason ?? "verified source windows are never text-truncated"
      returned = lengthWithCount()
    }
    budget.returned_chars = returned
  }
  return result
}

// Reuse a current local file already read during semantic enrichment. This
// adds no entity, topic support or closure: the prefix is source, not proof of
// relevance or a complete function. Never evict prior evidence to make room.
export function attachPartialSemanticSourcePrefix(
  packet: Record<string, any>,
  source: { repository_path: string; content: string } | undefined,
  requestedChars: number,
) {
  const plan = packet.quality_floor?.recovery_plan
  const file = safeRelativeSourcePath(source?.repository_path)
  if (packet.status !== "PARTIAL_FINAL" || !source || !file || !plan
    || !Array.isArray(plan.verified_range_evidence) || !Number.isFinite(requestedChars)) return packet
  if (packetObservedSourceRanges(packet).some(range => range.repositoryPath === file)) return packet
  const cap = Math.min(requestedChars, Number(packet.output_budget?.requested_chars ?? requestedChars))
  if (!Number.isFinite(cap) || JSON.stringify(packet).length >= cap) return packet
  const lines = splitSourceLines(source.content)
  // Match the existing source-window ceiling, not a task-wide budget.
  for (let end = Math.min(120, lines.length); end > 0; end -= 1) {
    const row = {
      repository_path: file,
      citation_status: "verified-worktree-file",
      evidence_type: "local-semantic-file-prefix",
      line_range: { start: 1, end },
      numbered_content: lines.slice(0, end).map((line, index) => `${index + 1}: ${line}`).join("\n"),
      eof: end === lines.length,
      truncated: end < lines.length,
      next_window: end < lines.length ? { start: end + 1, end: Math.min(lines.length, end + 120) } : null,
      claim_proof_status: "agent-verification-required",
    }
    const result = {
      ...packet,
      quality_floor: { ...packet.quality_floor, recovery_plan: {
        ...plan, verified_range_evidence: [...plan.verified_range_evidence, row],
      } },
      ...(packet.output_budget ? { output_budget: { ...packet.output_budget } } : {}),
    }
    if (result.output_budget) for (let pass = 0; pass < 8; pass += 1) {
      const size = JSON.stringify(result).length
      result.output_budget.returned_chars = size
      result.output_budget.within_budget = size <= cap
      if (typeof packet.output_budget.original_chars === "number")
        result.output_budget.original_chars = packet.output_budget.original_chars + size - JSON.stringify(packet).length
    }
    if (JSON.stringify(result).length <= cap) return result
  }
  return packet
}

// A plan is not delivered evidence. Return indices into the actual windows,
// requiring every planned row; broader reads may cover a narrower plan.
export function graphPlanObservedWindowIndices(plan: Record<string, any>[], windows: Record<string, any>[], sourceRoot: string) {
  const observed = windows.map(window => packetObservedSourceRanges({ verified_context: { windows: [window] } }))
  return plan.map(item => {
    if (!item.uri || !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end)
      || item.start < 1 || item.end < item.start) return undefined
    const index = windows.findIndex((window, index) => window.uri === item.uri
      && observed[index].some(range => `${sourceRoot.replace(/\/$/, "")}/${safeRelativeSourcePath(window.backend_path) ?? range.repositoryPath}` === item.uri
        && range.start <= item.start && range.end >= item.end))
    return index >= 0 ? index + 1 : undefined
  })
}

export type GrepPatternDiagnostic = {
  decision: "allow" | "redirect" | "reject"
  code?: "SYMBOL_QUERY_PREFER_OV_SYMBOLS" | "REGEX_SYNTAX_UNSUPPORTED" | "GLOB_SYNTAX_UNSUPPORTED"
  reason?: string
  suggested_tool?: "ov_symbols" | "ov_grep" | "ov_map"
  suggested_symbol?: string
  advisory?: {
    code: "PATH_LIKE_LITERAL"
    message: string
    suggested_tool: "ov_map"
  }
}

export type GraphRepositoryAction = "inspect" | "create" | "update" | "status"

export function graphMutationAuthorization(
  action: GraphRepositoryAction,
  confirmRepositoryWrite: boolean,
) {
  const mutating = action === "create" || action === "update"
  return {
    mutating,
    authorized: !mutating || confirmRepositoryWrite === true,
    needs_explicit_authorization: mutating && confirmRepositoryWrite !== true,
  }
}

export function repairInvalidRegexPattern(pattern: string) {
  try {
    new RegExp(pattern)
    return { pattern, repaired: false }
  } catch {
    return {
      pattern: pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      repaired: true,
    }
  }
}

export function repositoryNamespaceSlug(repository: string): string {
  const normalized = repository.trim().replace(/[\\/]+$/, "")
  const basename = normalized.split(/[\\/]/).filter(Boolean).at(-1) ?? ""
  const slug = basename
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "")
  return slug || "repository"
}

export type ConceptSourceCandidate = {
  uri: string
  path?: string
  score?: number
  content?: string
}

export function rankLocalConceptSources(
  candidates: Array<{ repository_path: string; content: string }>,
  query: string,
  topics: string[] = [],
  limit = 3,
) {
  const stop = new Set(["that", "this", "with", "from", "into", "then", "than", "when", "where", "which", "their", "component", "production", "paths", "path", "code"])
  const queryTokens = [...new Set(topicTokens(`${query} ${topics.join(" ")}`).filter((token) => token.length >= 3 && !stop.has(token)))]
  return candidates.map((candidate) => {
    const normalizedPath = candidate.repository_path.replace(/\\/g, "/").replace(/^\.\//, "")
    const pathText = normalizedPath.toLowerCase().replace(/[^a-z0-9]+/g, " ")
    const contentText = candidate.content.toLowerCase()
    const matchedTokens = queryTokens.filter((token) => contentText.includes(token) || pathText.includes(token))
    const pathMatches = matchedTokens.filter((token) => pathText.includes(token)).length
    const topicMatches = topics.filter((topic) => {
      const tokens = topicTokens(topic).filter((token) => token.length >= 3 && !stop.has(token))
      const matched = tokens.filter((token) => contentText.includes(token) || pathText.includes(token)).length
      return matched >= Math.min(2, Math.max(1, tokens.length))
    }).length
    return {
      ...candidate,
      matched_tokens: matchedTokens,
      matched_topics: topicMatches,
      lexical_score: matchedTokens.length * 2 + pathMatches * 3 + topicMatches * 4,
    }
  })
    .filter((candidate) => candidate.matched_tokens.length >= 2 || candidate.matched_topics >= 1)
    .sort((left, right) =>
      right.lexical_score - left.lexical_score
      || right.matched_topics - left.matched_topics
      || left.repository_path.localeCompare(right.repository_path),
    )
    .slice(0, Math.max(0, limit))
}

export function conceptCandidateLimit(requiredTopicCount: number, configuredLimit = 2) {
  if (requiredTopicCount < 2) return 1
  return Math.min(4, Math.max(1, Math.floor(configuredLimit)))
}

export function conceptRecoveryBudget(unresolvedTopics: string[], requestedTopics: string[], legacyAgentControls = false) {
  // Native-tool scheduling belongs to the caller, not the retrieval service.
  if (!legacyAgentControls) return undefined
  const relationshipPattern = /\b(?:callers?|call\s*sites?|references?|usages?|constructed|construction|inherit(?:s|ance)?|implement(?:s|ations?)?)\b|调用|引用|构造|继承|实现关系/i
  const relationshipCompletenessRequired = requestedTopics.some((topic) => relationshipPattern.test(topic))
  const unresolvedCount = new Set(unresolvedTopics.map((topic) => topic.trim()).filter(Boolean)).size
  const topicDrivenTarget = unresolvedCount > 0 ? Math.ceil(unresolvedCount / 2) : 1
  return {
    ordinary_repository_call_target: Math.min(4, Math.max(topicDrivenTarget, relationshipCompletenessRequired ? 4 : 1)),
    hard_limit: false,
    exception: "one explicitly named unresolved clause; otherwise report the limit",
    relationship_completeness_required: relationshipCompletenessRequired,
  }
}

export function conceptVerifiedDirectCallInventory(
  exactSearchComplete: boolean,
  callSites: Array<{ repository_path?: string; uri?: string; line?: number; content?: string }>,
  ranges: Array<{ repository_path?: string; line_range?: { start: number; end: number }; numbered_content?: string; numbered_excerpt?: string }>,
) {
  const excluded = /(?:^|\/)(?:tests?|specs?|examples?|samples?|bench(?:marks?)?|docs?|documentation)(?:\/|$)/i
  const candidates = callSites.filter((site) => {
    const pathValue = String(site.repository_path || site.uri || "").replace(/\\/g, "/")
    return isImplementationSourcePath(pathValue) && !excluded.test(pathValue)
  })
  const verified = candidates.filter((site) => ranges.some((range) => {
    if (!site.repository_path || range.repository_path !== site.repository_path) return false
    const line = Number(site.line)
    const start = Number(range.line_range?.start)
    const end = Number(range.line_range?.end)
    if (!Number.isInteger(line) || line < start || line > end) return false
    const source = String(range.numbered_content ?? range.numbered_excerpt ?? "").split(/\r?\n/)[line - start]
      ?.replace(/^\s*\d+:\s?/, "").trim()
    return Boolean(source && source === String(site.content ?? "").trim())
  }))
  return {
    // Matching a source row verifies acquisition, not an invocation or its
    // target identity (comments, literals and same-named members can match).
    static_direct_calls: false,
    lexical_call_candidates_complete: exactSearchComplete && verified.length === candidates.length,
    call_resolution: "not-performed",
    production_candidate_count: candidates.length,
    verified_production_candidate_count: verified.length,
    claim_boundary: "searched production implementation files; returned exact-name and explicit-local-alias text candidates only; no resolved-call or exhaustive-caller claim",
  }
}

export function conceptDirectCallInventoriesBySymbol(
  symbols: Array<{ symbol?: string; exact_search_complete?: boolean; usage_candidates_complete?: boolean; alias_scans?: Array<{ search_complete?: boolean }> }>,
  callSites: Array<{ queried_symbol?: string; repository_path?: string; uri?: string; line?: number; content?: string }>,
  ranges: Array<{ repository_path?: string; line_range?: { start: number; end: number }; numbered_content?: string; numbered_excerpt?: string }>,
) {
  return symbols.filter((item) => item.symbol).map((item) => {
    const inventory = conceptVerifiedDirectCallInventory(
      item.exact_search_complete === true && item.usage_candidates_complete === true
        && (item.alias_scans ?? []).every((scan) => scan.search_complete === true),
      callSites.filter((site) => site.queried_symbol === item.symbol),
      ranges,
    )
    return {
      symbol: item.symbol,
      static_direct_calls: inventory.static_direct_calls,
      lexical_call_candidates_complete: inventory.lexical_call_candidates_complete,
      call_resolution: inventory.call_resolution,
      production_candidate_count: inventory.production_candidate_count,
      verified_production_candidate_count: inventory.verified_production_candidate_count,
    }
  })
}

export function conceptDirectCallerTargetAmbiguity(topics: string[], resolvedSymbolCount: number) {
  return resolvedSymbolCount > 1 && topics.some((topic) =>
    /\b(?:direct\s+callers?|direct\s+call\s*sites?|production\s+callers?)\b|(?:全部|所有|生产)?直接调用(?:者|点|位置)/i.test(topic),
  )
}

export function conceptDirectCallerTargetAnchor(
  topics: string[],
  ranges: Array<{ repository_path: string; line_range: { start: number; end: number }; topics?: unknown[] }>,
  symbols: Array<{ symbol?: string; exact_definition_count?: number; definitions?: Array<{ repository_path?: string; line?: number }> }>,
  primarySemanticPath: string,
) {
  if (!conceptDirectCallerTargetAmbiguity(topics, symbols.length) || !primarySemanticPath) return undefined
  const isCallerTopic = (topic: string) => /\b(?:direct\s+callers?|direct\s+call\s*sites?|production\s+callers?)\b|(?:全部|所有|生产)?直接调用(?:者|点|位置)/i.test(topic)
  const requested = new Set(topics.filter((topic) => !isCallerTopic(topic)).map((topic) => topic.trim().toLowerCase()))
  const ranked = ranges.map((range) => ({
    range,
    count: new Set((range.topics ?? []).map((topic) => String(topic ?? "").trim().toLowerCase())
      .filter((topic) => requested.has(topic))).size,
  }))
  const topCount = Math.max(0, ...ranked.map((item) => item.count))
  if (topCount < 3) return undefined
  const topRanges = ranked.filter((item) => item.count === topCount && item.range.repository_path === primarySemanticPath)
  if (!topRanges.length) return undefined
  const anchored = symbols.filter((item) => item.symbol && item.exact_definition_count === 1).flatMap((item) =>
    (item.definitions ?? []).filter((definition) => topRanges.some(({ range }) =>
      definition.repository_path === range.repository_path && Number.isInteger(definition.line)
        && range.line_range.start <= Number(definition.line) && Number(definition.line) <= range.line_range.end,
    )).map((definition) => ({ symbol: item.symbol!, repository_path: definition.repository_path!, line: definition.line! })),
  )
  const uniqueSymbols = [...new Set(anchored.map((item) => item.symbol))]
  return uniqueSymbols.length === 1 ? anchored.find((item) => item.symbol === uniqueSymbols[0]) : undefined
}

export function conceptRecoveryContract(
  recoveryScope: string[],
  topicCoverage: Array<Record<string, any>>,
  verifiedWindows: Array<Record<string, any>>,
  symbols: Array<Record<string, any>>,
  legacyAgentControls = false,
) {
  const normalizePath = (value: unknown) => String(value ?? "").replace(/\\/g, "/").replace(/^\.\//, "")
  const coverageClauses = topicCoverage.flatMap((topic) => (topic.clauses ?? []).map((clause: Record<string, any>) => ({
    topic: String(topic.topic ?? ""),
    clause: String(clause.clause ?? ""),
    status: clause.retrieval_covered === true ? "covered" : "missing",
    basis: clause.retrieval_covered === true ? String(clause.retrieval_basis ?? topic.coverage_basis ?? "verified-source-window") : undefined,
  })))
  const clauses = coverageClauses
  const production = recoveryScope.some((topic) =>
    /production|all\s+(?:callers?|usages?|paths?)|完整|全部|所有|生产路径|全路径/i.test(topic),
  )
  const excludedProductionPath = (value: string) =>
    /(^|\/)(?:tests?|specs?|examples?|bench(?:marks)?|docs?)(\/|$)/i.test(value)
  const candidatePaths = [...new Set([
    ...verifiedWindows.map((row) => normalizePath(row.repository_path)),
    ...symbols.flatMap((item) => [
      ...(item.definitions ?? []),
      ...(item.usages ?? []),
      ...(item.alias_usages ?? []),
    ]).map((row: Record<string, any>) => normalizePath(row.repository_path)),
  ].filter((value) => Boolean(value) && (!production || !excludedProductionPath(value))))].slice(0, 24)
  const ambiguousSymbols = symbols
    .filter((item) => Number(item.exact_definition_count ?? 0) !== 1)
    .map((item) => ({
      symbol: String(item.symbol ?? ""),
      exact_definition_count: Number(item.exact_definition_count ?? 0),
      status: "ambiguous",
    }))
  return {
    clauses,
    summary: {
      covered: clauses.filter((item) => item.status === "covered").length,
      missing: clauses.filter((item) => item.status === "missing").length,
      ambiguous: ambiguousSymbols.length,
    },
    ambiguous_symbols: ambiguousSymbols,
    candidate_paths: candidatePaths,
    ...(legacyAgentControls ? { production_scope: production ? {
      search_root: ".",
      include_roots: ["include", "src"],
      exclude_roots: ["tests", "test", "examples", "benchmarks", "docs", "doc"],
      exact_search_batches: 1,
      directive: "Run one repository-root exact search, then filter results to include_roots and exclude_roots; do not split or retry by root or equivalent pattern.",
    } : undefined,
    allowed_recovery: {
      exact_searches: 1,
      reads: "identified candidate paths only",
      broad_glob: false,
      repeat_ov_discovery: false,
    },
    } : {}),
  }
}

export function normalizeRecoveryCallTarget(preferredTarget: unknown, scopeLength: number) {
  if (Number.isFinite(Number(preferredTarget))) {
    return Math.min(24, Math.max(1, Math.floor(Number(preferredTarget))))
  }
  return Math.min(24, Math.max(16, 12 + Math.ceil(Math.max(1, scopeLength) / 2)))
}

export function explorationGuardTransition(
  result: { status?: unknown; quality_floor?: { baseline_recovery_required?: unknown } } | undefined,
  artifactMode = false,
): "continue" | "release" | "baseline-recovery" {
  if (artifactMode || !result) return "continue"
  if (result.quality_floor?.baseline_recovery_required === true || result.status === "PARTIAL_FINAL"
    || result.status === "PAGE_INVALIDATED" || result.status === "PAGE_UNAVAILABLE") {
    return "baseline-recovery"
  }
  if (result.status === "CONTEXT_READY" || result.status === "FINALIZE_NOW") return "release"
  return "continue"
}

export function shouldActivateExploration(
  tool: string,
  terminalSession: boolean,
  baselineRecoveryActive: boolean,
) {
  return tool.startsWith("ov_")
    && !baselineRecoveryActive
    && (!terminalSession || tool === "ov_begin")
}

export function simpleLocalSymbolAliases(
  matches: Array<{ uri?: unknown; content?: unknown }>,
  symbol: string,
): Array<{ alias: string; uri: string }> {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  // A value returned by a call, a member, or an expression is not this symbol.
  // Follow only the existing bare-reference assignment subset. This is still
  // line-local lexical navigation, not type resolution or a complete alias analysis.
  const assignment = new RegExp(
    `(?:^|[;{])\\s*(?:(?:const|let|var)\\s+)?([A-Za-z_$][\\w$]*)\\s*(?::=|=)\\s*${escaped}(?=\\s*(?:[;}]|$|(?://|#)[^\\r\\n]*$|/\\*[^]*?\\*/\\s*(?:[;}]|$)))`,
  )
  const seen = new Set<string>()
  return matches.flatMap((match) => {
    const alias = String(match.content ?? "").match(assignment)?.[1]
    const uri = String(match.uri ?? "")
    const key = `${uri}\0${alias}`
    if (!alias || alias === symbol || !uri || seen.has(key)) return []
    seen.add(key)
    return [{ alias, uri }]
  }).slice(0, 2)
}

export function lookupDependencyIdentifiers(contents: string[]): string[] {
  const identifiers: string[] = []
  const patterns = [
    /\b([A-Z][A-Z0-9_]{1,})\s*(?:\[|\.(?:__getitem__|get|lookup|find)\b)/g,
    /\b([A-Za-z_$][\w$]*(?:Map|Table|Lookup|Index|Registry|Dict))\.(?:get|lookup|find)\b/g,
  ]
  for (const content of contents) {
    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) identifiers.push(match[1])
    }
  }
  return [...new Set(identifiers)].slice(0, 2)
}

export function enclosingPythonDefinition(content: string, targetLine: number) {
  const lines = splitSourceLines(content)
  const targetIndex = Math.min(lines.length - 1, Math.max(0, targetLine - 1))
  const indentOf = (line: string) => line.match(/^[\t ]*/)?.[0].replace(/\t/g, "    ").length ?? 0
  type Scope = { name: string; line: number; indent: number; kind: "function" | "class" }
  const stack: Scope[] = []
  let declarationContinuationDepth = 0
  for (let index = 0; index <= targetIndex; index += 1) {
    const line = lines[index]
    if (!line.trim() || /^\s*#/.test(line)) continue
    const parenthesisDelta = (line.match(/\(/g)?.length ?? 0) - (line.match(/\)/g)?.length ?? 0)
    if (declarationContinuationDepth > 0) {
      declarationContinuationDepth = Math.max(0, declarationContinuationDepth + parenthesisDelta)
      continue
    }
    const indent = indentOf(line)
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
    const callable = line.match(/^[\t ]*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/)
    const owner = line.match(/^[\t ]*class\s+([A-Za-z_]\w*)\b/)
    if (callable) {
      stack.push({ name: callable[1], line: index + 1, indent, kind: "function" })
      declarationContinuationDepth = Math.max(0, parenthesisDelta)
    } else if (owner) {
      stack.push({ name: owner[1], line: index + 1, indent, kind: "class" })
      declarationContinuationDepth = Math.max(0, parenthesisDelta)
    }
  }
  const callableIndex = stack.findLastIndex((scope) => scope.kind === "function")
  if (callableIndex < 0) return undefined
  const callable = stack[callableIndex] as Scope & { kind: "function" }
  const ancestors = stack.slice(0, callableIndex)
  const ownerScope = ancestors.findLast((scope) => scope.kind === "class")
  const parentFunction = ancestors.findLast((scope) => scope.kind === "function")
  const lexicalPath: string[] = []
  let previousScope: Scope | undefined
  for (const scope of stack.slice(0, callableIndex + 1)) {
    if (scope.kind === "function" && previousScope?.kind === "function") {
      lexicalPath.push("<locals>")
    }
    lexicalPath.push(scope.name)
    previousScope = scope
  }
  return {
    ...callable,
    ...(ownerScope ? { owner: { name: ownerScope.name, line: ownerScope.line } } : {}),
    ...(parentFunction ? { parent_function: { name: parentFunction.name, line: parentFunction.line } } : {}),
    qualified_name: lexicalPath.join("."),
    evidence: "python-indentation",
  }
}

export function conceptClosureDecision(input: {
  query: string
  topicCoverage: Array<Record<string, any>>
  symbols: Array<Record<string, any>>
  verifiedWindows: Array<Record<string, any>>
  dependencyDefinitions: Array<Record<string, any>>
  behaviorEvidence?: Array<Record<string, any>>
}) {
  const dynamicRequested = /\b(?:dynamic|runtime|reflect(?:ion|ive)?|indirect|monkey[ -]?patch|generated)\b|动态|运行时|反射|间接|猴子补丁|生成代码/i
    .test(`${input.query} ${input.topicCoverage.map((item) => item.topic).join(" ")}`)
  const verifiedPaths = new Set(input.verifiedWindows.map((window) => String(window.repository_path ?? "")))
  const exactDefinitionVerified = input.symbols.some((item) =>
    item.exact_definition_count === 1
      && (item.definitions ?? []).some((definition: Record<string, any>) =>
        verifiedPaths.has(String(definition.repository_path ?? "")),
      ),
  )
  const relationshipEvidenceComplete = input.symbols.length > 0 && input.symbols.every((item) =>
    item.exact_search_complete === true
      && item.usage_candidates_complete === true
      && (item.alias_scans ?? []).every((scan: Record<string, any>) => scan.search_complete === true),
  )
  const hasDirectUsages = input.symbols.some((item) =>
    Number(item.usage_count ?? 0) + Number(item.alias_usage_count ?? 0) > 0,
  )
  const dependencyNames = new Set(input.dependencyDefinitions.map((item) => String(item.symbol ?? "")))
  const dependencyObserved = dependencyNames.size > 0 && input.verifiedWindows.some((window) =>
    [...dependencyNames].some((name) => name && String(window.content ?? "").includes(name)),
  )
  const topicCoverage = input.topicCoverage.map((item) => {
    const topic = String(item.topic ?? "")
    const definitionIntent = /\b(?:implementation|definition|body)\b|实现|定义|函数体/i.test(topic)
    const lookupIntent = /\b(?:lookup|mapping|map|table|dictionary|registry|index)\s*(?:data)?\b|查表|映射|字典|索引数据/i.test(topic)
    const directRelationshipIntent = /\b(?:direct\s+callers?|direct\s+call\s*sites?|production\s+callers?)\b|直接调用/i.test(topic)
    const behavior = input.behaviorEvidence?.find((candidate) => candidate.topic === topic && candidate.supported === true)
    const supportedByRole = (definitionIntent && exactDefinitionVerified)
      || (lookupIntent && dependencyObserved)
      || (directRelationshipIntent && relationshipEvidenceComplete && hasDirectUsages && !dynamicRequested)
      || Boolean(behavior)
    if (!supportedByRole) return item
    const clauses = (item.clauses ?? []).map((clause: Record<string, any>) => ({ ...clause, supported: true }))
    return {
      ...item,
      clauses,
      supported_clauses: clauses.map((clause: Record<string, any>) => clause.clause),
      missing_clauses: [],
      supported: true,
      partial: false,
      coverage_basis: definitionIntent
        ? "exact-definition-with-verified-source-window"
        : lookupIntent
          ? "verified-lookup-use-with-exact-dependency-definition"
          : directRelationshipIntent
            ? "complete-static-symbol-and-explicit-local-alias-search"
            : "current-worktree-behavior-lines",
      behavior_evidence: behavior?.clauses,
    }
  })
  return {
    topic_coverage: topicCoverage,
    unresolved_topics: topicCoverage.flatMap((item) => item.missing_clauses ?? []),
    supported_topics: topicCoverage.filter((item) => item.supported).map((item) => item.topic),
    request_closed: topicCoverage.length > 0 && topicCoverage.every((item) => item.supported),
    dynamic_requested: dynamicRequested,
    relationship_evidence_complete: relationshipEvidenceComplete,
  }
}

function conceptNameTokens(value: string): string[] {
  const acronymLetters = [...value.matchAll(/(?:^|[^A-Za-z0-9])([A-Z])(?=$|[^A-Za-z0-9])/g)]
    .map((match) => match[1].toLowerCase())
  const words = value
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2)
  return [...new Set([...words, ...acronymLetters])]
}

// A definition selected from semantic source text is only a lead. Do not use a
// single broad name as an exhaustive repository grep anchor until exact symbol
// resolution has verified it; compound names retain a useful bounded fallback.
export function conceptUnresolvedInventoryAnchor(symbol: string) {
  return /^[A-Za-z_$][A-Za-z0-9_$:]{2,}$/.test(symbol)
    && conceptNameTokens(symbol).length >= 2
}

export function selectConceptSymbols(candidates: ConceptSourceCandidate[], query: string, limit = 4, requestedTopics: string[] = []) {
  const queryTokens = new Set(conceptNameTokens(query))
  const flowIntent = /\b(?:flow|workflow|execution|then|until|when|after|before|loop(?:s|ing)?|poll(?:s|ing)?|wait(?:s|ing)?)\b|流程|执行|如何|直到|之后|之前|循环|轮询|等待/i.test(query)
  const typeIntent = /\b(?:object|type|class|struct|data\s+structure)\b|对象|类型|结构/i.test(query)
    || (!flowIntent && /\bstate\b|状态/i.test(query))
  const startupIntent = /\b(?:on\s+start|starts?\b.{0,24}\bimmediate|immediate\s+(?:tick|run|execution)|startup|bootstrap|initiali[sz]e)\b|启动|初始化/i.test(query)
  const tokenMatches = (token: string, tokens: Set<string>) => [...tokens].some((queryToken) =>
    token === queryToken
    || (Math.min(token.length, queryToken.length) >= 3
      && (token.startsWith(queryToken) || queryToken.startsWith(token))),
  ) || (token.length >= 2 && token.length <= 4 && [...token].every((letter) => tokens.has(letter)))
  const ranked: Array<{ symbol: string; uri: string; path?: string; score: number; origin: "definition" | "filename" }> = []
  const callables = new Set<(typeof ranked)[number]>()
  const fileCallables = new Set<(typeof ranked)[number]>()
  const diversityDefinitions = new Set<(typeof ranked)[number]>()
  candidates.forEach((candidate, candidateIndex) => {
    const pathValue = candidate.path || candidate.uri.split("/").at(-1) || ""
    const stem = pathValue.split("/").at(-1)?.replace(/\.[^.]+$/, "") ?? ""
    const normalizedStem = stem.replace(/^_+/, "").toLowerCase()
    const stemTokens = new Set(conceptNameTokens(stem).filter(token => token.length >= 3))
    const sourceLines = String(candidate.content ?? "").split(/\r?\n/).slice(0, 5_000)
    const rustTestBoundary = sourceLines.findIndex((line, index) =>
      /^\s*#\[cfg\(test\)\]\s*$/.test(line)
      && sourceLines.slice(index + 1, index + 5).some((nextLine) => /^\s*mod\s+tests\b/.test(nextLine)),
    )
    const definitions = sourceLines
      // This scan is internal and does not enter the Agent context.  A generous
      // bound avoids the common case where the relevant symbol is declared
      // after imports, helpers, or generated tables near the top of a file.
      .slice(0, rustTestBoundary >= 0 ? rustTestBoundary : undefined)
      .map((line) => {
        // Use the same file-language navigation as exact symbol resolution.
        // A semantic file hit must not fall back to its filename merely because
        // the legacy pathless scanner lacks an already-supported header shape.
        const name = symbolDefinitionName(line, pathValue)
        const declaration = localDeclarationAt(line, sourceLanguage(pathValue))
        const typeDeclaration = /^(?:export\s+)?(?:(?:pub(?:\([^)]*\))?|unsafe)\s+)*(?:class|interface|type|enum|struct|trait|union)\b/.test(line.trim())
        return {
          name,
          typeDeclaration,
          callable: Boolean(name && !typeDeclaration && methodDeclarationName(line, sourceLanguage(pathValue)) === name),
          binding: declaration?.kind === "binding" || declaration?.kind === "constant",
        }
      })
      .filter((item): item is { name: string; typeDeclaration: boolean; callable: boolean; binding: boolean } =>
        typeof item.name === "string" && !/^__.*__$/.test(item.name),
      )
    const uniqueDefinitions = definitions.filter((item, index) =>
      definitions.findIndex((candidateDefinition) => candidateDefinition.name === item.name) === index,
    )
    for (const [definitionIndex, definition] of uniqueDefinitions.entries()) {
      const symbol = definition.name
      const normalizedSymbol = symbol.replace(/^_+/, "").toLowerCase()
      const overlap = conceptNameTokens(symbol).filter(token => tokenMatches(token, queryTokens)).length
      const stemAffinity = normalizedSymbol === normalizedStem
        ? 80
        : Math.min(normalizedSymbol.length, normalizedStem.length) >= 2
          && (normalizedSymbol.includes(normalizedStem) || normalizedStem.includes(normalizedSymbol))
          ? 8
          : 0
      const declarationAffinity = typeIntent && definition.typeDeclaration ? 40 : 0
      const startupAffinity = startupIntent && conceptNameTokens(symbol).includes("start") ? 12 : 0
      const item = {
        symbol,
        uri: candidate.uri,
        path: candidate.path,
        score: Number(candidate.score ?? 0) * 20 + stemAffinity + declarationAffinity + startupAffinity + overlap * 8 - candidateIndex * 3 - definitionIndex * 0.001,
        origin: "definition" as const,
      }
      ranked.push(item)
      if (definition.callable && overlap > 0) callables.add(item)
      if (definition.callable && conceptNameTokens(symbol).some(token => tokenMatches(token, stemTokens))) fileCallables.add(item)
      if (!definition.binding) diversityDefinitions.add(item)
    }
    if (!uniqueDefinitions.length && /^_?[A-Za-z][A-Za-z0-9_]*$/.test(stem) && stem.replace(/^_+/, "").length >= 3) {
      ranked.push({
        symbol: stem,
        uri: candidate.uri,
        path: candidate.path,
        score: Number(candidate.score ?? 0) * 20 - candidateIndex * 3,
        origin: "filename",
      })
    }
  })
  const seen = new Set<string>()
  const ordered = ranked
    .sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol))
    .filter((item) => {
      const key = item.symbol.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  const count = Math.floor(Math.max(1, Math.min(limit, 4)))
  if (flowIntent && !typeIntent) {
    // Preserve one relevant callable lead before topical diversification; a
    // lifecycle state word is not itself a request for a state type.
    // Without a query-name match, reuse the semantic file lead only when a
    // recognized callable name also matches that file's meaningful stem words.
    const seeds = ordered.some(item => callables.has(item)) ? callables : fileCallables
    const source = candidates.find(candidate => ordered.some(item => item.uri === candidate.uri && seeds.has(item)))
    const entryIndex = ordered.findIndex(item => item.uri === source?.uri && seeds.has(item))
    if (entryIndex > 0) ordered.unshift(ordered.splice(entryIndex, 1)[0])
  }
  // Keep the best locator and existing limits. Only subsequent slots may favor
  // definitions naming a previously unrepresented requested topic. Shared
  // words cannot distinguish topics; no name match means the old order wins.
  // This is lexical navigation, never evidence that a topic is supported.
  const topicInputs = [...new Set(requestedTopics.map(topic => topic.trim().toLowerCase()).filter(Boolean))]
    .map(topic => ({ tokens: new Set(conceptNameTokens(topic)), names: new Set(topic.split(/[^a-z0-9_$]+/).filter(Boolean)) }))
    .filter(topic => topic.tokens.size)
  const topics = topicInputs.map(topic => topic.tokens)
  if (count <= 1 || topics.length < 2) return ordered.slice(0, count)
  const distinctive = topics.map((tokens, index) => [...tokens].filter(token =>
    !topics.some((other, otherIndex) => otherIndex !== index && tokenMatches(token, other)),
  ))
  const topicCorroboratesName = (symbol: string, nameTokens: Set<string>, topicIndex: number) => {
    if (!(flowIntent && !typeIntent) || nameTokens.size <= 1) return true
    // Preserve an explicitly named whole identifier, not a prefix or substring.
    // This retains lexical eligibility; it does not establish entity identity.
    if (topicInputs[topicIndex].names.has(symbol.toLowerCase())) return true
    const topicTokens = topics[topicIndex]
    // A single topic word cannot corroborate two similar name fragments.
    const matches = [...nameTokens].map(nameToken =>
      [...topicTokens].filter(topicToken => tokenMatches(nameToken, new Set([topicToken]))),
    )
    return matches.some((left, leftIndex) => left.some(leftWord =>
      matches.some((right, rightIndex) => rightIndex !== leftIndex && right.some(rightWord =>
        leftWord !== rightWord,
      )),
    ))
  }
  const topicMatches = new Map(ordered.map(item => {
    const nameTokens = new Set(conceptNameTokens(item.symbol))
    return [item, item.origin === "definition" && (!(flowIntent && !typeIntent) || diversityDefinitions.has(item))
      ? distinctive.flatMap((tokens, index) => tokens.some(token => tokenMatches(token, nameTokens))
        && topicCorroboratesName(item.symbol, nameTokens, index) ? [index] : [])
      : []] as const
  }))
  const pending = [...ordered]
  const selected: typeof ordered = []
  const represented = new Set<number>()
  while (pending.length && selected.length < count) {
    let best = 0
    let gain = 0
    if (selected.length) pending.forEach((item, index) => {
      const marginal = topicMatches.get(item)!.filter(topic => !represented.has(topic)).length
      if (marginal > gain) { best = index; gain = marginal }
    })
    const item = pending.splice(best, 1)[0]
    selected.push(item)
    for (const topic of topicMatches.get(item)!) represented.add(topic)
  }
  return selected
}

export function formatRepositoryNamespaceRoot(defaultRoot: string, repository: string, digest: string): string {
  const root = defaultRoot.trim().replace(/\/+$/, "")
  if (!root.startsWith("viking://")) throw new Error("OpenViking root must be a viking:// URI")
  if (!/^[a-f0-9]{12}$/.test(digest)) throw new Error("Repository namespace digest must be 12 lowercase hex characters")
  const separator = root.lastIndexOf("/")
  if (separator < "viking://".length) throw new Error("OpenViking root must have a parent collection")
  return `${root.slice(0, separator)}/code-sources/${repositoryNamespaceSlug(repository)}-${digest}`
}

export type ArchitectureStage =
  | "ingress"
  | "transport"
  | "consumer"
  | "adapter"
  | "persistence"
  | "observation"
  | "evaluation"
  | "diagnosis"
  | "optimization"

export type ArchitectureWindow = {
  repository_path?: string
  uri?: string
  citation_status?: string
  start?: number
  end?: number
  returned_range?: { start?: number; end?: number }
  content?: string
}

export type ArchitectureHandoffInput = {
  from: ArchitectureStage
  to: ArchitectureStage
}

export type ArchitectureEvidence = {
  stage: ArchitectureStage
  strength: "lead" | "observed" | "proven"
  basis: "path" | "symbol" | "call" | "schema" | "manifest"
  location: string
}

type ArchitectureStageCandidate = {
  name?: string
  path?: string
  score?: number
  relevance?: number
  matched_terms?: string[]
  [key: string]: unknown
}

type ArchitectureStageCandidatePool = {
  stage: ArchitectureStage
  candidates: ArchitectureStageCandidate[]
}

const ARCHITECTURE_STAGE_DEFINITIONS: Array<{
  stage: ArchitectureStage
  pattern: RegExp
  searchHint: string
}> = [
  { stage: "ingress", pattern: /\b(?:ingress|otlp|ingest(?:ion)?|collect(?:ion|or)?|receiver|webhook)\b|采集|接入|入口/i, searchHint: "ingress receiver ingest OTLP collect handler" },
  { stage: "transport", pattern: /\b(?:transport|queue|buffer|spool|stream|channel|eventlog)\b|传输|队列|缓冲|日志流/i, searchHint: "transport queue buffer spool stream append enqueue" },
  { stage: "consumer", pattern: /\b(?:consumer|processor|worker|drain|dispatch|poll|subscriber)\b|消费|处理器|工作线程/i, searchHint: "consumer processor worker drain dequeue poll read spool" },
  { stage: "adapter", pattern: /\b(?:adapter|plugin|integration|connector|aggregate|transform|normalize)\b|适配|插件|集成|聚合|转换/i, searchHint: "adapter aggregate transform normalize connector integration" },
  { stage: "persistence", pattern: /\b(?:persist(?:ence)?|storage|store|database|sqlite|prisma|repository|upsert|insert)\b|存储|持久化|数据库/i, searchHint: "persistence storage database prisma sqlite save upsert insert" },
  { stage: "observation", pattern: /\b(?:observation|observability|observe|dashboard|telemetry|metrics|traces)\b|观测|仪表盘|遥测/i, searchHint: "observation observability dashboard telemetry query" },
  { stage: "evaluation", pattern: /\b(?:evaluation|evaluate|evaluator|judge|benchmark|score)\b|评测|评估|评分/i, searchHint: "evaluation evaluator judge benchmark score execution" },
  { stage: "diagnosis", pattern: /\b(?:diagnosis|diagnose|detector|detection|ras|fault)\b|诊断|检测|故障/i, searchHint: "diagnosis detector detection RAS fault analyze" },
  { stage: "optimization", pattern: /\b(?:optimization|optimize|optimizer|suggestion|recommendation)\b|优化|建议|推荐/i, searchHint: "optimization optimizer suggestion recommendation improve" },
]

const ARCHITECTURE_STAGE_CODE_PATTERNS: Record<ArchitectureStage, RegExp> = {
  ingress: /\b(?:ingest|collect|receive|receiver|handle\s*otlp)\w*\b|采集|接收/i,
  transport: /\b(?:transport|queue|buffer|spool|channel|eventlog|enqueue|append)\w*\b|传输|队列|缓冲/i,
  consumer: /\b(?:consumer|consume|processor|process|worker|drain|dispatch|poll|subscribe)\w*\b|消费|处理器/i,
  adapter: /\b(?:adapter|adapt|aggregate|transform|normalize|convert|connector|integration)\w*\b|适配|聚合|转换/i,
  persistence: /\b(?:persist|storage|store|database|sqlite|prisma|repository|save|upsert|insert)\w*\b|存储|持久化|数据库/i,
  observation: /\b(?:observation|observability|observe|dashboard|telemetry|metric|query\s*trace)\w*\b|观测|仪表盘|遥测/i,
  evaluation: /\b(?:evaluation|evaluate|evaluator|judge|benchmark|score)\w*\b|评测|评估|评分/i,
  diagnosis: /\b(?:diagnosis|diagnose|detector|detect|analy[sz]e|fault)\w*\b|诊断|检测|故障/i,
  optimization: /\b(?:optimization|optimize|optimizer|suggest|recommend|improve)\w*\b|优化|建议|推荐/i,
}

const ARCHITECTURE_STAGE_ORDER: ArchitectureStage[] = [
  "ingress",
  "transport",
  "consumer",
  "adapter",
  "persistence",
  "observation",
  "evaluation",
  "diagnosis",
  "optimization",
]

const FLOW_BASE_STAGES: ArchitectureStage[] = ["ingress", "transport", "consumer", "adapter", "persistence"]

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function architectureStagesIn(value: string): ArchitectureStage[] {
  return ARCHITECTURE_STAGE_DEFINITIONS
    .filter((item) => item.pattern.test(value))
    .map((item) => item.stage)
}

export function architectureCoverageContract(
  query: string,
  requestedTopics: string[],
  maxTopics = 24,
  requestedHandoffs: ArchitectureHandoffInput[] = [],
  domain: "generic" | "telemetry" = "generic",
): ReturnType<typeof telemetryArchitectureCoverageContract> {
  if (domain === "telemetry") {
    return telemetryArchitectureCoverageContract(query, requestedTopics, maxTopics, requestedHandoffs)
  }
  // Topic evidence and graph relationships are generic. Do not synthesize
  // domain roles or a fixed topology from words such as queue or storage.
  const topics = unique(requestedTopics)
  return {
    architecture_domain: "generic",
    flow_requested: false,
    end_to_end_closure_required: false,
    mandatory_roles: [],
    mandatory_stages: [],
    mandatory_handoffs: [],
    ignored_requested_handoffs: requestedHandoffs.map(handoff => ({
      ...handoff, id: `${handoff.from}->${handoff.to}`, reason: "domain-profile-not-selected",
    })),
    normalized_path_requests: [],
    caller_covered_roles: [],
    caller_covered_stages: [],
    added_topics: [],
    compound_topics: [],
    effective_required_topics: topics,
    topic_capacity: maxTopics,
    capacity_exceeded: topics.length > maxTopics,
    overflow_topics: topics.slice(maxTopics),
    stage_search_hints: {},
    evidence_rule: "Retrieve only requested topics. No domain stages or topology are assumed; source must establish material behavior and directional relationships.",
  }
}

// Compatibility contract: selected explicitly, never by repository or keywords.
function telemetryArchitectureCoverageContract(
  query: string,
  requestedTopics: string[],
  maxTopics = 24,
  requestedHandoffs: ArchitectureHandoffInput[] = [],
) {
  const combined = `${query} ${requestedTopics.join(" ")}`
  const requestedStages = architectureStagesIn(combined)
  const explicitFlow = /\b(?:data\s*flow|pipeline|end[- ]to[- ]end)\b|数据流|全链路|端到端/i.test(combined)
  const telemetryPipeline = /\b(?:otlp|telemetry|queue|spool|eventlog|message\s*bus|observability)\b|采集|队列|消息总线|观测/i.test(combined)
  const acceptedRequestedHandoffs = requestedHandoffs.filter((handoff) =>
    telemetryPipeline && requestedStages.includes(handoff.from) && requestedStages.includes(handoff.to),
  )
  const ignoredRequestedHandoffs = requestedHandoffs
    .filter((handoff) => !acceptedRequestedHandoffs.includes(handoff))
    .map((handoff) => ({
      ...handoff,
      id: `${handoff.from}->${handoff.to}`,
      reason: telemetryPipeline ? "endpoint-not-requested" : "domain-not-telemetry",
    }))
  const protocolStages = telemetryPipeline ? requestedStages : []
  const inferredFlow = protocolStages.includes("ingress")
    && protocolStages.includes("persistence")
    && protocolStages.some((stage) => ["observation", "evaluation", "diagnosis", "optimization"].includes(stage))
  const flowRequested = inferredFlow || (
    explicitFlow
    && telemetryPipeline
    && protocolStages.includes("ingress")
    && protocolStages.includes("persistence")
  )
  const downstreamStages = ARCHITECTURE_STAGE_ORDER
    .filter((stage) => ["observation", "evaluation", "diagnosis", "optimization"].includes(stage))
    .filter((stage) => protocolStages.includes(stage))
  const acquisitionStageIndex = new Map(FLOW_BASE_STAGES.map((stage, index) => [stage, index]))
  const normalizedPathRequests = acceptedRequestedHandoffs
    .filter((handoff) => {
      const fromIndex = acquisitionStageIndex.get(handoff.from)
      const toIndex = acquisitionStageIndex.get(handoff.to)
      return fromIndex !== undefined && toIndex !== undefined && toIndex - fromIndex > 1
    })
    .map((handoff) => ({
      ...handoff,
      id: `${handoff.from}~>${handoff.to}`,
      via: FLOW_BASE_STAGES.slice(acquisitionStageIndex.get(handoff.from)!, acquisitionStageIndex.get(handoff.to)! + 1),
    }))
  const explicitHandoffs = acceptedRequestedHandoffs
    .filter((handoff) => !normalizedPathRequests.some((path) => path.from === handoff.from && path.to === handoff.to))
    .filter((handoff) => handoff.from !== handoff.to)
    .map((handoff) => ({ ...handoff, id: `${handoff.from}->${handoff.to}` }))
    .filter((handoff, index, rows) => rows.findIndex((item) => item.id === handoff.id) === index)
  const handoffStages = explicitHandoffs.flatMap((handoff) => [handoff.from, handoff.to])
  const pathStages = normalizedPathRequests.flatMap((path) => path.via)
  const inferredMandatoryStages = flowRequested
    ? unique([...FLOW_BASE_STAGES, ...downstreamStages])
    : protocolStages
  const mandatoryStages = ARCHITECTURE_STAGE_ORDER.filter((stage) =>
    inferredMandatoryStages.includes(stage) || handoffStages.includes(stage) || pathStages.includes(stage),
  )
  const topicStageMap = requestedTopics.map((topic) => ({
    topic,
    stages: telemetryPipeline ? architectureStagesIn(topic) : [],
  }))
  const callerCoveredStages = mandatoryStages.filter((stage) => topicStageMap.some((item) =>
    item.stages.length === 1 && item.stages[0] === stage,
  ))
  const addedTopics = mandatoryStages.filter((stage) => !callerCoveredStages.includes(stage))
  const effectiveTopics = unique([...requestedTopics, ...addedTopics])
  const acquisitionHandoffs = flowRequested
    ? FLOW_BASE_STAGES.slice(1).map((to, index) => ({
        from: FLOW_BASE_STAGES[index],
        to,
        id: `${FLOW_BASE_STAGES[index]}->${to}`,
      }))
    : normalizedPathRequests.flatMap((path) => path.via.slice(1).map((to, index) => ({
        from: path.via[index],
        to,
        id: `${path.via[index]}->${to}`,
      })))
  const relationshipRequested = /\b(?:relationship|handoff)\b|\bfrom\b.+\bto\b|关系|交接/i.test(combined)
  const focusedHandoffs = !flowRequested && relationshipRequested && mandatoryStages.length === 2
    ? [{ from: mandatoryStages[0], to: mandatoryStages[1], id: `${mandatoryStages[0]}->${mandatoryStages[1]}` }]
    : []
  const handoffs = [...acquisitionHandoffs, ...focusedHandoffs, ...explicitHandoffs]
    .filter((handoff, index, rows) => rows.findIndex((item) => item.id === handoff.id) === index)
  return {
    architecture_domain: "telemetry",
    flow_requested: flowRequested,
    end_to_end_closure_required: handoffs.length > 0,
    mandatory_roles: mandatoryStages,
    mandatory_stages: mandatoryStages,
    mandatory_handoffs: handoffs,
    ignored_requested_handoffs: ignoredRequestedHandoffs,
    normalized_path_requests: normalizedPathRequests,
    caller_covered_roles: callerCoveredStages,
    caller_covered_stages: callerCoveredStages,
    added_topics: addedTopics,
    compound_topics: topicStageMap.filter((item) => item.stages.length > 1),
    effective_required_topics: effectiveTopics,
    topic_capacity: maxTopics,
    capacity_exceeded: effectiveTopics.length > maxTopics,
    overflow_topics: effectiveTopics.slice(maxTopics),
    stage_search_hints: Object.fromEntries(
      mandatoryStages.map((stage) => [stage, ARCHITECTURE_STAGE_DEFINITIONS.find((item) => item.stage === stage)!.searchHint]),
    ),
    evidence_rule: "Each stage needs an observed source range. Only mandatory_handoffs require concrete executable read/write/call evidence; downstream stages are peers unless an explicit handoff says otherwise. Comments, names, schemas, and graph edges are leads only.",
  }
}

export function selectArchitectureStageCandidates(pools: ArchitectureStageCandidatePool[], limit = 6) {
  const byName = new Map<string, { candidate: ArchitectureStageCandidate; stages: Set<ArchitectureStage> }>()
  for (const pool of pools) {
    for (const candidate of pool.candidates) {
      const name = String(candidate.name ?? "").trim()
      if (!name || !Array.isArray(candidate.matched_terms) || candidate.matched_terms.length === 0) continue
      const key = name.toLowerCase()
      const existing = byName.get(key)
      if (existing) {
        existing.stages.add(pool.stage)
        if (Number(candidate.score ?? 0) > Number(existing.candidate.score ?? 0)) existing.candidate = candidate
      } else {
        byName.set(key, { candidate, stages: new Set([pool.stage]) })
      }
    }
  }

  const requiredStages = unique(pools.map((pool) => pool.stage))
  const uncovered = new Set(requiredStages)
  const selected: Array<ArchitectureStageCandidate & { covered_stages: ArchitectureStage[] }> = []
  while (selected.length < limit && uncovered.size > 0) {
    const next = [...byName.values()]
      .filter((entry) => !selected.some((item) => String(item.name).toLowerCase() === String(entry.candidate.name).toLowerCase()))
      .map((entry) => ({
        ...entry,
        newCoverage: [...entry.stages].filter((stage) => uncovered.has(stage)),
      }))
      .filter((entry) => entry.newCoverage.length > 0)
      .sort((left, right) =>
        right.newCoverage.length - left.newCoverage.length
          || Number(right.candidate.relevance ?? 0) - Number(left.candidate.relevance ?? 0)
          || Number(right.candidate.score ?? 0) - Number(left.candidate.score ?? 0)
          || String(left.candidate.name).localeCompare(String(right.candidate.name)),
      )[0]
    if (!next) break
    selected.push({ ...next.candidate, covered_stages: [...next.stages] })
    for (const stage of next.stages) uncovered.delete(stage)
  }
  return {
    selected,
    required_stages: requiredStages,
    covered_stages: requiredStages.filter((stage) => !uncovered.has(stage)),
    uncovered_stages: requiredStages.filter((stage) => uncovered.has(stage)),
    candidate_count: byName.size,
    limit,
  }
}

function executableText(value: string): string {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+:\s*/, "").replace(/\s*(?:\/\/|#).*$/, ""))
    .filter((line) => line.trim() && !/^\s*\*/.test(line))
    .join("\n")
}

function structuralText(value: string): string {
  let result = ""
  let quote: "'" | '"' | "`" | undefined
  let escaped = false
  for (const character of value) {
    if (quote) {
      if (escaped) {
        escaped = false
      } else if (character === "\\") {
        escaped = true
      } else if (character === quote) {
        quote = undefined
      } else if (character === "\n" && quote !== "`") {
        quote = undefined
        result += character
      }
      continue
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character
      continue
    }
    result += character
  }
  return result
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
}

function windowLocation(window: ArchitectureWindow): string | undefined {
  const path = window.repository_path ?? window.uri
  if (!path) return undefined
  const start = window.returned_range?.start ?? window.start
  const end = window.returned_range?.end ?? window.end
  return start ? `${path}:${start}${end && end !== start ? `-${end}` : ""}` : path
}

export function isCodeSourcePath(path: string): boolean {
  const value = String(path ?? "").split(/[?#]/, 1)[0].toLowerCase()
  return /\.(?:[cm]?[jt]sx?|py|pyi|rs|go|java|kt|kts|scala|rb|php|swift|cs|fs|fsx|c|cc|cpp|cxx|cu|cuh|hip|h|hh|hpp|hxx|m|mm|ex|exs|erl|hrl|clj|cljs|cljc|groovy|dart|lua|r|sql|prisma|proto|graphql|gql|sh|bash|zsh|fish|ps1|psm1|psd1|vue|svelte)$/.test(value)
}

const ARCHITECTURE_DECLARATION_KINDS = new Set([
  "function", "method", "class", "struct", "interface", "enum", "trait",
])

// Graph declarations are navigation candidates, not proof of source behavior.
// Keep the old name-only route for metadata-poor graphs; relax casing only
// when declaration metadata and a bounded code locator are available.
export function architectureSeedNameEligible(input: {
  name: string; kind?: unknown; file: string; line?: unknown
  origin?: unknown; callable?: unknown; callableClass?: unknown
}): boolean {
  const legacyFunction = /^(?:append|build|consume|create|evaluate|get|handle|ingest|load|parse|process|read|register|resolve|run|save|start|write)[A-Z][A-Za-z0-9_$]*$/.test(input.name)
  if ((/^[A-Z][A-Za-z0-9_$]*$/.test(input.name) || legacyFunction)
    && !/^[A-Z0-9_$]+$/.test(input.name)) return true
  const kind = String(input.kind ?? "").trim().toLowerCase()
    .replace(/[_ -](?:definition|declaration)$/, "")
  const file = input.file.replace(/\\/g, "/").replace(/^\.\//, "")
  const astDeclaration = input.origin === "ast"
    && (input.callable === true || input.callableClass === true)
  return (ARCHITECTURE_DECLARATION_KINDS.has(kind) || astDeclaration)
    && /^[\p{L}_$][\p{L}\p{N}\p{M}_$]*$/u.test(input.name)
    && Number.isInteger(input.line) && Number(input.line) > 0
    && Boolean(file) && !/^[\/]|[:\x00-\x1f?#]/.test(file)
    && !file.split("/").some((part) => !part || part === "." || part === "..")
    && isCodeSourcePath(file)
}

export function isImplementationSourcePath(path: string): boolean {
  const value = String(path ?? "").split(/[?#]/, 1)[0].toLowerCase()
  return !/(?:^|\/)(?:tests?|specs?)(?:\/|$)|(?:^|[_.-])test(?:[_.-]|$)|\.spec\./.test(value)
    && isCodeSourcePath(value)
}

export function isArchitectureEvidencePath(path: string): boolean {
  const value = String(path ?? "").split(/[?#]/, 1)[0].replace(/\\/g, "/").toLowerCase()
  if (isImplementationSourcePath(value)) return true
  return /(?:^|\/)(?:package\.json|pyproject\.toml|cargo\.toml|go\.mod|dockerfile|compose\.ya?ml|docker-compose\.ya?ml)$/.test(value)
}

function isArchitectureSourceWindow(window: ArchitectureWindow): boolean {
  return isArchitectureEvidencePath(String(window.repository_path ?? window.uri ?? ""))
}

function architectureStageEvidence(stage: ArchitectureStage, window: ArchitectureWindow, code?: string): ArchitectureEvidence[] {
  const path = String(window.repository_path ?? window.uri ?? "").replace(/\\/g, "/").toLowerCase()
  const location = windowLocation(window)
  if (!location) return []
  const definition = ARCHITECTURE_STAGE_DEFINITIONS.find((item) => item.stage === stage)!
  const structure = structuralText(code ?? executableText(String(window.content ?? "")))
  const configurationLike = /\.(?:json|toml|ya?ml|prisma|sql|proto|graphql|gql)$/.test(path)
  if (configurationLike) {
    const searchable = `${path}\n${structure}`
    if (!definition.pattern.test(searchable)) return []
    return [{
      stage,
      strength: "lead",
      basis: /\.(?:prisma|sql|proto|graphql|gql)$/.test(path) ? "schema" : "manifest",
      location,
    }]
  }

  let pathMatch = false
  let structureMatch = false
  if (stage === "ingress") {
    const endpointPath = /\/api\/(?:.*\/)?(?:ingest|otel)(?:\/.*)?\/route\.[^/]+$/.test(path)
    const receiverPath = /(?:^|\/)(?:ingress|receiver|collector)(?:[./-]|$)/.test(path)
    pathMatch = endpointPath || receiverPath
    structureMatch = ARCHITECTURE_STAGE_CODE_PATTERNS[stage].test(structure)
    const exportedEndpoint = endpointPath && /\b(?:get|post|put|patch|delete|options)\b/i.test(structure)
    if (exportedEndpoint) structureMatch = true
  } else if (stage === "transport") {
    const transportPattern = /\b(?:transport|queue|buffer|spool|channel|eventlog)\b|传输|队列|缓冲|日志流/i
    pathMatch = transportPattern.test(path)
    structureMatch = ARCHITECTURE_STAGE_CODE_PATTERNS[stage].test(structure)
  } else if (
    stage === "observation"
    && /(?:^|\/)(?:ingest|ingestion|collector|receiver|otel-consumer|otel)(?:\/|$)/.test(path)
    && !/(?:dashboard|observab|metrics?|analytics|query|report)/.test(path)
  ) {
    structureMatch = ARCHITECTURE_STAGE_CODE_PATTERNS[stage].test(structure)
  } else {
    pathMatch = definition.pattern.test(path)
    structureMatch = ARCHITECTURE_STAGE_CODE_PATTERNS[stage].test(structure)
  }
  const evidence: ArchitectureEvidence[] = []
  if (pathMatch) evidence.push({ stage, strength: "lead", basis: "path", location })
  if (structureMatch) evidence.push({ stage, strength: "observed", basis: "symbol", location })
  return evidence
}

function architectureStageMatches(stage: ArchitectureStage, window: ArchitectureWindow, code?: string): boolean {
  return architectureStageEvidence(stage, window, code).some((evidence) => evidence.strength !== "lead")
}

const HANDOFF_CALL_NAMES: Record<string, RegExp> = {
  "ingress->transport": /^(?:append|write|enqueue|push|emit|publish|spool|buffer)/i,
  "transport->consumer": /^(?:read|consume|drain|dequeue|poll|scan|subscribe|load)/i,
  "consumer->adapter": /^(?:adapt|aggregate|transform|normalize|convert)/i,
  "adapter->persistence": /^(?:save|persist|upsert|insert|transaction|createMany)/i,
  "persistence->observation": /^(?:findMany|findUnique|query|select|load|read)/i,
  "observation->evaluation": /^(?:evaluate|score|judge|benchmark|runEvaluation)/i,
  "evaluation->diagnosis": /^(?:diagnose|detect|analy[sz]e|classify|review)/i,
  "diagnosis->optimization": /^(?:optimize|suggest|recommend|improve|generateSuggestion)/i,
}

const HANDOFF_GAP_CALL_HINTS: Record<string, RegExp> = {
  "ingress->transport": /append|write|enqueue|push|emit|publish|spool|buffer/i,
  "transport->consumer": /read|consume|drain|dequeue|poll|scan|subscribe|load/i,
  "consumer->adapter": /adapt|aggregate|transform|normalize|convert/i,
  "adapter->persistence": /save|persist|upsert|insert|transaction/i,
  "persistence->observation": /find|query|select|load|read/i,
  "observation->evaluation": /evaluate|score|judge|benchmark/i,
  "evaluation->diagnosis": /diagnose|detect|analy[sz]e|classify|review/i,
  "diagnosis->optimization": /optimize|suggest|recommend|improve/i,
}

const HANDOFF_GAP_FALLBACKS: Record<string, string> = {
  "ingress->transport": "append",
  "transport->consumer": "read",
  "consumer->adapter": "aggregate(",
  "adapter->persistence": "upsert",
  "persistence->observation": "findMany",
  "observation->evaluation": "evaluate",
  "evaluation->diagnosis": "diagnose",
  "diagnosis->optimization": "recommend",
}

const READBACK_HANDOFFS = new Set(["transport->consumer", "persistence->observation"])

const NON_LINK_CALLS = new Set([
  "if", "for", "while", "switch", "catch", "return", "throw", "describe", "it", "test",
  "map", "filter", "reduce", "foreach", "log", "warn", "error", "string", "number", "boolean",
])

function calledIdentifiers(code: string): Set<string> {
  const result = new Set<string>()
  for (const match of code.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1]
    if (name.length >= 4 && !NON_LINK_CALLS.has(name.toLowerCase())) result.add(name)
  }
  return result
}

function definedIdentifiers(code: string): Set<string> {
  const result = new Set<string>()
  const patterns = [
    /\b(?:function|class|interface|def|fn)\s+([A-Za-z_$][\w$]*)/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g,
  ]
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) result.add(match[1])
  }
  return result
}

function invokedIdentifiers(code: string): Set<string> {
  const result = calledIdentifiers(code)
  for (const definition of definedIdentifiers(code)) result.delete(definition)
  return result
}

function handoffActionSymbols(handoffId: string, calls: Set<string>, code: string): string[] {
  const pattern = HANDOFF_CALL_NAMES[handoffId] ?? /^(?:call|read|write|send|receive|handle|process)/i
  const symbols = [...calls].filter((name) => pattern.test(name)).sort()
  if (
    handoffId === "adapter->persistence"
    && /\bprisma\.[A-Za-z_$][\w$]*\.(?:create|update|upsert|createMany)\s*\(/i.test(code)
  ) symbols.push("prisma-write")
  return unique(symbols)
}

function sharedIdentifiers(left: Set<string>, right: Set<string>): string[] {
  return [...left].filter((name) => right.has(name)).sort()
}

export function planArchitectureGapSearches(
  contract: ReturnType<typeof architectureCoverageContract>,
  coverage: ReturnType<typeof evaluateArchitectureCoverage>,
  windows: ArchitectureWindow[],
  maxSearches = 2,
) {
  const prepared = windows.filter(isArchitectureSourceWindow).map((window, index) => {
    const code = executableText(String(window.content ?? ""))
    return {
      index,
      window,
      searchable: `${window.repository_path ?? window.uri ?? ""}\n${code}`,
      calls: invokedIdentifiers(code),
      definitions: definedIdentifiers(code),
    }
  })
  const knownDefinitions = new Set(prepared.flatMap((item) => [...item.definitions]))
  return coverage.unproven_handoffs.slice(0, Math.max(0, maxSearches)).map((handoffId) => {
    const handoff = contract.mandatory_handoffs.find((item) => item.id === handoffId)!
    const callOwner = READBACK_HANDOFFS.has(handoff.id) ? handoff.to : handoff.from
    const hint = HANDOFF_GAP_CALL_HINTS[handoff.id]
    const candidates = prepared
      .filter((item) => architectureStageMatches(callOwner, item.window, item.code))
      .flatMap((item) => [...item.calls].map((name) => ({
        name,
        score: (hint?.test(name) ? 10 : 0)
          + (architectureStageMatches(handoff.from, item.window, item.code)
            && architectureStageMatches(handoff.to, item.window, item.code) ? 2 : 0)
          + (knownDefinitions.has(name) ? -20 : 0),
        window_index: item.index,
      })))
      .filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score
        || left.window_index - right.window_index
        || left.name.localeCompare(right.name))
    const selected = candidates[0]
    const fallbackScope = prepared.find((item) => architectureStageMatches(callOwner, item.window, item.code))?.window.uri
    return {
      handoff: handoff.id,
      from: handoff.from,
      to: handoff.to,
      pattern: selected?.name ?? HANDOFF_GAP_FALLBACKS[handoff.id] ?? handoff.to,
      origin: selected ? "observed-call" : "handoff-action-fallback",
      scope_uri: selected ? undefined : fallbackScope,
    }
  })
}

export function evaluateArchitectureCoverage(contract: ReturnType<typeof architectureCoverageContract>, windows: ArchitectureWindow[]) {
  const prepared = windows.filter(isArchitectureSourceWindow).map((window) => {
    const code = executableText(String(window.content ?? ""))
    return {
      window,
      location: windowLocation(window),
      code,
      searchable: `${window.repository_path ?? window.uri ?? ""}\n${code}`,
      calls: invokedIdentifiers(code),
      definitions: definedIdentifiers(code),
    }
  })
  const stages = contract.mandatory_stages.map((stage) => {
    const evidenceDetails = prepared.flatMap((item) => architectureStageEvidence(stage, item.window, item.code))
    const observed = evidenceDetails.filter((evidence) => evidence.strength !== "lead")
    return {
      stage,
      status: observed.length ? "observed" : "missing",
      evidence: unique(observed.map((evidence) => evidence.location)).slice(0, 3),
      lead_evidence: unique(evidenceDetails.filter((evidence) => evidence.strength === "lead").map((evidence) => evidence.location)).slice(0, 3),
      evidence_details: evidenceDetails.slice(0, 6),
    }
  })
  const handoffs = contract.mandatory_handoffs.map((handoff) => {
    const direct = prepared
      .filter((item) => architectureStageMatches(handoff.from, item.window, item.code)
        && architectureStageMatches(handoff.to, item.window, item.code)
        && handoffActionSymbols(handoff.id, item.calls, item.code).length > 0)
      .map((item) => ({
        location: item.location,
        symbol: handoffActionSymbols(handoff.id, item.calls, item.code)[0],
      }))
      .filter((item) => item.location)
    const fromWindows = prepared.filter((item) => architectureStageMatches(handoff.from, item.window, item.code))
    const toWindows = prepared.filter((item) => architectureStageMatches(handoff.to, item.window, item.code))
    const crossWindow: Array<{
      symbol: string
      call_direction: "from-to" | "to-from-read"
      from_evidence?: string
      link_evidence?: string
      to_evidence?: string
    }> = []
    for (const fromWindow of fromWindows) {
      for (const toWindow of toWindows) {
        if (fromWindow === toWindow) continue
        for (const symbol of sharedIdentifiers(fromWindow.calls, toWindow.definitions)
          .filter((name) => handoffActionSymbols(handoff.id, new Set([name]), fromWindow.code).length > 0)) {
          crossWindow.push({
            symbol,
            call_direction: "from-to",
            from_evidence: fromWindow.location,
            link_evidence: `${fromWindow.location ?? "unknown"} calls ${symbol}`,
            to_evidence: toWindow.location,
          })
        }
        if (READBACK_HANDOFFS.has(handoff.id)) {
          for (const symbol of sharedIdentifiers(toWindow.calls, fromWindow.definitions)
            .filter((name) => handoffActionSymbols(handoff.id, new Set([name]), toWindow.code).length > 0)) {
            crossWindow.push({
              symbol,
              call_direction: "to-from-read",
              from_evidence: fromWindow.location,
              link_evidence: `${toWindow.location ?? "unknown"} calls ${symbol}`,
              to_evidence: toWindow.location,
            })
          }
        }
      }
    }
    const crossProof = crossWindow[0]
    const endpointsObserved = stages.some((item) => item.stage === handoff.from && item.status === "observed")
      && stages.some((item) => item.stage === handoff.to && item.status === "observed")
    return {
      ...handoff,
      status: direct.length || crossProof ? "proven" : endpointsObserved ? "candidate" : "missing",
      evidence: crossProof
        ? unique([crossProof.from_evidence, crossProof.link_evidence, crossProof.to_evidence].filter(Boolean)).slice(0, 3)
        : unique(direct.map((item) => item.location).filter(Boolean)).slice(0, 3),
      from_evidence: crossProof?.from_evidence ?? direct[0]?.location,
      link_evidence: crossProof?.link_evidence ?? direct[0]?.location,
      to_evidence: crossProof?.to_evidence ?? direct[0]?.location,
      linked_symbol: crossProof?.symbol ?? direct[0]?.symbol,
      call_direction: crossProof?.call_direction ?? (direct.length ? "same-window" : undefined),
      proof: crossProof
        ? {
            basis: "cross-window-call-definition",
            symbol: crossProof.symbol,
            caller: crossProof.call_direction === "from-to" ? crossProof.from_evidence : crossProof.to_evidence,
            callee: crossProof.call_direction === "from-to" ? crossProof.to_evidence : crossProof.from_evidence,
            direction: crossProof.call_direction,
          }
        : direct.length
          ? {
              basis: "same-window-call",
              symbol: direct[0].symbol,
              caller: direct[0].location,
              callee: direct[0].location,
              direction: "from-to",
            }
          : undefined,
      rule: "candidate means both stages were observed but their directional handoff was not proven",
    }
  })
  const missingStages = stages.filter((item) => item.status === "missing").map((item) => item.stage)
  const unprovenHandoffs = handoffs.filter((item) => item.status !== "proven").map((item) => item.id)
  return {
    architecture_domain: contract.architecture_domain,
    evidence_model: "typed-v1",
    stages,
    handoffs,
    missing_stages: missingStages,
    unproven_handoffs: unprovenHandoffs,
    closed: missingStages.length === 0 && unprovenHandoffs.length === 0,
  }
}

export function architectureClaimBoundary(coverage: ReturnType<typeof evaluateArchitectureCoverage>) {
  const verifiedClaims = [
    ...coverage.stages
      .filter((stage) => stage.status === "observed")
      .map((stage) => ({
        id: `stage:${stage.stage}`,
        kind: "stage-observed",
        claim: `${stage.stage} implementation is observed`,
        evidence: stage.evidence,
      })),
    ...coverage.handoffs
      .filter((handoff) => handoff.status === "proven")
      .map((handoff) => ({
        id: `handoff:${handoff.id}`,
        kind: "handoff-proven",
        claim: `${handoff.id} is proven by a directed call`,
        evidence: handoff.evidence,
        proof: handoff.proof,
      })),
  ]
  const inferenceOnlyClaims = [
    ...coverage.stages
      .filter((stage) => stage.status !== "observed" && stage.lead_evidence.length > 0)
      .map((stage) => ({
        id: `stage:${stage.stage}`,
        kind: "stage-lead-only",
        claim: `${stage.stage} has routing leads but no observed implementation`,
        evidence: stage.lead_evidence,
      })),
    ...coverage.handoffs
      .filter((handoff) => handoff.status !== "proven")
      .map((handoff) => ({
        id: `handoff:${handoff.id}`,
        kind: "handoff-unproven",
        claim: `${handoff.id} is not proven by a directed call`,
        evidence: handoff.evidence,
      })),
  ]
  return {
    verified_claims: verifiedClaims,
    inference_only_claims: inferenceOnlyClaims,
    forbidden_flow_claims: coverage.unproven_handoffs,
  }
}

export function isAuxiliaryArchitectureWindowPath(file: string): boolean {
  return /(?:^|\/)(?:bench|benches|benchmarks?|examples?|samples?|demos?|docs?|mock|mocks|fixtures?|tests?|__tests__|unit_tests|third_party|vendor)(?:\/|$)|(?:^|\/)_[^/]+|(?:_bench|_example|debug_dump)\.[^/]+/i.test(
    String(file ?? "").replace(/\\/g, "/"),
  )
}

export function isUiPresentationPath(file: string): boolean {
  return /(?:^|\/)(?:components|providers|locales|styles|assets)(?:\/|$)|page\.tsx$/i.test(
    String(file ?? "").replace(/\\/g, "/"),
  )
}

export function isSecondarySubsystemPath(file: string): boolean {
  return /(?:^|\/)(?:frontend|tui|tools|integrations|scripts|skills|deploy|extensions|plugins|addons|im_platforms)(?:\/|$)/i.test(
    String(file ?? "").replace(/\\/g, "/"),
  )
}

export function compactArchitectureEvidenceWindows(
  windows: ArchitectureWindow[],
  maxWindows = 8,
  maxLines = 40,
  maxContentChars = 12000,
) {
  const selected = windows.slice(0, maxWindows)
  let remainingChars = maxContentChars
  return selected.map((window, index) => {
    const lines = String(window.content ?? "").split(/\r?\n/)
    const remainingWindows = selected.length - index
    const charAllowance = Math.max(400, Math.floor(remainingChars / Math.max(1, remainingWindows)))
    const excerpt: string[] = []
    for (const line of lines.slice(0, maxLines)) {
      if (excerpt.length > 0 && excerpt.join("\n").length + line.length + 1 > charAllowance) break
      excerpt.push(line)
    }
    remainingChars = Math.max(0, remainingChars - excerpt.join("\n").length)
    if (excerpt.length === lines.length) return window
    const parsedEnd = excerpt.at(-1)?.match(/^\s*(\d+):/)?.[1]
    const end = Number(parsedEnd ?? window.returned_range?.start ?? window.start ?? 1)
    return {
      ...window,
      excerpted_from_range: window.returned_range ?? { start: window.start, end: window.end },
      returned_range: { start: window.returned_range?.start ?? window.start, end },
      end,
      content: excerpt.join("\n"),
      excerpted: true,
    }
  })
}

export function fitArchitectureAnswerPacket(packet: Record<string, any>, requestedChars: number, reserveChars = 700) {
  let result = { ...packet, answer_packet: packet.answer_packet ? { ...packet.answer_packet } : undefined }
  let passes = 0
  while (JSON.stringify(result).length + reserveChars > requestedChars && passes < 4) {
    const windows = result.answer_packet?.source_windows ?? []
    if (windows.length === 0) break
    const currentContentChars = windows.reduce(
      (total: number, window: ArchitectureWindow) => total + String(window.content ?? "").length,
      0,
    )
    const overheadChars = JSON.stringify(result).length - currentContentChars
    const targetContentChars = Math.max(windows.length * 400, requestedChars - reserveChars - overheadChars)
    const compacted = compactArchitectureEvidenceWindows(
      windows,
      windows.length,
      Math.max(8, 20 - passes * 4),
      targetContentChars,
    )
    const nextContentChars = compacted.reduce(
      (total: number, window: ArchitectureWindow) => total + String(window.content ?? "").length,
      0,
    )
    if (nextContentChars >= currentContentChars) break
    result = { ...result, answer_packet: { ...result.answer_packet, source_windows: compacted } }
    passes += 1
  }
  if (result.answer_packet?.source_windows) {
    result = {
      ...result,
      answer_packet: {
        ...result.answer_packet,
        source_windows: result.answer_packet.source_windows.map((window: ArchitectureWindow) => ({
          repository_path: window.repository_path,
          citation_status: window.citation_status,
          returned_range: window.returned_range ?? { start: window.start, end: window.end },
          content: window.content,
        })),
      },
    }
  }
  return { packet: result, compacted: passes > 0, passes }
}

export function prioritizeArchitectureEvidenceWindows(
  contract: ReturnType<typeof architectureCoverageContract>,
  windows: ArchitectureWindow[],
  limit = 8,
  preferredUris: string[] = [],
  reservedUris: string[] = [],
  requiredTopics: string[] = [],
) {
  const fullCoverage = evaluateArchitectureCoverage(contract, windows)
  const provenEvidence = new Map(
    fullCoverage.handoffs
      .filter((handoff) => handoff.status === "proven")
      .map((handoff) => [handoff.id, handoff.evidence ?? []]),
  )
  const remaining = deduplicateOverlappingArchitectureWindows(windows.filter(isArchitectureSourceWindow)).map((window, index) => {
    const filePath = String(window.repository_path ?? window.uri ?? "")
    return {
      window,
      index,
      auxiliary: isAuxiliaryArchitectureWindowPath(filePath),
      uiPresentation: isUiPresentationPath(filePath),
      secondary: isSecondarySubsystemPath(filePath),
      stages: contract.mandatory_stages.filter((stage) => architectureStageMatches(stage, window)),
      handoffs: contract.mandatory_handoffs.filter((handoff) => {
        const code = executableText(String(window.content ?? ""))
        const direct = architectureStageMatches(handoff.from, window, code)
          && architectureStageMatches(handoff.to, window, code)
          && handoffActionSymbols(handoff.id, invokedIdentifiers(code), code).length > 0
        const location = windowLocation(window)
        const crossWindowWitness = Boolean(location && (provenEvidence.get(handoff.id) ?? [])
          .some((evidence) => evidence === location || String(evidence).startsWith(`${location} calls `)))
        return direct || crossWindowWitness
      }).map((handoff) => handoff.id),
    }
  })
  const uncovered = new Set(contract.mandatory_stages)
  const uncoveredHandoffs = new Set(contract.mandatory_handoffs.map((handoff) => handoff.id))
  const selected: typeof remaining = []
  const preferred = new Set(preferredUris.map((uri) => String(uri).replace(/\\/g, "/").toLowerCase()))
  const reserved = new Set(reservedUris.map((uri) => String(uri).replace(/\\/g, "/").toLowerCase()))

  // A topic-rescue window is useful only after the final packet still retains the
  // executable evidence for every handoff already found by the bounded retrieval.
  // Preserve unique handoff witnesses first so compaction cannot turn a proven
  // relation into an unsupported claim.
  for (const handoff of contract.mandatory_handoffs) {
    const evidence = provenEvidence.get(handoff.id) ?? []
    const witnesses = remaining
      .filter((candidate) => {
        const location = windowLocation(candidate.window)
        return Boolean(location && evidence.includes(location))
      })
      .sort((left, right) => left.index - right.index)
    if (witnesses.length === 0 || selected.length + witnesses.length > limit) continue
    for (const witness of witnesses) {
      const candidateIndex = remaining.indexOf(witness)
      if (candidateIndex >= 0) remaining.splice(candidateIndex, 1)
      selected.push(witness)
      for (const stage of witness.stages) uncovered.delete(stage)
      for (const witnessedHandoff of witness.handoffs) uncoveredHandoffs.delete(witnessedHandoff)
    }
    uncoveredHandoffs.delete(handoff.id)
  }
  while (selected.length < limit && uncoveredHandoffs.size > 0) {
    const candidates = remaining
      .map((candidate, index) => ({
        index,
        coverage: candidate.handoffs.filter((handoff) => uncoveredHandoffs.has(handoff)).length,
      }))
      .filter((candidate) => candidate.coverage > 0)
      .sort((left, right) => right.coverage - left.coverage || remaining[left.index].index - remaining[right.index].index)
    if (candidates.length === 0) break
    const [next] = remaining.splice(candidates[0].index, 1)
    selected.push(next)
    for (const stage of next.stages) uncovered.delete(stage)
    for (const handoff of next.handoffs) uncoveredHandoffs.delete(handoff)
  }
  // After preserving executable handoff witnesses, reserve most remaining
  // capacity for distinct requested concerns. Keep up to two definition slots
  // so graph anchors used to route the packet are not discarded wholesale.
  const topicSlotLimit = Math.max(0, limit - selected.length - Math.min(2, reserved.size))
  const orderedTopics = [...new Set(requiredTopics.map((topic) => topic.trim()).filter(Boolean))]
    .sort((left, right) => {
      const risk = (value: string) => /\b(?:risks?|limitations?|todo|errors?|failure|concurrency|unsafe)\b|风险|限制|错误|并发/i.test(value) ? 1 : 0
      return risk(right) - risk(left)
    })
  let topicSlotsUsed = 0
  for (const topic of orderedTopics) {
    if (selected.length >= limit || topicSlotsUsed >= topicSlotLimit) break
    const alreadyCovered = selected.some((candidate) =>
      evaluateAtomicTopicCoverage(topic, [
        `${candidate.window.repository_path ?? candidate.window.uri ?? ""}\n${candidate.window.content ?? ""}`,
      ]).supported_clauses.length > 0,
    )
    if (alreadyCovered) continue
    const ranked = remaining
      .map((candidate, index) => {
        const coverage = evaluateAtomicTopicCoverage(topic, [
          `${candidate.window.repository_path ?? candidate.window.uri ?? ""}\n${candidate.window.content ?? ""}`,
        ])
        const uri = String(candidate.window.uri ?? candidate.window.repository_path ?? "").replace(/\\/g, "/").toLowerCase()
        return {
          index,
          score: coverage.supported_clauses.length * 4
            + (preferred.has(uri) ? 2 : 0)
            + (reserved.has(uri) ? 1 : 0)
            - (reserved.has(uri) ? 0 : (candidate.auxiliary ? 10 : 0) + (candidate.uiPresentation ? 2 : 0) + (candidate.secondary ? 1 : 0)),
        }
      })
      .filter((candidate) => candidate.score > 0)
      .sort((left, right) => right.score - left.score || remaining[left.index].index - remaining[right.index].index)
    if (ranked.length === 0) continue
    const [next] = remaining.splice(ranked[0].index, 1)
    selected.push(next)
    topicSlotsUsed += 1
    for (const stage of next.stages) uncovered.delete(stage)
    for (const handoff of next.handoffs) uncoveredHandoffs.delete(handoff)
  }
  // Definition supplements cost explicit read budget and are the only source
  // verification for otherwise graph-only anchors. Retain them before broad
  // canonical/topic preferences so those reads cannot be discarded immediately.
  for (let index = 0; index < remaining.length && selected.length < limit;) {
    const candidate = remaining[index]
    const uri = String(candidate.window.uri ?? candidate.window.repository_path ?? "").replace(/\\/g, "/").toLowerCase()
    if (!reserved.has(uri)) {
      index++
      continue
    }
    selected.push(candidate)
    remaining.splice(index, 1)
    for (const stage of candidate.stages) uncovered.delete(stage)
    for (const handoff of candidate.handoffs) uncoveredHandoffs.delete(handoff)
  }
  for (const allowAuxiliary of [false, true]) {
    for (let index = 0; index < remaining.length && selected.length < limit;) {
      const candidate = remaining[index]
      const uri = String(candidate.window.uri ?? candidate.window.repository_path ?? "").replace(/\\/g, "/").toLowerCase()
      if (!preferred.has(uri) || candidate.auxiliary !== allowAuxiliary) {
        index++
        continue
      }
      selected.push(candidate)
      remaining.splice(index, 1)
      for (const stage of candidate.stages) uncovered.delete(stage)
      for (const handoff of candidate.handoffs) uncoveredHandoffs.delete(handoff)
    }
  }
  const selectedFiles = new Set(
    selected.map((item) => String(item.window.repository_path ?? item.window.uri ?? "").replace(/\\/g, "/").toLowerCase()),
  )
  while (selected.length < limit && remaining.length > 0) {
    remaining.sort((left, right) => {
      const leftHandoffCoverage = left.handoffs.filter((handoff) => uncoveredHandoffs.has(handoff)).length
      const rightHandoffCoverage = right.handoffs.filter((handoff) => uncoveredHandoffs.has(handoff)).length
      const leftCoverage = left.stages.filter((stage) => uncovered.has(stage)).length
      const rightCoverage = right.stages.filter((stage) => uncovered.has(stage)).length
      const leftDup = selectedFiles.has(String(left.window.repository_path ?? left.window.uri ?? "").replace(/\\/g, "/").toLowerCase()) ? 1 : 0
      const rightDup = selectedFiles.has(String(right.window.repository_path ?? right.window.uri ?? "").replace(/\\/g, "/").toLowerCase()) ? 1 : 0
      return (rightHandoffCoverage * 3 + rightCoverage) - (leftHandoffCoverage * 3 + leftCoverage)
        || Number(left.auxiliary) - Number(right.auxiliary)
        || (leftDup - rightDup)
        || Number(left.uiPresentation) - Number(right.uiPresentation)
        || Number(left.secondary) - Number(right.secondary)
        || left.index - right.index
    })
    const next = remaining.shift()!
    selected.push(next)
    selectedFiles.add(String(next.window.repository_path ?? next.window.uri ?? "").replace(/\\/g, "/").toLowerCase())
    for (const stage of next.stages) uncovered.delete(stage)
    for (const handoff of next.handoffs) uncoveredHandoffs.delete(handoff)
  }
  return selected.map((item) => item.window)
}

export function deduplicateOverlappingArchitectureWindows(windows: ArchitectureWindow[]) {
  const selected: ArchitectureWindow[] = []
  for (const window of windows) {
    const path = String(window.repository_path ?? window.uri ?? "").replace(/\\/g, "/").toLowerCase()
    const start = Number(window.returned_range?.start ?? window.start ?? 0)
    const end = Number(window.returned_range?.end ?? window.end ?? start)
    if (!path || start <= 0 || end < start) {
      selected.push(window)
      continue
    }
    const duplicateIndex = selected.findIndex((existing) => {
      const existingPath = String(existing.repository_path ?? existing.uri ?? "").replace(/\\/g, "/").toLowerCase()
      const existingStart = Number(existing.returned_range?.start ?? existing.start ?? 0)
      const existingEnd = Number(existing.returned_range?.end ?? existing.end ?? existingStart)
      if (existingPath !== path || existingStart <= 0 || existingEnd < existingStart) return false
      const overlap = Math.max(0, Math.min(end, existingEnd) - Math.max(start, existingStart) + 1)
      return overlap / Math.min(end - start + 1, existingEnd - existingStart + 1) >= 0.5
    })
    if (duplicateIndex < 0) {
      selected.push(window)
      continue
    }
    const existing = selected[duplicateIndex]
    const existingStart = Number(existing.returned_range?.start ?? existing.start ?? 0)
    const existingEnd = Number(existing.returned_range?.end ?? existing.end ?? existingStart)
    const unionStart = Math.min(start, existingStart)
    const unionEnd = Math.max(end, existingEnd)
    const numberedLines = new Map<number, string>()
    for (const source of [existing, window]) {
      for (const line of String(source.content ?? "").split(/\r?\n/)) {
        const match = line.match(/^\s*(\d+):/)
        if (match && !numberedLines.has(Number(match[1]))) numberedLines.set(Number(match[1]), line)
      }
    }
    const unionLines = Array.from({ length: unionEnd - unionStart + 1 }, (_, offset) => numberedLines.get(unionStart + offset))
    if (unionLines.every(Boolean)) {
      selected[duplicateIndex] = {
        ...existing,
        start: unionStart,
        end: unionEnd,
        returned_range: { start: unionStart, end: unionEnd },
        content: unionLines.join("\n"),
        merged_overlapping_windows: true,
      }
    } else if (start < existingStart || (start === existingStart && end > existingEnd)) {
      selected[duplicateIndex] = window
    }
  }
  return selected
}

export function architectureWindowOverlaps(left: ArchitectureWindow, right: ArchitectureWindow) {
  const leftPath = String(left.repository_path ?? left.uri ?? "").replace(/\\/g, "/").toLowerCase()
  const rightPath = String(right.repository_path ?? right.uri ?? "").replace(/\\/g, "/").toLowerCase()
  const leftStart = Number(left.returned_range?.start ?? left.start ?? 0)
  const leftEnd = Number(left.returned_range?.end ?? left.end ?? leftStart)
  const rightStart = Number(right.returned_range?.start ?? right.start ?? 0)
  const rightEnd = Number(right.returned_range?.end ?? right.end ?? rightStart)
  return Boolean(leftPath)
    && leftPath === rightPath
    && leftStart > 0
    && rightStart > 0
    && leftEnd >= leftStart
    && rightEnd >= rightStart
    && leftStart <= rightEnd
    && rightStart <= leftEnd
}

/** Presentation only: remove exact copies or lists derivable from retained clauses, never evidence or gaps. */
export function deduplicateConceptRecoveryMetadata(packet: Record<string, any>, preserveLegacyCopies = false) {
  const plan = packet.quality_floor?.recovery_plan
  if (preserveLegacyCopies || !plan) return packet
  const duplicatePaths = Array.isArray(plan.candidate_paths)
    && JSON.stringify(plan.candidate_paths) === JSON.stringify(plan.evidence_contract?.candidate_paths)
  const duplicateInventory = plan.exact_inventory && packet.exact_inventory
    && JSON.stringify(plan.exact_inventory) === JSON.stringify(packet.exact_inventory)
  const coverage = packet.quality_floor.topic_coverage
  const canProjectClauses = ["PARTIAL_FINAL", "CONTEXT_READY"].includes(String(packet.status))
    && Array.isArray(coverage) && coverage.length > 0
    && coverage.every(topic => topic && typeof topic.topic === "string"
      && Array.isArray(topic.clauses) && topic.clauses.every((clause: any) =>
        clause && typeof clause.clause === "string" && typeof clause.retrieval_covered === "boolean"))
  // Reuse the existing projection, including covered-clause basis defaults.
  // Omit only an exact serialized copy; independent notes/ambiguity survive.
  const projectedClauses = canProjectClauses ? conceptRecoveryContract([], coverage, [], []).clauses : undefined
  const duplicateClauses = Array.isArray(plan.evidence_contract?.clauses) && projectedClauses
    && JSON.stringify(plan.evidence_contract.clauses) === JSON.stringify(projectedClauses)
  let changed = Boolean(duplicatePaths || duplicateInventory || duplicateClauses)
  let compactPlan = plan
  if (changed) {
    compactPlan = { ...plan }
    if (duplicatePaths) delete compactPlan.candidate_paths
    if (duplicateInventory) delete compactPlan.exact_inventory
    if (duplicateClauses) {
      compactPlan.evidence_contract = { ...plan.evidence_contract }
      delete compactPlan.evidence_contract.clauses
    }
  }
  let coverageChanged = false
  const compactCoverage = Array.isArray(coverage) ? coverage.map(topic => {
    if (!Array.isArray(topic?.clauses) || !topic.clauses.every((clause: any) =>
      clause && typeof clause.clause === "string" && typeof clause.retrieval_covered === "boolean")) return topic
    let compactTopic = topic
    for (const [key, covered] of [["located_clauses", true], ["missing_clauses", false]] as const) {
      const derived = topic.clauses.filter((clause: any) => clause.retrieval_covered === covered)
        .map((clause: any) => clause.clause)
      if (!Array.isArray(topic[key]) || JSON.stringify(topic[key]) !== JSON.stringify(derived)) continue
      if (compactTopic === topic) compactTopic = { ...topic }
      delete compactTopic[key]
      coverageChanged = true
    }
    return compactTopic
  }) : coverage
  const metrics = packet.retrieval_metrics
  const gate = metrics?.expansion_gate
  const duplicateSubsystems = Array.isArray(metrics?.verified_subsystems)
    && Array.isArray(gate?.verified_subsystems)
    && JSON.stringify(metrics.verified_subsystems) === JSON.stringify(gate.verified_subsystems)
  changed ||= coverageChanged || duplicateSubsystems
  if (!changed) return packet
  const qualityFloor = { ...packet.quality_floor, recovery_plan: compactPlan }
  if (coverageChanged) qualityFloor.topic_coverage = compactCoverage
  const result = { ...packet, quality_floor: qualityFloor }
  if (duplicateSubsystems) {
    const compactGate = { ...gate }
    delete compactGate.verified_subsystems
    result.retrieval_metrics = { ...metrics, expansion_gate: compactGate }
  }
  return result
}

/** Presentation only: keep source and its existing limits ahead of diagnostics; change no value. */
export function orderConceptSourceEvidence(packet: Record<string, any>, preserveLegacyOrder = false) {
  if (preserveLegacyOrder || !["PARTIAL_FINAL", "CONTEXT_READY"].includes(String(packet.status))) return packet
  const plan = packet.quality_floor?.recovery_plan
  const hasSource = packet.verified_context?.windows?.length
    || packet.answer_packet?.verified_range_evidence?.length
    || plan?.verified_range_evidence?.length
  if (!hasSource) return packet
  const first = (value: Record<string, any>, keys: string[]) => Object.fromEntries([
    ...keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]),
    ...Object.entries(value).filter(([key]) => !keys.includes(key)),
  ])
  const result = { ...packet }
  if (packet.answer_packet) result.answer_packet = first(packet.answer_packet, ["verified_range_evidence"])
  if (plan) result.quality_floor = first({ ...packet.quality_floor,
    recovery_plan: first(plan, ["verified_range_evidence"]),
  }, ["recovery_plan"])
  return first(result, ["status", "root", "verified_context", "answer_packet", "quality_floor", "search_boundary", "directive"])
}

export function compactArchitectureTerminalMetadata(packet: Record<string, any>, legacyAgentControls = false) {
  const result = { ...packet }
  const strategies: string[] = []
  if (result.answer_packet?.source_windows) {
    result.answer_packet = {
      ...result.answer_packet,
      source_windows: result.answer_packet.source_windows.map((window: Record<string, any>) => ({
        repository_path: window.repository_path,
        citation_status: window.citation_status,
        returned_range: window.returned_range ?? { start: window.start, end: window.end },
        content: window.content,
      })),
    }
    strategies.push("strip-duplicate-source-window-metadata")
  }
  if (result.anchor_selection) {
    result.anchor_selection = {
      selected: (result.anchor_selection.selected ?? []).map((item: Record<string, any>) => item.name ?? item),
      selected_count: result.anchor_selection.selected_count,
      grounded: result.anchor_selection.grounded,
      grounded_count: result.anchor_selection.grounded_count,
      grounding_rate: result.anchor_selection.grounding_rate,
      cache: result.anchor_selection.cache,
      semantic_rescue: result.anchor_selection.semantic_rescue,
      evidence_boundary: result.anchor_selection.evidence_boundary,
    }
    strategies.push("summarize-anchor-selection")
  }
  if (result.architecture_coverage_contract) {
    result.architecture_coverage_contract = {
      architecture_domain: result.architecture_coverage_contract.architecture_domain,
      end_to_end_closure_required: result.architecture_coverage_contract.end_to_end_closure_required,
      mandatory_stages: result.architecture_coverage_contract.mandatory_stages,
      mandatory_handoffs: (result.architecture_coverage_contract.mandatory_handoffs ?? [])
        .map((item: Record<string, any>) => item.id ?? item),
      ignored_requested_handoffs: (result.architecture_coverage_contract.ignored_requested_handoffs ?? [])
        .map((item: Record<string, any>) => ({ id: item.id, reason: item.reason })),
      normalized_path_requests: result.architecture_coverage_contract.normalized_path_requests,
      added_topics: result.architecture_coverage_contract.added_topics,
      capacity_exceeded: result.architecture_coverage_contract.capacity_exceeded,
      overflow_topics: result.architecture_coverage_contract.overflow_topics,
      evidence_rule: result.architecture_coverage_contract.evidence_rule,
    }
    strategies.push("summarize-architecture-contract")
  }
  if (result.architecture_coverage) {
    const provenHandoffs = (result.architecture_coverage.handoffs ?? [])
      .filter((item: Record<string, any>) => item.status === "proven")
    result.architecture_coverage = {
      architecture_domain: result.architecture_coverage.architecture_domain,
      evidence_model: "typed-v1",
      closed: result.architecture_coverage.closed,
      observed_stages: (result.architecture_coverage.stages ?? [])
        .filter((item: Record<string, any>) => item.status === "observed")
        .map((item: Record<string, any>) => item.stage),
      lead_only_stages: (result.architecture_coverage.stages ?? [])
        .filter((item: Record<string, any>) => item.status !== "observed" && (item.lead_evidence ?? []).length > 0)
        .map((item: Record<string, any>) => item.stage),
      proven_handoffs: provenHandoffs.map((item: Record<string, any>) => item.id),
      handoff_proofs: provenHandoffs.map((item: Record<string, any>) => ({ id: item.id, ...item.proof })),
      missing_stages: result.architecture_coverage.missing_stages,
      unproven_handoffs: result.architecture_coverage.unproven_handoffs,
    }
    strategies.push("summarize-architecture-coverage")
  }
  if (result.architecture_gap_closure) {
    result.architecture_gap_closure = {
      attempted: result.architecture_gap_closure.attempted,
      bounded_search_limit: result.architecture_gap_closure.bounded_search_limit,
      searches: (result.architecture_gap_closure.searches ?? []).map((item: Record<string, any>) => ({
        handoff: item.handoff,
        pattern: item.pattern,
        origin: item.origin,
        status: item.status,
        selected_path: item.selected_path,
        selected_line: item.selected_line,
        provisional_closure: item.provisional_closure,
      })),
      windows_added: result.architecture_gap_closure.windows_added,
      closed_handoffs: result.architecture_gap_closure.closed_handoffs,
      remaining_unproven_handoffs: result.architecture_gap_closure.remaining_unproven_handoffs,
      elapsed_ms: result.architecture_gap_closure.elapsed_ms,
    }
    strategies.push("summarize-architecture-gap-closure")
  }
  if (result.topic_rescue) {
    result.topic_rescue = {
      attempted: result.topic_rescue.attempted,
      search_count: result.topic_rescue.searches?.length ?? 0,
      reallocation_count: result.topic_rescue.reallocations?.length ?? 0,
      windows_added: result.topic_rescue.windows_added,
      clauses_closed: result.topic_rescue.clauses_closed,
      remaining_unresolved_clauses: result.topic_rescue.remaining_unresolved_clauses,
      elapsed_ms: result.topic_rescue.elapsed_ms,
    }
    strategies.push("summarize-topic-rescue-process")
  }
  if (result.answer_packet?.topic_coverage) {
    const coverage = result.answer_packet.topic_coverage
    result.answer_packet = {
      ...result.answer_packet,
      topic_coverage: undefined,
      topic_coverage_summary: {
        topics: coverage.length,
        supported: coverage.filter((item: Record<string, any>) => item.supported).length,
        partial: coverage.filter((item: Record<string, any>) => item.partial).length,
        unresolved_clauses: result.answer_packet.unresolved_topics?.length ?? 0,
      },
    }
    strategies.push("summarize-topic-coverage")
  }
  if (result.answer_packet?.verified_claims) {
    result.answer_packet = {
      ...result.answer_packet,
      verified_claims: result.answer_packet.verified_claims.map((item: Record<string, any>) =>
        item.proof ? { id: item.id, proof: item.proof } : item.id),
      inference_only_claims: (result.answer_packet.inference_only_claims ?? []).map((item: Record<string, any>) => item.id),
    }
    strategies.push("summarize-claim-boundary")
  }
  if (result._budget) {
    result._budget = {
      profile: result._budget.profile,
      usage: result._budget.usage,
      topic_clauses_without_observed_provenance: result._budget.topic_clauses_without_observed_provenance,
      partially_supported_topics: result._budget.partially_supported_topics,
      graph_plan_status: result._budget.graph_plan_status,
      discovery_locked: result._budget.discovery_locked,
    }
    strategies.push("summarize-terminal-budget")
  }
  if (result.retrieval_metrics) {
    result.retrieval_metrics = {
      total_tool_elapsed_ms: result.retrieval_metrics.total_tool_elapsed_ms,
      total_tool_output_chars: result.retrieval_metrics.total_tool_output_chars,
      auto_anchor_selected: result.retrieval_metrics.auto_anchor_selected,
      auto_anchor_grounded: result.retrieval_metrics.auto_anchor_grounded,
      semantic_rescue_triggered: result.retrieval_metrics.semantic_rescue_triggered,
      anchor_definition_supplement_windows: result.retrieval_metrics.anchor_definition_supplement_windows,
      retained_anchor_definition_windows: result.retrieval_metrics.retained_anchor_definition_windows,
      architecture_gap_searches: result.retrieval_metrics.architecture_gap_searches,
      architecture_gap_windows: result.retrieval_metrics.architecture_gap_windows,
      architecture_gap_handoffs_closed: result.retrieval_metrics.architecture_gap_handoffs_closed,
      architecture_gap_elapsed_ms: result.retrieval_metrics.architecture_gap_elapsed_ms,
      total_composite_elapsed_ms: result.retrieval_metrics.total_composite_elapsed_ms,
    }
    strategies.push("summarize-retrieval-metrics")
  }
  if (legacyAgentControls && ["PARTIAL_FINAL", "CONTEXT_READY"].includes(String(result.status))) {
    result.directive = result.status === "PARTIAL_FINAL"
      ? "PARTIAL_FINAL: stop OpenViking/Graphify discovery. Preserve verified packet evidence, then use ordinary repository tools only for quality_floor.recovery_scope before answering. For stage or flow assertions use only answer_packet.verified_claims; disclose any remaining gaps."
      : "CONTEXT_READY: for stage or flow assertions use only answer_packet.verified_claims; ground other architecture claims in answer_packet.source_windows; label inference_only_claims; never assert forbidden_flow_claims; make no further discovery calls."
    strategies.push("deduplicate-terminal-directive")
  }
  return { packet: result, strategies }
}

export function selectRetrievalMetrics(
  resolved: Record<string, any> | undefined,
  normalized: Record<string, any> | undefined,
) {
  return resolved?.retrieval_metrics ?? normalized?.retrieval_metrics ?? {}
}

export function evaluateGraphifyManifestSnapshot(
  manifest: Record<string, { mtime?: number }>,
  currentMtimeMs: Record<string, number>,
  toleranceMs = 2000,
) {
  const paths = Object.keys(manifest)
  const missing_paths: string[] = []
  const changed_paths: string[] = []
  for (const repositoryPath of paths) {
    const recordedMs = Number(manifest[repositoryPath]?.mtime ?? NaN) * 1000
    const currentMs = Number(currentMtimeMs[repositoryPath] ?? NaN)
    if (!Number.isFinite(currentMs)) missing_paths.push(repositoryPath)
    else if (!Number.isFinite(recordedMs) || Math.abs(recordedMs - currentMs) > toleranceMs) changed_paths.push(repositoryPath)
  }
  return {
    matched: paths.length > 0 && missing_paths.length === 0 && changed_paths.length === 0,
    entry_count: paths.length,
    missing_paths,
    changed_paths,
    tolerance_ms: toleranceMs,
  }
}

const SOURCE_DEFINITION_PATTERN = /^(?:export\s+)?(?:(?:pub(?:\([^)]*\))?|async|unsafe|const|extern\s+"[^"]+")\s+)*(?:(?:class|struct|union)\s+(?:(?:[A-Z][A-Z0-9_]*|__declspec\([^)]*\)|\[\[[^\]]+\]\])\s+)*(?:final\s+)?([A-Za-z_$][\w$]*)|enum\s+(?:class\s+|struct\s+)?(?:(?:[A-Z][A-Z0-9_]*|__declspec\([^)]*\)|\[\[[^\]]+\]\])\s+)*([A-Za-z_$][\w$]*)|(?:def|function|interface|type|trait|fn|mod)\s+([A-Za-z_$][\w$]*))/

export function sourceDefinitionName(content: string): string | undefined {
  const line = content.trim()
  const namedDefaultExport = line.match(/^export\s+default\s+(?:(?:async\s+)?function(?:\s*\*\s*|\s+)|(?:abstract\s+)?class\s+)(?!extends\b)([A-Za-z_$][\w$]*)/)
  if (namedDefaultExport) return namedDefaultExport[1]
  // A delimited TS import/export type specifier is not a type declaration.
  // Keep bare/multiline alias headers: a line-only scan cannot resolve them.
  if (/^type\s+[A-Za-z_$][\w$]*(?:\s+as\s+[A-Za-z_$][\w$]*)?\s*[,}]/.test(line)) return undefined
  if (/^(?:export\s+)?(?:class|struct|union|enum\s+class)\b[^={]*;\s*$/.test(line)) return undefined
  const declaration = line.match(SOURCE_DEFINITION_PATTERN)
  if (declaration) return declaration[1] ?? declaration[2] ?? declaration[3]
  return line.match(/^(?:export\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:const|static|let|var)\s+(?:mut\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/)?.[1]
    ?? line.match(/^([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=/)?.[1]
}

type LocalDependencyInput = {
  repositoryPath: string
  content: string
  symbol: string
  definitionLine: number
  contextStart: number
  contextEnd: number
  maxDependencies?: number
  maxUnresolvedCandidates?: number
  excludedSymbols?: string[]
}

type LocalDeclaration = {
  symbol: string
  kind: string
  line: number
  end: number
}

const DEPENDENCY_KEYWORDS = new Set([
  "abstract", "and", "any", "as", "async", "await", "base", "bool", "boolean", "break", "byte",
  "case", "catch", "char", "class", "const", "continue", "data", "default", "def", "delegate", "do",
  "double", "else", "enum", "export", "extends", "extern", "false", "final", "float", "fn", "for",
  "from", "func", "function", "go", "if", "impl", "implements", "import", "in", "int", "interface",
  "internal", "is", "let", "long", "mod", "mut", "namespace", "new", "nil", "none", "null", "object",
  "open", "or", "override", "package", "private", "protected", "protocol", "pub", "public", "readonly",
  "record", "return", "sealed", "self", "short", "static", "string", "struct", "super", "suspend", "this",
  "throw", "trait", "true", "try", "type", "typealias", "typeof", "uint", "ulong", "union", "unsafe",
  "use", "using", "var", "virtual", "void", "when", "where", "while", "with", "yield",
])

export function sourceLanguage(repositoryPath: string): string {
  const normalized = repositoryPath.toLowerCase()
  if (/\.d\.[cm]?ts$|\.(?:ts|tsx|mts|cts)$/.test(normalized)) return "typescript"
  if (/\.(?:js|jsx|mjs|cjs)$/.test(normalized)) return "javascript"
  if (/\.pyi?$/.test(normalized)) return "python"
  if (/\.(?:cc|cpp|cxx|hpp|hh|hxx|cu|cuh)$/.test(normalized)) return "cpp"
  if (/\.(?:c|h)$/.test(normalized)) return "c"
  if (/\.rs$/.test(normalized)) return "rust"
  if (/\.go$/.test(normalized)) return "go"
  if (/\.java$/.test(normalized)) return "java"
  if (/\.kts?$/.test(normalized)) return "kotlin"
  if (/\.cs$/.test(normalized)) return "csharp"
  if (/\.php$/.test(normalized)) return "php"
  if (/\.rb$/.test(normalized)) return "ruby"
  if (/\.swift$/.test(normalized)) return "swift"
  return "unknown"
}

function localDeclarationAt(line: string, language: string): { symbol: string; kind: string } | undefined {
  const value = line.trim()
  if (!value || /^(?:\/\/|\/\*|\*|#(?!\[)|--)/.test(value)) return undefined
  if (/^(?:(?:pub(?:\([^)]*\))?|export)\s+)?(?:const|static|let|var)\s+(?:mut\s+)?[A-Za-z_$][\w$]*\b/.test(value)) {
    const binding = sourceDefinitionName(value)
    if (binding) return { symbol: binding, kind: "binding" }
  }
  const patterns: Array<[RegExp, string]> = language === "go"
    ? [[/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface|\w+)/, "type"], [/^(?:const|var)\s+([A-Za-z_]\w*)\b/, "constant"]]
    : language === "kotlin"
      ? [[/^(?:(?:public|private|protected|internal|open|sealed|data|enum|annotation|value|actual|expect)\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)/, "type"], [/^(?:public\s+|private\s+|internal\s+)?typealias\s+([A-Za-z_]\w*)/, "alias"]]
      : language === "java"
        ? [[/^(?:(?:public|private|protected|abstract|final|sealed|non-sealed|static)\s+)*(?:class|interface|enum|record|@interface)\s+([A-Za-z_]\w*)/, "type"]]
        : language === "csharp"
          ? [[/^(?:(?:public|private|protected|internal|abstract|sealed|static|partial|readonly|ref)\s+)*(?:class|interface|enum|record|struct|delegate)\s+([A-Za-z_]\w*)/, "type"]]
          : language === "python"
            ? [[/^(?:class|def|async\s+def)\s+([A-Za-z_]\w*)/, "definition"], [/^([A-Za-z_]\w*)\s*:\s*(?:TypeAlias|type)\b/, "alias"], [/^([A-Z][A-Z0-9_]*)\s*(?::[^=]+)?=/, "constant"]]
            : language === "ruby"
              ? [[/^(?:class|module)\s+([A-Z]\w*)/, "type"]]
              : language === "php"
                ? [[/^(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/, "type"]]
                : language === "swift"
                  ? [[/^(?:(?:public|private|internal|open|final|indirect)\s+)*(?:class|struct|enum|protocol|typealias)\s+([A-Za-z_]\w*)/, "type"]]
                  : []
  for (const [pattern, kind] of patterns) {
    const match = value.match(pattern)
    if (match) return { symbol: match[1], kind }
  }
  const common = sourceDefinitionName(value)
  if (!common) return undefined
  const kind = /\benum\b/.test(value) ? "enum"
    : /\b(?:class|struct|union|interface|trait)\b/.test(value) ? "type"
      : /\b(?:type|typealias)\b/.test(value) ? "alias"
        : /^[A-Z][A-Z0-9_]*\s*(?::[^=]+)?=/.test(value) ? "constant"
          : "definition"
  return { symbol: common, kind }
}

export function sourceDeclarationName(content: string, repositoryPath: string): string | undefined {
  return localDeclarationAt(content, sourceLanguage(repositoryPath))?.symbol
}

function declarationEndLine(lines: string[], startIndex: number, maxLines = 80): number {
  const first = lines[startIndex] ?? ""
  let depth = 0
  let opened = false
  for (let index = startIndex; index < Math.min(lines.length, startIndex + maxLines); index += 1) {
    const line = lines[index]
      .replace(/\/\/.*$/, "")
      .replace(/#[^\[].*$/, "")
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "")
    for (const character of line) {
      if (character === "{") { depth += 1; opened = true }
      else if (character === "}" && opened) depth -= 1
    }
    if (opened && depth <= 0) return index + 1
    if (!opened && index === startIndex && /[;=]\s*$/.test(first.trim())) return startIndex + 1
  }
  return startIndex + 1
}

function lexicalDepthBeforeLines(lines: string[]): number[] {
  const depths: number[] = []
  let depth = 0
  let inBlockComment = false
  for (const sourceLine of lines) {
    depths.push(depth)
    let line = sourceLine
    if (inBlockComment) {
      const end = line.indexOf("*/")
      if (end < 0) continue
      line = line.slice(end + 2)
      inBlockComment = false
    }
    line = line.replace(/\/\*[\s\S]*?\*\//g, "")
    const open = line.indexOf("/*")
    if (open >= 0) {
      line = line.slice(0, open)
      inBlockComment = true
    }
    line = line
      .replace(/\/\/.*$/, "")
      .replace(/#(?!\[).*$/, "")
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, "")
    for (const character of line) {
      if (character === "{") depth += 1
      else if (character === "}") depth = Math.max(0, depth - 1)
    }
  }
  return depths
}

// A named callable and a simple call inside its visible block are a source
// navigation lead. A bounded excerpt cannot establish binding or runtime dispatch.
export function sourceEnclosingCallableCandidate(window: Record<string, any>, line: number, symbol: string) {
  const file = safeRelativeSourcePath(window?.repository_path)
  const range = window?.returned_range
  if (!file || window.citation_status !== "verified-worktree-file" || !range
    || !Number.isSafeInteger(range.start) || range.start < 1 || !Number.isSafeInteger(range.end)
    || !Number.isSafeInteger(line) || line <= range.start || line > range.end
    || !/^[A-Za-z_$][\w$]*$/.test(symbol) || typeof window.content !== "string") return undefined
  const language = sourceLanguage(file)
  if (!["typescript", "javascript", "rust", "go"].includes(language)) return undefined
  const rows: string[] = window.content.split(/\r?\n/)
  if (rows.length !== range.end - range.start + 1 || rows.length > 120) return undefined
  const lines = rows.map((row, index) => {
    const prefix = `${index + range.start}: `
    return row.startsWith(prefix) ? row.slice(prefix.length) : undefined
  })
  // Multi-line strings or comments can make locally balanced braces misleading.
  if (lines.some(row => row === undefined || /[\x60]|\/\*|\*\//.test(row))) return undefined
  const source = lines as string[]
  const target = line - range.start
  const call = source[target].trim().match(/^(?:(?:const|let|var)\s+(?:mut\s+)?[\w$]+\s*=\s*|return\s+)?([A-Za-z_$][\w$]*)\s*\(/)
  if (call?.[1] !== symbol || /=>|\bfunction\b/.test(source[target])) return undefined
  const depths = lexicalDepthBeforeLines([...source, ""])
  for (let i = target - 1; i >= 0; i--) {
    const header = source[i].trim()
    if (!header.endsWith("{")) continue
    const declared = header.match(/^(?:(?:export|default|async|pub(?:\([^)]*\))?|unsafe)\s+)*(?:function|fn|func)\s+([A-Za-z_$][\w$]*)\s*\(/)
    const arrow = (language === "typescript" || language === "javascript")
      ? header.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^;]*\)|[A-Za-z_$][\w$]*)\s*(?::[^;]+)?=>\s*\{$/)
      : undefined
    const name = declared?.[1] ?? arrow?.[1]
    if (!name) continue
    const bodyDepth = depths[i] + 1
    if (depths.slice(i + 1, target + 1).some(depth => depth !== bodyDepth)
      || source.slice(i + 1, target).some(row => /=>|\b(?:function|fn|func)\b|\|[^|]*\|/.test(row))
      || !depths.slice(target + 1).some(depth => depth < bodyDepth)) continue
    return { name, line: i + range.start, evidence_class: "source-lexical-candidate" }
  }
  return undefined
}

function dependencyRelation(context: string, symbol: string, declarationKind?: string): string {
  if (declarationKind === "definition") return "local-helper-definition"
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  if (new RegExp(`(?:extends|implements|(?<!:):\\s*(?:public|protected|private)?\\s*)${escaped}\\b`).test(context)) return "base-or-interface"
  if (new RegExp(`(?:@|#\\[)${escaped}\\b`).test(context)) return "annotation-or-attribute"
  if (new RegExp(`=\\s*(?:[A-Za-z_$][\\w$]*\\.)?${escaped}\\b`).test(context)) return "default-value"
  return "signature-or-member-type"
}

function dependencyCandidateNames(context: string): string[] {
  const candidates: string[] = []
  const add = (raw: string) => {
    const symbol = raw.split(/::|\./).at(-1)?.replace(/^@/, "").trim() ?? ""
    if (!symbol || symbol.endsWith("_") || DEPENDENCY_KEYWORDS.has(symbol)) return
    if (!candidates.includes(symbol)) candidates.push(symbol)
  }
  const patterns = [
    /\b(?:extends|implements|new|as|is)\s+([A-Za-z_$][\w$]*(?:(?:::|\.)[A-Za-z_$][\w$]*)*)/g,
    /(?:[:<,]\s*|->\s*)([A-Za-z_$][\w$]*(?:(?:::|\.)[A-Za-z_$][\w$]*)*)/g,
    /(?:@|#\[)([A-Za-z_$][\w$]*)/g,
    /=\s*([A-Z][A-Z0-9_]*)\b/g,
    /\b([A-Z][A-Za-z0-9_$]{1,})\b/g,
    /\b([a-z][a-z0-9]*_[a-z0-9_]+)\b/g,
  ]
  for (const pattern of patterns) {
    for (const match of context.matchAll(pattern)) add(match[1])
  }
  return candidates
}

export function declarationEvidenceAt(input: {
  repositoryPath: string
  content: string
  line: number
  expectedSymbol?: string
}) {
  const lines = splitSourceLines(input.content)
  const line = Math.max(1, Math.min(input.line, lines.length || 1))
  const declaration = localDeclarationAt(lines[line - 1] ?? "", sourceLanguage(input.repositoryPath))
  if (!declaration || (input.expectedSymbol && declaration.symbol !== input.expectedSymbol)) return undefined
  const declarationEnd = declarationEndLine(lines, line - 1)
  const end = Math.min(declarationEnd, line + (declaration.kind === "type" ? 47 : 23))
  return {
    symbol: declaration.symbol,
    language: sourceLanguage(input.repositoryPath),
    repository_path: input.repositoryPath,
    line,
    line_range: { start: line, end },
    declaration_complete: end === declarationEnd,
    content: lines.slice(line - 1, end).map((value, offset) => `${line + offset}: ${value}`).join("\n"),
  }
}

export function definitionDependencyAnalysis(input: LocalDependencyInput) {
  const lines = splitSourceLines(input.content)
  const language = sourceLanguage(input.repositoryPath)
  const start = Math.max(1, Math.min(input.contextStart, lines.length || 1))
  const end = Math.max(start, Math.min(input.contextEnd, lines.length || start))
  const context = lines.slice(start - 1, end).join("\n")
  const lexicalDepths = lexicalDepthBeforeLines(lines)
  const identifiers = new Map<string, number>()
  for (const match of context.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
    const symbol = match[0]
    if (symbol !== symbol.toLowerCase() || !DEPENDENCY_KEYWORDS.has(symbol)) {
      identifiers.set(symbol, (identifiers.get(symbol) ?? 0) + 1)
    }
  }
  const declarations: LocalDeclaration[] = []
  lines.forEach((line, index) => {
    const declaration = localDeclarationAt(line, language)
    if (!declaration || declaration.symbol === input.symbol) return
    if (declaration.kind === "binding" && (lexicalDepths[index] > 0 || /^\s+/.test(line))) return
    const occurrenceCount = identifiers.get(declaration.symbol) ?? 0
    const declarationInsideContext = index + 1 >= start && index + 1 <= end
    if (occurrenceCount < (declarationInsideContext ? 2 : 1)) return
    if (Math.abs(index + 1 - input.definitionLine) > 200) return
    declarations.push({ ...declaration, line: index + 1, end: declarationEndLine(lines, index) })
  })
  const declarationCounts = new Map<string, number>()
  for (const declaration of declarations) {
    declarationCounts.set(declaration.symbol, (declarationCounts.get(declaration.symbol) ?? 0) + 1)
  }
  const dependencies = declarations
    .filter((declaration) => declarationCounts.get(declaration.symbol) === 1)
    .sort((left, right) => {
      const leftInside = left.line >= start && left.line <= end ? 0 : 1
      const rightInside = right.line >= start && right.line <= end ? 0 : 1
      return leftInside - rightInside
        || Math.abs(left.line - input.definitionLine) - Math.abs(right.line - input.definitionLine)
        || left.line - right.line
    })
    .slice(0, Math.max(0, input.maxDependencies ?? 5))
    .map((declaration) => {
      let evidenceStart = declaration.line
      for (let index = declaration.line - 2; index >= Math.max(0, declaration.line - 4); index -= 1) {
        if (!/^\s*(?:\/\/|#|\/\*|\*|\*\/)/.test(lines[index] ?? "")) break
        evidenceStart = index + 1
      }
      const declarationCap = declaration.kind === "type" ? 47 : 23
      const evidenceEnd = Math.min(declaration.end, declaration.line + declarationCap)
      return {
        symbol: declaration.symbol,
        relation: dependencyRelation(context, declaration.symbol, declaration.kind),
        language,
        parser_level: language === "unknown" ? "window-fallback" : "structural-local",
        repository_path: input.repositoryPath,
        line: declaration.line,
        line_range: { start: evidenceStart, end: evidenceEnd },
        declaration_complete: declaration.end <= declaration.line + declarationCap,
        content: lines.slice(evidenceStart - 1, evidenceEnd)
          .map((line, offset) => `${evidenceStart + offset}: ${line}`)
          .join("\n"),
        evidence_type: "verified-local-dependency-definition",
      }
    })
  const locallyDeclared = new Set(declarations.map((declaration) => declaration.symbol))
  const excluded = new Set([input.symbol, ...(input.excludedSymbols ?? []), ...locallyDeclared])
  const unresolved_candidates = dependencyCandidateNames(context)
    .filter((symbol) => !excluded.has(symbol))
    .slice(0, Math.max(0, input.maxUnresolvedCandidates ?? 6))
    .map((symbol) => ({ symbol, relation: dependencyRelation(context, symbol), language }))
  return { language, dependencies, unresolved_candidates }
}

export function localDefinitionDependencies(input: LocalDependencyInput) {
  return definitionDependencyAnalysis(input).dependencies
}

export function selectUniqueDependencyDefinitionMatches(
  candidates: string[],
  matches: Array<Record<string, any>>,
) {
  return candidates.flatMap((symbol) => {
    const definitions = matches
      .filter((match) => {
        const repositoryPath = String(match.repository_path ?? match.path ?? match.uri ?? "")
        return isImplementationSourcePath(repositoryPath)
          && !/(^|\/)(?:tests?|specs?|examples?|bench(?:marks?)?|docs?)(\/|$)/i.test(repositoryPath.replace(/\\/g, "/"))
          && sourceDeclarationName(String(match.content ?? ""), repositoryPath) === symbol
      })
      .filter((match, index, rows) => rows.findIndex((other) =>
        String(other.repository_path ?? other.path ?? other.uri ?? "") === String(match.repository_path ?? match.path ?? match.uri ?? "")
          && Number(other.line ?? 0) === Number(match.line ?? 0),
      ) === index)
    return definitions.length === 1 ? [{ symbol, match: definitions[0] }] : []
  })
}

export function classifySourceMatch(uri: string, content: string): "definition" | "import" | "test" | "usage" {
  const file = uri.toLowerCase()
  const line = content.trim()
  if (/(^|\/)(?:tests?|specs?)(\/|$)|(?:^|[_.-])test(?:[_.-]|$)|\.spec\./.test(file)) return "test"
  if (sourceDefinitionName(line)) return "definition"
  if (/^(?:from\s+\S+\s+import\s|import\s)|\brequire\s*\(/.test(line)) return "import"
  return "usage"
}

// Symbol navigation reuses the existing language-aware structural patterns.
// Complete brace headers only: a call/prototype is not a new definition lead.
export function symbolDefinitionName(content: string, repositoryPath: string): string | undefined {
  const common = sourceDefinitionName(content)
  if (common) return common
  if (!isCodeSourcePath(repositoryPath)) return undefined
  const declaration = sourceDeclarationName(content, repositoryPath)
  if (declaration) return declaration
  const language = sourceLanguage(repositoryPath)
  if (language === "unknown") return undefined
  const line = content.trim()
  if (/^(?:return|throw|yield|await|new|delete|else|case)\b/.test(line)
    || /^(?:\/\/|\/\*|\*|#)/.test(line)) return undefined
  if (language !== "python" && language !== "ruby" && !/\)[^;{}]*\{/.test(line)) return undefined
  return methodDeclarationName(line, language)
}

export function classifySymbolSourceMatch(uri: string, content: string): "definition" | "import" | "test" | "usage" {
  const kind = classifySourceMatch(uri, content)
  return kind === "usage" && symbolDefinitionName(content, uri) ? "definition" : kind
}

export function selectSymbolSearchRows<T extends { uri?: string; repository_path?: string; content?: string }>(
  rows: T[], symbol: string, limit = 200,
): T[] {
  const key = symbol.toLowerCase()
  return rows.map((row, index) => {
    const file = String(row.repository_path ?? row.uri ?? "").replace(/\\/g, "/")
    const code = isCodeSourcePath(file)
    const name = code && classifySymbolSourceMatch(file, String(row.content ?? "")) === "definition"
      ? symbolDefinitionName(String(row.content ?? ""), file)?.toLowerCase() : undefined
    const rank = name === key ? 4 : name && key.length >= 4 && name.startsWith(key) ? 3
      : name ? 2 : code ? 1 : 0
    return { row, index, rank }
  }).sort((a, b) => b.rank - a.rank || a.index - b.index)
    .slice(0, Math.max(0, Math.floor(limit))).map(({ row }) => row)
}

export function atomicTopicClauses(value: string): string[] {
  const exclusionSuffix = value.match(/\b(?:excluding|exclude|except(?:\s+for)?)\s+(.+)$/i)
  const exclusionTerms = exclusionSuffix?.[1].toLowerCase().replace(/[.!?]+$/, "")
    .split(/[\s,;/]+/).filter((term) => term && term !== "and" && term !== "or") ?? []
  const closureValue = exclusionSuffix && exclusionTerms.length > 0
    && exclusionTerms.every((term) => /^(?:tests?|examples?|benchmarks?|docs?|documentation)$/.test(term))
    ? value.slice(0, exclusionSuffix.index).replace(/[\s,;]+$/, "")
    : value
  const branchContrastValue = closureValue.replace(
    /\b([A-Za-z][\w-]*)\s*(?:\/|\band\b)\s*([A-Za-z][\w-]*)\s+((?:[A-Za-z][\w-]*\s+){0,2}(?:branches|alternatives))\b/gi,
    "$1 versus $2 $3",
  )
  const coordinatedValue = branchContrastValue.replace(
    /\b([A-Za-z][\w-]*)\/([A-Za-z][\w-]*)\s+((?:build\s+)?boundar(?:y|ies)|abstractions?|dispatch(?:\s+mechanisms?)?|passing|conversions?|transfers?)/gi,
    (_match, left, right, shared) => `${left} ${shared}, ${right} ${shared}`,
  )
  const chunks: string[] = []
  let current = ""
  let nesting = 0
  const open = new Set(["(", "[", "{", "（", "【", "《"])
  const close = new Set([")", "]", "}", "）", "】", "》"])
  const protectedSlash = () => {
    const token = current.match(/(?:^|\s)([^\s,;:，；：、()（）]+)$/)?.[1] ?? ""
    return token.includes("/")
      || /^(?:~|\.{1,2}|[a-z]:)$/i.test(token)
      || /^(?:src|lib|app|scripts?|skills?|prisma|docs?|tests?|bin)$/.test(token)
  }
  for (let index = 0; index < coordinatedValue.length; index += 1) {
    const char = coordinatedValue[index]
    if (open.has(char)) nesting += 1
    if (close.has(char)) nesting = Math.max(0, nesting - 1)
    const slashDelimiter = char === "/"
      && nesting === 0
      && coordinatedValue[index + 1] !== "/"
      && !protectedSlash()
      && !/^[A-Za-z][\w-]*\s+(?:components?|modules?|services?|classes?|types?|objects?|pools?)\b/i.test(coordinatedValue.slice(index + 1))
    const colonDelimiter = [":", "："].includes(char)
      && nesting === 0
      && coordinatedValue.slice(index + 1, index + 3) !== "//"
      && !/^[a-z]$/i.test(current.trim())
    const delimiter = nesting === 0 && [";", ",", "、", "，", "；"].includes(char)
    if (slashDelimiter || colonDelimiter || delimiter) {
      chunks.push(current)
      current = ""
    } else {
      current += char
    }
  }
  chunks.push(current)
  const splitTopLevelConjunctions = (chunk: string) => {
    const parts: string[] = []
    let part = ""
    let depth = 0
    for (let index = 0; index < chunk.length; index += 1) {
      const char = chunk[index]
      if (open.has(char)) depth += 1
      if (close.has(char)) depth = Math.max(0, depth - 1)
      if (depth === 0) {
        const connector = chunk.slice(index).match(/^(?:\s+(?:and|plus)\s+|\s*(?:以及|并且|与)\s*)/i)?.[0]
        if (connector && part.trim() && chunk.slice(index + connector.length).trim()) {
          const right = chunk.slice(index + connector.length).trim()
          const pairedLocationFields = /\b(?:files?|paths?|lines?|ranges?)(?:\s+(?:numbers?|paths?|ranges?))?$/i.test(part.trim())
            && /^(?:files?|paths?|lines?|ranges?)(?:\s+(?:numbers?|paths?|ranges?))?\b/i.test(right)
          if (pairedLocationFields) {
            part += connector
            index += connector.length - 1
            continue
          }
          parts.push(part)
          part = ""
          index += connector.length - 1
          continue
        }
      }
      part += char
    }
    parts.push(part)
    return parts
  }
  const clauses = [...new Set(chunks
    .flatMap(splitTopLevelConjunctions)
    .map((clause) => clause.trim().replace(/^(?:and|or|以及|并且)\s+/i, ""))
    .filter((clause) => clause.length >= 2))]
  const expandedClauses = clauses.flatMap((clause) => {
    const coordinatedParenthetical = clause.match(/^(.*?)\s*[（(]([^()（）]*(?:\s+(?:and|plus)\s+|以及|并且)[^()（）]*)[)）]\s*$/i)
    if (coordinatedParenthetical && coordinatedParenthetical[1].trim().length >= 2) {
      const prefix = coordinatedParenthetical[1].trim()
      const items = atomicTopicClauses(coordinatedParenthetical[2])
      if (items.length > 1) return items.map((item) => `${prefix} ${item}`)
    }
    const parenthetical = clause.match(/^(.*?)\s*[（(]([^()（）]*[,，、;；][^()（）]*)[)）]\s*$/)
    if (!parenthetical || parenthetical[1].trim().length < 2) return [clause]
    const prefix = parenthetical[1].trim()
    const items = atomicTopicClauses(parenthetical[2])
    return items.length > 1 ? [prefix, ...items] : [clause]
  })
  const scopedEnumeration = expandedClauses[0]?.match(/^(.*?\b(?:for\s+adding|including)\s+)(.+)$/i)
  if (!scopedEnumeration) return expandedClauses
  const prefix = scopedEnumeration[1]
  return expandedClauses.map((clause, index) => index === 0 || /\b(?:for\s+adding|including)\b/i.test(clause)
    ? clause
    : `${prefix}${clause}`)
}

export function topicTokens(value: string): string[] {
  const translations: Array<[RegExp, string]> = [
    [/技术栈/g, " stack "], [/部署/g, " deployment "], [/插件/g, " plugin "], [/路由/g, " route "],
    [/子系统/g, " subsystem "], [/目录/g, " directory "], [/数据模型/g, " schema "],
    [/协议/g, " protocol "], [/数据库/g, " database "],
    [/构建/g, " build "], [/边界/g, " boundary "], [/张量/g, " tensor "], [/自动微分/g, " autograd "],
    [/反向传播|反向/g, " backward "], [/前向传播|前向/g, " forward "], [/算子/g, " operator "], [/分发/g, " dispatch "],
    [/权重/g, " weight "], [/加载/g, " load "], [/精度/g, " precision "], [/量化/g, " quantization "],
    [/训练/g, " training "], [/推理/g, " inference "], [/入口/g, " entry "], [/缓存/g, " cache "],
    [/扩展/g, " extension "], [/风险/g, " risk "], [/限制/g, " limitation "], [/存储/g, " storage "],
    [/观测/g, " observation "], [/评测|评估/g, " evaluation "], [/诊断/g, " diagnosis "], [/优化/g, " optimization "],
    [/采集/g, " ingest "], [/传输/g, " transport "], [/消费/g, " consumer "], [/适配/g, " adapter "],
  ]
  const translated = translations.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value.toLowerCase())
  const stop = new Set([
    "and", "the", "of", "boundary", "boundaries", "chain", "core", "data", "mechanism",
    "abstraction", "abstractions", "handling", "evidence", "evidenced",
    "implementation", "support", "source", "technology", "current", "builder", "generation", "system", "systems", "subsystem", "subsystems",
    "js",
  ])
  const aliases: Record<string, string[]> = {
    loading: ["load"], loaders: ["load"], weights: ["weight"], operators: ["operator"],
    kernels: ["kernel"], layers: ["layer"], devices: ["device"], models: ["model"],
    risks: ["risk"], limitations: ["limitation"], crates: ["crate"], binaries: ["binary"],
    ingestion: ["ingest"], processing: ["process"], aggregation: ["aggregate"],
    persistence: ["storage"], otlp: ["otel"], subsystems: ["subsystem"],
    deployment: ["deploy"], plugins: ["plugin"], routes: ["route"], directories: ["directory"],
  }
  return translated
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !stop.has(token))
    .flatMap((token) => aliases[token] ?? [token])
}

export function evaluateAtomicTopicCoverage(value: string, evidenceHaystacks: string[]) {
  const tokenVariants: Record<string, string[]> = {
    otel: ["otel", "otlp"],
    storage: ["storage", "persistence", "persist"],
    deploy: ["deploy", "deployment", "docker", "standalone", "start", "serve", "production"],
    plugin: ["plugin", "adapter", "integration", "connector"],
    observation: ["observation", "observability", "metric", "dashboard", "trace", "monitor"],
    observability: ["observation", "observability", "metric", "dashboard", "trace", "monitor"],
    evaluation: ["evaluation", "evaluate", "evaluator", "benchmark", "score", "judge"],
    diagnosis: ["diagnosis", "diagnose", "diagnostic", "fault", "root cause"],
    optimization: ["optimization", "optimize", "optimizer", "skill-opt", "improve"],
    protocol: ["protocol", "otel", "otlp", "http", "grpc"],
    database: ["database", "db", "prisma", "sqlite", "postgres", "opengauss"],
    schema: ["schema", "prisma", "model", "datasource"],
    stack: ["stack", "dependencies", "framework"],
    extension: ["extension", "plugin", "adapter", "registry", "hook"],
    rust: ["rust", "cargo.toml", ".rs"],
    cuda: ["cuda", ".cu", ".cuh"],
  }
  const tokenObserved = (token: string, haystack: string) =>
    (tokenVariants[token] ?? [token]).some((variant) => haystack.toLowerCase().includes(variant))
  const clauses = atomicTopicClauses(value).map((clause) => {
    const tokens = topicTokens(clause)
    const directional = /(?:->|~>|\bfrom\b.+\bto\b|\b(?:flow|handoff|pipeline|call\s*chain)\b|数据流|调用链|链路|交接)/i.test(clause)
    const supported = tokens.length > 0 && (directional
      ? evidenceHaystacks.some((haystack) => tokens.every((token) => tokenObserved(token, haystack)))
      : tokens.every((token) => evidenceHaystacks.some((haystack) => tokenObserved(token, haystack))))
    return { clause, tokens, supported }
  })
  const supportedClauses = clauses.filter((item) => item.supported).map((item) => item.clause)
  const missingClauses = clauses.filter((item) => !item.supported).map((item) => item.clause)
  return {
    topic: value,
    clauses,
    supported_clauses: supportedClauses,
    missing_clauses: missingClauses,
    supported: clauses.length > 0 && missingClauses.length === 0,
    partial: supportedClauses.length > 0 && missingClauses.length > 0,
  }
}

export function conceptBehaviorEvidence(
  topics: string[],
  sources: Array<{ repository_path: string; content: string; definition_line: number }>,
  symbol: string,
) {
  const variants: Record<string, string[]> = {
    discovery: ["discover", "list", "find", "enumerat"],
    acquire: ["acquire", "claim", "lock"],
    acquisition: ["acquire", "claim", "lock"],
    release: ["release", "unlock", "dispose", "close"],
    scheduling: ["schedul", "set interval", "setinterval", "timer"],
    schedule: ["schedul", "set interval", "setinterval", "timer"],
    periodic: ["periodic", "interval", "timer", "schedul"],
    immediate: ["immediate", "startup", "on start", "start"],
    validation: ["valid", "assert", "check", "ensure"],
    validates: ["valid", "assert", "check", "ensure"],
    constructor: ["new", "construct", "create", "init", "alloc"],
    constructors: ["new", "construct", "create", "init", "alloc"],
    preallocated: ["prealloc", "zeros", "empty", "alloc"],
    preallocation: ["prealloc", "zeros", "empty", "alloc"],
  }
  const ignored = new Set(["all", "per", "production", "exact", "routine", "behavior", "component", "first", "on"])
  const normalize = (value: string) => value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase()
  const symbolText = normalize(symbol)
  return topics.map((topic) => {
    const excludedIntent = /\b(?:callers?|call\s*sites?|references?|usages?|implementation|definition|lookup|mapping|table|dictionary)\b|调用|引用|实现|定义|查表|映射|字典/i.test(topic)
    const clauses = atomicTopicClauses(topic).map((clause) => {
      const tokens = topicTokens(clause).filter((token) => !ignored.has(token))
      if (excludedIntent || !tokens.length) return { clause, tokens, supported: false }
      const candidates: Array<Record<string, any>> = []
      for (const source of sources) {
        const lines = splitSourceLines(source.content)
        const start = Math.max(0, source.definition_line - 3)
        const end = Math.min(lines.length, source.definition_line + 240)
        for (let index = start; index < end; index += 1) {
          const content = lines[index]
          const lineText = normalize(content)
          const combined = `${symbolText} ${lineText}`
          const matched = tokens.filter((token) => (variants[token] ?? [token]).some((variant) => combined.includes(variant)))
          const matchedOnLine = tokens.filter((token) => (variants[token] ?? [token]).some((variant) => lineText.includes(variant)))
          if (matched.length !== tokens.length || !matchedOnLine.length) continue
          if (tokens.includes("immediate") && !/\b(?:run\s*)?(?:tick|execute|consume)\s*\(/.test(lineText)) continue
          const indent = content.match(/^[\t ]*/)?.[0].replace(/\t/g, "    ").length ?? 0
          candidates.push({
            repository_path: source.repository_path,
            line: index + 1,
            content: content.trim(),
            matched_tokens: matched,
            evidence_type: "current-worktree-behavior-line",
            score: matchedOnLine.length * 100 - indent - Math.abs(index + 1 - source.definition_line) / 1000,
          })
        }
      }
      const evidence = candidates.sort((left, right) => right.score - left.score || left.line - right.line)[0]
      if (evidence) delete evidence.score
      return { clause, tokens, supported: Boolean(evidence), evidence }
    })
    return {
      topic,
      clauses,
      supported: clauses.length > 0 && clauses.every((clause) => clause.supported),
    }
  })
}

function methodDeclarationName(line: string, language: string): string | undefined {
  const patterns = language === "python"
    ? [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/]
    : language === "ruby"
      ? [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)\s*(?:\(|$)/]
      : language === "rust"
        ? [/^\s*(?:(?:pub(?:\([^)]*\))?|async|unsafe|const)\s+)*fn\s+([A-Za-z_]\w*)\s*(?:<[^>]+>)?\s*\(/]
      : language === "go"
          ? [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/]
          : language === "cpp" || language === "c"
            ? [
                /^\s*(?:(?:[A-Z][A-Z0-9_]*|inline|static|constexpr|consteval|virtual|override|extern|const|noexcept)\s+)*(?:[A-Za-z_][\w:<>,.?\[\]&*]*\s+)?(?:(?:[A-Z][A-Z0-9_]*)\s+)*(?:[A-Za-z_]\w*::)+(~?[A-Za-z_]\w*)\s*\(/,
                /^\s*(?:(?:[A-Z][A-Z0-9_]*|inline|static|constexpr|consteval|virtual|override|extern|const)\s+)*(?:[A-Za-z_][\w:<>,.?\[\]&*]*\s+)+([A-Za-z_]\w*)\s*\(/,
              ]
            : language === "kotlin"
              ? [/^\s*(?:(?:public|private|protected|internal|open|override|suspend|inline)\s+)*fun\s+([A-Za-z_]\w*)\s*(?:<[^>]+>)?\s*\(/]
              : language === "swift"
                ? [/^\s*(?:(?:public|private|internal|open|final|static|class|mutating|nonmutating)\s+)*func\s+([A-Za-z_]\w*)\s*\(/]
                : language === "php"
                  ? [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+([A-Za-z_]\w*)\s*\(/]
                  : language === "java" || language === "csharp"
                    ? [/^\s*(?:(?:public|private|protected|internal|static|async|final|virtual|override|abstract|sealed)\s+)*(?:[A-Za-z_$][\w$<>,.?\[\]]*\s+)+([A-Za-z_$][\w$]*)\s*\(/]
                    : [
                        /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/,
                        /^\s*(?:(?:public|private|protected|static|async|override)\s+)*([A-Za-z_$][\w$]*)\s*\(/,
                      ]
  for (const pattern of patterns) {
    const match = line.match(pattern)
    const symbol = match?.[1]
    if (symbol && !/^(?:if|for|while|switch|match|catch|with)$/.test(symbol)) return symbol
  }
  return undefined
}

function indentedDeclarationEndLine(lines: string[], startIndex: number, maxLines = 80): number {
  const indent = lines[startIndex].match(/^[\t ]*/)?.[0].replace(/\t/g, "    ").length ?? 0
  let headerComplete = lines[startIndex].trimEnd().endsWith(":")
  for (let index = startIndex + 1; index < Math.min(lines.length, startIndex + maxLines); index += 1) {
    const value = lines[index]
    if (!value.trim()) continue
    if (!headerComplete) {
      headerComplete = value.trimEnd().endsWith(":")
      continue
    }
    const nextIndent = value.match(/^[\t ]*/)?.[0].replace(/\t/g, "    ").length ?? 0
    if (nextIndent <= indent && !/^\s*@/.test(value)) return index
  }
  return Math.min(lines.length, startIndex + maxLines)
}

export function boundedDeclarationEndLine(lines: string[], startLine: number, repositoryPath: string,
  maxLines = 80): number | undefined {
  const language = sourceLanguage(repositoryPath)
  const end = language === "python" || language === "ruby"
    ? indentedDeclarationEndLine(lines, startLine - 1, maxLines)
    : declarationEndLine(lines, startLine - 1, maxLines)
  // A single-line or capped heuristic result does not establish a body boundary.
  return end > startLine && (end < startLine + maxLines - 1 || end === lines.length) ? end : undefined
}

export function isConstructionClause(topic: string) {
  return /\b(?:construct(?:s|ed|ing|ions?|ors?)?|creat(?:e|es|ed|ing|ion)|initiali[sz](?:e|es|ed|ing|ations?)|factor(?:y|ies))\b|构造|初始化|工厂|创建/i.test(topic)
}

export function conceptConstructionOccurrenceHints(
  topics: string[],
  occurrences: Array<{ repository_path: string; line: number; anchor?: string }>,
  sources: Array<{ repository_path: string; content: string }>,
  maxHints = 24,
) {
  const constructionTopics = topics.filter(isConstructionClause)
  if (!constructionTopics.length) return []
  return occurrences.slice(0, Math.max(0, maxHints)).flatMap((occurrence) => {
    const source = sources.find((item) => item.repository_path === occurrence.repository_path)
    if (!source) return []
    const lines = splitSourceLines(source.content)
    const line = Number(occurrence.line)
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return []
    return [{
      topic: constructionTopics[0],
      topics: constructionTopics,
      repository_path: occurrence.repository_path,
      symbol: String(occurrence.anchor ?? "construction"),
      line_range: { start: Math.max(1, line - 4), end: Math.min(lines.length, line + 4) },
      matched_terms: ["exact-inventory-construction-occurrence"],
      evidence_status: "candidate-range-requires-read",
    }]
  })
}

function conceptContrastAnchors(topic: string) {
  const sides = topic.split(/\b(?:versus|vs\.?)\b/i)
  if (sides.length !== 2) return undefined
  const generic = new Set(["branch", "branches", "path", "paths", "method", "methods", "code", "source", "implementation", "behavior", "refresh", "render", "flow"])
  const left = [...new Set(topicTokens(sides[0]).filter((token) => !generic.has(token)))]
  const right = [...new Set(topicTokens(sides[1]).filter((token) => !generic.has(token)))]
  const leftOnly = left.filter((token) => !right.includes(token))
  const rightOnly = right.filter((token) => !left.includes(token))
  return leftOnly.length && rightOnly.length ? { left: leftOnly, right: rightOnly } : undefined
}

function sourceShowsConceptContrast(source: string, anchors: { left: string[]; right: string[] }) {
  const text = source.toLowerCase()
  return anchors.left.some((token) => text.includes(token))
    && anchors.right.some((token) => text.includes(token))
}

function conceptBranchAnchors(topic: string) {
  if (!/\b(?:branch(?:es)?|alternative(?:s)?)\b|分支|备选/i.test(topic)) return []
  const generic = new Set(["branch", "branches", "alternative", "alternatives", "path", "paths", "method", "methods", "code", "source", "implementation", "behavior", "handling", "refresh", "render", "flow"])
  return [...new Set(topicTokens(topic).filter((token) => !generic.has(token)))]
}

function sourceShowsBranchAnchor(source: string, anchors: string[]) {
  const text = source.toLowerCase()
  return anchors.some((token) => text.includes(token))
}

function requestsExplicitThreadJoin(topic: string) {
  return /\bjoin(?:s|ing|ed)?\b|等待线程|线程回收/i.test(topic)
}

function sourceShowsExplicitJoin(source: string) {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+:\s?/, "").replace(/\/\/.*$/, "").replace(/^\s*#.*$/, ""))
    .join("\n")
  if (/\bjoin_all\s*\(\s*[\w.]*\b(?:threads?|workers?|tasks?|futures?|handles?|jobs?)\w*/i.test(code)) return true
  for (const match of code.matchAll(/\b([A-Za-z_]\w*)\s*(?:\.|->)\s*join\s*\(/gi)) {
    const receiver = match[1]
    if (/(?:thread|worker|task|future|handle|job|pool|executor|group)/i.test(receiver)
      || new RegExp("\\bfor\\b[^\\n]{0,100}\\b" + receiver + "\\b[^\\n]{0,100}\\b(?:threads?|workers?|tasks?|futures?|handles?|jobs?)\\w*", "i").test(code)
      || new RegExp("\\b(?:thread|jthread|task|future)\\b[^\\n]{0,60}\\b" + receiver + "\\b", "i").test(code)) return true
  }
  return false
}

// Matching-only aliases for vocabulary already recognized by range discovery.
// Do not stem arbitrary names, change the original topic, or turn candidates
// into semantic proof. Quoted literals, paths and qualified identifiers stay
// opaque even when one segment happens to be an intent word.
function rangeIntentText(topic: string) {
  const aliases: Record<string, string> = {
    workers: "worker", threads: "thread", queues: "queue", messages: "message", logs: "log",
    starts: "start", started: "start", starting: "start",
    launches: "launch", launched: "launch", launching: "launch",
    stops: "stop", stopped: "stop", stopping: "stop",
    refreshes: "refresh", refreshed: "refresh", refreshing: "refresh",
    ticks: "tick", loops: "loop",
  }
  return topic.replace(
    /`[^`]*`|"[^"\n]*"|'[^'\n]*'|\b[A-Za-z0-9_]+(?:[./\\:-]+[A-Za-z0-9_]+)+\b|\b[A-Za-z_][\w$]*\s*\(\)|\b[A-Za-z]+\b/g,
    (token) => aliases[token.toLowerCase()] ?? token,
  )
}

// Matching context, never a replacement closure obligation. Recognize only a
// simple coordinated object list; retain original clauses and exact source
// spans. Other syntax (including independently qualified actions) is left alone.
export function conceptClauseQueryContexts(parentTopics: string[]) {
  return parentTopics.flatMap((parent) => {
    if (/[;；:：\n()（）\[\]{}]/.test(parent) || isConstructionClause(parent)) return []
    const clauses = atomicTopicClauses(parent)
    if (clauses.length < 2) return []
    const first = clauses[0].match(/^(.*?\b(?:[A-Za-z][\w-]*ing|[A-Za-z][\w-]*\s+of)\s+)([A-Za-z][\w-]*)$/i)
    const last = clauses[clauses.length - 1].match(/^([A-Za-z][\w-]*)(\s+[A-Za-z][\w-]*(?:\s+(?:into|from|to|in|on|with|without|before|after|for)\s+.+)?)?[.!?]?$/i)
    if (!first || !last || !clauses.slice(1, -1).every((clause) => /^[A-Za-z][\w-]*$/.test(clause))) return []
    const prefixStart = parent.indexOf(first[1])
    const lastStart = parent.lastIndexOf(clauses[clauses.length - 1])
    if (prefixStart < 0 || lastStart < 0 || !clauses.every((clause) => parent.includes(clause))) return []
    const prefix = { role: "shared-prefix", start: prefixStart, end: prefixStart + first[1].length, text: first[1] }
    const suffix = { role: "shared-suffix", start: lastStart + last[1].length, end: lastStart + last[1].length + (last[2]?.length ?? 0), text: last[2] ?? "" }
    return clauses.map((clause, index) => ({
      clause,
      parent_topic: parent,
      source_span: { start: parent.indexOf(clause), end: parent.indexOf(clause) + clause.length },
      object_token: index === 0 ? first[2] : index === clauses.length - 1 ? last[1] : clause,
      shared_spans: [prefix, ...(suffix.text ? [suffix] : [])], // 0-based, end-exclusive
    }))
  })
}

export function conceptMethodRangeHints(
  topics: string[],
  sources: Array<{ repository_path: string; content: string; definition_line: number }>,
  maxHints = 12,
  constructionOccurrences: Array<{ repository_path: string; line: number }> = [],
  parentTopics: string[] = [],
) {
  const queryContexts = conceptClauseQueryContexts(parentTopics)
  const intentTerms = (topic: string) => {
    const terms = new Set<string>()
    const add = (...values: string[]) => values.forEach((value) => terms.add(value))
    const constructionIntent = isConstructionClause(topic)
    const workerCreationIntent = /\b(?:worker|thread)\b.*\bcreation\b|\bcreation\b.*\b(?:worker|thread)\b|(?:工作线程|线程).{0,12}创建|创建.{0,12}(?:工作线程|线程)/i.test(topic)
    if (/\b(?:discover(?:y|s|ed|ing)?|enumerat(?:e|ion|ing)?|listing|list)\b|发现|枚举/i.test(topic)) add("discover", "list", "find", "start", "init")
    if (/\b(?:acquisit(?:ion|ions)|acquir(?:e|es|ed|ing))\b|获取|加锁/i.test(topic)) add("acquire", "lock", "start", "init")
    if (/\b(?:releas(?:e|es|ed|ing)|unlock(?:s|ed|ing)?)\b|释放|解锁/i.test(topic)) add("release", "unlock", "stop", "close", "shutdown")
    if (/\b(?:start|startup|launch)\b|启动/i.test(topic)) add("start")
    if (/\binitiali[sz](?:e|ation)?\b|初始化/i.test(topic)) add("init", "set")
    if (/\b(?:stop|shutdown|teardown|close)\b|停止|关闭/i.test(topic)) add("stop", "close", "shutdown", "destructor")
    if (requestsExplicitThreadJoin(topic)) add("join", "destructor")
    if (/\b(?:restore|restoration|disable|cleanup)\b|恢复|清理/i.test(topic)) add("restore", "disable", "stop")
    // A parameter noun (interval/周期) does not ask for a scheduling method.
    // Keep action aliases for explicit periodic execution or scheduling intent.
    if (/\b(?:periodic|schedul(?:e|es|ed|ing))\b|周期(?:性)?(?:地)?(?:执行|运行|刷新|循环)|调度/i.test(topic)) add("start", "schedule", "set", "run", "tick")
    if (/\b(?:refresh|tick|loop|worker|thread|creation)\b|刷新|线程|创建/i.test(topic)) add("run", "refresh", "tick", "worker", "thread", "loop")
    if (/\b(?:context|manager|enter|exit)\b|上下文/i.test(topic)) add("enter", "exit")
    if (/\b(?:nested|nesting|stack)\b|嵌套/i.test(topic)) add("renderable", "refresh", "start", "stop")
    if (/\b(?:terminal|jupyter|console|render\s*branch)\b|终端|渲染分支/i.test(topic)) add("refresh", "process_renderables", "render")
    if (/\b(?:redirect|stdout|stderr|stream)\b|重定向|标准输出|标准错误/i.test(topic)) add("redirect", "enable", "disable")
    if (/\bingress\b|入口/i.test(topic)) add("post", "enqueue", "sink", "submit", "publish", "send")
    if (!constructionIntent && (/\b(?:queue|enqueue)\b|入队/i.test(topic))) add("post", "enqueue")
    if (/\blog\b|日志/i.test(topic)) add("log", "sink")
    if (/\bflush(?:es|ing)?\b|刷新/i.test(topic)) add("flush")
    if (/\b(?:overflow|polic(?:y|ies)|queue(?:\s+[a-z-]+){0,3}\s+operations?|concrete(?:\s+[a-z-]+){0,3}\s+operations?|(?:enqueue|post|push|dequeue)(?:\s+[a-z-]+){0,2}\s+operations?|discard|overrun)\b|溢出|策略|队列操作|丢弃/i.test(topic)) add("post", "enqueue", "push", "discard", "overrun", "overflow", "policy")
    if (/\b(?:dispatch(?:ing|ed)?|message|dequeue)\b|分派|消息|出队/i.test(topic)) add("process", "dispatch", "dequeue")
    if (/\b(?:terminate|termination)\b|终止|退出/i.test(topic)) add("terminate", "process")
    if (workerCreationIntent) add("constructor")
    if (!workerCreationIntent && constructionIntent) add("constructor", "create", "init", "set")
    if (/\bfactory\b|工厂/i.test(topic)) add("factory", "create")
    if (/\bcreate\b|创建/i.test(topic)) add("create")
    return [...terms]
  }
  const rows = sources.flatMap((source) => {
    const language = sourceLanguage(source.repository_path)
    const lines = splitSourceLines(source.content)
    return lines.flatMap((line, index) => {
      const methodSymbol = methodDeclarationName(line, language)
      const typeSymbol = !methodSymbol && /\b(?:class|enum|struct|interface|type|trait|union)\b/.test(line)
        ? sourceDeclarationName(line, source.repository_path)
        : undefined
      const symbol = methodSymbol ?? typeSymbol
      if (!symbol) return []
      const declarationEnd = language === "python" || language === "ruby"
        ? indentedDeclarationEndLine(lines, index)
        : declarationEndLine(lines, index)
      const end = Math.min(declarationEnd, index + (typeSymbol ? 30 : 60))
      const declarationStart = typeSymbol && index > 0 && /^\s*(?:\/\/|#|\/\*|\*|\*\/)/.test(lines[index - 1])
        ? index - 1
        : index
      const originalBody = lines.slice(declarationStart, end).join("\n")
      const body = originalBody.toLowerCase()
      const symbolTerms = symbol
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
      if ((language === "cpp" || language === "c") && new RegExp(`\\b${symbol}::${symbol}\\s*\\(`).test(line)) {
        symbolTerms.push("constructor")
      }
      if (symbol.startsWith("~")) symbolTerms.push("destructor")
      const normalizedSymbol = symbolTerms.join("")
      return [{
        source,
        symbol,
        line: declarationStart + 1,
        end,
        normalizedSymbol,
        symbolTerms,
        body,
        objectTokens: queryContexts.length ? new Set(originalBody.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
          .toLowerCase().split(/[^a-z0-9]+/)) : undefined,
        hasBody: language === "python" || language === "ruby"
          ? end > index + 1
          : lines.slice(index, end).some((value) => value.includes("{")),
        isMethod: Boolean(methodSymbol),
      }]
    })
  })
  const hints = topics.flatMap((topic) => {
    const intentTopic = rangeIntentText(topic)
    const bindings = queryContexts.filter((item) => item.clause === topic)
    // A reused fragment under different parents has no unique shared scope.
    const queryContext = bindings.length === 1 ? bindings[0] : undefined
    const localTerms = intentTerms(intentTopic)
    // Only a shared action prefix may add intent. Object/scope suffixes are
    // weak ranking context: "queue messages" must not invent dispatch intent.
    const terms = [...new Set([...localTerms, ...(queryContext
      ? intentTerms(rangeIntentText(queryContext.shared_spans.find((span) => span.role === "shared-prefix")!.text))
      : [])])]
    const scopeTokens = queryContext ? topicTokens(rangeIntentText(queryContext.shared_spans
      .filter((span) => span.role === "shared-suffix").map((span) => span.text).join(" "))) : []
    if (!terms.length) return []
    const contrast = conceptContrastAnchors(intentTopic)
    const contrastRangeAvailable = contrast && rows.some((row) => sourceShowsConceptContrast(row.body, contrast))
    const branchAnchors = conceptBranchAnchors(intentTopic)
    const branchRangeAvailable = branchAnchors.length > 0 && rows.some((row) => sourceShowsBranchAnchor(row.body, branchAnchors))
    const constructionTopic = isConstructionClause(intentTopic)
    const componentScopeTokens = topicTokens(intentTopic).filter((token) =>
      !["all", "production", "code", "path", "paths", "that", "or", "create", "initialize", "initialization", "construct", "constructing", "constructed", "construction", "constructor", "component"].includes(token),
    )
    const dispatchActionCount = [
      /\blog\b|日志/i,
      /\bflush(?:es|ing)?\b|刷新/i,
      /\bterminate|termination\b|终止|退出/i,
    ].filter((pattern) => pattern.test(intentTopic)).length
    const multiActionDispatch = /\bdispatch(?:ing|ed)?\b|分派/i.test(intentTopic) && dispatchActionCount >= 2
    const joinImplementation = requestsExplicitThreadJoin(intentTopic)
    const explicitJoinRangeAvailable = joinImplementation && rows.some((row) => sourceShowsExplicitJoin(row.body))
    const candidateLimit = /\b(?:all|every|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b.*\b(?:polic(?:y|ies)|operations?|variants?|modes?)\b|\b(?:full[- ]?queue|concrete|bounded\s+queue|direct|enqueue|dequeue|post|push)\b.*\b(?:policies|operations|variants|modes)\b|全部策略|所有操作/i.test(intentTopic)
      ? 12
      : /\b(?:production|all|every)\b.*\b(?:paths?|construction|initialization|callers?|usages?)\b|生产路径|全部路径|所有路径/i.test(intentTopic)
        ? 20
        : multiActionDispatch ? 6 : 2
    const directDispatchTargets = new Set<string>()
    if (multiActionDispatch) {
      for (const row of rows.filter((item) => item.symbolTerms.some((term) => ["process", "dispatch", "dequeue"].includes(term)))) {
        for (const match of row.body.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
          if (!/^(?:if|for|while|switch|match|catch|assert)$/.test(match[1])) directDispatchTargets.add(match[1].toLowerCase())
        }
      }
    }
    const ranked = rows
      .map((row) => {
        const object = queryContext && rangeIntentText(queryContext.object_token).toLowerCase()
        const objectVariants = object === "termination" ? ["termination", "terminate"] : object ? [object] : []
        const objectLocated = !queryContext || objectVariants.some((token) =>
          row.symbolTerms.includes(token) || row.objectTokens!.has(token))
        const scopeMatches = scopeTokens.filter((token) => row.symbolTerms.includes(token) || row.objectTokens?.has(token))
        const constructionOccurrence = constructionTopic && row.isMethod && constructionOccurrences.some((item) =>
          item.repository_path === row.source.repository_path && item.line >= row.line && item.line <= row.end,
        )
        const normalizedTerms = terms.map((term) => ({ raw: term, compact: term.toLowerCase().replace(/[^a-z0-9]+/g, "") }))
        const nameMatches = normalizedTerms
          .filter((term) => row.normalizedSymbol === term.compact || row.symbolTerms.includes(term.compact))
          .map((term) => term.raw)
        const exactNameMatches = normalizedTerms.filter((term) => row.normalizedSymbol === term.compact).map((term) => term.raw)
        const bodyMatches = terms.filter((term) => row.body.includes(term))
        const excludes = terms.includes("log") && !terms.includes("flush")
          ? ["flush"]
          : terms.includes("flush") && !terms.includes("log")
            ? ["log", "sink"]
            : []
        const genericConstructionName = nameMatches.length > 0
          && nameMatches.every((term) => ["constructor", "set"].includes(term))
        const delegatedConstructor = row.symbolTerms.includes("constructor")
          && (new RegExp(`(?<!:):\\s*${row.symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\(`, "i").test(row.body)
            || /\bthis\s*\(/i.test(row.body))
        const conflict = (contrastRangeAvailable && contrast && !sourceShowsConceptContrast(row.body, contrast))
          || (branchRangeAvailable && !sourceShowsBranchAnchor(row.body, branchAnchors))
          || (explicitJoinRangeAvailable && !sourceShowsExplicitJoin(row.body))
          || excludes.some((term) => row.symbolTerms.includes(term))
          || (constructionTopic && !constructionOccurrence
            && genericConstructionName
            && !delegatedConstructor
            && componentScopeTokens.length > 0
            && !componentScopeTokens.some((term) => row.body.includes(term)))
        const matched = [...new Set([...nameMatches, ...bodyMatches])]
        const structuralNameMatches = nameMatches.filter((term) => term === "constructor" || term === "destructor").length
        const explicitJoinBody = joinImplementation && row.hasBody && sourceShowsExplicitJoin(row.body)
        return {
          row,
          scopeMatches: scopeMatches.length,
          score: !objectLocated || conflict || (nameMatches.length === 0 && !constructionOccurrence && !explicitJoinBody)
            ? -1
            : matched.length * 100
              + exactNameMatches.length * 100
              + nameMatches.length * 100
              + (constructionOccurrence ? 600 : 0)
              + (directDispatchTargets.has(row.symbol.toLowerCase()) ? 500 : 0)
              + (directDispatchTargets.has(row.symbol.toLowerCase()) && row.hasBody ? 250 : 0)
              + (explicitJoinBody ? 500 : 0)
              - structuralNameMatches * 75,
          matched,
        }
      })
      .filter((item) => item.score >= 100)
      .sort((left, right) => right.score - left.score || right.scopeMatches - left.scopeMatches || left.row.line - right.row.line)
      .filter((item, index, items) => items.findIndex((other) =>
        other.row.source.repository_path === item.row.source.repository_path
          && other.row.symbol === item.row.symbol
          && other.row.line === item.row.line,
      ) === index)
    // This helper locates requested behavior. A class window can mention many
    // action names without containing their implementations. Prefer existing
    // structurally located method bodies, with file diversity inside each
    // role tier; a new file must not promote a declaration over a body.
    // Keep declarations as fallback leads. Construction
    // selection keeps its occurrence/overload ordering unchanged.
    const roleTiers = constructionTopic ? [ranked] : [
      ranked.filter((item) => item.row.isMethod && item.row.hasBody),
      ranked.filter((item) => !item.row.isMethod || !item.row.hasBody),
    ]
    const diversityOrdered = roleTiers.flatMap((tier) => [
      ...tier.filter((item, index, items) => items.findIndex((other) =>
        other.row.source.repository_path === item.row.source.repository_path,
      ) === index),
      ...tier,
    ].filter((item, index, items) => items.findIndex((other) =>
      other.row.source.repository_path === item.row.source.repository_path
        && other.row.symbol === item.row.symbol
        && other.row.line === item.row.line,
    ) === index))
    const diverse = multiActionDispatch ? [
      ...ranked.filter((item) => directDispatchTargets.has(item.row.symbol.toLowerCase())),
      ...diversityOrdered,
    ].filter((item, index, items) => items.findIndex((other) =>
      other.row.source.repository_path === item.row.source.repository_path
        && other.row.symbol === item.row.symbol
        && other.row.line === item.row.line,
    ) === index) : diversityOrdered
    return diverse.slice(0, candidateLimit)
      .map(({ row, matched }) => ({
        topic,
        repository_path: row.source.repository_path,
        symbol: row.symbol,
        line_range: { start: row.line, end: row.end },
        matched_terms: matched,
        evidence_status: "candidate-range-requires-read",
      }))
  })
  const merged: Array<(typeof hints)[number] & { topics: string[] }> = []
  for (const hint of hints) {
    const existing = merged.find((other) =>
      other.repository_path === hint.repository_path
        && other.symbol === hint.symbol
        && other.line_range.start === hint.line_range.start,
    )
    if (existing) {
      existing.topics = [...new Set([...existing.topics, hint.topic])]
      existing.matched_terms = [...new Set([...existing.matched_terms, ...hint.matched_terms])]
      continue
    }
    merged.push({ ...hint, topics: [hint.topic] })
  }
  const remaining = merged.map((hint, index) => ({ hint, index }))
  const uncoveredTopics = new Set(topics)
  const selected: typeof merged = []
  while (remaining.length && selected.length < Math.max(0, maxHints)) {
    remaining.sort((left, right) => {
      const coverageDelta = right.hint.topics.filter((topic) => uncoveredTopics.has(topic)).length
        - left.hint.topics.filter((topic) => uncoveredTopics.has(topic)).length
      return coverageDelta || left.index - right.index
    })
    const [{ hint }] = remaining.splice(0, 1)
    selected.push(hint)
    for (const topic of hint.topics) uncoveredTopics.delete(topic)
  }
  for (const hint of [...selected]) {
    if (!isConstructionClause(hint.topic)) continue
    for (const row of rows) {
      if (selected.length >= Math.max(0, maxHints)) break
      if (!row.isMethod
        || row.source.repository_path !== hint.repository_path
        || row.symbol !== hint.symbol
        || Math.min(Math.abs(row.line - hint.line_range.end), Math.abs(hint.line_range.start - row.end)) > 40
        || selected.some((item) => item.repository_path === row.source.repository_path
          && item.symbol === row.symbol && item.line_range.start === row.line)) continue
      selected.push({
        topic: hint.topic,
        topics: [...hint.topics],
        repository_path: row.source.repository_path,
        symbol: row.symbol,
        line_range: { start: row.line, end: row.end },
        matched_terms: ["adjacent-same-symbol-overload"],
        evidence_status: "candidate-range-requires-read",
      })
    }
  }
  // An enumerated queue-policy branch is incomplete if its directly invoked
  // operation body was ranked below the per-topic lexical candidate cutoff.
  // Follow only operation-shaped calls already visible in selected ranges.
  const operationTopic = (topic: string) =>
    /\b(?:queue|enqueue|dequeue|overflow|overrun|discard|polic(?:y|ies)|push|pop)\b|队列|入队|出队|溢出|策略/i.test(topic)
      && /\b(?:all|every|concrete|full|bounded|operations?|polic(?:y|ies))\b|全部|所有|具体|满队列/i.test(topic)
  const operationCallTargets = new Map<string, string[]>()
  for (const hint of selected) {
    const relevantTopics = hint.topics.filter(operationTopic)
    if (!relevantTopics.length) continue
    const sourceRow = rows.find((row) => row.source.repository_path === hint.repository_path
      && row.symbol === hint.symbol && row.line === hint.line_range.start)
    if (!sourceRow) continue
    for (const match of sourceRow.body.matchAll(/(?:\.|->|::)\s*([A-Za-z_$][\w$]*)\s*\(/g)) {
      const target = match[1].toLowerCase()
      if (!/^(?:enqueue|dequeue|push|pop|post|send|submit|discard|overrun)/.test(target)) continue
      operationCallTargets.set(target, [...new Set([...(operationCallTargets.get(target) ?? []), ...relevantTopics])])
    }
  }
  let followedOperations = 0
  for (const [target, relevantTopics] of operationCallTargets) {
    for (const row of rows) {
      if (followedOperations >= 8 || selected.length >= Math.max(0, maxHints)) break
      if (!row.isMethod || !row.hasBody || row.symbol.toLowerCase() !== target
        || selected.some((item) => item.repository_path === row.source.repository_path
          && item.symbol === row.symbol && item.line_range.start === row.line)) continue
      selected.push({
        topic: relevantTopics[0],
        topics: relevantTopics,
        repository_path: row.source.repository_path,
        symbol: row.symbol,
        line_range: { start: row.line, end: row.end },
        matched_terms: ["observed-direct-operation-call"],
        evidence_status: "candidate-range-requires-read",
      })
      followedOperations += 1
    }
    if (followedOperations >= 8 || selected.length >= Math.max(0, maxHints)) break
  }
  return selected.map((hint) => ({ ...hint, topic_match_basis: "heuristic-action-match" as const }))
}

type ConceptRangeTopics = { topics?: string[]; candidate_only_topics?: string[] }
const conceptRangeTopicKey = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ")

// Reading a lexical candidate verifies its bytes, not its assigned topic.
export function conceptRangeLocatedTopics(range: ConceptRangeTopics): string[] {
  const candidates = new Set((range.candidate_only_topics ?? []).map(conceptRangeTopicKey))
  return (range.topics ?? []).filter((topic) => !candidates.has(conceptRangeTopicKey(topic)))
}

// Co-location does not upgrade another topic; an independent location anchor
// may upgrade only the same topic. Used by coalescing and late range recovery.
export function mergeConceptRangeTopics(left: ConceptRangeTopics, right: ConceptRangeTopics): ConceptRangeTopics {
  const topics = [...new Set([...(left.topics ?? []), ...(right.topics ?? [])])]
  const located = new Set([...conceptRangeLocatedTopics(left), ...conceptRangeLocatedTopics(right)].map(conceptRangeTopicKey))
  const candidateKeys = new Set([...(left.candidate_only_topics ?? []), ...(right.candidate_only_topics ?? [])].map(conceptRangeTopicKey))
  const candidates = topics.filter((topic) => candidateKeys.has(conceptRangeTopicKey(topic)) && !located.has(conceptRangeTopicKey(topic)))
  return { topics, candidate_only_topics: candidates.length ? candidates : undefined }
}

export function conceptMethodRangeEvidence(
  hints: Array<{
    topic: string
    topics?: string[]
    repository_path: string
    symbol: string
    symbols?: string[]
    line_range: { start: number; end: number }
    matched_terms: string[]
    topic_match_basis?: string
    candidate_only_topics?: string[]
  }>,
  sources: Array<{ repository_path: string; content: string }>,
  maxEvidence = 9,
) {
  const taggedHints = hints.map((hint) => ({ ...hint, candidate_only_topics:
    hint.topic_match_basis === "heuristic-action-match" ? hint.topics?.length ? hint.topics : [hint.topic] : hint.candidate_only_topics }))
  const coalesced = taggedHints.reduce<typeof hints>((rows, hint) => {
    const hintTopics = hint.topics?.length ? hint.topics : [hint.topic]
    const compatible = rows.find((row) => {
      if (row.repository_path !== hint.repository_path) return false
      const gap = Math.max(0, hint.line_range.start - row.line_range.end - 1, row.line_range.start - hint.line_range.end - 1)
      const combinedStart = Math.min(row.line_range.start, hint.line_range.start)
      const combinedEnd = Math.max(row.line_range.end, hint.line_range.end)
      return gap <= 5 && combinedEnd - combinedStart + 1 <= 60
    })
    if (!compatible) {
      rows.push({ ...hint, symbols: hint.symbols?.length ? hint.symbols : [hint.symbol] })
      return rows
    }
    compatible.line_range = {
      start: Math.min(compatible.line_range.start, hint.line_range.start),
      end: Math.max(compatible.line_range.end, hint.line_range.end),
    }
    Object.assign(compatible, mergeConceptRangeTopics(
      { topics: compatible.topics?.length ? compatible.topics : [compatible.topic], candidate_only_topics: compatible.candidate_only_topics },
      { topics: hintTopics, candidate_only_topics: hint.candidate_only_topics },
    ))
    compatible.matched_terms = [...new Set([...compatible.matched_terms, ...hint.matched_terms])]
    compatible.symbols = [...new Set([...(compatible.symbols?.length ? compatible.symbols : [compatible.symbol]), ...(hint.symbols?.length ? hint.symbols : [hint.symbol])])]
    return rows
  }, [])
  const remaining = coalesced.map((hint, index) => ({ hint, index }))
  const uncoveredTopics = new Set(coalesced.flatMap((hint) => hint.topics?.length ? hint.topics : [hint.topic]))
  const selected: typeof hints = []
  while (remaining.length && selected.length < Math.max(0, maxEvidence)) {
    remaining.sort((left, right) => {
      const leftTopics = left.hint.topics?.length ? left.hint.topics : [left.hint.topic]
      const rightTopics = right.hint.topics?.length ? right.hint.topics : [right.hint.topic]
      const coverageDelta = rightTopics.filter((topic) => uncoveredTopics.has(topic)).length
        - leftTopics.filter((topic) => uncoveredTopics.has(topic)).length
      return coverageDelta || left.index - right.index
    })
    const [{ hint }] = remaining.splice(0, 1)
    selected.push(hint)
    for (const topic of hint.topics?.length ? hint.topics : [hint.topic]) uncoveredTopics.delete(topic)
  }
  return selected.flatMap((hint) => {
    const source = sources.find((candidate) => candidate.repository_path === hint.repository_path)
    if (!source) return []
    const lines = splitSourceLines(source.content)
    let start = Math.max(1, Math.min(lines.length, Math.floor(hint.line_range.start)))
    let end = Math.max(start, Math.min(lines.length, Math.floor(hint.line_range.end), start + 59))
    const topics = hint.topics?.length ? hint.topics : [hint.topic]
    if (/\.(?:h|hpp|hxx|c|cc|cpp|cxx)$/i.test(hint.repository_path)) {
      if (topics.some((topic) => /\b(?:queue|enqueue|dequeue|overflow|overrun|discard|polic(?:y|ies))\b|队列|入队|出队|溢出|策略/i.test(topic))) {
        for (let line = start - 1; line >= Math.max(1, start - 7); line -= 1) {
          if (!/^\s*#\s*(?:if|ifdef|ifndef|else|elif)\b/.test(lines[line - 1] ?? "")) continue
          const between = lines.slice(line, start - 1)
          if (between.some((value) => methodDeclarationName(value, sourceLanguage(hint.repository_path)))) break
          if (end - line + 1 <= 60) start = line
          break
        }
      }
      if (topics.some(isConstructionClause)) {
        for (let line = start - 1; line >= Math.max(1, start - 6); line -= 1) {
          const declaration = lines[line - 1] ?? ""
          if (!/\b(?:class|struct|record)\b/.test(declaration)) continue
          const typeSymbol = sourceDeclarationName(declaration, hint.repository_path)
          if (!typeSymbol) continue
          const templateLine = line > 1 && /^\s*template\s*</.test(lines[line - 2] ?? "") ? line - 1 : line
          const escapedType = typeSymbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          let aliasEnd = end
          for (let candidate = end + 1; candidate <= Math.min(lines.length, end + 6); candidate += 1) {
            if (/^\s*(?:using|typedef)\b/.test(lines[candidate - 1] ?? "")
              && new RegExp(`\\b${escapedType}\\b`).test(lines[candidate - 1])) aliasEnd = candidate
          }
          if (aliasEnd - templateLine + 1 <= 60) {
            start = templateLine
            end = aliasEnd
          }
          break
        }
        const constructionText = lines.slice(start - 1, end).join("\n")
        for (let line = start - 1; line >= Math.max(1, start - 12); line -= 1) {
          const declaration = lines[line - 1] ?? ""
          const constant = declaration.match(/\b([A-Za-z_][A-Za-z_0-9]*)\s*=\s*[^=]/)
          if (!constant || !(/\b(?:const|constexpr|static|final|let|var)\b|#define/.test(declaration)
            || /^[A-Z][A-Z_0-9]*$/.test(constant[1]))) continue
          if (!new RegExp(`\\b${constant[1]}\\b`).test(constructionText)) continue
          if (end - line + 1 <= 60) start = line
          break
        }
      }
    }
    const numberedContent = lines.slice(start - 1, end)
      .map((line, index) => `${start + index}: ${line}`)
      .join("\n")
    if (!numberedContent.trim()) return []
    const verifiedTopics = topics.filter((topic) => {
      const contrast = conceptContrastAnchors(topic)
      if (contrast && !sourceShowsConceptContrast(numberedContent, contrast)) return false
      const branchAnchors = conceptBranchAnchors(topic)
      if (branchAnchors.length > 0 && !sourceShowsBranchAnchor(numberedContent, branchAnchors)) return false
      return !requestsExplicitThreadJoin(topic)
        || sourceShowsExplicitJoin(numberedContent)
    })
    if (!verifiedTopics.length) return []
    return [{
      topics: verifiedTopics,
      candidate_only_topics: hint.candidate_only_topics?.filter((topic) => verifiedTopics.includes(topic)),
      repository_path: hint.repository_path,
      symbol: hint.symbol,
      symbols: hint.symbols?.length && hint.symbols.length > 1 ? hint.symbols : undefined,
      line_range: { start, end },
      matched_terms: hint.matched_terms,
      citation_status: "verified-worktree-file",
      evidence_type: "verified-worktree-range",
      numbered_content: numberedContent,
    }]
  })
}

export function conceptClauseEvidenceIndex(evidence: Array<{ topics?: unknown[] }>) {
  const clauses = new Map<string, { clause: string; range_ids: number[] }>()
  evidence.forEach((item, index) => {
    for (const rawTopic of item.topics ?? []) {
      const clause = String(rawTopic ?? "").trim().replace(/\s+/g, " ")
      if (!clause) continue
      const key = clause.toLowerCase()
      const row = clauses.get(key) ?? { clause, range_ids: [] }
      if (!row.range_ids.includes(index + 1)) row.range_ids.push(index + 1)
      clauses.set(key, row)
    }
  })
  return [...clauses.values()]
}

// These are observed source-location anchors, not proof that a range explains
// a requested behavior. Unlisted ranges remain available as verified source.
export function conceptEvidenceRoleHints(
  ranges: Array<{ repository_path: string; line_range: { start: number; end: number } }>,
  primaryDefinition?: { repository_path: string; line: number },
  directCalls: Array<{ repository_path: string; line: number; queried_symbol?: string }> = [],
  dependencyDefinitions: Array<{ repository_path: string; line?: number }> = [],
) {
  const contains = (range: typeof ranges[number], anchor: { repository_path: string; line: number }) =>
    range.repository_path === anchor.repository_path
      && Number.isInteger(anchor.line)
      && anchor.line > 0
      && range.line_range.start <= anchor.line
      && anchor.line <= range.line_range.end
  return ranges.flatMap((range, index) => {
    const roles: string[] = []
    if (primaryDefinition && contains(range, primaryDefinition)) roles.push("ranked_candidate_definition")
    const observedCalls = directCalls.filter((call) => contains(range, call))
    if (observedCalls.length) roles.push("lexical_call_candidate")
    if (dependencyDefinitions.some((definition) =>
      definition.line !== undefined && contains(range, { repository_path: definition.repository_path, line: definition.line }),
    )) roles.push("verified_dependency_definition")
    const callSymbols = [...new Set(observedCalls.map((call) => call.queried_symbol).filter(Boolean))]
    return roles.length ? [{ range_id: index + 1, roles, ...(callSymbols.length ? { call_symbols: callSymbols } : {}) }] : []
  })
}

// Report only a narrow, checkable gap: a call in a returned range has a unique
// body in the same source file, but that body was not returned. This is not a
// claim about the callee's behavior or about definitions in other files.
export function conceptSameFileCalleeBodyGaps(
  ranges: Array<{ repository_path: string; line_range: { start: number; end: number } }>,
  sources: Array<{ repository_path: string; content: string }>,
  maxGaps = 8,
) {
  const sourceByPath = new Map(sources.map((source) => [source.repository_path, splitSourceLines(source.content)]))
  const ignored = new Set(["if", "for", "while", "switch", "catch", "sizeof", "decltype", "return", "new", "delete", "throw", "assert"])
  const definitionCache = new Map<string, Array<{ start: number; end: number }>>()
  const definitionRanges = (repositoryPath: string, symbol: string, lines: string[]) => {
    const key = `${repositoryPath}\0${symbol}`
    const cached = definitionCache.get(key)
    if (cached) return cached
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const language = sourceLanguage(repositoryPath)
    const found: Array<{ start: number; end: number }> = []
    lines.forEach((line, index) => {
      const value = line.trim()
      if (!value || /^(?:\/\/|\/\*|\*|#)/.test(value)) return
      const pythonOrRuby = language === "python" || language === "ruby"
      const header = lines.slice(index, Math.min(index + 4, lines.length)).join(" ")
      const namedDefinition = pythonOrRuby
        ? new RegExp(`^(?:async\\s+)?def\\s+${escaped}\\s*\\(`).test(value)
        : language === "go"
          ? new RegExp(`^func\\s*(?:\\([^)]*\\)\\s*)?${escaped}\\s*\\(`).test(value)
          : language === "rust"
            ? new RegExp(`^(?:(?:pub|async|unsafe|const)\\s+)*fn\\s+${escaped}\\s*\\(`).test(value)
            : new RegExp(`^(?:(?:[\\w:<>,*&\\[\\]]+|::)\\s+)*(?:[\\w:]+::)?${escaped}\\s*\\([^;{}]*\\)\\s*(?:(?:const|noexcept|override|final)\\s*)?(?:(?:->|:)\\s*[^;{}]+)?\\{`).test(header)
      if (!namedDefinition) return
      const end = pythonOrRuby
        ? (() => {
            const indent = (line.match(/^\s*/) ?? [""])[0].length
            for (let next = index + 1; next < lines.length; next += 1) {
              if (!lines[next].trim()) continue
              if ((lines[next].match(/^\s*/) ?? [""])[0].length <= indent) return next
            }
            return lines.length
          })()
        : declarationEndLine(lines, index)
      found.push({ start: index + 1, end: Math.max(index + 1, end) })
    })
    definitionCache.set(key, found)
    return found
  }
  const gaps: Array<{ call_range_id: number; call_line: number; symbol: string; repository_path: string; definition_line_range: { start: number; end: number } }> = []
  const seen = new Set<string>()
  ranges.forEach((range, rangeIndex) => {
    const lines = sourceByPath.get(range.repository_path)
    if (!lines) return
    const start = Math.max(1, range.line_range.start)
    const end = Math.min(lines.length, range.line_range.end)
    for (let lineNumber = start; lineNumber <= end; lineNumber += 1) {
      const line = (lines[lineNumber - 1] ?? "")
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""')
        .replace(/\/\/.*$|#.*$/, "")
      for (const match of line.matchAll(/(?<![\w.$:>])([A-Za-z_$][\w$]*)\s*\(/g)) {
        const symbol = match[1]
        if (ignored.has(symbol) || seen.has(`${range.repository_path}\0${symbol}`)) continue
        const definitions = definitionRanges(range.repository_path, symbol, lines)
        if (definitions.length !== 1) continue
        const definition = definitions[0]
        // A signature or a recursive self-reference does not identify another
        // callee body. In particular, multiline declarations are not calls.
        if (lineNumber >= definition.start && lineNumber <= definition.end) continue
        const bodyCovered = ranges.some((candidate) => candidate.repository_path === range.repository_path
          && candidate.line_range.start <= definition.start && candidate.line_range.end >= definition.end)
        if (bodyCovered) continue
        seen.add(`${range.repository_path}\0${symbol}`)
        gaps.push({ call_range_id: rangeIndex + 1, call_line: lineNumber, symbol, repository_path: range.repository_path, definition_line_range: definition })
      }
    }
  })
  return gaps.slice(0, Math.max(0, maxGaps))
}

// Preserve optional read locators only after source fitting; navigation may
// never displace an excerpt or promote PARTIAL_FINAL to complete evidence.
export function attachPartialCalleeBodyGaps(
  packet: Record<string, any>, gaps: Array<Record<string, any>>, maxChars: number,
) {
  if (packet.status !== "PARTIAL_FINAL" || JSON.stringify(packet).length > maxChars) return packet
  const callRanges = packet.answer_packet?.verified_range_evidence
    ?? packet.quality_floor?.recovery_plan?.verified_range_evidence ?? []
  const provided = packetObservedSourceRanges(packet)
  let result = packet
  const selected: Array<Record<string, any>> = []
  for (const gap of gaps) {
    const repositoryPath = String(gap.repository_path ?? "").replace(/\\/g, "/")
    const definition = gap.definition_line_range
    const call = callRanges[Number(gap.call_range_id) - 1]
    if (!repositoryPath || /^(?:\/|[A-Za-z]:)|(?:^|\/)\.\.(?:\/|$)/.test(repositoryPath)
      || !Number.isInteger(gap.call_range_id) || !call || call.repository_path !== repositoryPath
      || !Number.isInteger(call.line_range?.start) || !Number.isInteger(call.line_range?.end)
      || call.line_range.start < 1 || call.line_range.end < call.line_range.start
      || !Number.isInteger(gap.call_line) || gap.call_line < call.line_range?.start || gap.call_line > call.line_range?.end
      || !Number.isInteger(definition?.start) || !Number.isInteger(definition?.end)
      || definition.start < 1 || definition.end < definition.start) continue
    // Locator bounds are not delivered source. Require the actual caller row
    // and subtract only observed rows, just as the downstream read hints do.
    const callerCoverage = packetObservedSourceRanges({ answer_packet: { verified_range_evidence: [call] } })
    if (!callerCoverage.some(range => range.repositoryPath === repositoryPath
      && range.start <= gap.call_line && range.end >= gap.call_line)) continue
    const coverage = provided.filter(item => item.repositoryPath === repositoryPath)
      .sort((a, b) => a.start - b.start)
    const unshown: Array<{ start: number; end: number }> = []
    let next = definition.start
    for (const range of coverage) {
      if (range.end < next || range.start > definition.end) continue
      if (range.start > next) unshown.push({ start: next, end: Math.min(range.start - 1, definition.end) })
      next = Math.max(next, range.end + 1)
    }
    if (next <= definition.end) unshown.push({ start: next, end: definition.end })
    if (!unshown.length) continue
    const hint = { ...gap, repository_path: repositoryPath, unshown_line_ranges: unshown }
    const hints = [...selected, hint]
    // Keep navigation with its source owner. A raw PARTIAL recovery plan is
    // not an answer packet and must not acquire an evidence-less answer shell.
    const navigation = Array.isArray(packet.answer_packet?.verified_range_evidence)
      ? { answer_packet: { ...result.answer_packet, same_file_callee_body_gaps: hints } }
      : { quality_floor: { ...result.quality_floor, recovery_plan: {
          ...result.quality_floor.recovery_plan, same_file_callee_body_gaps: hints,
        } } }
    const candidate = { ...result, ...navigation,
      ...(result.output_budget ? { output_budget: { ...result.output_budget } } : {}) }
    if (candidate.output_budget) for (let pass = 0; pass < 3; pass++) {
      candidate.output_budget.returned_chars = JSON.stringify(candidate).length
      candidate.output_budget.within_budget = candidate.output_budget.returned_chars <= maxChars
    }
    if (JSON.stringify(candidate).length <= maxChars) { selected.push(hint); result = candidate }
  }
  return result
}

// Convert existing same-file gap locators into optional native-read bounds.
// This is not a complete recovery plan or a proof that a callee effect is needed.
// No parsing, filesystem scan, or cross-file relationship inference occurs here.
export function conceptCalleeRecoveryReadHints(packet: Record<string, any>) {
  const hints: Array<{ repositoryPath: string; start: number; end: number; symbol: string }> = []
  if (!["PARTIAL_FINAL", "CONTEXT_READY"].includes(packet.status)) return hints
  const owner = packet.answer_packet ?? packet.quality_floor?.recovery_plan
  const rows = owner?.verified_range_evidence
  if (!Array.isArray(rows) || !Array.isArray(owner?.same_file_callee_body_gaps)) return hints
  const safePath = (value: unknown) => safeRelativeSourcePath(value) ?? ""
  const validRange = (range: any) => Number.isSafeInteger(range?.start) && Number.isSafeInteger(range?.end)
    && range.start > 0 && range.end >= range.start
  const provided = packetObservedSourceRanges(packet)
  const seen = new Set<string>()
  for (const gap of owner.same_file_callee_body_gaps) {
    const file = safePath(gap?.repository_path)
    const definition = gap?.definition_line_range
    const call = Number.isSafeInteger(gap?.call_range_id) && gap.call_range_id > 0 ? rows[gap.call_range_id - 1] : undefined
    if (!file || !validRange(definition) || !call || !validRange(call.line_range)
      || safePath(call.repository_path) !== file || !Number.isSafeInteger(gap.call_line)
      || gap.call_line < call.line_range.start || gap.call_line > call.line_range.end
      || typeof gap.symbol !== "string" || !gap.symbol.trim()) continue
    const callerCoverage = packetObservedSourceRanges({ answer_packet: { verified_range_evidence: [call] } })
    if (!callerCoverage.some(range => range.repositoryPath === file
      && range.start <= gap.call_line && range.end >= gap.call_line)) continue
    const unshown = gap.unshown_line_ranges === undefined ? [definition] : gap.unshown_line_ranges
    if (!Array.isArray(unshown) || !unshown.length || unshown.some(range => !validRange(range)
      || range.start < definition.start || range.end > definition.end)) continue
    const coverage = provided.filter(range => range.repositoryPath === file)
      .sort((a, b) => a.start - b.start)
    const emit = (start: number, end: number) => {
      if (end < start) return
      const id = JSON.stringify([file, start, end])
      if (seen.has(id)) return
      seen.add(id)
      hints.push({ repositoryPath: file, start, end, symbol: gap.symbol })
    }
    for (const range of unshown) {
      let next = range.start
      for (const covered of coverage) {
        if (covered.end < next || covered.start > range.end) continue
        if (covered.start > next) emit(next, Math.min(covered.start - 1, range.end))
        next = Math.max(next, covered.end + 1)
      }
      if (next <= range.end) emit(next, range.end)
    }
  }
  return hints
}

// Restore already observed range symbols after source fitting. They identify
// the excerpt's source, not its relationship to the requested component.
// Optional metadata is all-or-nothing: it must never evict source or locators.
export function attachConceptRangeSourceIdentities(
  packet: Record<string, any>, evidence: Array<Record<string, any>>, maxChars: number,
) {
  if (!Number.isFinite(maxChars) || JSON.stringify(packet).length > maxChars) return packet
  const inAnswer = Array.isArray(packet.answer_packet?.verified_range_evidence)
  const owner = inAnswer ? packet.answer_packet : packet.quality_floor?.recovery_plan
  if (!Array.isArray(owner?.verified_range_evidence)) return packet
  const key = (item: Record<string, any>) => {
    const file = String(item.repository_path ?? "").replace(/\\/g, "/")
    const { start, end } = item.line_range ?? {}
    if (!file || /^(?:\/|[A-Za-z]:)|(?:^|\/)\.\.(?:\/|$)/.test(file)
      || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return ""
    return JSON.stringify([file, start, end])
  }
  const originals = new Map<string, Array<Record<string, any>>>()
  for (const item of evidence) {
    const id = key(item)
    if (!id) continue
    originals.set(id, [...(originals.get(id) ?? []), item])
  }
  let changed = false
  const ranges = owner.verified_range_evidence.map((range: Record<string, any>) => {
    if (![range.numbered_excerpt, range.source_excerpt].some(value => typeof value === "string" && value.length)) return range
    const matches = originals.get(key(range)) ?? []
    if (matches.length !== 1) return range
    const original = matches[0]
    if (original.citation_status !== "verified-worktree-file"
      || typeof original.numbered_content !== "string" || !original.numbered_content.length) return range
    // Identity restoration must not legitimize altered source or line labels.
    // Whitespace can carry meaning in any language (including in literals).
    const { start, end } = range.line_range
    const sourceRows = (text: string, numbered: boolean): string[] | undefined => {
      const lines = text.split(/\r?\n/)
      if (lines.length !== end - start + 1) return undefined
      if (!numbered) return lines
      const labels = lines.map(line => line.match(/^(\d+): ?(.*)$/))
      if (labels.some((label, index) => !label || !Number.isSafeInteger(Number(label[1]))
        || Number(label[1]) !== start + index)) return undefined
      return labels.map(label => label![2])
    }
    const numbered = typeof range.numbered_excerpt === "string" && range.numbered_excerpt.length > 0
    const originalRows = sourceRows(original.numbered_content, true)
    const returnedRows = sourceRows(numbered ? range.numbered_excerpt : range.source_excerpt, Boolean(numbered))
    if (!originalRows || !returnedRows || JSON.stringify(originalRows) !== JSON.stringify(returnedRows)) return range
    const identity: Record<string, any> = {}
    if (typeof original.symbol === "string" && original.symbol.trim()) identity.symbol = original.symbol
    if (Array.isArray(original.symbols) && original.symbols.length
      && original.symbols.every(value => typeof value === "string" && value.trim())) identity.symbols = original.symbols
    // Do not mix conflicting pre-existing provenance with another record.
    if (Object.entries(identity).some(([field, value]) => field in range
      && JSON.stringify(range[field]) !== JSON.stringify(value))) return range
    const missing = Object.fromEntries(Object.entries(identity).filter(([field]) => !(field in range)))
    if (!Object.keys(missing).length) return range
    changed = true
    return { ...range, ...missing }
  })
  if (!changed) return packet
  const candidate = { ...packet,
    ...(inAnswer ? { answer_packet: { ...owner, verified_range_evidence: ranges } }
      : { quality_floor: { ...packet.quality_floor, recovery_plan: { ...owner, verified_range_evidence: ranges } } }),
    ...(packet.output_budget ? { output_budget: { ...packet.output_budget } } : {}),
  }
  if (candidate.output_budget) {
    let previous: number
    do {
      previous = JSON.stringify(candidate).length
      candidate.output_budget.returned_chars = previous
      candidate.output_budget.within_budget = previous <= maxChars
    } while (JSON.stringify(candidate).length !== previous)
  }
  return JSON.stringify(candidate).length <= maxChars ? candidate : packet
}

// These are navigation pointers into verified source, not inferred behavior claims.
// Keep the original excerpts authoritative when an answer mentions a default or callee.
export function conceptAnswerSupportIndex(
  requestedTopics: string[],
  ranges: Array<{ repository_path: string; line_range: { start: number; end: number }; source_excerpt: string; topics?: unknown[] }>,
  dependencies: Array<{ symbol?: string; repository_path?: string; line_range?: { start: number; end: number }; line?: number }>,
) {
  const wantsAlternatives = requestedTopics.some((topic) => /\b(?:all|every|polic(?:y|ies)|modes?|options?|strategies|alternatives)\b|全部|所有|策略|模式/i.test(topic))
  const wantsDispatch = requestedTopics.some((topic) => /\b(?:dispatch|process|worker|handler|flow|lifecycle)\b|分发|处理|工作线程|流程|生命周期/i.test(topic))
  const entrypointTopic = /\b(?:ingress|entry\s*point|callers?|request|failure|error)\b|入口|请求|调用方|失败|异常/i
  const wantsEntrypointOutcomes = requestedTopics.some((topic) => entrypointTopic.test(topic))
  const definitions = dependencies.slice(0, 6).map((item) => ({
    symbol: item.symbol,
    repository_path: item.repository_path,
    line_range: item.line_range ?? { start: item.line, end: item.line },
  }))
  const explicit_defaults: Array<{ repository_path: string; line: number; source_line: string }> = []
  if (wantsAlternatives) ranges.forEach((range) => {
    if (range.topics?.length && !range.topics.some((topic) => /\b(?:polic(?:y|ies)|modes?|options?|strategies|alternatives|defaults?)\b|策略|模式|默认/i.test(String(topic)))) return
    range.source_excerpt.split(/\r?\n/).forEach((line, offset) => {
      if (explicit_defaults.length >= 4 || !/\bdefault\b|默认/i.test(line)) return
      if (/^\s*default\s*:/i.test(line)) return
      explicit_defaults.push({ repository_path: range.repository_path, line: range.line_range.start + offset, source_line: line.trim().slice(0, 160) })
    })
  })
  const dispatch_callees: Array<{ symbol: string; call_range_id: number; implementation_range_id: number }> = []
  if (wantsDispatch) ranges.forEach((range, index) => {
    if (range.topics?.length && !range.topics.some((topic) => /\b(?:dispatch|process|worker|handler|flow|lifecycle)\b|分发|处理|工作线程|流程|生命周期/i.test(String(topic)))) return
    for (const match of range.source_excerpt.matchAll(/(?:->|\.)\s*([A-Za-z_][A-Za-z_0-9]*)\s*\(/g)) {
      const symbol = match[1]
      // Name matching is navigation, not receiver/type resolution. Do not
      // turn the first of multiple displayed definitions into a single link,
      // including multiple definitions inside one supplied range.
      const implementationMatches = ranges.flatMap((candidate, candidateIndex) => {
        if (candidateIndex === index) return []
        const declaration = sourceLanguage(candidate.repository_path) === "python"
          ? new RegExp(`^\\s*(?:async\\s+)?def\\s+${symbol}\\s*\\([^\\n]*\\)\\s*(?:->[^:\\n]+)?\\s*:`, "gm")
          : new RegExp(`\\b${symbol}\\s*\\([^;{}]*\\)\\s*(?:(?:const|noexcept)\\s*)?(?:(?:->|:)\\s*[^\\n{]+)?\\s*\\{`, "gm")
        return [...candidate.source_excerpt.matchAll(declaration)].map(() => candidateIndex)
      })
      if (implementationMatches.length !== 1 || dispatch_callees.some((item) => item.symbol === symbol && item.call_range_id === index + 1)) continue
      const implementationIndex = implementationMatches[0]
      dispatch_callees.push({ symbol, call_range_id: index + 1, implementation_range_id: implementationIndex + 1 })
      if (dispatch_callees.length >= 8) break
    }
  })
  const failure_exit_candidates: Array<{ range_id: number; line: number; source_line: string }> = []
  if (wantsEntrypointOutcomes) ranges.forEach((range, index) => {
    if (range.topics?.length && !range.topics.some((topic) => entrypointTopic.test(String(topic)))) return
    range.source_excerpt.split(/\r?\n/).forEach((line, offset) => {
      if (failure_exit_candidates.length >= 8 || /^\s*(?:\/\/|#|\*|--)/.test(line)) return
      const code = line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, "").replace(/\/\/.*$|#.*$/, "")
      if (!/\b(?:throw|raise)\b|\b(?:throw|raise)_[A-Za-z_]\w*\s*\(|\bpanic!\s*\(|\bfatalError\s*\(|\breturn\s+Err\s*\(/.test(code)) return
      failure_exit_candidates.push({ range_id: index + 1, line: range.line_range.start + offset, source_line: line.trim().slice(0, 160) })
    })
  })
  const conditional_exit_candidates: Array<{ range_id: number; line: number; source_line: string; guard_line: number; guard_source_line: string }> = []
  if (wantsEntrypointOutcomes) ranges.forEach((range, index) => {
    if (range.topics?.length && !range.topics.some((topic) =>
      /\b(?:component|definition|ingress|entry\s*point|caller|request|acquisition|start|initialization)\b|组件|定义|入口|请求|获取|启动/i.test(String(topic)))) return
    const lines = range.source_excerpt.split(/\r?\n/)
    const codeAt = (line: string) => line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, "")
      .replace(/\/\/.*$|#.*$/, "")
    lines.forEach((line, offset) => {
      if (conditional_exit_candidates.length >= 8 || /^\s*(?:\/\/|#|\*|--)/.test(line)) return
      const code = codeAt(line)
      if (!/\breturn\b/.test(code) || /\breturn\s+Err\s*\(/.test(code)) return
      const ownGuard = /^\s*(?:else\s+)?if\b.*\breturn\b/.test(code)
      let guardOffset = ownGuard ? offset : -1
      const exitIndent = line.match(/^\s*/)?.[0].length ?? 0
      for (let previous = offset - 1; guardOffset < 0 && previous >= Math.max(0, offset - 8); previous--) {
        const guard = codeAt(lines[previous])
        if (!/^\s*(?:(?:else\s+)?if|guard)\b/.test(guard)) continue
        const guardIndent = lines[previous].match(/^\s*/)?.[0].length ?? 0
        // Compact C-family excerpts may have all indentation removed; braces
        // between the guard and return still reject an already closed guard.
        if (exitIndent > 0 && guardIndent >= exitIndent) continue
        const intervening = lines.slice(previous + 1, offset)
        if (intervening.some((item) => {
          const inner = codeAt(item)
          const indent = item.match(/^\s*/)?.[0].length ?? 0
          return inner.trim() && indent <= guardIndent && /^\s*}(?:\s*;|\s*else\b|\s*$)/.test(inner)
        })) continue
        guardOffset = previous
      }
      if (guardOffset < 0) return
      const sourceLine = range.line_range.start + offset
      if (conditional_exit_candidates.some((item) => item.line === sourceLine
        && ranges[item.range_id - 1].repository_path === range.repository_path)) return
      conditional_exit_candidates.push({
        range_id: index + 1,
        line: sourceLine,
        source_line: line.trim().slice(0, 160),
        guard_line: range.line_range.start + guardOffset,
        guard_source_line: lines[guardOffset].trim().slice(0, 160),
      })
    })
  })
  return { definitions, explicit_defaults, dispatch_callees, failure_exit_candidates, conditional_exit_candidates }
}

// Optional navigation around already verified production call sites. A nearby
// declaration is a bounded lexical candidate, never caller-proof by itself;
// the exact call-site inventory remains the completeness authority.
export function conceptDirectCallerContext(
  sites: Array<{ repository_path?: unknown; line?: unknown; content?: unknown; queried_symbol?: unknown }>,
  sources: Array<{ repository_path?: unknown; content?: unknown }>,
  maxSites = 4,
) {
  const production = sites.filter((site) => {
    const file = String(site.repository_path ?? "").replace(/\\/g, "/")
    return isImplementationSourcePath(file)
      && !/(^|\/)(?:tests?|specs?|examples?|samples?|bench(?:marks?)?|docs?|documentation)(\/|$)/i.test(file)
  })
  if (!production.length || production.length > maxSites) return []
  const unique = production.filter((site, index) => production.findIndex((other) =>
    other.repository_path === site.repository_path && Number(other.line) === Number(site.line)
      && other.queried_symbol === site.queried_symbol) === index)
  return unique.flatMap((site) => {
    const repositoryPath = String(site.repository_path ?? "")
    const source = sources.find((item) => item.repository_path === repositoryPath)
    if (typeof source?.content !== "string") return []
    const lines = splitSourceLines(source.content)
    const callLine = Number(site.line)
    if (!Number.isInteger(callLine) || callLine < 1 || callLine > lines.length
      || lines[callLine - 1].trim() !== String(site.content ?? "").trim()) return []
    const start = Math.max(1, callLine - 1)
    const end = Math.min(lines.length, callLine + 1)
    const excerpt = lines.slice(start - 1, end)
      .map((line, index) => `${start + index}: ${line}`).join("\n")
    if (excerpt.length > 1200) return []
    let declarationLine: number | undefined
    if (sourceLanguage(repositoryPath) === "python") {
      declarationLine = enclosingPythonDefinition(source.content, callLine)?.line
    } else {
      const depths = lexicalDepthBeforeLines(lines)
      const callDepth = depths[callLine - 1]
      for (let index = callLine - 2; index >= Math.max(0, callLine - 513); index--) {
        const line = lines[index]
        if (!/\b(?:function|fn|func)\s+[A-Za-z_$][\w$]*\s*\(/.test(line) || !line.includes("{")) continue
        const base = depths[index]
        if (callDepth <= base || depths.slice(index + 1, callLine).some((depth) => depth <= base)) continue
        declarationLine = index + 1
        break
      }
    }
    return [{
      repository_path: repositoryPath,
      call_line: callLine,
      ...(site.queried_symbol ? { queried_symbol: String(site.queried_symbol) } : {}),
      citation_status: "verified-worktree-file",
      nearby_line_range: { start, end },
      numbered_excerpt: excerpt,
      ...(declarationLine ? { enclosing_declaration: {
        line: declarationLine,
        source_line: lines[declarationLine - 1].trim(),
        evidence: sourceLanguage(repositoryPath) === "python" ? "python-indentation" : "brace-scope-heuristic",
      } } : {}),
    }]
  })
}

export function conceptConstructionEvidenceGuard(
  topics: Array<Record<string, any>>,
  occurrences: Array<{ repository_path: string; line: number }>,
  evidence: Array<{ repository_path: string; line_range: { start: number; end: number } }>,
) {
  const gaps = occurrences.filter((item) => !evidence.some((range) =>
    range.repository_path === item.repository_path && range.line_range.start <= item.line && range.line_range.end >= item.line,
  )).map((item) => `source evidence for discovered construction at ${item.repository_path}:${item.line}`)
  if (!gaps.length) return topics
  return topics.map((topic) => {
    if (!isConstructionClause(String(topic.topic ?? ""))) return topic
    return {
      ...topic,
      clauses: [...(topic.clauses ?? []), ...gaps.map((clause) => ({ clause, supported: false }))],
      missing_clauses: [...new Set([...(topic.missing_clauses ?? []), ...gaps])],
      supported: false,
      partial: true,
      coverage_basis: "unverified-known-construction-occurrence",
    }
  })
}

export function conceptStaticInventoryBoundaryCoverage(
  topics: Array<Record<string, any>>,
  inventory: Record<string, any>,
) {
  const count = Number(inventory.exhaustive_candidate_range_count)
  const covered = Number(inventory.exhaustive_candidate_ranges_covered)
  const boundaryReady = inventory.search_complete === true
    && String(inventory.claim_boundary ?? "").trim().length > 0
    && Array.isArray(inventory.verified_topics)
    && inventory.verified_topics.length > 0
    && Number.isInteger(count)
    && count > 0
    && covered === count
  return topics.map((topic) => {
    const wording = String(topic.topic ?? "")
    const boundaryRequested = /\bstatic\b|静态/i.test(wording)
      && /\b(?:completeness|complete|inventory|claim)\b|完整|穷尽/i.test(wording)
      && /\b(?:boundary|scope|limit|limitation)\b|边界|范围|限制/i.test(wording)
    if (!boundaryReady || !boundaryRequested) return topic
    const clauses = (topic.clauses ?? []).map((clause: Record<string, any>) => ({
      ...clause,
      supported: true,
      coverage_basis: "explicit-exact-inventory-boundary",
    }))
    return {
      ...topic,
      clauses,
      supported_clauses: clauses.map((clause: Record<string, any>) => clause.clause),
      missing_clauses: [],
      supported: clauses.length > 0,
      partial: false,
      coverage_basis: "explicit-exact-inventory-boundary",
    }
  })
}

function conceptRangeLocatesClause(
  topic: unknown,
  clause: unknown,
  ranges: Array<ConceptRangeTopics & { numbered_content?: string }>,
) {
  const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  const atom = normalize(clause)
  if (requestsExplicitThreadJoin(atom)) {
    return ranges.some((range) =>
      (range.topics ?? []).some((label) =>
        normalize(label) === normalize(topic) || normalize(label) === "worker join implementation")
        && sourceShowsExplicitJoin(String(range.numbered_content ?? "")),
    )
  }
  if (!/^[a-z_][\w-]*$/i.test(atom)) return false
  const escaped = atom.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&")
  const token = new RegExp(`(?:^|[^\\w])${escaped}(?=$|[^\\w])`, "i")
  return ranges.some((range) =>
    conceptRangeLocatedTopics(range).some((label) => normalize(label) === normalize(topic))
      && token.test(String(range.numbered_content ?? "")),
  )
}

export function conceptCoverageWithRangeEvidence(
  topicCoverage: Array<Record<string, any>>,
  evidence: Array<ConceptRangeTopics & { numbered_content?: string }>,
  exhaustivelyVerifiedTopics: string[] = [],
) {
  const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  const evidencedClauses = new Set(evidence.flatMap(conceptRangeLocatedTopics).map(normalize).filter(Boolean))
  const exhaustiveTopics = new Set(exhaustivelyVerifiedTopics.map(normalize).filter(Boolean))
  return topicCoverage.map((topic) => {
    const exhaustiveTopic = /\b(?:all|every|complete|entire|production|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b.*\b(?:polic(?:y|ies)|operations?|paths?|callers?|usages?|constructions?|initiali[sz]ations?)\b|\b(?:full[- ]?queue|concrete|bounded\s+queue|direct)\b.*\b(?:policies|operations|paths|callers|usages)\b|全部|所有|完整|生产路径/i
      .test(String(topic.topic ?? ""))
    const clauses = (topic.clauses ?? []).map((clause: Record<string, any>) => {
      const atom = normalize(clause.clause)
      const sourceUnderParent = conceptRangeLocatesClause(topic.topic, clause.clause, evidence)
      if (clause.supported === true || (exhaustiveTopic && !exhaustiveTopics.has(normalize(topic.topic))) || (!evidencedClauses.has(atom) && !sourceUnderParent)) return clause
      return { ...clause, supported: true, coverage_basis: sourceUnderParent && !evidencedClauses.has(atom)
        ? requestsExplicitThreadJoin(atom)
          ? "verified-worktree-explicit-join-range"
          : "verified-worktree-parent-range-token"
        : "verified-worktree-range" }
    })
    const supportedClauses = clauses.filter((clause: Record<string, any>) => clause.supported === true)
    const missingClauses = clauses.filter((clause: Record<string, any>) => clause.supported !== true)
    return {
      ...topic,
      clauses,
      supported_clauses: supportedClauses.map((clause: Record<string, any>) => clause.clause),
      missing_clauses: missingClauses.map((clause: Record<string, any>) => clause.clause),
      supported: clauses.length > 0 && missingClauses.length === 0,
      partial: supportedClauses.length > 0 && missingClauses.length > 0,
      coverage_basis: missingClauses.length === 0 && clauses.some((clause: Record<string, any>) => clause.coverage_basis === "verified-worktree-range")
        ? "verified-worktree-range"
        : topic.coverage_basis,
    }
  })
}

export function conceptTerminalRangeGuard(
  topicCoverage: Array<Record<string, any>>,
  verifiedRanges: Array<ConceptRangeTopics & { numbered_content?: string }>,
) {
  const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  const visibleTopics = new Set(verifiedRanges.flatMap(conceptRangeLocatedTopics).map(normalize).filter(Boolean))
  return topicCoverage.map((topic) => {
    const clauses = (topic.clauses?.length ? topic.clauses : [{ clause: topic.topic }])
      .map((clause: Record<string, any>) => ({
        ...clause,
        supported: clause.supported === true && (visibleTopics.has(normalize(clause.clause))
          || conceptRangeLocatesClause(topic.topic, clause.clause, verifiedRanges)),
        coverage_basis: clause.supported === true && !visibleTopics.has(normalize(clause.clause))
          && !conceptRangeLocatesClause(topic.topic, clause.clause, verifiedRanges)
          ? "no-matching-verified-range-in-terminal-packet"
          : clause.coverage_basis,
      }))
    const supportedClauses = clauses.filter((clause: Record<string, any>) => clause.supported)
    const missingClauses = clauses.filter((clause: Record<string, any>) => !clause.supported)
    return {
      ...topic,
      clauses,
      supported_clauses: supportedClauses.map((clause: Record<string, any>) => clause.clause),
      missing_clauses: missingClauses.map((clause: Record<string, any>) => clause.clause),
      supported: clauses.length > 0 && missingClauses.length === 0,
      partial: supportedClauses.length > 0 && missingClauses.length > 0,
      coverage_basis: missingClauses.some((clause: Record<string, any>) => clause.coverage_basis === "no-matching-verified-range-in-terminal-packet")
        ? "no-matching-verified-range-in-terminal-packet"
        : topic.coverage_basis,
    }
  })
}

// The upstream lexical and range guards use `supported` for discovery coverage.
// Do not expose that legacy flag as semantic proof: a tagged source range only
// locates a candidate. The caller must inspect the source before asserting it.
export function conceptRetrievalProofBoundary(topicCoverage: Array<Record<string, any>>) {
  return topicCoverage.map((topic) => {
    const clauses = (topic.clauses ?? []).map((clause: Record<string, any>) => ({
      clause: String(clause.clause ?? ""),
      retrieval_covered: clause.supported === true,
      retrieval_basis: clause.coverage_basis ?? topic.coverage_basis,
      claim_status: "agent-verification-required",
    }))
    const locatedClauses = clauses.filter((clause: Record<string, any>) => clause.retrieval_covered)
    const missingClauses = clauses.filter((clause: Record<string, any>) => !clause.retrieval_covered)
    return {
      topic: topic.topic,
      clauses,
      located_clauses: locatedClauses.map((clause: Record<string, any>) => clause.clause),
      missing_clauses: missingClauses.map((clause: Record<string, any>) => clause.clause),
      retrieval_covered: clauses.length > 0 && missingClauses.length === 0,
      retrieval_partial: locatedClauses.length > 0 && missingClauses.length > 0,
      claim_status: "agent-verification-required",
      retrieval_basis: topic.coverage_basis,
    }
  })
}

export function fitPartialVerifiedWindows(
  packet: Record<string, any>,
  windows: Array<Record<string, any>>,
  maxChars: number,
) {
  let selected: Array<Record<string, any>> = []
  for (const window of windows) {
    const next = [...selected, window]
    const candidate = {
      ...packet,
      verified_context: { windows: next, count: next.length, omitted_windows: windows.length - next.length },
    }
    // Leave room for the final returned_chars value and any directive adjustment.
    if (JSON.stringify(candidate).length + 128 <= maxChars) selected = next
  }
  return selected.length ? {
    ...packet,
    verified_context: { windows: selected, count: selected.length, omitted_windows: windows.length - selected.length },
  } : packet
}

// Presentation only: never infer missing rows, merge across provenance, or
// resolve conflicting snapshots. Unknown metadata must also match exactly.
export function coalesceVerifiedSourceWindows(windows: Array<Record<string, any>>, preserveLegacy = false) {
  if (preserveLegacy) return windows
  const parse = (window: Record<string, any>) => {
    const { start, end } = window.returned_range ?? {}
    if (window.citation_status !== "verified-worktree-file" || !window.repository_path
      || typeof window.content !== "string" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < 1 || end < start
      || Object.keys(window.returned_range).some((key) => key !== "start" && key !== "end")) return undefined
    const rows = window.content.split(/\r?\n/)
    if (rows.length !== end - start + 1
      || rows.some((row, index) => !row.startsWith(`${start + index}:`))) return undefined
    const metadata = { ...window }
    delete metadata.content
    delete metadata.returned_range
    return { start, end, rows, identity: JSON.stringify(metadata) }
  }
  const result: Array<Record<string, any>> = []
  for (const window of windows) {
    let current = window
    let parsed = parse(current)
    let position = result.length
    for (let index = 0; parsed && index < result.length; index += 1) {
      const previous = parse(result[index])
      if (!previous || previous.identity !== parsed.identity
        || previous.end < parsed.start || parsed.end < previous.start) continue
      const start = Math.min(previous.start, parsed.start), end = Math.max(previous.end, parsed.end)
      let compatible = true
      for (let line = Math.max(previous.start, parsed.start); line <= Math.min(previous.end, parsed.end); line += 1) {
        if (previous.rows[line - previous.start] !== parsed.rows[line - parsed.start]) { compatible = false; break }
      }
      if (!compatible) continue
      const rows = Array.from({ length: end - start + 1 }, (_, offset) => {
        const line = start + offset
        return line >= previous.start && line <= previous.end
          ? previous.rows[line - previous.start] : parsed!.rows[line - parsed!.start]
      })
      current = { ...result[index], returned_range: { start, end }, content: rows.join("\n") }
      position = Math.min(position, index)
      result.splice(index, 1)
      parsed = parse(current)
      index = -1 // A bridging window can join more than one earlier overlap.
    }
    result.splice(position, 0, current)
  }
  return result.length === windows.length && result.every((row, index) => row === windows[index]) ? windows : result
}

// Concept selection/coalescing changes window positions. Keep existing
// acquisition links only when the referenced original rows are still present;
// a target-line hit alone cannot certify a whole planned read.
export function remapConceptGraphVerification(
  graph: Record<string, any> | undefined,
  originalWindows: Array<Record<string, any>>,
  deliveredWindows: Array<Record<string, any>>,
  preserveLegacy = false,
) {
  if (preserveLegacy || !graph || !Array.isArray(graph.provenance)) return graph
  const numbered = (window: Record<string, any> | undefined) => {
    const { start, end } = window?.returned_range ?? {}
    if (window?.citation_status !== "verified-worktree-file" || !safeRelativeSourcePath(window.repository_path)
      || typeof window.content !== "string" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
      || start < 1 || end < start) return undefined
    const rows = window.content.split(/\r?\n/)
    return rows.length === end - start + 1 && rows.every((row, index) => row.startsWith(`${start + index}:`))
      ? { start, end, rows, path: window.repository_path } : undefined
  }
  const delivered = deliveredWindows.map(numbered)
  const provenance = graph.provenance.map((row: Record<string, any>) => {
    if (row.verified_window === undefined) return row // Never promote a navigation-only entry.
    const old = Number.isSafeInteger(row.verified_window) && row.verified_window > 0
      ? numbered(originalWindows[row.verified_window - 1]) : undefined
    const index = old && row.repository_path === old.path ? delivered.findIndex(next => next
      && next.path === old.path && next.start <= old.start && next.end >= old.end
      && old.rows.every((text, offset) => next.rows[old.start + offset - next.start] === text)) : -1
    const verified = index >= 0 ? index + 1 : undefined
    if (verified === row.verified_window) return row
    const { verified_window, ...navigation } = row
    return verified === undefined ? navigation : { ...navigation, verified_window: verified }
  })
  const result = { ...graph, provenance }
  if (Number.isSafeInteger(graph.planned_windows) && graph.planned_windows >= 0) {
    const verifiedPlans = new Set(provenance.filter((row: Record<string, any>) => row.verified_window !== undefined
      && Number.isSafeInteger(row.planned_window) && row.planned_window > 0 && row.planned_window <= graph.planned_windows)
      .map((row: Record<string, any>) => row.planned_window))
    result.verified_windows = verifiedPlans.size
    result.all_planned_windows_verified = graph.planned_windows > 0 && verifiedPlans.size === graph.planned_windows
  }
  return JSON.stringify(result) === JSON.stringify(graph) ? graph : result
}

export function selectPartialConceptWindows(
  query: string,
  topics: string[],
  windows: Array<Record<string, any>>,
) {
  const request = [query, ...topics].join(" ")
  const positiveRequest = [query, ...topics].map((part) => part
    .replace(/\b(?:exclude|excluding|without|except)\b[^,.;]*/gi, " ")
    .replace(/(?:排除|不含|不包括)(?:测试|示例|基准|文档)(?:[、，,和及\s]*(?:测试|示例|基准|文档))*/g, " ")).join(" ")
  const productionOnly = /\bproduction\b|生产(?:代码|实现|组件|路径|调用)/i.test(request)
    && !/\b(?:tests?|specs?|examples?|benchmarks?|docs?|documentation)\b|测试|示例|基准|文档/i.test(positiveRequest)
  if (!productionOnly) return windows
  const production = windows.filter((window) =>
    !/(^|\/)(?:tests?|specs?|examples?|bench(?:marks)?|docs?)(\/|$)/i.test(
      String(window.repository_path ?? "").replace(/\\/g, "/"),
    ),
  )
  // An unusual repository may only expose a nonstandard path; do not erase its evidence.
  return production.length ? production : windows
}

export function conceptImplementationActionGuard(
  query: string,
  topicCoverage: Array<Record<string, any>>,
  evidence: Array<{ topics?: string[]; symbol?: string; numbered_content?: string }>,
) {
  const executable = evidence.map((item) => {
    const code = String(item.numbered_content ?? "")
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\d+:\s?/, "").replace(/\/\/.*$/, "").replace(/^\s*#.*$/, ""))
      .join("\n")
    return { ...item, code, hasBody: /\{|\b(?:def|func|function|fn)\b[^\n]*:?\s*\n[ \t]+\S/.test(code) }
  }).filter((item) => item.hasBody)
  const hasCall = (topic: string, action: RegExp, symbol?: RegExp, obligation?: string) => executable.some((item) =>
    (item.topics ?? []).some((value) => value === topic || value === obligation)
      && (!symbol || symbol.test(String(item.symbol ?? "")))
      && action.test(item.code),
  )
  const hasExplicitJoin = (topic: string) => {
    const joinClauses = atomicTopicClauses(topic).filter(requestsExplicitThreadJoin)
    return executable.some((item) =>
      (item.topics ?? []).some((value) => value === topic || value === "worker join implementation" || joinClauses.includes(value))
        && sourceShowsExplicitJoin(item.code),
    )
  }
  const callerFlushRequested = /\bflush\b/i.test(query)
    && /\b(?:caller|producer|submitter|ingress|entry)\b/i.test(query)
  const callerRecordRequested = /\b(?:logs?|logging|records?|events?|messages?)\b/i.test(query)
    && /\b(?:caller|producer|submitter|ingress|entry)\b/i.test(query)
  return topicCoverage.map((item) => {
    const topic = String(item.topic ?? "")
    const gaps: string[] = []
    const loopRequested = /\b(?:worker|background|event|processing)?\s*loop\b|(?:工作|后台|事件|处理).{0,8}循环/i.test(topic)
    const loopBodyObserved = executable.some((source) =>
      (source.topics ?? []).some((value) => value === topic || value === "loop implementation body")
        && (/(?:loop|run|worker|consume|process)/i.test(String(source.symbol ?? ""))
          || /\b(?:loop|run|worker|consume|process)[\w]*\s*\([^)]*\)\s*(?:const\s*)?(?:\{|:)/i.test(source.code))
        && /\b(?:while|for)\s*\(|\b(?:while|for)\s+[^\n:]+:|\bloop\s*\{|\brepeat\s*\{/i.test(source.code),
    )
    if (loopRequested && !loopBodyObserved) gaps.push("loop implementation body")
    if (callerFlushRequested && /\b(?:ingress|receive|caller|producer|entry)\b/i.test(topic)
      && !hasCall(topic, /\b(?:post|send|submit|enqueue|push|publish|write|emit|put)[\w]*flush[\w]*\s*\(|\b(?:post|send|submit|enqueue|push|publish|write|emit|put)[\w]*\s*\([^)]*\bflush[\w]*/i, undefined, "caller flush ingress implementation")) {
      gaps.push("caller flush ingress implementation")
    }
    if (callerRecordRequested && /\b(?:ingress|receive|caller|producer|entry)\b/i.test(topic)
      && /\b(?:log(?:ger|s|ging)?|record|event|message|sink)\b/i.test(topic)
      && !hasCall(topic, /\b(?:post|send|submit|enqueue|push|publish|write|emit|put)[\w]*(?:log|record|event|message)[\w]*\s*\(|\b(?:post|send|submit|enqueue|push|publish|write|emit|put)[\w]*\s*\([^)]*\b(?:log|record|event|message|msg)[\w]*/i, undefined, "caller record ingress implementation")) {
      gaps.push("caller record ingress implementation")
    }
    if (requestsExplicitThreadJoin(topic)
      && !hasExplicitJoin(topic)) {
      gaps.push("worker join implementation")
    }
    if (!gaps.length) return item
    const clauses = [...(item.clauses ?? []), ...gaps.map((clause) => ({ clause, supported: false, coverage_basis: "implementation-call-required" }))]
    const missing = [...new Set([...(item.missing_clauses ?? []), ...gaps])]
    return { ...item, clauses, missing_clauses: missing, supported: false, partial: clauses.some((clause) => clause.supported === true) }
  })
}

export function evaluatePacketTopicCoverage(
  topics: string[],
  windows: ArchitectureWindow[],
  architectureCoverage?: { architecture_domain?: string; stages?: Array<{ stage: ArchitectureStage; status: string }>; handoffs?: Array<{ id: string; status: string }> },
) {
  const domainTyped = architectureCoverage?.architecture_domain === "telemetry"
  const haystacks = windows
    .filter(isArchitectureSourceWindow)
    .map((window) => `${window.repository_path ?? window.uri ?? ""}\n${window.content ?? ""}`.toLowerCase())
  const observedStages = new Set((architectureCoverage?.stages ?? [])
    .filter((item) => item.status === "observed")
    .map((item) => item.stage))
  const provenHandoffs = new Set((architectureCoverage?.handoffs ?? [])
    .filter((item) => item.status === "proven")
    .map((item) => item.id))
  const riskWindowCount = windows.filter((window) =>
    /\b(?:warn|error|throw|retry|lock|fallback)\b|return\s+null|as\s+unknown/i.test(executableText(String(window.content ?? ""))),
  ).length
  const topicCoverage = topics.map((topic) => {
    const lexical = evaluateAtomicTopicCoverage(topic, haystacks)
    const clauses = lexical.clauses.map((item) => {
      const stages = architectureStagesIn(item.clause)
      const directional = /(?:->|~>|\bfrom\b.+\bto\b|\b(?:flow|handoff|pipeline|call\s*chain)\b|数据流|调用链|链路|交接|到)/i.test(item.clause)
      const riskTyped = /\b(?:risks?|limitations?)\b|风险|限制/i.test(item.clause)
      const stageTyped = /\bsubsystems?\b|子系统/i.test(item.clause) && stages.length === 1
      let supported = item.supported
      if (riskTyped) supported = riskWindowCount >= 2
      if (domainTyped && stageTyped) supported = observedStages.has(stages[0])
      if (domainTyped && directional && stages.length >= 2) {
        const required: string[] = []
        const acquisition = stages.filter((stage) => FLOW_BASE_STAGES.includes(stage))
        if (acquisition.length >= 2) {
          const from = FLOW_BASE_STAGES.indexOf(acquisition[0])
          const to = FLOW_BASE_STAGES.indexOf(acquisition.at(-1)!)
          for (let index = from; index < to; index++) required.push(`${FLOW_BASE_STAGES[index]}->${FLOW_BASE_STAGES[index + 1]}`)
        }
        if (stages.includes("persistence")) {
          for (const stage of stages.filter((value) => ["observation", "evaluation", "diagnosis", "optimization"].includes(value))) {
            required.push(`persistence->${stage}`)
          }
        }
        supported = required.length > 0 && unique(required).every((handoff) => provenHandoffs.has(handoff))
      }
      return { ...item, supported }
    })
    const supportedClauses = clauses.filter((item) => item.supported).map((item) => item.clause)
    const missingClauses = clauses.filter((item) => !item.supported).map((item) => item.clause)
    return {
      ...lexical,
      clauses,
      supported_clauses: supportedClauses,
      missing_clauses: missingClauses,
      supported: clauses.length > 0 && missingClauses.length === 0,
      partial: supportedClauses.length > 0 && missingClauses.length > 0,
    }
  })
  return {
    topic_coverage: topicCoverage,
    unresolved_topics: unique(topicCoverage.flatMap((item) => item.missing_clauses)),
    partially_supported_topics: topicCoverage.filter((item) => item.partial).map((item) => item.topic),
    supported_topics: topicCoverage.filter((item) => item.supported).map((item) => item.topic),
  }
}

export function nearClosureTopicRescuePriorities(topicCoverage: Array<{
  partial?: boolean
  missing_clauses?: string[]
}>) {
  return topicCoverage
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.partial === true && (item.missing_clauses?.length ?? 0) > 0)
    .sort((left, right) =>
      (left.item.missing_clauses?.length ?? 0) - (right.item.missing_clauses?.length ?? 0)
        || left.index - right.index,
    )
    .map(({ item }) => item.missing_clauses![0])
}

export function allocateArchitectureTopicRescueSlots(
  limit: number,
  canonicalAvailable: number,
  semanticAvailable: number,
) {
  const capacity = Math.max(0, Math.floor(limit))
  const canonical = Math.min(capacity, Math.max(0, Math.floor(canonicalAvailable)))
  const afterCanonical = capacity - canonical
  // When no canonical manifest/schema window applies, keep one slot for an
  // exact Graphify symbol. Semantic search often returns useful module facades,
  // but those must not crowd out a concrete definition window.
  const graphReserved = canonical === 0 && semanticAvailable > 0 && afterCanonical > 1 ? 1 : 0
  const semanticInitial = Math.min(
    Math.max(0, Math.floor(semanticAvailable)),
    Math.max(0, afterCanonical - graphReserved),
  )
  return {
    capacity,
    canonical,
    semantic_initial: semanticInitial,
    graph_reserved: graphReserved,
    semantic_backfill_capacity: afterCanonical - semanticInitial,
  }
}

export function rankArchitectureSemanticCandidates(
  topic: string,
  resources: Array<Record<string, any>>,
  previews: Record<string, { content?: string; complete?: boolean }> = {},
) {
  const tokens = topicTokens(topic)
  return resources.map((resource, index) => {
    const uri = String(resource.uri ?? "")
    const repositoryPath = String(resource.citation?.repository_path ?? uri).replace(/\\/g, "/").toLowerCase()
    const preview = previews[uri] ?? {}
    const lines = String(preview.content ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !/^(?:\/\/|\/\*|\*|<!--)/.test(line))
    const routingLine = (line: string) => /^(?:import\b|from\s+\S+\s+import\b|(?:pub\s+)?use\b|(?:pub\s+)?mod\b|export\s*\{|#\s*include\b)/i.test(line)
    const routingLines = lines.filter(routingLine).length
    const definitionLines = lines.filter((line) => !routingLine(line) && Boolean(sourceDefinitionName(line))).length
    const behaviorLines = lines.filter((line) =>
      /\b(?:register|route|mount|bind|insert|push|set|add)\s*\(|^(?:if|for|while|match|switch|try)\b/i.test(line),
    ).length
    const searchable = `${repositoryPath}\n${preview.content ?? ""}`.toLowerCase()
    const coveredTokens = tokens.filter((token) => searchable.includes(token)).length
    const coverage = tokens.length > 0 ? coveredTokens / tokens.length : 0
    const routingRatio = lines.length > 0 ? routingLines / lines.length : 0
    const facadeLike = preview.complete === true
      && lines.length > 0
      && routingRatio >= 0.6
      && definitionLines === 0
      && behaviorLines === 0
    const utility = Number(resource.score ?? 0)
      + coverage * 0.35
      + Math.min(0.2, definitionLines * 0.05)
      + Math.min(0.1, behaviorLines * 0.025)
      - (facadeLike ? 0.6 : 0)
    return {
      resource,
      index,
      utility: Math.round(utility * 1000) / 1000,
      token_coverage: Math.round(coverage * 1000) / 1000,
      definition_lines: definitionLines,
      behavior_lines: behaviorLines,
      routing_ratio: Math.round(routingRatio * 1000) / 1000,
      facade_like: facadeLike,
      usable: !facadeLike,
    }
  }).sort((left, right) => right.utility - left.utility || left.index - right.index)
}

export function planArchitectureTopicRescueSearches(
  unresolvedClauses: string[],
  maxSearches = 2,
  priorityTerms: string[] = [],
) {
  const clauses = [...new Set(unresolvedClauses.map((item) => item.trim()).filter(Boolean))]
  if (maxSearches <= 0 || clauses.length === 0) return []
  const normalizedPriorities = priorityTerms.map((item) => item.toLowerCase())
  const ranked = clauses.map((clause, index) => {
    const normalized = clause.toLowerCase()
    const directional = /(?:->|~>|\bfrom\b.+\bto\b|\b(?:flow|handoff|pipeline|call\s*chain)\b|数据流|调用链|链路|交接)/i.test(clause)
    const priorityPosition = normalizedPriorities.findIndex((term) => normalized.includes(term))
    const priority = directional ? 5
      : priorityPosition >= 0 ? 1000 - priorityPosition
      : /\b(?:observation|observability)\b|观测/i.test(clause) ? 90
      : /\b(?:deploy|package|runtime)\b|部署/i.test(clause) ? 80
      : /\b(?:schema|prisma|sqlite|storage|persist)\b|数据模型|存储|持久化/i.test(clause) ? 75
      : /\b(?:ingress|otlp|plugin|route)\b|采集|入口|插件|路由/i.test(clause) ? 70
      : /\b(?:evaluation|diagnosis|optimization)\b|评测|诊断|优化/i.test(clause) ? 60
      : /\b(?:stack|extension)\b|技术栈|扩展/i.test(clause) ? 50
      : 10
    return { clause, index, priority }
  }).sort((left, right) => right.priority - left.priority || left.index - right.index)
  return ranked.slice(0, maxSearches).map((item, index) => ({
    id: `topic-${index + 1}`,
    clauses: [item.clause],
    query: `${item.clause} concrete source implementation entry route registry schema`,
  }))
}

export function planArchitectureTopicReallocations(
  unresolvedClauses: string[],
  attemptedClauses: string[],
  maxPlans: number,
  priorityTerms: string[] = [],
) {
  const attempted = new Set(attemptedClauses.map((item) => item.trim().toLowerCase()).filter(Boolean))
  const tokenSignature = (value: string) => {
    const tokens = [...new Set(topicTokens(value))].sort()
    return tokens.length > 0 ? tokens.join("|") : value.trim().toLowerCase()
  }
  const attemptedSignatures = new Set(attemptedClauses.map(tokenSignature))
  const seenSignatures = new Set<string>()
  const distinctClauses = unresolvedClauses.filter((clause) => {
    const normalized = clause.trim().toLowerCase()
    const signature = tokenSignature(clause)
    if (attempted.has(normalized) || attemptedSignatures.has(signature) || seenSignatures.has(signature)) return false
    seenSignatures.add(signature)
    return true
  })
  return planArchitectureTopicRescueSearches(
    distinctClauses,
    maxPlans,
    priorityTerms,
  ).map((plan, index) => ({
    ...plan,
    id: `topic-reallocated-${index + 1}`,
    channel: "canonical-or-graph" as const,
  }))
}

export function graphCandidateMatchesAtomicClause(clause: string, matchedTerms: string[]) {
  const required = [...new Set(topicTokens(clause))]
  const observed = matchedTerms.map((term) => term.trim().toLowerCase()).filter(Boolean)
  return required.length > 0 && required.every((token) =>
    observed.some((term) => term === token || term.includes(token) || token.includes(term)),
  )
}

export function architectureQualityFloorDecision(input: {
  requestClosed: boolean
  unresolvedTopics: string[]
  topicCoverage?: Array<{ topic?: string; supported?: boolean; missing_clauses?: string[] }>
  unprovenHandoffs?: string[]
  verifiedWindowCount?: number
  legacyAgentControls?: boolean
}) {
  const unresolvedClauses = [...new Set(input.unresolvedTopics.map((topic) => topic.trim()).filter(Boolean))]
  const unresolvedParentTopics = (input.topicCoverage ?? [])
    .filter((item) => item.supported !== true && (item.missing_clauses?.length ?? 0) > 0)
    .map((item) => String(item.topic ?? "").trim())
    .filter(Boolean)
  const familyFor = (value: string) => {
    if (/\b(?:risks?|limitations?|todo|errors?|failure|concurrency|unsafe|security|secrets?|credentials?)\b|风险|限制|错误|失败|并发|安全|密钥|凭据/i.test(value)) return "risks, limitations, failure handling, and concurrency"
    if (/\b(?:stack|build|deploy|startup|runtime depend|cargo|package|docker|install)\b|技术栈|构建|部署|启动|运行时依赖/i.test(value)) return "technical stack, build, deployment, and startup"
    if (/\b(?:subsystem|module|crate|boundary|extension|plugin|registry|hook)\b|子系统|模块|边界|扩展|插件|注册/i.test(value)) return "subsystem boundaries and extension points"
    if (/\b(?:flow|chain|ingress|transport|consumer|adapter|persist|observ|evaluat|diagnos|optimi|orchestrat|agent|tool|backend|autograd|tensor|execution|response)\b|主链|链路|采集|传输|消费|适配|持久化|观测|评测|诊断|优化|编排|智能体|工具|后端|求导|张量|执行|返回/i.test(value)) return "end-to-end runtime, data flow, backends, and execution"
    return "other unresolved architecture concerns"
  }
  const recoveryScope = input.legacyAgentControls
    ? [...new Set((unresolvedParentTopics.length ? unresolvedParentTopics : unresolvedClauses).map(familyFor))]
    : unresolvedClauses
  const recoveryRequired = !input.requestClosed && recoveryScope.length > 0
  const handoffCount = new Set((input.unprovenHandoffs ?? []).map((item) => item.trim()).filter(Boolean)).size
  const evidenceCredit = Math.min(4, Math.floor(Math.max(0, input.verifiedWindowCount ?? 0) / 2))
  const ordinaryCallTarget = Math.min(20, Math.max(10, 8 + recoveryScope.length * 2 + handoffCount * 2 - evidenceCredit))
  return {
    mode: recoveryRequired ? "baseline-recovery-required" : "skill-evidence-sufficient",
    baseline_recovery_required: recoveryRequired,
    recovery_scope: recoveryRequired ? recoveryScope : [],
    unresolved_clauses: recoveryRequired ? unresolvedClauses : [],
    recovery_budget: recoveryRequired && input.legacyAgentControls ? {
      ordinary_repository_call_target: ordinaryCallTarget,
      hard_limit: false,
      basis: {
        unresolved_concern_groups: recoveryScope.length,
        unproven_handoffs: handoffCount,
        verified_window_credit: evidenceCredit,
      },
      exception: "one explicitly named requested clause that remains unsupported",
    } : undefined,
    reuse_verified_skill_evidence: true,
    ...(input.legacyAgentControls ? {
      graph_reentry_allowed: false,
      completion_rule: recoveryRequired
        ? "Inspect only unresolved required topics with the caller's ordinary repository tools before answering."
        : "Answer from the verified skill packet.",
    } : {}),
  }
}

export function architectureTerminalDecision(input: {
  artifactMode: boolean
  coverageClosed: boolean
  unresolvedTopics: string[]
  routeStatus?: string
}) {
  const routeIncomplete = !["CONTEXT_READY", "FINALIZE_NOW", "SYMBOL_CONTEXT_VERIFIED"].includes(String(input.routeStatus ?? ""))
  const partial = !input.coverageClosed || input.unresolvedTopics.length > 0 || routeIncomplete
  return input.artifactMode
    ? { ordinary_terminal: false, partial, discovery_locked: false, status: input.routeStatus }
    : {
        ordinary_terminal: true,
        partial,
        discovery_locked: true,
        status: partial ? "PARTIAL_FINAL" : "CONTEXT_READY",
      }
}

function symbolFromPattern(pattern: string): string | undefined {
  if (/^[A-Z][A-Za-z0-9_$]*$/.test(pattern)) return pattern
  return pattern.match(/^(?:class|def|function|interface|struct|enum|trait)\s+([A-Za-z_$][A-Za-z0-9_$]*)$/)?.[1]
}

function looksLikeRegex(pattern: string): boolean {
  return /\.\*|\.\+|(^|[^\\])\||\\[dDsSwWbB]|\(\?[=!<:]|\{\d+(?:,\d*)?\}/.test(pattern)
}

function looksLikeGlob(pattern: string): boolean {
  return /(^|[/\\])\*\*?(?:[/\\]|\.[A-Za-z0-9]+$)|\?\.[A-Za-z0-9]+$/.test(pattern)
}

function looksLikePath(pattern: string): boolean {
  return !pattern.includes("://")
    && !/\s/.test(pattern)
    && /[/\\]/.test(pattern)
    && !looksLikeRegex(pattern)
    && !looksLikeGlob(pattern)
}

export function diagnoseGrepPattern(pattern: string, forceLiteral = false, legacySymbolRouting = false): GrepPatternDiagnostic {
  const value = pattern.trim()
  if (forceLiteral) return { decision: "allow" }

  if (looksLikeRegex(value)) {
    return {
      decision: "reject",
      code: "REGEX_SYNTAX_UNSUPPORTED",
      reason: "ov_grep performs literal substring search; regex operators would be searched as ordinary characters",
      suggested_tool: "ov_grep",
    }
  }

  if (looksLikeGlob(value)) {
    return {
      decision: "reject",
      code: "GLOB_SYNTAX_UNSUPPORTED",
      reason: "ov_grep searches source content rather than expanding file globs",
      suggested_tool: "ov_map",
    }
  }

  const symbol = legacySymbolRouting ? symbolFromPattern(value) : undefined
  if (symbol) {
    return {
      decision: "redirect",
      code: "SYMBOL_QUERY_PREFER_OV_SYMBOLS",
      reason: "known class, function, interface, or type names should use ov_symbols for definition/usage/test classification",
      suggested_tool: "ov_symbols",
      suggested_symbol: symbol,
    }
  }

  if (looksLikePath(value)) {
    return {
      decision: "allow",
      advisory: {
        code: "PATH_LIKE_LITERAL",
        message: "ov_grep searches file contents, not resource paths; use ov_map when the goal is path navigation",
        suggested_tool: "ov_map",
      },
    }
  }

  return { decision: "allow" }
}

export function isFilesystemDiscoveryCommand(command: string): boolean {
  return /(^|[;&|]\s*|\s)(?:\S*\/)?(?:cat|sed|head|tail|less|more|rg|grep|find|ls|wc)(?:\s|$)/i.test(command)
    || /\b(?:Get-Content|Get-ChildItem|Select-String|Resolve-Path|Get-Item|Import-Csv|ConvertFrom-Json)\b/i.test(command)
    || /(^|[;&|]\s*)(?:dir|type|findstr)(?:\s|$)/i.test(command)
}
