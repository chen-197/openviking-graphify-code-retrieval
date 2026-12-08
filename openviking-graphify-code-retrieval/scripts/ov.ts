import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import os from "node:os"
import { createHash, randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { lstat, readFile, realpath, mkdir, readdir, rename, unlink, writeFile } from "node:fs/promises"
import { buildConceptEvidencePages } from "./concept-pages.ts"
import { createOpenVikingReadTransport } from "./ov-read-transport.ts"
import {
  allocateArchitectureTopicRescueSlots,
  architectureCoverageContract,
  architectureClaimBoundary,
  architectureQualityFloorDecision,
  architectureWindowOverlaps,
  classifySourceMatch,
  classifySymbolSourceMatch,
  compactArchitectureTerminalMetadata,
  architectureTerminalDecision,
  compactArchitectureEvidenceWindows,
  conceptCandidateLimit,
  conceptBehaviorEvidence,
  conceptAnswerSupportIndex,
  conceptDirectCallerContext,
  conceptClauseEvidenceIndex,
  conceptEvidenceRoleHints,
  conceptSameFileCalleeBodyGaps,
  attachPartialCalleeBodyGaps,
  attachConceptRangeSourceIdentities,
  attachPartialSemanticSourcePrefix,
  conceptConstructionEvidenceGuard,
  conceptConstructionOccurrenceHints,
  conceptStaticInventoryBoundaryCoverage,
  conceptCoverageWithRangeEvidence,
  conceptRangeLocatedTopics,
  mergeConceptRangeTopics,
  conceptTerminalRangeGuard,
  conceptUnresolvedInventoryAnchor,
  conceptRetrievalProofBoundary,
  conceptImplementationActionGuard,
  conceptMethodRangeEvidence,
  conceptMethodRangeHints,
  conceptClosureDecision,
  conceptRecoveryBudget as legacyConceptRecoveryBudget,
  conceptVerifiedDirectCallInventory,
  conceptDirectCallInventoriesBySymbol,
  conceptDirectCallerTargetAmbiguity,
  conceptDirectCallerTargetAnchor,
  conceptRecoveryContract,
  deduplicateConceptRecoveryMetadata,
  orderConceptSourceEvidence,
  diagnoseGrepPattern,
  declarationEvidenceAt,
  definitionDependencyAnalysis,
  evaluateAtomicTopicCoverage,
  evaluatePacketTopicCoverage,
  evaluateArchitectureCoverage,
  evaluateGraphifyManifestSnapshot,
  enclosingPythonDefinition,
  fitArchitectureAnswerPacket,
  fitPartialVerifiedWindows,
  formatRepositoryNamespaceRoot,
  graphMutationAuthorization,
  graphEntityLocator,
  safeRelativeSourcePath,
  graphPlanObservedWindowIndices,
  sourceEnclosingCallableCandidate,
  graphCandidateMatchesAtomicClause,
  isImplementationSourcePath,
  isCodeSourcePath,
  isAuxiliaryArchitectureWindowPath,
  isUiPresentationPath,
  isSecondarySubsystemPath,
  architectureSeedNameEligible,
  lookupDependencyIdentifiers,
  nearClosureTopicRescuePriorities,
  planArchitectureGapSearches,
  planArchitectureTopicReallocations,
  planArchitectureTopicRescueSearches,
  prioritizeArchitectureEvidenceWindows,
  rankArchitectureSemanticCandidates,
  rankLocalConceptSources,
  sampleGraphCallersByFile,
  selectRetrievalMetrics,
  selectArchitectureStageCandidates,
  selectConceptSymbols,
  selectCrossFileGraphCandidates,
  selectSymbolSearchRows,
  selectPartialConceptWindows,
  coalesceVerifiedSourceWindows,
  remapConceptGraphVerification,
  selectUniqueDependencyDefinitionMatches,
  simpleLocalSymbolAliases,
  sourceDefinitionName,
  symbolDefinitionName,
  sourceDeclarationName,
  boundedDeclarationEndLine,
  sourceLanguage,
  splitSourceLines,
  topicTokens as tokenizeTopic,
} from "./query-shape.ts"

const legacyAgentControlsEnabled = () => process.env.OPENVIKING_AGENT_GUARDS === "1"
// Internal call context, not a user option or persistent session setting.
// A requested composite may execute its plan; ordinary auto/off tools only
// recommend navigation and must not acquire control of subsequent discovery.
const COMPOSITE_ROUTING = Symbol("composite-routing")
function advisoryGraphRouting(context: any, state: SessionState): boolean {
  return (state.graphMode === "auto" || state.graphMode === "off") && !state.artifactMode
    && !legacyAgentControlsEnabled() && context?.[COMPOSITE_ROUTING] !== true
}

function navigationRouting(context: any, state: SessionState, routing: JsonObject): JsonObject {
  if (!advisoryGraphRouting(context, state) || !routing.required_next_tool) return routing
  const { required_next_tool, required_next_input, gate, after_read, ...provenance } = routing
  return {
    ...provenance,
    mode: "advisory",
    recommended_next_tool: required_next_tool,
    recommended_next_input: required_next_input,
    directive: "Optional navigation for an unresolved relationship. Reuse supplied source rows; read additional ranges only when needed. Exact search and other bounded source reads remain available.",
  }
}
const conceptRecoveryBudget = (unresolvedTopics: string[], requestedTopics: string[]) =>
  legacyConceptRecoveryBudget(unresolvedTopics, requestedTopics, legacyAgentControlsEnabled())

export function retrievalEvidenceDirective(status: string, evidenceNote = ""): string {
  return `${status} describes this retrieval pass, not completion of the task. Supplied source rows are evidence; topic labels and candidate relationships are navigation, not claim proof. Missing or omitted evidence remains unverified. Further investigation depends on the caller's task.${evidenceNote ? ` ${evidenceNote}` : ""}`
}

// Topic count describes user scope, not a retrieval quota. Validate at the
// execution boundary too: custom-tool hosts may call execute without parsing.
const requiredTopicsSchema = tool.schema.array(tool.schema.string().min(2)).default([])

const sourceRootDescription = "Source-index viking:// URI from ov_index_repository inspect, not a local path"
const sourceRootInputError = "OpenViking root must be a viking:// URI, not a local repository directory. Use the matching root returned by ov_index_repository action=inspect; concept retrieval may omit root for read-only inspection."
const relationshipScopeSchema = tool.schema.enum(["all", "cross-file"]).default("all")
  .describe("cross-file samples distinct related-entity files before the unchanged cap; call-site windows may stay in the anchor file. all keeps default ranking. Graph leads need source verification.")

const USER_HOME = process.env.HOME ?? process.env.USERPROFILE ?? os.homedir()
const IS_WINDOWS = process.platform === "win32"
const PYTHON = process.env.OPENVIKING_PYTHON ?? (IS_WINDOWS ? "python" : "python3")
const XDG_CONFIG_HOME = process.env.XDG_CONFIG_HOME?.trim()
  || (USER_HOME ? path.join(USER_HOME, ".config") : "")
const OPENCODE_CONFIG_HOME = process.env.OPENCODE_CONFIG_DIR?.trim()
  || (XDG_CONFIG_HOME ? path.join(XDG_CONFIG_HOME, "opencode") : "")
const VIRTUAL_ENV = process.env.VIRTUAL_ENV?.trim()
const DEFAULT_OV = IS_WINDOWS
  ? (USER_HOME ? path.join(USER_HOME, ".local", "share/openviking-venv/Scripts/ov.exe") : "ov.exe")
  : [
      VIRTUAL_ENV ? path.join(VIRTUAL_ENV, "bin", "ov") : "",
      USER_HOME ? path.join(USER_HOME, ".local", "bin", "ov") : "",
    ].find((candidate) => candidate && existsSync(candidate)) || "ov"
const OV = process.env.OPENVIKING_CLI?.trim() || DEFAULT_OV
const httpReadTransport = process.env.OPENVIKING_READ_TRANSPORT?.trim().toLowerCase() === "cli"
  ? undefined
  : createOpenVikingReadTransport(async () => {
      const configFile = process.env.OPENVIKING_CLI_CONFIG_FILE?.trim() || path.join(USER_HOME, ".openviking", "ovcli.conf")
      return JSON.parse(await readFile(configFile, "utf8"))
    })
const DEFAULT_GRAPHIFY = [
  USER_HOME ? path.join(USER_HOME, ".local", "bin", IS_WINDOWS ? "graphify.exe" : "graphify") : "",
].find((candidate) => candidate && existsSync(candidate)) || (IS_WINDOWS ? "graphify.exe" : "graphify")
const GRAPHIFY = process.env.GRAPHIFY_CLI?.trim() || DEFAULT_GRAPHIFY
const GRAPHIFY_PYTHON = process.env.GRAPHIFY_PYTHON?.trim() || (USER_HOME
  ? path.join(USER_HOME, ".local", "share", "graphify-venv", IS_WINDOWS ? "Scripts/python.exe" : "bin/python")
  : "")
const GRAPHIFY_INCREMENTAL = process.env.GRAPHIFY_INCREMENTAL_SCRIPT?.trim() || (OPENCODE_CONFIG_HOME
  ? path.join(OPENCODE_CONFIG_HOME, "tools", "graphify-incremental.py")
  : "graphify-incremental.py")
const OPENVIKING_AUTO_INDEX = /^(1|true|yes|on)$/i.test(process.env.OPENVIKING_AUTO_INDEX?.trim() ?? "")
const PYTHON_AST = process.env.OPENVIKING_PYTHON_AST ??
  (OPENCODE_CONFIG_HOME
    ? path.join(OPENCODE_CONFIG_HOME, "tools", "openviking-python-ast.py")
    : "openviking-python-ast.py")
const STRUCTURAL_MAP = process.env.OPENVIKING_STRUCTURAL_MAP ??
  (OPENCODE_CONFIG_HOME
    ? path.join(OPENCODE_CONFIG_HOME, "tools", "openviking-structural-map.py")
    : "openviking-structural-map.py")
const CONFIGURED_GRAPH_PATH = process.env.OPENVIKING_GRAPH_PATH?.trim()
const CONFIGURED_SOURCE_ROOT = process.env.OPENVIKING_SOURCE_ROOT?.trim().replace(/\/$/, "")
const DEFAULT_ROOT = CONFIGURED_SOURCE_ROOT ?? "viking://resources/code-source"
const DEFAULT_GRAPH_RELATIVE_PATHS = ["graphify-out/graph.json", ".knowledge-graph/graph.json"] as const
const ARCHITECTURE_SEED_CACHE = process.env.OPENVIKING_ARCHITECTURE_CACHE?.trim()
  || (USER_HOME ? path.join(USER_HOME, ".cache", "openviking-graphify-code-retrieval", "architecture-seeds-v1.json") : "")
const INDEX_BUILD_CACHE = process.env.OPENVIKING_INDEX_BUILD_CACHE?.trim()
  || (USER_HOME ? path.join(USER_HOME, ".cache", "openviking-graphify-code-retrieval", "index-builds-v1.json") : "")
const CONCEPT_PAGE_CACHE = process.env.OPENVIKING_CONCEPT_PAGE_CACHE?.trim()
  || (USER_HOME ? path.join(USER_HOME, ".cache", "openviking-graphify-code-retrieval", "concept-pages-v1") : "")
const FRESHNESS_IGNORE = (process.env.OPENVIKING_FRESHNESS_IGNORE ?? ".knowledge-graph/,graphify-out/")
  .split(",")
  .map((value) => value.trim().replace(/^\.\//, ""))
  .filter(Boolean)

type JsonObject = Record<string, any>
type BudgetKey = "map" | "grep" | "find" | "graph" | "ast" | "structural" | "read_window" | "verify" | "local_search"
type TaskType = "code-retrieval" | "architecture" | "change-impact" | "bug-diagnosis" | "test-analysis"
type BudgetProfile = "compact" | "balanced" | "broad"
type GraphMode = "auto" | "off" | "required"
type RoutingObjective = "balanced" | "speed" | "token" | "accuracy"
type StartupMode = "fast" | "manual"

function regexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
type StartupScope = "full" | "exact-source"
type GraphRouteDecision = "UNDECIDED" | "USE_GRAPH" | "USE_NATIVE_INDEX" | "GRAPH_DISABLED" | "GRAPH_ANCHOR_REQUIRED" | "GRAPH_REQUIRED_UNSATISFIED"
type EvidenceRange = { start: number; end: number }
type EvidenceInput = string | { uri?: string; path?: string; line?: number; start?: number; end?: number }
type ReadWindowInput = { uri: string; start: number; end: number }

const EVIDENCE_TYPES = [
  "definition", "relationship", "import", "call", "test", "boundary", "source-window",
  "local-verification", "parser-definition", "parser-import", "parser-inheritance", "parser-override",
  "parser-test-definition", "negative-check", "semantic-lead", "inference",
] as const
const COVERAGE_TYPES = ["definition", "relationship", "test", "boundary", "negative-check"] as const

type SessionState = {
  task: TaskType
  profile: BudgetProfile
  artifactMode: boolean
  usage: Record<BudgetKey, number>
  finalized: boolean
  reportValidated: boolean
  fresh?: boolean
  sourceRoot?: string
  evidenceFiles: Set<string>
  evidenceRanges: Map<string, EvidenceRange[]>
  evidenceTerms: Map<string, Set<string>>
  requiredTopics: string[]
  requiredInventories: string[]
  searchedTerms: Set<string>
  exactSearchTerms: Set<string>
  observedExactIdentifiers: Set<string>
  exactDefinitionIdentifiers: Set<string>
  graphAnchorDefinitions: Map<string, JsonObject>
  checkpointCompleted: boolean
  pendingGraphPlan?: ReadWindowInput[]
  graphPlanCompleted: boolean
  pendingNativePlan?: ReadWindowInput[]
  fallbackNativePlan?: ReadWindowInput[]
  nativePlanCompleted: boolean
  discoveryLocked: boolean
  graphMode: GraphMode
  graphRouteDecision: GraphRouteDecision
  graphRouteReason?: string
  graphRouteAnchors: string[]
  graphVisitedAnchors: Set<string>
  graphExpansionCandidates: Array<{
    name: string
    subsystem: string
    inferred: boolean
    expansionSubsystems: string[]
    locatedNonInferredNeighbors: number
  }>
  graphVerifiedSubsystems: Set<string>
  graphPlansVerified: number
  graphExpansionDecision?: JsonObject
  routingObjective: RoutingObjective
  graphPreflight?: JsonObject
  startupMode: StartupMode
  startupScope: StartupScope
  startupStatus?: JsonObject
  startupFreshness?: JsonObject
  startupMaps?: JsonObject[]
  semanticFindFailures: number
  semanticFindCircuitOpen: boolean
  indexedCandidateSummaries?: { root: string; query: string; worktree: string; sources: JsonObject[] }
  architectureBootstrapActive: boolean
  activeSymbolRetrieval: boolean
}

const PROFILE_LIMITS: Record<BudgetProfile, Record<BudgetKey, number>> = {
  compact: { map: 1, grep: 6, find: 1, graph: 1, ast: 1, structural: 1, read_window: 6, verify: 1, local_search: 1 },
  balanced: { map: 1, grep: 9, find: 2, graph: 1, ast: 1, structural: 1, read_window: 9, verify: 2, local_search: 2 },
  broad: { map: 1, grep: 12, find: 3, graph: 1, ast: 1, structural: 1, read_window: 12, verify: 2, local_search: 2 },
}

const AUTO_PROFILE: Record<TaskType, BudgetProfile> = {
  "code-retrieval": "balanced",
  architecture: "broad",
  "change-impact": "balanced",
  "bug-diagnosis": "broad",
  "test-analysis": "broad",
}

const CALIBRATION_STATUS: Record<TaskType, string> = {
  "code-retrieval": "directional:generic-graph-routing:v4.52",
  architecture: "directional:v4.52-semantic-budget-cache-routing",
  "change-impact": "calibrated:v4.39-no-skill-fast:v4.40-fast-balanced:v4.41-compact-fast",
  "bug-diagnosis": "uncalibrated:broad-fallback",
  "test-analysis": "uncalibrated:broad-fallback",
}

const sessions = new Map<string, SessionState>()
const graphifyCapabilityCache = new Map<string, Promise<JsonObject>>()

const graphAnchorRecovery = {
  same_session: true,
  graph_requirement_satisfied: false,
  allowed_next_operations: ["ov_symbols", "ov_grep", "ov_resolve_symbol_context"],
  directive: "The exact graph anchor is not established yet. Reuse source-grounded names to continue bounded exact search in this same session; ov_resolve_symbol_context can continue symbol retrieval. Keep the current root, graph requirement and remaining counters. No recovery has run, and no graph relationship is established by this pending state.",
}

function missingGraphAnchorDecision(state: SessionState): GraphRouteDecision {
  if (state.graphMode !== "required") return "USE_NATIVE_INDEX"
  return state.artifactMode || legacyAgentControlsEnabled() || state.task === "architecture"
    ? "GRAPH_REQUIRED_UNSATISFIED" : "GRAPH_ANCHOR_REQUIRED"
}

function executablePath(command: string): string | undefined {
  const value = command.trim()
  if (!value) return undefined
  if (path.isAbsolute(value) || value.includes("/") || value.includes("\\")) {
    const candidate = path.resolve(value)
    return existsSync(candidate) ? candidate : undefined
  }
  const extensions = IS_WINDOWS && !path.extname(value)
    ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";")
    : [""]
  for (const directory of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${value}${extension}`)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

function openVikingInstallationError(): JsonObject | undefined {
  if (executablePath(OV)) return undefined
  return {
    status: "OPENVIKING_NOT_INSTALLED",
    terminal: true,
    executable: OV,
    directive: "OpenViking is not installed or OPENVIKING_CLI does not resolve to an executable. Stop this SKILL route and install/configure OpenViking before retrying; do not treat ordinary repository search as an OpenViking result.",
  }
}

function emptyUsage(): Record<BudgetKey, number> {
  return { map: 0, grep: 0, find: 0, graph: 0, ast: 0, structural: 0, read_window: 0, verify: 0, local_search: 0 }
}

function sessionID(context: any): string {
  return String(context?.sessionID ?? "unknown")
}

function forcedProfile(): BudgetProfile | undefined {
  const value = process.env.OPENVIKING_BUDGET_PROFILE
  return value === "compact" || value === "balanced" || value === "broad" ? value : undefined
}

function forcedGraphMode(): GraphMode | undefined {
  const value = process.env.OPENVIKING_GRAPH_MODE?.trim().toLowerCase()
  return value === "auto" || value === "off" || value === "required" ? value : undefined
}

function forcedRoutingObjective(): RoutingObjective | undefined {
  const value = process.env.OPENVIKING_ROUTING_OBJECTIVE?.trim().toLowerCase()
  return value === "balanced" || value === "speed" || value === "token" || value === "accuracy" ? value : undefined
}

function forcedStartupMode(): StartupMode | undefined {
  const value = process.env.OPENVIKING_STARTUP_MODE?.trim().toLowerCase()
  return value === "fast" || value === "manual" ? value : undefined
}

function getState(context: any): SessionState {
  const id = sessionID(context)
  const existing = sessions.get(id)
  if (existing) return existing
  const state: SessionState = {
    task: "code-retrieval",
    profile: forcedProfile() ?? AUTO_PROFILE["code-retrieval"],
    artifactMode: false,
    usage: emptyUsage(),
    finalized: false,
    reportValidated: false,
    fresh: undefined,
    sourceRoot: undefined,
    evidenceFiles: new Set(),
    evidenceRanges: new Map(),
    evidenceTerms: new Map(),
    requiredTopics: [],
    requiredInventories: [],
    searchedTerms: new Set(),
    exactSearchTerms: new Set(),
    observedExactIdentifiers: new Set(),
    exactDefinitionIdentifiers: new Set(),
    graphAnchorDefinitions: new Map(),
    checkpointCompleted: false,
    pendingGraphPlan: undefined,
    graphPlanCompleted: false,
    pendingNativePlan: undefined,
    fallbackNativePlan: undefined,
    nativePlanCompleted: false,
    discoveryLocked: false,
    graphMode: forcedGraphMode() ?? "auto",
    graphRouteDecision: "UNDECIDED",
    graphRouteAnchors: [],
    graphVisitedAnchors: new Set(),
    graphExpansionCandidates: [],
    graphVerifiedSubsystems: new Set(),
    graphPlansVerified: 0,
    routingObjective: forcedRoutingObjective() ?? "balanced",
    graphPreflight: undefined,
    startupMode: forcedStartupMode() ?? "fast",
    startupScope: "full",
    startupStatus: undefined,
    startupFreshness: undefined,
    startupMaps: undefined,
    semanticFindFailures: 0,
    semanticFindCircuitOpen: false,
    architectureBootstrapActive: false,
    activeSymbolRetrieval: false,
  }
  sessions.set(id, state)
  return state
}

function limitsForState(state: SessionState): Record<BudgetKey, number> {
  const limits = { ...PROFILE_LIMITS[state.profile] }
  if (
    state.task === "architecture"
    && state.profile === "broad"
    && state.graphMode === "auto"
    && (state.routingObjective === "balanced" || state.routingObjective === "accuracy")
  ) {
    limits.graph = 2
  }
  return limits
}

function budgetSnapshot(state: SessionState) {
  const limits = limitsForState(state)
  const evidenceLocations = [...state.evidenceFiles]
  const topicCoverage = state.requiredTopics.map((topic) => topicClauseCoverage(state, topic, evidenceLocations))
  const topicsWithoutObservedProvenance = topicCoverage.filter((item) => !item.supported).map((item) => item.topic)
  const topicClausesWithoutObservedProvenance = [...new Set(topicCoverage.flatMap((item) => item.missing_clauses))]
  return {
    task: state.task,
    profile: state.profile,
    artifact_mode: state.artifactMode,
    usage: state.usage,
    limits,
    remaining: Object.fromEntries(
      (Object.keys(limits) as BudgetKey[]).map((key) => [key, limits[key] - state.usage[key]]),
    ),
    finalized: state.finalized,
    report_validated: state.reportValidated,
    freshness: state.fresh,
    source_root: state.sourceRoot,
    observed_evidence_files: state.evidenceFiles.size,
    observed_evidence_ranges: [...state.evidenceRanges.values()].reduce((sum, ranges) => sum + ranges.length, 0),
    required_topics: state.requiredTopics,
    required_inventories: state.requiredInventories,
    searched_term_count: state.searchedTerms.size,
    observed_exact_identifier_count: state.observedExactIdentifiers.size,
    exact_definition_identifier_count: state.exactDefinitionIdentifiers.size,
    unsearched_required_topics: state.requiredTopics.filter((topic) => {
      const haystack = [...state.exactSearchTerms].join(" ")
      return !topicTokens(topic).every((token) => haystack.includes(token))
    }),
    topics_without_observed_provenance: topicsWithoutObservedProvenance,
    topic_clauses_without_observed_provenance: topicClausesWithoutObservedProvenance,
    partially_supported_topics: topicCoverage.filter((item) => item.partial).map((item) => item.topic),
    topic_coverage: topicCoverage,
    graph_plan_status: state.pendingGraphPlan?.length
      ? "GRAPH_PLAN_REQUIRED"
      : state.graphPlanCompleted
        ? "GRAPH_PLAN_VERIFIED"
        : "NO_ACTIVE_GRAPH_PLAN",
    native_plan_status: state.pendingNativePlan?.length
      ? "NATIVE_PLAN_REQUIRED"
      : state.nativePlanCompleted
        ? "NATIVE_PLAN_VERIFIED"
        : "NO_ACTIVE_NATIVE_PLAN",
    discovery_locked: state.discoveryLocked,
    graph_mode: state.graphMode,
    routing_objective: state.routingObjective,
    startup_mode: state.startupMode,
    startup_scope: state.startupScope,
    graph_route: {
      decision: state.graphRouteDecision,
      reason: state.graphRouteReason,
      anchors: state.graphRouteAnchors,
      batches_verified: state.graphPlansVerified,
      batch_limit: limits.graph,
      verified_subsystems: [...state.graphVerifiedSubsystems].sort(),
      expansion: state.graphExpansionDecision,
      preflight: state.graphPreflight,
    },
    semantic_find: {
      failures: state.semanticFindFailures,
      circuit_open: state.semanticFindCircuitOpen,
    },
    recommended_action: !state.artifactMode && !legacyAgentControlsEnabled()
      ? state.pendingGraphPlan?.length
        ? "GRAPH_PLAN_REQUIRED: this OpenViking session has a pending canonical graph-source plan for ov_read_windows."
        : state.pendingNativePlan?.length
          ? "NATIVE_PLAN_REQUIRED: this OpenViking session has a pending ranked source plan for ov_read_windows."
          : state.discoveryLocked
            ? "This OpenViking retrieval pass is closed; coverage is not proof of task completion."
            : topicsWithoutObservedProvenance.length
              ? "Observed provenance is missing for the listed requested topics; those facts remain unverified."
              : state.requiredInventories.length
                ? "Declared exact inventories remain unresolved."
                : "This snapshot reports retrieval counters and observed provenance, not task completion or a requirement to finalize a report."
      : state.pendingGraphPlan?.length
      ? "GRAPH_PLAN_REQUIRED: call ov_read_windows with the canonical pending graph plan before any other discovery."
      : state.pendingNativePlan?.length
        ? "NATIVE_PLAN_REQUIRED: call ov_read_windows with the ranked native impact plan before any other discovery."
      : state.discoveryLocked
        ? state.artifactMode
          ? "FINALIZE_NOW: context is ready and discovery is locked; continue to the explicitly requested artifact audit."
          : "CONTEXT_READY: required topics have observed provenance and no exact inventory remains; return the verified context."
        : topicsWithoutObservedProvenance.length
          ? "Prioritize exact evidence only for topics_without_observed_provenance; do not widen already supported topics."
          : state.requiredInventories.length
            ? "Required topics are covered. Complete declared exact inventories with parser or structured metadata, then finalize."
            : "Required topics have observed provenance. Finalize once core coverage has line-qualified definition, relationship, test, and boundary claims.",
    checkpoint_due: checkpointDue(state) && !state.checkpointCompleted,
    checkpoint_completed: state.checkpointCompleted,
  }
}

function checkpointDue(state: SessionState): boolean {
  if (!state.artifactMode && !legacyAgentControlsEnabled()) return false
  return state.usage.map >= 1
    && state.usage.ast + state.usage.structural >= 1
    && state.usage.grep >= Math.min(8, PROFILE_LIMITS[state.profile].grep)
    && state.usage.read_window >= Math.min(6, PROFILE_LIMITS[state.profile].read_window)
}

function normalizeEvidenceFile(value: string, sourceRoot?: string): string {
  let normalized = value.trim().replace(/:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/, "")
  const normalizedRoot = sourceRoot?.replace(/\/$/, "")
  if (normalizedRoot && normalized.startsWith(`${normalizedRoot}/`)) {
    normalized = normalized.slice(normalizedRoot.length + 1)
  }
  const nativeMarker = normalized.indexOf("-native/")
  if (nativeMarker >= 0) normalized = normalized.slice(nativeMarker + "-native/".length)
  return normalized.replace(/^\.\//, "")
}

async function repositoryCitation(uri: string, sourceRoot?: string, worktree?: string): Promise<JsonObject> {
  const backendPath = normalizeEvidenceFile(uri, sourceRoot).replace(/\\/g, "/")
  const candidates = [backendPath]
  const fileName = path.posix.basename(backendPath)
  const parent = path.posix.dirname(backendPath)
  const parentName = path.posix.basename(parent)
  const stem = fileName.replace(/\.[^.]+$/, "")
  if (parentName === stem) {
    candidates.push(path.posix.join(path.posix.dirname(parent), fileName))
  }
  const workspace = path.resolve(worktree ?? process.cwd())
  for (const candidate of candidates) {
    const absolute = path.resolve(workspace, candidate)
    if (absolute !== workspace && !absolute.startsWith(`${workspace}${path.sep}`)) continue
    try {
      if ((await lstat(absolute)).isFile()) {
        return {
          repository_path: candidate,
          citation_status: "verified-worktree-file",
          ...(candidate === backendPath ? {} : { backend_path: backendPath }),
        }
      }
    } catch {
      // Try the next deterministic repository-path candidate.
    }
  }
  return { repository_path: null, citation_status: "virtual-uri-only", backend_path: backendPath }
}

async function virtualCitationMetadata(uri: string, sourceRoot?: string, worktree?: string): Promise<JsonObject> {
  return repositoryCitation(uri, sourceRoot, worktree)
}

function hasSourceLine(value: string): boolean {
  return /:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(value.trim())
}

function parseEvidenceInput(value: EvidenceInput, sourceRoot?: string) {
  if (typeof value === "string") {
    const match = value.trim().match(/^(.*):(\d+)(?:-(\d+))?$/)
    return {
      file: normalizeEvidenceFile(match?.[1] ?? value, sourceRoot),
      start: match ? Number(match[2]) : undefined,
      end: match ? Number(match[3] ?? match[2]) : undefined,
    }
  }
  const location = String(value.uri ?? value.path ?? "")
  const line = Number(value.line ?? value.start ?? 0)
  const end = Number(value.end ?? line)
  return {
    file: normalizeEvidenceFile(location, sourceRoot),
    start: line > 0 ? line : undefined,
    end: end > 0 ? end : line > 0 ? line : undefined,
  }
}

function recordEvidence(context: any, values: Array<EvidenceInput | undefined>, term?: string) {
  const state = getState(context)
  for (const value of values) {
    if (!value) continue
    const parsed = parseEvidenceInput(value, state.sourceRoot)
    const file = parsed.file
    if (!file) continue
    state.evidenceFiles.add(file)
    if (parsed.start && parsed.end) {
      const ranges = state.evidenceRanges.get(file) ?? []
      if (!ranges.some((range) => range.start === parsed.start && range.end === parsed.end)) {
        ranges.push({ start: parsed.start, end: parsed.end })
      }
      state.evidenceRanges.set(file, ranges)
    }
    if (term) {
      const terms = state.evidenceTerms.get(file) ?? new Set<string>()
      terms.add(term.trim().toLowerCase())
      state.evidenceTerms.set(file, terms)
    }
  }
}

function locationWasObserved(state: SessionState, value: string): boolean {
  if (!hasSourceLine(value)) return false
  const multiLine = value.trim().match(/^(.*):(\d+(?:,\d+)+)$/)
  if (multiLine) {
    return multiLine[2]
      .split(",")
      .every((line) => locationWasObserved(state, `${multiLine[1]}:${line}`))
  }
  const parsed = parseEvidenceInput(value, state.sourceRoot)
  if (!parsed.start || !parsed.end) return false
  const ranges = [...(state.evidenceRanges.get(parsed.file) ?? [])]
    .sort((left, right) => left.start - right.start || left.end - right.end)
  let cursor = parsed.start
  for (const range of ranges) {
    if (range.end < cursor) continue
    if (range.start > cursor) return false
    cursor = Math.max(cursor, range.end + 1)
    if (cursor > parsed.end) return true
  }
  return false
}

function observedCitationLedger(state: SessionState, limit = 60): string[] {
  const ledger: string[] = []
  for (const file of [...state.evidenceRanges.keys()].sort()) {
    const ranges = [...(state.evidenceRanges.get(file) ?? [])]
      .sort((left, right) => left.start - right.start || left.end - right.end)
    const merged: EvidenceRange[] = []
    for (const range of ranges) {
      const previous = merged.at(-1)
      if (previous && range.start <= previous.end + 1) previous.end = Math.max(previous.end, range.end)
      else merged.push({ ...range })
    }
    for (const range of merged) {
      ledger.push(`${file}:${range.start}${range.end === range.start ? "" : `-${range.end}`}`)
      if (ledger.length >= limit) return ledger
    }
  }
  return ledger
}

type EvidenceIdEntry = { id: string; citation: string }

function evidenceIdLedger(state: SessionState, limit = 24): EvidenceIdEntry[] {
  return observedCitationLedger(state, limit).map((citation, index) => ({ id: `E${index + 1}`, citation }))
}

function expandEvidenceLocations(values: string[], evidence: EvidenceIdEntry[]): {
  locations: string[]
  unknown_ids: string[]
} {
  const byId = new Map(evidence.map((item) => [item.id, item.citation]))
  const unknownIds: string[] = []
  const locations = values.map((value) => {
    const token = value.trim().match(/^\[?(E\d+)\]?$/i)?.[1]?.toUpperCase()
    if (!token) return value
    const citation = byId.get(token)
    if (citation) return citation
    unknownIds.push(token)
    return value
  })
  return { locations, unknown_ids: [...new Set(unknownIds)] }
}

function expandEvidenceIdsInDraft(value: string, evidence: EvidenceIdEntry[]): {
  draft: string
  rewrites: Array<{ from: string; to: string }>
  unknown_ids: string[]
} {
  const byId = new Map(evidence.map((item) => [item.id, item.citation]))
  const referenced = [...value.matchAll(/\[(E\d+)\]/gi)].map((match) => String(match[1]).toUpperCase())
  const unknownIds = [...new Set(referenced.filter((id) => !byId.has(id)))]
  const rewrites = [...new Set(referenced)]
    .filter((id) => byId.has(id))
    .map((id) => ({ from: `[${id}]`, to: `\`${byId.get(id)}\`` }))
  let draft = value
  for (const rewrite of rewrites) draft = draft.split(rewrite.from).join(rewrite.to)
  return { draft, rewrites, unknown_ids: unknownIds }
}

type ReportCitation = { path: string; start?: number; end?: number; raw: string }
type CitationPathRewrite = { from: string; to: string }

function reportFingerprint(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

function extractReportCitations(value: string): ReportCitation[] {
  const extensions = "py|pyi|ts|tsx|js|jsx|mjs|cjs|rs|go|java|kt|kts|c|cc|cpp|cxx|h|hpp|cu|cuh|sh|md|json|ya?ml|toml"
  const citations: ReportCitation[] = []
  const add = (candidate: string, requireLine: boolean) => {
    const match = candidate.trim().match(new RegExp(`^<?((?:\\.?\\/)?[^<>\\r\\n]+\\.(?:${extensions}))(?::(\\d+)(?:-(\\d+))?|#L(\\d+)(?:-L?(\\d+))?)?>?$`, "i"))
    if (!match) return
    const normalized = String(match[1] ?? "").replace(/^\.\//, "").replace(/\\/g, "/")
    if (!normalized || normalized.startsWith("/") || normalized.includes("../") || /^[A-Za-z]:/.test(normalized)) return
    const start = Number(match[2] ?? match[4] ?? 0) || undefined
    const end = Number(match[3] ?? match[5] ?? start ?? 0) || undefined
    if (requireLine && !start) return
    const raw = `${normalized}${start ? `:${start}${end && end !== start ? `-${end}` : ""}` : ""}`
    if (!citations.some((item) => item.raw === raw)) citations.push({ path: normalized, start, end, raw })
  }
  for (const match of value.matchAll(/\]\(\s*(?:<([^>]+)>|([^\r\n)]+))\s*\)/g)) {
    add(String(match[1] ?? match[2] ?? ""), false)
  }
  for (const match of value.matchAll(/`([^`\r\n]+)`/g)) {
    add(String(match[1] ?? ""), true)
  }
  return citations
}

function replaceCitationPath(value: string, from: string, to: string): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return value.replace(
    new RegExp(`(^|[\\s\\x60\\[(])${escaped}(?=[:#\\s\\x60\\])},.;]|$)`, "gim"),
    (_match, prefix: string) => `${prefix}${to}`,
  )
}

function canonicalizeReportCitationPaths(value: string, state: SessionState): {
  draft: string
  rewrites: CitationPathRewrite[]
} {
  let draft = value
  const rewrites: CitationPathRewrite[] = []
  for (const citation of extractReportCitations(value)) {
    const normalized = normalizeEvidenceFile(citation.path, state.sourceRoot)
    if (state.evidenceFiles.has(normalized)) continue
    const suffix = `/${citation.path}`
    const candidates = [...state.evidenceFiles].filter((file) => file.endsWith(suffix))
    if (candidates.length !== 1) continue
    const candidate = candidates[0]
    const end = citation.end ?? citation.start
    if (citation.start && end && !locationWasObserved(state, `${candidate}:${citation.start}-${end}`)) continue
    draft = replaceCitationPath(draft, citation.path, candidate)
    if (!rewrites.some((item) => item.from === citation.path)) rewrites.push({ from: citation.path, to: candidate })
  }
  return { draft, rewrites }
}

function safeRelativeScope(value: string): boolean {
  const normalized = value.trim().replace(/\\/g, "/")
  return Boolean(normalized)
    && !normalized.startsWith("/")
    && !/^[A-Za-z]:/.test(normalized)
    && !normalized.split("/").some((part) => part === "..")
}

function bindRoot(context: any, value: string): string {
  const state = getState(context)
  const root = value.trim().replace(/\/$/, "")
  if (!root.startsWith("viking://")) throw new Error(sourceRootInputError)
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(root.slice("viking://".length))) {
    throw new Error("OpenViking root cannot contain dot path segments")
  }
  if (state.sourceRoot && state.sourceRoot !== root && !root.startsWith(`${state.sourceRoot}/`)) {
    throw new Error(`OpenViking session is bound to ${state.sourceRoot}; refusing mixed root ${root}`)
  }
  if (!state.sourceRoot) state.sourceRoot = root
  return root
}

function repositoryNamespaceRoot(repository: string): string {
  const normalized = path.resolve(repository).replace(/\\/g, "/")
  const identity = IS_WINDOWS ? normalized.toLowerCase() : normalized
  const digest = createHash("sha256").update(identity).digest("hex").slice(0, 12)
  return formatRepositoryNamespaceRoot(DEFAULT_ROOT, repository, digest)
}

function scopeHasObservedEvidence(state: SessionState, value: string): boolean {
  const scope = value.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "")
  if (!scope || scope === ".") return state.evidenceFiles.size > 0
  return [...state.evidenceFiles].some((file) => file === scope || file.startsWith(`${scope}/`))
}

function topicTokens(value: string): string[] {
  return tokenizeTopic(value)
}

function topicClauseCoverage(state: SessionState, topic: string, locations: string[]) {
  const observed = locations
    .map((location) => normalizeEvidenceFile(location, state.sourceRoot))
    .filter((file) => state.evidenceFiles.has(file))
  const haystacks = observed.map((file) => [file, ...(state.evidenceTerms.get(file) ?? [])].join(" ").toLowerCase())
  return evaluateAtomicTopicCoverage(topic, haystacks)
}

function topicEvidenceIsSupported(state: SessionState, topic: string, locations: string[]): boolean {
  return topicClauseCoverage(state, topic, locations).supported
}

function submittedTopicEvidenceIsGrounded(state: SessionState, topic: string, entries: JsonObject[]): boolean {
  return entries.some((entry) =>
    String(entry.topic ?? "").trim().toLowerCase() === topic
      && Array.isArray(entry.locations)
      && entry.locations.some((location: string) => locationWasObserved(state, location)),
  )
}

function recordSearch(context: any, value: string, kind: "exact" | "semantic" = "exact") {
  const state = getState(context)
  const normalized = value.trim().toLowerCase()
  state.searchedTerms.add(normalized)
  if (kind === "exact") state.exactSearchTerms.add(normalized)
}

function recordExactIdentifiers(context: any, contents: unknown[]) {
  const identifiers = getState(context).observedExactIdentifiers
  for (const content of contents) {
    for (const match of String(content ?? "").matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) {
      identifiers.add(normalizedGraphName(match[0]))
    }
  }
}

function declarationQueryIdentifier(value: string): string | undefined {
  const match = value.trim().match(/^(?:async\s+def|class|def|function|interface|struct|enum|trait)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/i)
  return match ? normalizedGraphName(match[1]) : undefined
}

function reserveBudget(context: any, key: BudgetKey, count = 1) {
  const state = getState(context)
  if (state.finalized) {
    throw new Error(state.artifactMode || legacyAgentControlsEnabled()
      ? "OpenViking evidence is finalized. Stop calling discovery tools and write the answer."
      : "This OpenViking evidence session is finalized; further discovery in it is unavailable. Independent repository tools are outside this session limit.")
  }
  const limit = limitsForState(state)[key]
  const used = state.usage[key] + count
  if (used > limit) {
    throw new Error(
      state.artifactMode || legacyAgentControlsEnabled()
        ? `OpenViking ${key} budget cannot reserve ${count} call(s) (${state.usage[key]}/${limit} used, profile=${state.profile}). Do not switch to read, grep, glob, or filesystem-reading bash. Call ov_budget, then ov_finalize_evidence when coverage is sufficient; otherwise mark the gap.`
        : `OpenViking ${key} budget cannot reserve ${count} call(s) (${state.usage[key]}/${limit} used, profile=${state.profile}). This limit applies only to this OpenViking session, not independent repository tools. Unretrieved source remains unverified.`,
    )
  }
  state.usage[key] = used
  const checkpointTriggered = checkpointDue(state) && !state.checkpointCompleted
  if (checkpointTriggered) state.checkpointCompleted = true
  const checkpointSnapshot = checkpointTriggered ? budgetSnapshot(state) : undefined
  return {
    tool: key,
    charged: count,
    used,
    limit,
    remaining: limit - used,
    profile: state.profile,
    checkpoint_triggered: checkpointTriggered,
    checkpoint_snapshot: checkpointSnapshot,
    directive: checkpointTriggered
      ? checkpointSnapshot?.recommended_action
      : undefined,
  }
}

function consumeBudget(context: any, key: BudgetKey) {
  return reserveBudget(context, key, 1)
}

function noChargeBudget(state: SessionState, key: BudgetKey) {
  const limit = limitsForState(state)[key]
  return {
    tool: key,
    charged: 0,
    used: state.usage[key],
    limit,
    remaining: limit - state.usage[key],
    profile: state.profile,
  }
}

function discoveryRoutingGate(context: any, attemptedTool: string): string | undefined {
  const state = getState(context)
  if (
    state.task === "architecture"
    && state.graphMode !== "off"
    && state.graphRouteDecision === "UNDECIDED"
    && !state.architectureBootstrapActive
    && !advisoryGraphRouting(context, state)
  ) {
    return compact({
      routing_gate: "ARCHITECTURE_GRAPH_ROUTE_REQUIRED",
      attempted_tool: attemptedTool,
      required_next_tool: "ov_architecture_context",
      required_next_input: {
        root: state.sourceRoot,
        query: state.requiredTopics.length
          ? state.requiredTopics.join(" ")
          : "repository architecture entry points subsystems boundaries",
        profile: state.profile,
        graph_mode: state.graphMode,
        routing_objective: state.routingObjective,
        startup_mode: state.startupMode,
        artifact_mode: state.artifactMode,
        required_topics: state.requiredTopics,
        required_inventories: state.requiredInventories,
      },
      directive: "Architecture with graph_mode=auto|required must pass through the composite architecture router before ad-hoc discovery. Exact file/line retrieval and graph_mode=off are exempt. This rejection consumed no budget.",
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  if (state.pendingGraphPlan?.length) {
    return compact({
      routing_gate: "GRAPH_PLAN_REQUIRED",
      attempted_tool: attemptedTool,
      required_next_tool: "ov_read_windows",
      required_next_input: { items: state.pendingGraphPlan },
      directive: "Execute required_next_input.items unchanged before any other discovery. This rejection consumed no budget.",
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  if (state.pendingNativePlan?.length) {
    return compact({
      routing_gate: "NATIVE_PLAN_REQUIRED",
      attempted_tool: attemptedTool,
      required_next_tool: "ov_read_windows",
      required_next_input: { items: state.pendingNativePlan },
      directive: "Execute the ranked native source plan unchanged before any other discovery. This rejection consumed no budget.",
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  // Closing discovery does not close ordinary source verification. These
  // bounded readers still apply their root/path, delivery and budget checks;
  // pending plans and explicit graph requirements remain handled by the router.
  const ordinarySourceFollowup = !state.artifactMode
    && !legacyAgentControlsEnabled()
    && ["ov_read_window", "ov_read_windows", "ov_verify"].includes(attemptedTool)
  if (state.discoveryLocked && !ordinarySourceFollowup) {
    const controlled = state.artifactMode || legacyAgentControlsEnabled()
    return compact({
      routing_gate: controlled ? "FINALIZE_NOW" : "DISCOVERY_PASS_CLOSED",
      attempted_tool: attemptedTool,
      required_next_tool: state.artifactMode ? "ov_finalize_evidence" : undefined,
      ...(!controlled ? { reason: "DISCOVERY_PASS_CLOSED", budget_details_tool: "ov_budget" } : {}),
      directive: state.artifactMode
        ? "Required topics are already supported and no exact inventory remains. Continue to the explicitly requested artifact audit; further discovery consumed no budget."
        : legacyAgentControlsEnabled()
          ? "CONTEXT_READY: required topics are already supported. Return the verified context; further discovery consumed no budget."
          : retrievalEvidenceDirective("DISCOVERY_PASS_CLOSED", "This OpenViking pass is closed; the refused discovery consumed no budget."),
      // A refusal adds no evidence or usage. Ordinary callers need the closed
      // pass identity, not another copy of topic/graph coverage. Full state
      // stays available from ov_budget; audit/compatibility retain it inline.
      _budget: controlled ? { ...budgetSnapshot(state), charged: 0 } : {
        source_root: state.sourceRoot,
        profile: state.profile,
        discovery_locked: true,
        charged: 0,
      },
    })
  }
  // An auto-selected graph is not a prerequisite for inspecting a known file.
  if (state.graphRouteDecision === "USE_GRAPH" && attemptedTool !== "ov_graph_neighbors"
    && !advisoryGraphRouting(context, state)
    && !(ordinarySourceFollowup && state.graphMode === "auto")) {
    return compact({
      routing_gate: state.graphMode === "required" ? "GRAPH_MODE_REQUIRED" : "AUTO_GRAPH_ROUTE_REQUIRED",
      attempted_tool: attemptedTool,
      required_next_tool: "ov_graph_neighbors",
      required_next_input: {
        names: state.graphRouteAnchors,
        direction: "both",
        relations: ["calls", "imports", "references"],
        path_hints: [],
        per_node_limit: state.graphPlansVerified > 0 ? 3 : 4,
        diversify: state.task === "architecture",
        detail: false,
      },
      directive: "The tool-layer router selected one bounded graph batch. Execute required_next_input unchanged; this rejection consumed no budget.",
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  if (state.graphRouteDecision === "GRAPH_ANCHOR_REQUIRED"
    && (state.artifactMode || legacyAgentControlsEnabled() || !["ov_symbols", "ov_grep"].includes(attemptedTool))) {
    return compact({
      routing_gate: "GRAPH_ANCHOR_REQUIRED",
      attempted_tool: attemptedTool,
      reason: state.graphRouteReason,
      recovery: graphAnchorRecovery,
      directive: graphAnchorRecovery.directive,
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  if (state.graphRouteDecision === "GRAPH_REQUIRED_UNSATISFIED") {
    return compact({
      routing_gate: "GRAPH_REQUIRED_UNSATISFIED",
      attempted_tool: attemptedTool,
      reason: state.graphRouteReason,
      directive: "graph_mode=required cannot fall back. Fix graph freshness/identity or restart with graph_mode=auto or off.",
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  const topicGaps = budgetSnapshot(state).topics_without_observed_provenance
  if (
    (state.graphPlanCompleted || state.nativePlanCompleted)
    && topicGaps.length === 0
    && state.requiredInventories.length > 0
    && !["ov_python_ast", "ov_read_window", "ov_read_windows"].includes(attemptedTool)
  ) {
    return compact({
      routing_gate: "INVENTORY_ONLY",
      attempted_tool: attemptedTool,
      allowed_tools: ["ov_python_ast", "ov_read_window", "ov_read_windows",
        ...(state.artifactMode || legacyAgentControlsEnabled() ? ["ov_finalize_evidence"] : [])],
      required_inventories: state.requiredInventories,
      directive: "Required topics are covered. Complete only the declared exact inventories with parser or bounded structured source; semantic or broad discovery consumed no budget.",
      _budget: { ...budgetSnapshot(state), charged: 0 },
    })
  }
  return undefined
}

function refundBudget(context: any, key: BudgetKey, count = 1) {
  const state = getState(context)
  state.usage[key] = Math.max(0, state.usage[key] - count)
}

async function run(command: string[], timeoutMs = 15_000): Promise<JsonObject> {
  if (httpReadTransport) {
    if (openVikingInstallationError()) throw new Error("OPENVIKING_NOT_INSTALLED: OpenViking CLI is not executable")
    const data = await httpReadTransport(command, timeoutMs)
    if (data !== undefined) return data
  }
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn([OV, ...command], {
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n")[0] : String(error)
    throw new Error(`OPENVIKING_NOT_INSTALLED: cannot execute ${OV}: ${detail}`)
  }
  const started = performance.now()
  let deadlineTriggered = false
  const deadlineError = () => new Error(
    `OPENVIKING_CLI_TIMEOUT: ${command[0]} exceeded the ${timeoutMs}ms client deadline; `
    + `child/output collection settled after ${Math.round(performance.now() - started)}ms. Backend outcome is unknown.`,
  )
  const timer = setTimeout(() => { deadlineTriggered = true; proc.kill() }, timeoutMs)
  let stdout: string
  let stderr: string
  let exitCode: number
  try {
    ;[stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
  } catch (error) {
    if (deadlineTriggered) throw deadlineError()
    // Successful spawn already established execution. A stream failure does
    // not prove the required dependency is absent; do not echo stream data.
    throw new Error(`OPENVIKING_CLI_OUTPUT_ERROR: ${command[0]} output collection failed; backend outcome is unknown.`)
  } finally {
    clearTimeout(timer)
  }

  // Killing a child and draining its pipes need not complete at the deadline.
  // Even a zero exit after our timer fired is not a successful bounded result.
  if (deadlineTriggered) throw deadlineError()
  if (exitCode !== 0) {
    throw new Error(`OpenViking command failed (${exitCode}): ${stderr.trim() || stdout.trim()}`)
  }

  const jsonLine = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .reverse()
    .find((line) => line.startsWith("{") && line.endsWith("}"))
  if (!jsonLine) throw new Error(`OpenViking returned no JSON: ${stdout.trim()}`)
  return JSON.parse(jsonLine)
}

async function existingRegularFile(candidate: string): Promise<boolean> {
  try {
    return (await lstat(candidate)).isFile()
  } catch {
    return false
  }
}

async function resolveGraphPath(context: any): Promise<string> {
  if (CONFIGURED_GRAPH_PATH) return path.resolve(CONFIGURED_GRAPH_PATH)
  for (const relative of DEFAULT_GRAPH_RELATIVE_PATHS) {
    const candidate = path.resolve(context.worktree, relative)
    if (await existingRegularFile(candidate)) return candidate
  }
  return path.resolve(context.worktree, DEFAULT_GRAPH_RELATIVE_PATHS[0])
}

async function graphCommitMetadata(graphPath: string): Promise<JsonObject> {
  const metaPath = path.join(path.dirname(graphPath), "meta.json")
  try {
    const meta = JSON.parse(await Bun.file(metaPath).text()) as JsonObject
    const commit = String(meta.base_commit ?? "").trim()
    if (commit) return { commit, source: "meta.json.base_commit", meta_path: metaPath }
  } catch {
    // Continue to Graphify's canonical graph.json metadata.
  }

  try {
    const stat = await lstat(graphPath)
    if (!stat.isFile()) return { commit: "", source: "unavailable" }
    if (stat.size > 256 * 1024 * 1024) return { commit: "", source: "graph-too-large" }
    const cached = graphCache.get(graphPath)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      const commit = cached.builtAtCommit || cached.commit || ""
      return {
        commit,
        source: cached.builtAtCommit ? "graph.json.built_at_commit" : (cached.commit ? "graph.json.commit" : "missing"),
      }
    }
    const graph = JSON.parse(await Bun.file(graphPath).text()) as JsonObject
    const commit = String(graph.built_at_commit ?? graph.commit ?? "").trim()
    return {
      commit,
      source: commit
        ? (graph.built_at_commit ? "graph.json.built_at_commit" : "graph.json.commit")
        : "missing",
    }
  } catch {
    return { commit: "", source: "unreadable" }
  }
}

type GraphNode = JsonObject & { id: string }
type GraphEdge = JsonObject & { source: string; target: string }
type GraphIndex = {
  path: string
  mtimeMs: number
  size: number
  builtAtCommit?: string
  commit?: string
  directed: boolean
  nodes: Map<string, GraphNode>
  sourceFiles: Set<string>
  aliases: Map<string, string[]>
  outgoing: Map<string, GraphEdge[]>
  incoming: Map<string, GraphEdge[]>
  semanticEndpointEdges: number
  fallbackEndpointEdges: number
  metadataInferredEdges: number
  metadataNonInferredEdges: number
  locatedEdges: number
  excludedNodes: number
  excludedEdges: number
}

const graphCache = new Map<string, GraphIndex>()
const graphInFlight = new Map<string, { mtimeMs: number; size: number; promise: Promise<GraphIndex> }>()
const architectureSeedMemoryCache = new Map<string, JsonObject>()
let architectureSeedDiskCache: JsonObject | undefined

async function loadArchitectureSeedDiskCache(): Promise<JsonObject> {
  if (architectureSeedDiskCache) return architectureSeedDiskCache
  if (!ARCHITECTURE_SEED_CACHE) return (architectureSeedDiskCache = { version: 1, entries: {} })
  const loaded = await optionalJsonFile(ARCHITECTURE_SEED_CACHE, 2 * 1024 * 1024)
  architectureSeedDiskCache = loaded?.version === 1 && loaded.entries && typeof loaded.entries === "object"
    ? loaded
    : { version: 1, entries: {} }
  return architectureSeedDiskCache
}

async function saveArchitectureSeedDiskCache(key: string, selection: JsonObject) {
  if (!ARCHITECTURE_SEED_CACHE) return
  try {
    const cache = await loadArchitectureSeedDiskCache()
    const entries = cache.entries as Record<string, JsonObject>
    entries[key] = { saved_at: new Date().toISOString(), selection }
    const retained = Object.entries(entries)
      .sort((left, right) => String(right[1].saved_at).localeCompare(String(left[1].saved_at)))
      .slice(0, 64)
    cache.entries = Object.fromEntries(retained)
    await mkdir(path.dirname(ARCHITECTURE_SEED_CACHE), { recursive: true })
    const temporary = `${ARCHITECTURE_SEED_CACHE}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
    await writeFile(temporary, JSON.stringify(cache), { encoding: "utf8", mode: 0o600 })
    await rename(temporary, ARCHITECTURE_SEED_CACHE)
  } catch {
    // Cache persistence is an optimization and never changes retrieval availability.
  }
}

function normalizedGraphName(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/\(\)$/, "")
}

function graphNameWasExactSearched(state: SessionState, name: string): boolean {
  const normalized = normalizedGraphName(name)
  return state.observedExactIdentifiers.has(normalized) || [...state.exactSearchTerms].some((term) => {
    if (normalizedGraphName(term) === normalized) return true
    return term.toLowerCase().split(/[^a-z0-9_$]+/).filter(Boolean).includes(normalized)
  })
}

function graphGrounding(state: SessionState, name: string): string | undefined {
  const normalized = normalizedGraphName(name)
  const directQuery = [...state.exactSearchTerms].some((term) => {
    if (normalizedGraphName(term) === normalized) return true
    return term.toLowerCase().split(/[^a-z0-9_$]+/).filter(Boolean).includes(normalized)
  })
  if (directQuery) return "exact-query"
  if (state.observedExactIdentifiers.has(normalized)) return "observed-exact-line"
  return undefined
}

function graphNodeAliases(node: GraphNode): string[] {
  const values = [node.id, node.name, node.label, node.qualified_name, node.symbol, node.title]
  const aliases = new Set<string>()
  for (const value of values) {
    const normalized = normalizedGraphName(value)
    if (!normalized) continue
    aliases.add(normalized)
    const terminal = normalized.split(/[.:/#]/).filter(Boolean).at(-1)
    if (terminal) aliases.add(terminal)
  }
  return [...aliases]
}

function graphNodeSummary(node: GraphNode | undefined) {
  if (!node) return undefined
  const file = node.file ?? node.path ?? node.filepath ?? node.source_file
  const location = String(node.source_location ?? "").match(/^L(\d+)(?:[-:]L?(\d+))?$/i)
  const line = node.line ?? node.start_line ?? node.lineno ?? location?.[1]
  const endLine = node.end_line ?? node.end_lineno ?? location?.[2] ?? line
  const start = Number.isFinite(Number(line)) ? Number(line) : undefined
  const end = Number.isFinite(Number(endLine)) ? Number(endLine) : start
  return {
    id: node.id,
    name: node.name ?? node.label ?? node.qualified_name ?? node.symbol ?? node.id,
    qualified_name: typeof node.qualified_name === "string" && node.qualified_name.trim()
      ? node.qualified_name : undefined,
    kind: node.kind ?? node.type ?? node.node_type,
    file,
    line: start,
    line_range: start ? { start, end: Math.max(start, end ?? start) } : undefined,
  }
}

function graphPathIsGeneratedOrVendored(value: unknown): boolean {
  const file = String(value ?? "").replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase()
  if (!file) return false
  return /(^|\/)(?:vendor|vendors|node_modules|third[_-]party|generated|coverage|dist|build)(\/|$)/.test(file)
    || /(?:^|\/)[^/]+\.min\.(?:js|css)$/.test(file)
    || /(?:^|\/)[^/]+\.bundle\.(?:js|css)$/.test(file)
}

function graphNodeIsUsable(node: GraphNode | undefined): boolean {
  const summary = graphNodeSummary(node)
  return Boolean(node) && !graphPathIsGeneratedOrVendored(summary?.file)
}

// Preserve existing graph identity; never decode owner names from opaque IDs.
// An extracted method edge is a navigation lead, not verified source ownership.
export function graphMatchedNodeSummary(graph: GraphIndex, node: GraphNode | undefined) {
  const summary = graphNodeSummary(node)
  if (!summary || !summary.file || !Number.isInteger(summary.line) || Number(summary.line) < 1) return summary
  const owners = new Map<string, ReturnType<typeof graphNodeSummary>>()
  for (const edge of graph.incoming.get(node!.id) ?? []) {
    if (graphRelation(edge).toLowerCase() !== "method" || graphEdgeIsInferred(edge) || edge.source === node!.id) continue
    const owner = graphNodeSummary(graph.nodes.get(edge.source))
    if (!owner?.file || !Number.isInteger(owner.line) || Number(owner.line) < 1 || Number(owner.line) > Number(summary.line)
      || String(owner.file).replace(/\\/g, "/") !== String(summary.file).replace(/\\/g, "/")) continue
    owners.set(edge.source, owner)
  }
  if (owners.size !== 1) return summary
  return { ...summary, graph_enclosing_entity: {
    ...owners.values().next().value, relation: "method", evidence_class: "graph-only-navigation",
  } }
}

const graphLookupMember = /^[\p{L}_$][\p{L}\p{N}_$]*$/u
const graphLookupOwner = /^[\p{L}_$][\p{L}\p{N}_$]*(?:(?:\.|::)[\p{L}_$][\p{L}\p{N}_$]*)*$/u
const qualifiedMethodName = /^([\p{L}_$][\p{L}\p{N}_$]*)(?:\.|::)([\p{L}_$][\p{L}\p{N}_$]*)$/u

// Lookup-only strings from an existing unique method owner. Never write them
// into node identity or decode IDs; supplied member qualification is retained.
function graphOwnerQualifiedAliases(graph: GraphIndex, node: GraphNode): string[] {
  const located: JsonObject | undefined = graphEntityLocator(graphMatchedNodeSummary(graph, node))
  if (!located || located.qualified_name || !located.enclosing_entity) return []
  const member = normalizedGraphName(located.name).replace(/^\./, "")
  if (!graphLookupMember.test(member)) return []
  const owner = located.enclosing_entity
  const aliases = new Set<string>()
  for (const label of [owner.name, owner.qualified_name]) {
    const name = normalizedGraphName(label)
    if (!graphLookupOwner.test(name)) continue
    for (const separator of [".", "::"]) aliases.add(`${name}${separator}${member}`)
  }
  return [...aliases]
}

async function graphQualifiedDefinition(name: string, root: string, worktree: string, preflight: JsonObject) {
  const qualification = name.match(qualifiedMethodName)
  if (!qualification || !isGraphUsableForNavigation(preflight) || !preflight.graph_path) return undefined
  const [, ownerName, memberName] = qualification
  try {
    const graph = await loadGraph(preflight.graph_path)
    const ids = graph.aliases.get(normalizedGraphName(name)) ?? []
    if (ids.length !== 1) return undefined
    const locator = graphEntityLocator(graphMatchedNodeSummary(graph, graph.nodes.get(ids[0])))
    const owner = locator?.enclosing_entity
    const file = locator?.repository_path
    if (!locator || !owner || !file || !isCodeSourcePath(file) || /[%?#]/.test(file)) return undefined
    const source = await readWorktreeSource(file, worktree)
    if (!source) return undefined
    const rows = splitSourceLines(source.content)
    const staleSet = getStaleOverlayFileSet(preflight)
    if (staleSet.has(safeRelativeSourcePath(file) ?? file)) {
      const liveIdx = rows.findIndex((row) => definitionName(row, file) === memberName)
      if (liveIdx < 0) return undefined
      const liveLine = liveIdx + 1
      return {
        uri: `${root.replace(/\/$/, "")}/${file}`, line: liveLine, content: rows[liveIdx] ?? "",
        repository_path: file, citation_status: "verified-worktree-file", source_origin: "worktree",
        worktree_overlay: "live-disk-dirty-file",
      }
    }
    const declaration = rows[locator.line - 1] ?? ""
    if (definitionName(declaration, file) !== memberName
      || sourceDeclarationName(rows[owner.line - 1] ?? "", file) !== ownerName) return undefined
    if (sourceLanguage(file) === "python") {
      const method = enclosingPythonDefinition(source.content, locator.line)
      if (method?.qualified_name !== `${ownerName}.${memberName}` || method.owner?.line !== owner.line) return undefined
    }
    return {
      uri: `${root.replace(/\/$/, "")}/${file}`, line: locator.line, content: declaration,
      repository_path: file, citation_status: "verified-worktree-file", source_origin: "worktree",
    }
  } catch {
    return undefined
  }
}

function graphNodeMatchesPath(node: GraphNode | undefined, pathHint: string): boolean {
  if (!node) return false
  const file = String(node.file ?? node.path ?? node.filepath ?? node.source_file ?? "").replace(/\\/g, "/").replace(/^\.\//, "")
  const hint = pathHint.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "")
  return Boolean(file && hint) && (file === hint || file.endsWith(`/${hint}`))
}

function graphRelation(edge: GraphEdge): string {
  return String(edge.relation ?? edge.kind ?? edge.type ?? edge.edge_type ?? "related")
}

function graphRelationPriority(value: string): number {
  const priorities: Record<string, number> = {
    inherits: 0,
    extends: 0,
    implements: 0,
    calls: 1,
    call: 1,
    indirect_call: 2,
    imports: 3,
    import: 3,
    references: 4,
    uses: 5,
    method: 6,
    contains: 20,
    related: 30,
  }
  return priorities[value.toLowerCase()] ?? 10
}

function graphEdgeIsInferred(edge: GraphEdge): boolean {
  const evidence = String(edge.confidence ?? edge.evidence_type ?? edge.provenance ?? edge.origin ?? "").toLowerCase()
  return edge.inferred === true || edge.semantic === true || evidence.includes("infer") || evidence.includes("semantic")
}

function graphEdgeSource(edge: GraphEdge) {
  const location = String(edge.source_location ?? "").match(/^L(\d+)(?:[-:]L?(\d+))?$/i)
  const line = location?.[1]
  const end = location?.[2] ?? line
  const file = edge.source_file
  return file ? {
    file,
    line: line ? Number(line) : undefined,
    line_range: line ? { start: Number(line), end: Number(end) } : undefined,
  } : undefined
}

function completeGraphPosition(position: JsonObject | undefined): position is JsonObject & { file: string, line: number } {
  return typeof position?.file === "string" && position.file.trim().length > 0
    && Number.isSafeInteger(position.line) && position.line > 0
}

function graphEvidenceClass(edge: GraphEdge): "inferred-lead" | "extracted-location" | "topology-lead" {
  if (graphEdgeIsInferred(edge)) return "inferred-lead"
  return completeGraphPosition(graphEdgeSource(edge)) ? "extracted-location" : "topology-lead"
}

function graphVerificationWindow(sourceRoot: string, edge: GraphEdge, neighbor: GraphNode | undefined) {
  const edgeSource = graphEdgeSource(edge)
  const summary = graphNodeSummary(neighbor)
  // File and row are one position: never combine an edge file with a node row.
  const position = completeGraphPosition(edgeSource) ? edgeSource
    : completeGraphPosition(summary) ? summary : undefined
  if (!position) return undefined
  const file = position.file.replace(/^\/+/, "")
  const line = position.line
  if (!file) return undefined
  return {
    uri: `${sourceRoot.replace(/\/$/, "")}/${file}`,
    start: Math.max(1, line - 8),
    end: line + 12,
    target_line: line,
    basis: position === edgeSource ? "edge-source-location" : "neighbor-definition-location",
  }
}

function graphTopicSignals(state: SessionState, candidate: JsonObject, anchorName: string, matchCallerTokens: boolean) {
  const identity = [
    candidate.neighbor?.name,
    candidate.neighbor?.file,
    candidate.edge_source?.file,
  ].map((value) => String(value ?? "")).join(" ")
  // The edge is already filtered to calls. Its relation label cannot tell
  // one caller from another, and fragments of filenames are weak matches.
  const callerTokens = matchCallerTokens && state.requiredTopics.length
    ? new Set(topicTokens(`${identity} ${identity.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")}`))
    : undefined
  const haystack = `${candidate.relation ?? ""} ${identity}`.toLowerCase()
  const testCandidate = [candidate.neighbor?.file, candidate.edge_source?.file].some((path) =>
    /(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./.test(String(path ?? "").replaceAll("\\", "/").toLowerCase()),
  )
  const anchorTokens = topicTokens(anchorName.replace(/([a-z0-9])([A-Z])/g, "$1 $2"))
  const generic = new Set(["tool", "tools", ...anchorTokens])
  let score = testCandidate ? 0 : 4
  const labels = state.requiredTopics.filter((topic) => {
    const tokens = topicTokens(topic)
    const testTopic = tokens.includes("test")
    if (testCandidate) {
      const covered = testTopic
      if (covered) score += 10
      return covered
    }
    if (testTopic) return false
    const distinctive = tokens.filter((token) => !generic.has(token))
    const matched = distinctive.filter((token) => callerTokens ? callerTokens.has(token) : haystack.includes(token)).length
    score += matched * 4
    const covered = distinctive.length > 0 && matched >= Math.max(1, Math.ceil(distinctive.length / 2))
    if (covered) score += 5
    return covered
  })
  return { score, labels }
}

export function pathSubsystem(value: unknown, subprojectRoots: readonly string[] = []): string {
  const file = String(value ?? "").replace(/\\/g, "/")
  const normalizedRoots = [...new Set(subprojectRoots.map((r) => String(r).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")).filter((r) => r && r !== "."))]
    .sort((a, b) => b.length - a.length)
  for (const rootPrefix of normalizedRoots) {
    if (file === rootPrefix || file.startsWith(`${rootPrefix}/`)) return rootPrefix
  }
  const parts = file.split("/").filter(Boolean)
  if (!parts.length) return "unknown"
  if (/^(?:scripts|skills|deploy|tools|integrations|plugins|extensions|addons)$/i.test(parts[0])) {
    return parts[0]
  }
  const leafIndex = parts.findIndex((part) => /^(?:extensions|plugins|addons|im_platforms)$/i.test(part))
  if (leafIndex > 0) {
    return parts.slice(0, leafIndex + 1).join("/")
  }
  if (parts[0] === "tests") return parts.slice(0, 3).join("/")
  if (
    parts.length >= 4
    && (
      (/^(?:src|lib|pkg|internal|app)$/i.test(parts[0]) && /^(?:lib|app|api|core|server|modules|domains|services|features|packages)$/i.test(parts[1]))
      || /^(?:gateway|server|runtime|core|agents|channels|engine|ingest|storage)$/i.test(parts[1])
    )
  ) {
    return parts.slice(0, 3).join("/")
  }
  return parts.slice(0, 2).join("/")
}

function graphSubsystem(node: GraphNode | undefined, subprojectRoots: readonly string[] = []): string {
  return pathSubsystem(node?.file ?? node?.path ?? node?.filepath ?? node?.source_file, subprojectRoots)
}

function graphAnchorNode(graph: GraphIndex, name: string): GraphNode | undefined {
  const id = (graph.aliases.get(normalizedGraphName(name)) ?? [])[0]
  return id ? graph.nodes.get(id) : undefined
}

function graphAutoAnchors(state: SessionState, graph: GraphIndex, excluded: Set<string>) {
  const topicTerms = new Set(state.requiredTopics.flatMap(topicTokens))
  return [...state.observedExactIdentifiers]
    .filter((name) => !excluded.has(name))
    .flatMap((name) => {
      const node = graphAnchorNode(graph, name)
      if (!node) return []
      const summary = graphNodeSummary(node)
      const display = String(summary?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, "")
      if (!/^[A-Z][A-Za-z0-9]*$/.test(display)) return []
      const haystack = `${display} ${summary?.file ?? ""}`.toLowerCase()
      const relevance = [...topicTerms].filter((term) => haystack.includes(term)).length
      const subsystem = graphSubsystem(node)
      if (
        (relevance === 0 && state.task !== "architecture")
        || subsystem.startsWith("tests/")
        || subsystem.includes("/tests")
      ) return []
      const degree = (graph.outgoing.get(node.id)?.length ?? 0) + (graph.incoming.get(node.id)?.length ?? 0)
      const entrypoint = /(^|\/)(main|index|app|server|cli|router|manager|registry)([._/]|$)/.test(haystack) ? 1 : 0
      return [{ name: display, normalized: normalizedGraphName(display), subsystem, relevance, entrypoint, degree }]
    })
    .sort((left, right) =>
      right.relevance - left.relevance
        || right.entrypoint - left.entrypoint
        || right.degree - left.degree
        || left.name.localeCompare(right.name),
    )
}

async function optionalJsonFile(filePath: string, maxBytes = 32 * 1024 * 1024): Promise<JsonObject | undefined> {
  try {
    const stat = await lstat(filePath)
    if (!stat.isFile() || stat.size > maxBytes) return undefined
    return JSON.parse(await Bun.file(filePath).text()) as JsonObject
  } catch {
    return undefined
  }
}

type IndexBuildRecord = {
  root: string
  repository: string
  commit: string
  started_at: string
  task_id?: string
}

let indexBuildDiskCache: JsonObject | undefined

function indexBuildKey(root: string, repository: string): string {
  const normalizedRepository = path.resolve(repository).replace(/\\/g, "/")
  return createHash("sha256").update(`${root}\n${IS_WINDOWS ? normalizedRepository.toLowerCase() : normalizedRepository}`).digest("hex")
}

async function loadIndexBuildDiskCache(): Promise<JsonObject> {
  if (indexBuildDiskCache) return indexBuildDiskCache
  if (!INDEX_BUILD_CACHE) return (indexBuildDiskCache = { version: 1, entries: {} })
  const loaded = await optionalJsonFile(INDEX_BUILD_CACHE, 2 * 1024 * 1024)
  indexBuildDiskCache = loaded?.version === 1 && loaded.entries && typeof loaded.entries === "object"
    ? loaded
    : { version: 1, entries: {} }
  return indexBuildDiskCache
}

async function saveIndexBuildRecord(record: IndexBuildRecord | undefined, root: string, repository: string): Promise<void> {
  if (!INDEX_BUILD_CACHE) return
  const cache = await loadIndexBuildDiskCache()
  const entries = { ...((cache.entries as Record<string, IndexBuildRecord>) ?? {}) }
  const key = indexBuildKey(root, repository)
  if (record) entries[key] = record
  else delete entries[key]
  const next = { version: 1, entries }
  await mkdir(path.dirname(INDEX_BUILD_CACHE), { recursive: true })
  const temporary = `${INDEX_BUILD_CACHE}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, JSON.stringify(next, null, 2), "utf8")
  await rename(temporary, INDEX_BUILD_CACHE)
  indexBuildDiskCache = next
}

async function indexBuildRecord(root: string, repository: string): Promise<IndexBuildRecord | undefined> {
  const cache = await loadIndexBuildDiskCache()
  return (cache.entries as Record<string, IndexBuildRecord> | undefined)?.[indexBuildKey(root, repository)]
}

async function indexTaskSnapshot(root: string, taskId?: string): Promise<JsonObject | undefined> {
  try {
    const data = await run(["task", "list", "-o", "json"])
    const tasks = Array.isArray(data?.result) ? data.result : []
    return tasks
      .filter((task: JsonObject) => !taskId || String(task.task_id ?? "") === taskId)
      .filter((task: JsonObject) => String(task.resource_id ?? task.result?.root_uri ?? "") === root)
      .sort((left: JsonObject, right: JsonObject) => Number(right.updated_at ?? 0) - Number(left.updated_at ?? 0))[0]
  } catch {
    return undefined
  }
}

export function isAuxiliaryArchitecturePath(file: string): boolean {
  return isAuxiliaryArchitectureWindowPath(file)
}

function extractExplicitQuerySymbols(query: string, graph: GraphIndex): Map<string, GraphNode> {
  const result = new Map<string, GraphNode>()
  const stopWords = new Set([
    "architecture", "overall", "repository", "command", "line", "inference", "current", "source",
    "graph", "main", "subsystems", "boundaries", "entry", "points", "pipeline", "collection",
    "persistence", "observability", "evaluation", "diagnosis", "optimization", "extension",
    "risks", "limits", "stack", "deployment", "using", "with", "from", "into", "that", "this",
    "what", "when", "where", "rich", "lumen", "agent", "insight", "jiuwenswarm", "spdlog",
    "openviking", "graphify", "segment", "segments", "token", "tokens", "cache", "decode", "prefill",
  ])
  const candidates = new Set<string>()
  for (const pattern of [
    /\b[A-Z][a-z0-9]+[A-Z][A-Za-z0-9_]*\b/g,
    /\b[a-z]+[A-Z][A-Za-z0-9_]*\b/g,
    /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g,
    /\b[A-Z][a-z]{3,}\b/g,
  ]) {
    for (const match of query.matchAll(pattern)) {
      const token = match[0]
      if (!stopWords.has(token.toLowerCase())) candidates.add(token)
    }
  }
  for (const token of candidates) {
    const normalized = normalizedGraphName(token)
    const ids = graph.aliases.get(normalized) ?? []
    if (!ids.length) continue
    const eligible = ids
      .map((id) => graph.nodes.get(id))
      .filter((node): node is GraphNode => {
        if (!node) return false
        const summary = graphNodeSummary(node)
        const name = String(summary?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, "")
        const file = String(summary?.file ?? "").replace(/\\/g, "/")
        return Boolean(file)
          && isImplementationSourcePath(file)
          && architectureSeedNameEligible({
            name, file, kind: summary?.kind, line: summary?.line,
            origin: node._origin, callable: node._callable, callableClass: node._callable_class,
          })
      })
    if (ids.length === 1 && eligible.length === 1) {
      result.set(normalized, eligible[0])
      continue
    }
    const exactCase = eligible.filter((node) => {
      const summary = graphNodeSummary(node)
      const rawName = String(summary?.name ?? "").replace(/\(\)$/, "")
      return rawName === token
    })
    if (exactCase.length === 1) {
      result.set(normalized, exactCase[0])
    }
  }
  return result
}

function deriveComponentsFromQuery(query: string, graph: GraphIndex): {
  components: ArchitectureComponent[]
  unmatchedClauses: string[]
} {
  const colonIdx = query.search(/[:：]/)
  const hasPrefix = colonIdx > 0 && colonIdx < 80
  const body = hasPrefix ? query.slice(colonIdx + 1) : query
  const rawClauses = body
    .split(/[,;；。\n]+/)
    .map((c) => c.trim())
    .filter(Boolean)
  const clauses = rawClauses.length ? rawClauses : [query.trim()]
  const components: ArchitectureComponent[] = []
  const unmatchedClauses: string[] = []
  const seen = new Set<string>()

  for (const clause of clauses) {
    const matched = extractExplicitQuerySymbols(clause, graph)
    if (matched.size === 0) {
      if (topicTokens(clause).length > 0) unmatchedClauses.push(clause)
      continue
    }
    for (const node of matched.values()) {
      const summary = graphNodeSummary(node)
      const name = String(summary?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, "")
      const file = String(summary?.file ?? "").replace(/\\/g, "/")
      if (!name || !file) continue
      const key = `${file}:${normalizedGraphName(name)}`
      if (seen.has(key)) continue
      seen.add(key)
      const focus = clause.length >= name.length + 6 ? clause : `${clause} ${query.slice(0, 120)}`.trim()
      components.push({ path: file, symbol: name, focus })
      if (components.length >= 8) break
    }
    if (components.length >= 8) break
  }
  return { components, unmatchedClauses }
}

export function filterSecondarySubprojectRoots(
  graph: GraphIndex,
  rawSubprojectRoots: readonly string[] = [],
): string[] {
  const normalized = [...new Set(
    rawSubprojectRoots
      .map((r) => String(r).replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""))
      .filter((r) => r && r !== "."),
  )]
  if (!normalized.length) return []
  const implFiles = [...graph.sourceFiles]
    .map((f) => String(f).replace(/\\/g, "/"))
    .filter((f) => isImplementationSourcePath(f))
  if (!implFiles.length) return normalized
  return normalized.filter((rootPrefix) => {
    let owned = 0
    for (const file of implFiles) {
      if (file === rootPrefix || file.startsWith(`${rootPrefix}/`)) owned += 1
    }
    return owned / implFiles.length < 0.35
  })
}

export function buildCoreBackboneMap(
  graph: GraphIndex,
  deliveredPaths: ReadonlySet<string>,
  subprojectRoots: readonly string[] = [],
  limit = 10,
): Array<{ path: string; symbol: string; line: number; degree: number }> {
  const effectiveSubprojectRoots = filterSecondarySubprojectRoots(graph, subprojectRoots)
  const bestByFile = new Map<string, { path: string; symbol: string; line: number; degree: number; score: number; subsystem: string }>()
  for (const node of graph.nodes.values()) {
    const summary = graphNodeSummary(node)
    const name = String(summary?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, "")
    const file = String(summary?.file ?? "").replace(/\\/g, "/")
    if (!file || !name || !Number.isSafeInteger(summary?.line) || Number(summary?.line) < 1) continue
    if (!isImplementationSourcePath(file)) continue
    if (/(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./i.test(file)) continue
    if (/(?:^|\/)(?:utils?|helpers?|constants?|types?|schemas?)(?:\/|\.)/i.test(file)) continue
    if (isAuxiliaryArchitecturePath(file) || isUiPresentationPath(file) || isSecondarySubsystemPath(file) || graphPathIsGeneratedOrVendored(file)) continue
    if (effectiveSubprojectRoots.some((r) => file === r || file.startsWith(`${r}/`))) continue
    if (deliveredPaths.has(file)) continue
    if (name.length <= 3) continue
    if (/(Request|Response|Error|Config|Schema|Payload|Options|State|Type|Meta|Def|Snapshot|Record|Model|Entity|Dto|DTO|Method|Enum|Event|Params|Args|Input|Output|Status|Context)$/i.test(name)) continue
    if (!architectureSeedNameEligible({
      name,
      file,
      kind: summary?.kind,
      line: summary?.line,
      origin: node._origin,
      callable: node._callable,
      callableClass: node._callable_class,
    })) continue
    const degree = (graph.outgoing.get(node.id)?.length ?? 0) + (graph.incoming.get(node.id)?.length ?? 0)
    const architectureRole = /(Runtime|Server|Manager|Runner|Toolkit|Service|Router|Registry|Controller|Engine|Builder|Adapter|Channel|Client|Application|App|Consumer|Pipeline|Coordinator|Orchestrator|Provider|Store|Handler|Gateway|Executor|Dispatcher|Scheduler|Collector|Evaluator)$/i.test(name) ? 1 : 0
    const entrypoint = /(^|\/)(main|index|app|server|cli|router|manager|registry|gateway|runtime|service|handler|consumer|engine|storage|pipeline|orchestrator|evaluator)([._/-]|$)/i.test(file) ? 1 : 0
    const architectureFunction = /^(?:append|build|consume|create|evaluate|get|handle|ingest|load|parse|process|read|register|resolve|run|save|start|write)[A-Z][A-Za-z0-9_$]*$/.test(name) ? 1 : 0
    const score = Math.min(degree, 120) + entrypoint * 45 + architectureRole * 50 + architectureFunction * 20
    const prev = bestByFile.get(file)
    if (!prev || score > prev.score || (score === prev.score && degree > prev.degree)) {
      bestByFile.set(file, {
        path: file,
        symbol: name,
        line: Number(summary!.line),
        degree,
        score,
        subsystem: pathSubsystem(file, effectiveSubprojectRoots),
      })
    }
  }
  const ranked = [...bestByFile.values()].sort((a, b) =>
    b.score - a.score || b.degree - a.degree || a.path.localeCompare(b.path),
  )
  const subsystemCounts = new Map<string, number>()
  const picked: Array<{ path: string; symbol: string; line: number; degree: number }> = []
  for (const item of ranked) {
    if (picked.length >= limit) break
    const count = subsystemCounts.get(item.subsystem) ?? 0
    if (count >= 2) continue
    subsystemCounts.set(item.subsystem, count + 1)
    picked.push({ path: item.path, symbol: item.symbol, line: item.line, degree: item.degree })
  }
  if (picked.length < limit) {
    const pickedPaths = new Set(picked.map((p) => p.path))
    for (const item of ranked) {
      if (picked.length >= limit) break
      if (pickedPaths.has(item.path)) continue
      picked.push({ path: item.path, symbol: item.symbol, line: item.line, degree: item.degree })
    }
  }
  return picked
}

export function buildSecondarySubsystemsSummary(
  repositoryLayout: { directories?: readonly string[]; subproject_manifests?: readonly string[] } | undefined,
  graph: GraphIndex,
  subprojectRoots: readonly string[] = [],
  limit = 10,
): string[] {
  const effectiveSubprojects = filterSecondarySubprojectRoots(graph, subprojectRoots)
  const noiseRe = /(?:^|\/)(?:tests?|__tests__|unit_tests|docs?|mock|mocks|fixtures?|benchmarks?|bench|examples?|samples?|demos?|third_party|vendor|node_modules|\.doc_[^/]+)(?:\/|$)/i
  const uiCounts = new Map<string, number>()
  const subCounts = new Map<string, number>()
  const secCounts = new Map<string, number>()

  for (const rawFile of graph.sourceFiles) {
    const file = String(rawFile ?? "").replace(/\\/g, "/").replace(/^\/+/, "")
    if (!file || noiseRe.test(file) || !isImplementationSourcePath(file)) continue
    const parts = file.split("/").filter(Boolean)
    if (parts.length < 2) continue
    const frontendIdx = parts.findIndex((part) => /^frontend$/i.test(part))
    if (frontendIdx > 0) {
      const root = parts.slice(0, frontendIdx + 1).join("/")
      uiCounts.set(root, (uiCounts.get(root) ?? 0) + 1)
    } else if (parts[0] === "src" && parts[1] === "app" && parts[2]?.startsWith("(")) {
      const root = parts.slice(0, 3).join("/")
      uiCounts.set(root, (uiCounts.get(root) ?? 0) + 1)
    } else if (parts[0] === "src" && parts[1] === "components") {
      uiCounts.set("src/components", (uiCounts.get("src/components") ?? 0) + 1)
    }

    const matchingSub = effectiveSubprojects.find((r) => file === r || file.startsWith(`${r}/`))
    if (matchingSub && !noiseRe.test(matchingSub) && !/\/rails\/|\/design_rail\//i.test(matchingSub)) {
      subCounts.set(matchingSub, (subCounts.get(matchingSub) ?? 0) + 1)
    }
    const secIdx = parts.findIndex((part) => /^(?:tools|integrations|scripts|skills|deploy|extensions|plugins|addons|im_platforms)$/i.test(part))
    if (secIdx === 0 || (secIdx === 1 && !/^(?:src|app|lib|api)$/i.test(parts[0]))) {
      const root = parts.slice(0, secIdx + 1).join("/")
      if (!noiseRe.test(root)) secCounts.set(root, (secCounts.get(root) ?? 0) + 1)
    }
  }

  for (const sub of effectiveSubprojects) {
    if (sub && !noiseRe.test(sub) && !/\/rails\/|\/design_rail\//i.test(sub) && !subCounts.has(sub)) subCounts.set(sub, 1)
  }
  for (const dir of repositoryLayout?.directories ?? []) {
    const d = String(dir ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
    if (!d || noiseRe.test(d)) continue
    if (/^(?:integrations|agent_ras|agent_fault_injection|scripts|skills|deploy|tools)$/i.test(d) && !secCounts.has(d)) {
      secCounts.set(d, 1)
    }
  }

  const uiSorted = [...uiCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([dir]) => dir)
  const uiSet = new Set(uiSorted)
  const subSorted = [...subCounts.entries()]
    .filter(([dir]) => !uiSet.has(dir))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([dir]) => dir)
  const secRaw = [...secCounts.entries()]
    .filter(([dir]) => !uiSet.has(dir))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([dir]) => dir)
  const subSet = new Set(subSorted)
  const secFiltered = secRaw.filter((dir) => !subSet.has(dir) && !subSorted.some((s) => s.startsWith(`${dir}/`) || dir.startsWith(`${s}/`)))

  const out: string[] = []
  const seen = new Set<string>()
  const pushUnique = (dir: string) => {
    if (seen.has(dir) || out.length >= limit) return
    seen.add(dir)
    out.push(dir)
  }
  for (const dir of uiSorted.slice(0, Math.min(3, uiSorted.length))) pushUnique(dir)
  for (const dir of subSorted.slice(0, Math.min(5, subSorted.length))) pushUnique(dir)
  for (const dir of secFiltered) pushUnique(dir)
  return out
}

function nonStructuralOutDegree(graph: GraphIndex, nodeId: string): number {
  return (graph.outgoing.get(nodeId) ?? []).filter((e) => {
    const r = String(e.relation ?? e.type ?? "").toLowerCase()
    return r !== "contains" && r !== "inherits" && r !== "method"
  }).length
}

export function buildImportedSiblingCallees(
  graph: GraphIndex,
  deliveredPaths: readonly string[],
  limit = 6,
): Array<{ path: string; symbol?: string; line?: number; relation: string; out_degree?: number }> {
  const delivered = new Set(
    deliveredPaths
      .map((p) => safeRelativeSourcePath(p) ?? String(p ?? "").replace(/\\/g, "/").replace(/^\.\//, ""))
      .filter(Boolean),
  )
  if (!delivered.size) return []
  const bestByPath = new Map<string, {
    path: string
    symbol?: string
    line?: number
    relation: string
    out_degree?: number
    score: number
  }>()
  for (const [nodeId, node] of graph.nodes.entries()) {
    const sourceFile = safeRelativeSourcePath(graphNodeSummary(node)?.file)
    if (!sourceFile || !delivered.has(sourceFile)) continue
    const sourceDir = path.posix.dirname(sourceFile)
    for (const edge of graph.outgoing.get(nodeId) ?? []) {
      const relation = String(edge.relation ?? edge.type ?? "").toLowerCase()
      if (relation !== "calls" && relation !== "imports" && relation !== "imports_from") continue
      const target = graph.nodes.get(String(edge.target ?? ""))
      const summary = graphNodeSummary(target)
      const targetPath = safeRelativeSourcePath(summary?.file)
      if (!targetPath || delivered.has(targetPath)) continue
      if (path.posix.dirname(targetPath) !== sourceDir) continue
      if (!isImplementationSourcePath(targetPath)) continue
      if (/(^|\/)(?:__init__\.)/i.test(targetPath)) continue
      if (/(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./i.test(targetPath)) continue
      if (/(?:^|\/)(?:utils?|helpers?|constants?|types?|schemas?)(?:\/|\.)/i.test(targetPath)) continue
      if (graphPathIsGeneratedOrVendored(targetPath)) continue
      const kind = String(summary?.kind ?? "").toLowerCase()
      const line = Number.isSafeInteger(summary?.line) ? Number(summary!.line) : undefined
      const isCallable = Boolean(line && line > 1 && kind !== "module" && kind !== "file")
      const outDegree = target ? nonStructuralOutDegree(graph, target.id) : 0
      const relWeight = relation === "calls" ? 2 : (relation === "imports" ? 1 : 0)
      const score = (isCallable ? 100 : 0) + Math.min(50, outDegree * 5) + relWeight * 4
      const symbolName = isCallable && summary?.name ? String(summary.name).replace(/\(\)$/, "") : undefined
      const prev = bestByPath.get(targetPath)
      if (!prev || score > prev.score || (score === prev.score && (line ?? 0) > (prev.line ?? 0))) {
        bestByPath.set(targetPath, {
          path: targetPath,
          ...(symbolName ? { symbol: symbolName } : {}),
          ...(isCallable && line ? { line } : {}),
          relation,
          ...(isCallable && outDegree > 0 ? { out_degree: outDegree } : {}),
          score,
        })
      }
    }
  }
  return [...bestByPath.values()]
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map(({ score: _score, ...entry }) => entry)
}

export function resolveSiblingThinWrapperDelegate(
  graph: GraphIndex,
  siblingPath: string,
  wrapperLine: number,
  wrapperBody: string,
  wrapperStart: number,
  wrapperEnd: number,
): { symbol: string; line: number } | undefined {
  if ((wrapperEnd - wrapperStart + 1) > 35) return undefined
  const normalizedPath = safeRelativeSourcePath(siblingPath)
  if (!normalizedPath) return undefined
  let wrapperNode: GraphNode | undefined
  for (const node of graph.nodes.values()) {
    const summary = graphNodeSummary(node)
    if (safeRelativeSourcePath(summary?.file) === normalizedPath && summary?.line === wrapperLine) {
      wrapperNode = node
      break
    }
  }
  if (!wrapperNode) return undefined

  const candidates: Array<{ symbol: string; line: number; score: number }> = []
  for (const edge of graph.outgoing.get(wrapperNode.id) ?? []) {
    const relation = String(edge.relation ?? edge.type ?? "").toLowerCase()
    if (relation !== "calls") continue
    const target = graph.nodes.get(String(edge.target ?? ""))
    const targetSummary = graphNodeSummary(target)
    if (!target || safeRelativeSourcePath(targetSummary?.file) !== normalizedPath) continue
    const rawName = String(targetSummary?.name ?? "").replace(/\(\)$/, "")
    if (!rawName) continue
    const targetEdges = graph.outgoing.get(target.id) ?? []
    const childMethodEdges = targetEdges.filter((e) => {
      const r = String(e.relation ?? e.type ?? "").toLowerCase()
      return r === "method" || r === "contains"
    })
    const isClassTarget = target._callable_class === true || childMethodEdges.length > 0
    if (isClassTarget) {
      const chained = wrapperBody.match(
        new RegExp(`\\b${regexLiteral(rawName)}\\s*\\([\\s\\S]{0,200}?\\)\\s*\\.\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\(`, "m"),
      )
      const childNodes = childMethodEdges
        .map((e) => {
          const child = graph.nodes.get(String(e.target ?? ""))
          const childSummary = graphNodeSummary(child)
          const clean = String(childSummary?.name ?? "").replace(/^\.|\(\)$/g, "")
          const cLine = childSummary?.line
          return child && clean && Number.isSafeInteger(cLine) && (cLine! < wrapperStart || cLine! > wrapperEnd)
            ? { child, clean, line: cLine!, outDeg: nonStructuralOutDegree(graph, child.id) }
            : undefined
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
      if (chained?.[1]) {
        const matched = childNodes.find((c) => c.clean === chained[1])
        if (matched) {
          candidates.push({ symbol: `${rawName}.${matched.clean}`, line: matched.line, score: 1000 + matched.outDeg })
          continue
        }
      }
      const bestNonDunder = childNodes
        .filter((c) => !c.clean.startsWith("__"))
        .sort((a, b) => b.outDeg - a.outDeg || a.line - b.line)[0]
      if (bestNonDunder) {
        candidates.push({ symbol: `${rawName}.${bestNonDunder.clean}`, line: bestNonDunder.line, score: 500 + bestNonDunder.outDeg })
      }
      continue
    }
    const tLine = targetSummary?.line
    if (!Number.isSafeInteger(tLine) || tLine! <= 1 || (tLine! >= wrapperStart && tLine! <= wrapperEnd)) continue
    if (!new RegExp(`\\b${regexLiteral(rawName)}\\s*\\(`).test(wrapperBody)) continue
    candidates.push({ symbol: rawName, line: tLine!, score: 200 + nonStructuralOutDegree(graph, target.id) })
  }
  const best = candidates.sort((a, b) => b.score - a.score || a.line - b.line)[0]
  return best ? { symbol: best.symbol, line: best.line } : undefined
}

export function buildDelegatePeerMethods(
  graph: GraphIndex,
  siblingPath: string,
  delegateSymbol: string,
  delegateLine: number,
  deliveredRanges: ReadonlyArray<{ start: number; end: number }>,
  limit = 6,
): Array<{ symbol: string; line: number; relation: string }> {
  const normalizedPath = safeRelativeSourcePath(siblingPath)
  if (!normalizedPath) return []
  const isDelivered = (line: number) => deliveredRanges.some((r) => line >= r.start && line <= r.end)
  const parts = String(delegateSymbol ?? "").split(/::|[.#]/).filter(Boolean)
  const ownerHint = parts.length > 1 ? parts[0].toLowerCase() : ""

  let delegateNode: GraphNode | undefined
  let ownerNode: GraphNode | undefined
  const sameFileNodes: Array<{ id: string; node: GraphNode; clean: string; rawName: string; line?: number; kind: string }> = []
  for (const node of graph.nodes.values()) {
    const summary = graphNodeSummary(node)
    if (safeRelativeSourcePath(summary?.file) !== normalizedPath) continue
    const rawName = String(summary?.name ?? "").replace(/^\.|\(\)$/g, "")
    const clean = rawName.toLowerCase()
    const line = Number.isSafeInteger(summary?.line) ? Number(summary!.line) : undefined
    const kind = String(summary?.kind ?? "").toLowerCase()
    sameFileNodes.push({ id: node.id, node, clean, rawName, line, kind })
    if (line === delegateLine) delegateNode = node
    if (ownerHint && clean === ownerHint) ownerNode = node
  }
  if (!ownerNode && delegateNode) {
    for (const edge of graph.incoming.get(delegateNode.id) ?? []) {
      const r = String(edge.relation ?? edge.type ?? "").toLowerCase()
      if (r !== "method" && r !== "contains") continue
      const src = graph.nodes.get(String(edge.source ?? ""))
      const srcSummary = graphNodeSummary(src)
      if (src && safeRelativeSourcePath(srcSummary?.file) === normalizedPath) {
        ownerNode = src
        break
      }
    }
  }

  const bestByLine = new Map<number, { symbol: string; line: number; relation: string; score: number }>()
  const consider = (line: number | undefined, symbol: string, relation: string, score: number) => {
    if (!line || line <= 1 || isDelivered(line)) return
    const prev = bestByLine.get(line)
    if (!prev || score > prev.score) {
      bestByLine.set(line, { symbol, line, relation, score })
    }
  }

  if (delegateNode) {
    for (const edge of graph.outgoing.get(delegateNode.id) ?? []) {
      const r = String(edge.relation ?? edge.type ?? "").toLowerCase()
      if (r !== "calls" && r !== "references") continue
      const target = graph.nodes.get(String(edge.target ?? ""))
      const tSummary = graphNodeSummary(target)
      if (!target || safeRelativeSourcePath(tSummary?.file) !== normalizedPath) continue
      const tName = String(tSummary?.name ?? "").replace(/^\.|\(\)$/g, "")
      if (!tName || /^__.*__$/.test(tName)) continue
      const tLine = Number.isSafeInteger(tSummary?.line) ? Number(tSummary!.line) : undefined
      if (!tLine || tLine === delegateLine) continue
      const inDeg = (graph.incoming.get(target.id) ?? []).length
      const outDeg = nonStructuralOutDegree(graph, target.id)
      const isPublicOrRich = !tName.startsWith("_") || target._callable_class === true || inDeg >= 2 || outDeg >= 2
      const base = isPublicOrRich ? 300 : 200
      consider(tLine, tName, `delegate-${r}`, base + Math.min(80, inDeg * 10) + Math.min(40, outDeg * 4))
    }
  }

  if (ownerNode) {
    const ownerName = String(graphNodeSummary(ownerNode)?.name ?? "").replace(/^\.|\(\)$/g, "") || parts[0] || ""
    for (const edge of graph.outgoing.get(ownerNode.id) ?? []) {
      const r = String(edge.relation ?? edge.type ?? "").toLowerCase()
      if (r !== "method" && r !== "contains") continue
      const child = graph.nodes.get(String(edge.target ?? ""))
      const cSummary = graphNodeSummary(child)
      if (!child || safeRelativeSourcePath(cSummary?.file) !== normalizedPath) continue
      const cName = String(cSummary?.name ?? "").replace(/^\.|\(\)$/g, "")
      if (!cName || /^__.*__$/.test(cName)) continue
      const cLine = Number.isSafeInteger(cSummary?.line) ? Number(cSummary!.line) : undefined
      if (!cLine || cLine === delegateLine) continue
      const inDeg = (graph.incoming.get(child.id) ?? []).length
      const outDeg = nonStructuralOutDegree(graph, child.id)
      const label = ownerName ? `${ownerName}.${cName}` : cName
      const base = !cName.startsWith("_") ? 400 : 240
      consider(cLine, label, "peer-method", base + Math.min(100, inDeg * 20) + Math.min(40, outDeg * 4))
    }
  }

  return [...bestByLine.values()]
    .sort((a, b) => b.score - a.score || a.line - b.line)
    .slice(0, limit)
    .map(({ score: _score, ...entry }) => entry)
}

export interface ArchitectureFileOutlineEntry {
  symbol: string
  line: number
  degree: number
  kind: "class" | "method" | "function"
}

export interface ArchitectureFileOutline {
  path: string
  max_graph_line: number
  unread_methods: ArchitectureFileOutlineEntry[]
}

const OUTLINE_BOILERPLATE_DUNDER = /^__(?:init|new|del|repr|str|eq|ne|lt|le|gt|ge|hash|bool|len|iter|next|enter|exit|aenter|aexit|slots|post_init)__$/i
const OUTLINE_DATA_CONTAINER_SUFFIX = /(Request|Response|Error|Config|Schema|Payload|Options|Dimensions|State|Type|Meta|Def|Snapshot|Record|Model|Entity|Dto|DTO|Method|Enum|Event|Params|Args|Input|Output|Status|Context|Capture|Spec|Info|Result|Summary|Stats|Metrics|Entry|Item)$/i

export function buildArchitectureFileOutlines(
  graph: GraphIndex,
  deliveredWindows: ReadonlyArray<{ repository_path?: unknown; start?: unknown; end?: unknown; returned_range?: { start?: unknown; end?: unknown } }>,
  options?: { minMaxLine?: number; maxFiles?: number; perFileLimit?: number; excludePaths?: ReadonlySet<string> },
): ArchitectureFileOutline[] {
  const minMaxLine = options?.minMaxLine ?? 220
  const maxFiles = options?.maxFiles ?? 8
  const perFileLimit = options?.perFileLimit ?? 5
  const excludePaths = options?.excludePaths ?? new Set<string>()

  const deliveredOrder: string[] = []
  const rangesByFile = new Map<string, Array<{ start: number; end: number }>>()
  for (const w of deliveredWindows) {
    const filePath = safeRelativeSourcePath(w?.repository_path)
    if (!filePath || excludePaths.has(filePath)) continue
    if (!rangesByFile.has(filePath)) {
      rangesByFile.set(filePath, [])
      deliveredOrder.push(filePath)
    }
    const start = Number(w?.start ?? w?.returned_range?.start)
    const end = Number(w?.end ?? w?.returned_range?.end)
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start) {
      rangesByFile.get(filePath)!.push({ start, end })
    }
  }
  if (deliveredOrder.length === 0) return []

  const maxLineByFile = new Map<string, number>()
  type RankedOutlineEntry = ArchitectureFileOutlineEntry & { score: number; isDataContainer: boolean }
  const bestByFileAndLine = new Map<string, Map<number, RankedOutlineEntry>>()

  for (const node of graph.nodes.values()) {
    if (String(node.file_type ?? "").toLowerCase() === "rationale") continue
    const summary = graphNodeSummary(node)
    const filePath = safeRelativeSourcePath(summary?.file)
    if (!filePath || !rangesByFile.has(filePath)) continue
    const line = Number.isSafeInteger(summary?.line) ? Number(summary!.line) : undefined
    if (!line || line <= 1) continue

    maxLineByFile.set(filePath, Math.max(maxLineByFile.get(filePath) ?? 0, line))
    const covered = rangesByFile.get(filePath)!.some((r) => line >= r.start && line <= r.end)
    if (covered) continue

    const cleanName = String(summary?.name ?? "").replace(/^\.|\(\)$/g, "").trim()
    if (!cleanName || OUTLINE_BOILERPLATE_DUNDER.test(cleanName)) continue

    let inDeg = 0
    let ownerName = ""
    for (const edge of graph.incoming.get(node.id) ?? []) {
      const r = String(edge.relation ?? edge.type ?? "").toLowerCase()
      if (r === "contains" || r === "method" || r === "rationale_for") {
        if ((r === "method" || r === "contains") && !ownerName && edge.source !== node.id) {
          const src = graph.nodes.get(String(edge.source ?? ""))
          const srcSummary = graphNodeSummary(src)
          if (src && (src._callable_class === true || /class/i.test(String(srcSummary?.kind ?? "")))
            && safeRelativeSourcePath(srcSummary?.file) === filePath) {
            ownerName = String(srcSummary?.name ?? "").replace(/^\.|\(\)$/g, "").trim()
          }
        }
        continue
      }
      inDeg += 1
    }
    const outDeg = nonStructuralOutDegree(graph, node.id)
    const degree = inDeg + outDeg
    if (degree === 0) continue

    const isClass = node._callable_class === true || /^class$/i.test(String(summary?.kind ?? ""))
    const isDataContainer = isClass && (OUTLINE_DATA_CONTAINER_SUFFIX.test(cleanName) || outDeg < 2)
    const hasOwner = Boolean(ownerName && ownerName.toLowerCase() !== cleanName.toLowerCase())
    const displaySymbol = hasOwner && !cleanName.includes(".") ? `${ownerName}.${cleanName}` : cleanName
    const score = isClass
      ? isDataContainer
        ? Math.min(inDeg, 10) * 0.5
        : Math.min(inDeg, 60) + Math.min(outDeg, 20) * 3
      : Math.min(outDeg, 20) * 3 + Math.min(inDeg, 15) * 2 + (!cleanName.startsWith("_") ? 2 : 0)
    const kind: "class" | "method" | "function" = isClass ? "class" : hasOwner ? "method" : "function"

    let lineMap = bestByFileAndLine.get(filePath)
    if (!lineMap) {
      lineMap = new Map()
      bestByFileAndLine.set(filePath, lineMap)
    }
    const prev = lineMap.get(line)
    if (!prev || score > prev.score) {
      lineMap.set(line, { symbol: displaySymbol, line, degree, kind, score, isDataContainer })
    }
  }

  const outlines: ArchitectureFileOutline[] = []
  for (const filePath of deliveredOrder) {
    const maxLine = maxLineByFile.get(filePath) ?? 0
    if (maxLine < minMaxLine) continue
    const lineMap = bestByFileAndLine.get(filePath)
    if (!lineMap || lineMap.size === 0) continue
    const entries = [...lineMap.values()]
    const byScoreDesc = (a: RankedOutlineEntry, b: RankedOutlineEntry) => b.score - a.score || a.line - b.line
    const methods = entries.filter((e) => e.kind !== "class").sort(byScoreDesc)
    const primaryClasses = entries.filter((e) => e.kind === "class" && !e.isDataContainer).sort(byScoreDesc)
    const fallbackContainers = entries.filter((e) => e.kind === "class" && e.isDataContainer).sort(byScoreDesc)

    const picked: RankedOutlineEntry[] = []
    if (primaryClasses.length > 0 && perFileLimit > 1) {
      picked.push(primaryClasses[0])
    } else if (primaryClasses.length > 0 && methods.length === 0) {
      picked.push(primaryClasses[0])
    }
    for (const m of methods) {
      if (picked.length >= perFileLimit) break
      picked.push(m)
    }
    for (const c of primaryClasses.slice(picked.includes(primaryClasses[0]) ? 1 : 0)) {
      if (picked.length >= perFileLimit) break
      picked.push(c)
    }
    for (const fc of fallbackContainers) {
      if (picked.length >= perFileLimit) break
      picked.push(fc)
    }

    const unread = picked.map(({ score: _score, isDataContainer: _dc, ...entry }) => entry)
    if (unread.length > 0) {
      outlines.push({ path: filePath, max_graph_line: maxLine, unread_methods: unread })
    }
    if (outlines.length >= maxFiles) break
  }
  return outlines
}

export interface DelegateHeadTailPlan {
  headStart: number
  headEnd: number
  tailStart?: number
  tailEnd?: number
  hasUnreadMiddle: boolean
  unreadRange?: string
  remainingLines: number
  tailPreviewRange?: string
}

export function computeDelegateHeadTailPlan(
  dStart: number,
  dDeclEnd: number | undefined,
  totalLines: number,
): DelegateHeadTailPlan {
  const effectiveDeclEnd = dDeclEnd && dDeclEnd >= dStart ? Math.min(totalLines, dDeclEnd) : undefined
  if (!effectiveDeclEnd) {
    return {
      headStart: dStart,
      headEnd: Math.min(totalLines, dStart + 79),
      hasUnreadMiddle: false,
      remainingLines: 0,
    }
  }
  if (effectiveDeclEnd - dStart + 1 <= 100) {
    return {
      headStart: dStart,
      headEnd: effectiveDeclEnd,
      hasUnreadMiddle: false,
      remainingLines: 0,
    }
  }
  const headEnd = Math.min(totalLines, dStart + 64)
  const tailEnd = effectiveDeclEnd
  const tailStart = Math.max(headEnd + 1, tailEnd - 34)
  const gapStart = headEnd + 1
  const gapEnd = tailStart - 1
  if (gapEnd >= gapStart) {
    return {
      headStart: dStart,
      headEnd,
      tailStart,
      tailEnd,
      hasUnreadMiddle: true,
      unreadRange: `${gapStart}-${gapEnd}`,
      remainingLines: gapEnd - gapStart + 1,
      tailPreviewRange: `${tailStart}-${tailEnd}`,
    }
  }
  return {
    headStart: dStart,
    headEnd: tailEnd,
    hasUnreadMiddle: false,
    remainingLines: 0,
  }
}

export function isGraphUsableForNavigation(preflight: JsonObject | undefined): boolean {
  if (!preflight || preflight.available !== true) return false
  return preflight.commit_match === true || preflight.partial_overlay?.eligible === true
}

export function getStaleOverlayFileSet(preflight: JsonObject | undefined): Set<string> {
  if (!preflight || preflight.commit_match === true || preflight.partial_overlay?.eligible !== true) {
    return new Set<string>()
  }
  const raw = Array.isArray(preflight.partial_overlay?.stale_files) ? preflight.partial_overlay.stale_files : []
  return new Set(
    raw
      .map((item: unknown) => safeRelativeSourcePath(item) ?? String(item ?? "").replace(/\\/g, "/").replace(/^\.\//, ""))
      .filter(Boolean),
  )
}

export function buildCrossFileEntryCallers(
  graph: GraphIndex,
  symbolSummaries: readonly JsonObject[],
  deliveredPaths: readonly string[],
  query = "",
  limit = 6,
): Array<{ path: string; symbol?: string; line?: number; relation: string; via?: string }> {
  const firstDef = symbolSummaries[0]?.definitions?.[0]
  const defFile = safeRelativeSourcePath(firstDef?.repository_path) ?? safeRelativeSourcePath(deliveredPaths[0])
  if (!defFile) return []
  const delivered = new Set(
    deliveredPaths
      .map((p) => safeRelativeSourcePath(p) ?? String(p ?? "").replace(/\\/g, "/").replace(/^\.\//, ""))
      .filter(Boolean),
  )
  const symText = String(symbolSummaries[0]?.symbol ?? "").trim()
  const defLine = Number.isSafeInteger(firstDef?.line) ? Number(firstDef.line) : undefined
  const splitParts = symText.split(/::|[.#/]/).filter(Boolean)
  const memberName = (splitParts.at(-1) ?? symText).replace(/\(\)$/, "").toLowerCase()
  const ownerPrefix = splitParts.length > 1 ? splitParts[0].toLowerCase() : ""

  const targetTiers = new Map<string, { tier: number; via: string }>()
  const tier3Ids = new Set<string>()
  const defFileNodes: Array<{ id: string; node: GraphNode; clean: string; line?: number; kind: string }> = []
  for (const node of graph.nodes.values()) {
    const summary = graphNodeSummary(node)
    if (safeRelativeSourcePath(summary?.file) !== defFile) continue
    const clean = String(summary?.name ?? "").replace(/^\.|\(\)$/g, "").toLowerCase()
    const line = Number.isSafeInteger(summary?.line) ? Number(summary!.line) : undefined
    const kind = String(summary?.kind ?? "").toLowerCase()
    defFileNodes.push({ id: node.id, node, clean, line, kind })
    if ((defLine && line === defLine) || (memberName && clean === memberName)) {
      targetTiers.set(node.id, { tier: 3, via: "target" })
      tier3Ids.add(node.id)
    } else if (kind === "file" || kind === "module" || clean === path.posix.basename(defFile).toLowerCase()) {
      targetTiers.set(node.id, { tier: 1, via: "module" })
    }
  }
  const tier2Ids = new Set<string>()
  for (const entry of defFileNodes) {
    if (tier3Ids.has(entry.id)) continue
    const ownsTier3 = (graph.outgoing.get(entry.id) ?? []).some((e) => {
      const r = String(e.relation ?? e.type ?? "").toLowerCase()
      return (r === "method" || r === "contains") && tier3Ids.has(String(e.target ?? ""))
    })
    if (ownsTier3 || (ownerPrefix && entry.clean === ownerPrefix)) {
      targetTiers.set(entry.id, { tier: 2, via: "owner-class" })
      tier2Ids.add(entry.id)
    }
  }
  if (tier2Ids.size > 0) {
    for (const entry of defFileNodes) {
      if (targetTiers.get(entry.id)?.tier && targetTiers.get(entry.id)!.tier >= 2) continue
      const touchesOwner = (graph.outgoing.get(entry.id) ?? []).some((e) => {
        const r = String(e.relation ?? e.type ?? "").toLowerCase()
        return (r === "calls" || r === "references") && tier2Ids.has(String(e.target ?? ""))
      })
      if (touchesOwner) targetTiers.set(entry.id, { tier: 2, via: "accessor" })
    }
  }
  if (!targetTiers.size) return []

  const tokenSet = new Set(
    `${symText} ${query}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4),
  )
  const bestByPath = new Map<string, {
    path: string
    symbol?: string
    line?: number
    relation: string
    via: string
    score: number
  }>()
  for (const [targetId, info] of targetTiers.entries()) {
    for (const edge of graph.incoming.get(targetId) ?? []) {
      const relation = String(edge.relation ?? edge.type ?? "").toLowerCase()
      if (relation !== "calls" && relation !== "references" && relation !== "imports" && relation !== "imports_from") continue
      const src = graph.nodes.get(String(edge.source ?? ""))
      const summary = graphNodeSummary(src)
      const srcPath = safeRelativeSourcePath(summary?.file)
      if (!srcPath || srcPath === defFile || delivered.has(srcPath)) continue
      if (!isImplementationSourcePath(srcPath)) continue
      if (/(^|\/)(?:__init__\.)/i.test(srcPath)) continue
      if (/(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./i.test(srcPath)) continue
      if (graphPathIsGeneratedOrVendored(srcPath)) continue
      const kind = String(summary?.kind ?? "").toLowerCase()
      const line = Number.isSafeInteger(summary?.line) ? Number(summary!.line) : undefined
      const isCallable = Boolean(line && line > 1 && kind !== "module" && kind !== "file")
      const cleanSym = summary?.name ? String(summary.name).replace(/^\.|\(\)$/g, "") : undefined
      const symLower = (cleanSym ?? "").toLowerCase()
      let tokenMatches = 0
      for (const tok of tokenSet) {
        if (symLower.includes(tok)) tokenMatches += 1
      }
      const entryPathBonus = /(?:^|\/)(?:api|routes?|handlers?|controllers?|tools?|toolkits?|cli|main|server|gateway|endpoints?|commands?|views?|skills?)(?:\/|_|\.)/i.test(srcPath) ? 40 : 0
      const relBonus = relation === "calls" ? 30 : (relation === "references" ? 15 : 5)
      const score = entryPathBonus + relBonus + (isCallable ? 20 : 0) + info.tier * 15 + Math.min(30, tokenMatches * 10)
      const prev = bestByPath.get(srcPath)
      if (!prev || score > prev.score || (score === prev.score && (line ?? Number.MAX_SAFE_INTEGER) < (prev.line ?? Number.MAX_SAFE_INTEGER))) {
        bestByPath.set(srcPath, {
          path: srcPath,
          ...(isCallable && cleanSym ? { symbol: cleanSym } : {}),
          ...(isCallable && line ? { line } : {}),
          relation,
          via: info.via,
          score,
        })
      }
    }
  }
  return [...bestByPath.values()]
    .sort((a, b) => b.score - a.score || (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER) || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map(({ score: _score, ...entry }) => entry)
}

export async function architectureSeedCandidates(
  state: SessionState,
  graph: GraphIndex,
  graphPath: string,
  query: string,
  limit: number,
  includeRequiredTopics = true,
  subprojectRoots: readonly string[] = [],
) {
  const effectiveSubprojectRoots = filterSecondarySubprojectRoots(graph, subprojectRoots)
  const directory = path.dirname(graphPath)
  const [analysis, domains] = await Promise.all([
    optionalJsonFile(path.join(directory, "analysis.json")),
    optionalJsonFile(path.join(directory, "domain-candidates.json")),
  ])
  const genericArchitectureTerms = new Set([
    "architecture", "boundary", "boundaries", "entry", "entries", "point", "points",
    "project", "repository", "script", "scripts", "subsystem", "subsystems",
  ])
  const combinedQuery = includeRequiredTopics ? `${query} ${state.requiredTopics.join(" ")}` : query
  const secondaryQueryRequested = /\b(?:frontend|web\s+ui|tui|plugin|extension|collector|script|skill)\b|前端|端侧|插件|扩展/i.test(combinedQuery)
  const explicitQuerySymbols = extractExplicitQuerySymbols(combinedQuery, graph)
  const queryTerms = new Set(
    topicTokens(combinedQuery)
      .filter((term) => !genericArchitectureTerms.has(term)),
  )
  const candidates = new Map<string, JsonObject>()
  const communities = analysis?.communities && typeof analysis.communities === "object"
    ? analysis.communities as Record<string, string[]>
    : {}
  const domainRows = Array.isArray(domains?.candidates) ? domains.candidates.slice(0, 40) : []

  const addNode = (node: GraphNode | undefined, origin: string, communityId?: string, domainTerms: string[] = []) => {
    if (!node) return
    const summary = graphNodeSummary(node)
    const name = String(summary?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, "")
    const file = String(summary?.file ?? "").replace(/\\/g, "/")
    const normalized = normalizedGraphName(name)
    const exactQuerySymbol = explicitQuerySymbols.has(normalized)
      && explicitQuerySymbols.get(normalized)?.id === node.id
    const architectureFunction = /^(?:append|build|consume|create|evaluate|get|handle|ingest|load|parse|process|read|register|resolve|run|save|start|write)[A-Z][A-Za-z0-9_$]*$/.test(name)
    if (
      !architectureSeedNameEligible({ name, file, kind: summary?.kind, line: summary?.line,
        origin: node._origin, callable: node._callable, callableClass: node._callable_class })
      || (!exactQuerySymbol && !isImplementationSourcePath(file))
      || (!exactQuerySymbol && (graph.aliases.get(normalized)?.length ?? 0) !== 1)
      || !file
      || /(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./.test(file.toLowerCase())
    ) return
    const haystack = `${name} ${file}`.toLowerCase()
    const matchedTerms = [...queryTerms].filter((term) => haystack.includes(term))
    const relevance = matchedTerms.length
    const entrypoint = /(^|\/)(main|index|app|server|cli|router|manager|registry|gateway|runtime|service|handler|consumer|engine|storage|pipeline|orchestrator|evaluator)([._/-]|$)/.test(haystack) ? 1 : 0
    const architectureRole = /(Server|Manager|Runner|Toolkit|Service|Router|Registry|Controller|Engine|Builder|Adapter|Channel|Client|Application|App|Consumer|Pipeline|Coordinator|Orchestrator|Provider|Store|Extension)$/.test(name) ? 1 : 0
    const dataShape = /(Request|Response|Error|Config|Schema|Payload|Options|State|Type|Meta|Def|Snapshot|Record|Model|Entity|Dto|DTO)$/.test(name) ? 1 : 0
    const auxiliaryPath = !exactQuerySymbol && isAuxiliaryArchitecturePath(file) ? 1 : 0
    const uiPresentation = !exactQuerySymbol && isUiPresentationPath(file) ? 1 : 0
    const isNestedSubproject = effectiveSubprojectRoots.some((r) => file === r || file.startsWith(`${r}/`))
    const secondaryOrSubproject = !exactQuerySymbol && (isSecondarySubsystemPath(file) || isNestedSubproject)
    const secondaryPenalty = secondaryOrSubproject && !secondaryQueryRequested
      ? 4_500
      : secondaryOrSubproject
        ? 1_500
        : 0
    const degree = (graph.outgoing.get(node.id)?.length ?? 0) + (graph.incoming.get(node.id)?.length ?? 0)
    const score = (exactQuerySymbol ? 25_000 : 0)
      + relevance * 6_000
      + domainTerms.length * 500
      + architectureRole * 5_000
      + Number(architectureFunction) * 4_000
      + entrypoint * 3_000
      - (exactQuerySymbol ? 0 : dataShape * 8_000)
      - auxiliaryPath * 12_000
      - uiPresentation * 5_000
      - secondaryPenalty
      + Math.min(degree, 999)
    const candidate = {
      name,
      path: file,
      subsystem: graphSubsystem(node, effectiveSubprojectRoots),
      degree,
      relevance,
      matched_terms: matchedTerms,
      domain_terms: domainTerms,
      exact_query_symbol: exactQuerySymbol,
      auxiliary_path: auxiliaryPath === 1,
      ui_presentation: uiPresentation === 1,
      secondary_or_subproject: secondaryOrSubproject,
      architecture_role: architectureRole === 1,
      architecture_function: architectureFunction,
      entrypoint: entrypoint === 1,
      origin,
      community_id: communityId,
      score,
    }
    const previous = candidates.get(normalized)
    if (!previous || candidate.score > previous.score) candidates.set(normalized, candidate)
  }

  for (const node of explicitQuerySymbols.values()) {
    addNode(node, "query-symbol-match")
  }

  for (const item of Array.isArray(analysis?.god_nodes) ? analysis.god_nodes.slice(0, 40) : []) {
    addNode(graph.nodes.get(String(item.id ?? "")), "graphify-god-node")
  }

  for (const domain of domainRows) {
    const communityId = String(domain.community_id ?? "")
    const nodeIds = Array.isArray(communities[communityId]) ? communities[communityId] : []
    const domainHaystack = [domain.name, ...(domain.keywords ?? []), ...(domain.source_files ?? [])]
      .map((value) => String(value ?? "").toLowerCase())
      .join(" ")
    const domainTerms = [...queryTerms].filter((term) => domainHaystack.includes(term))
    let bestNode: GraphNode | undefined
    let bestScore = -1
    for (const id of nodeIds) {
      const node = graph.nodes.get(String(id))
      if (!node) continue
      const summary = graphNodeSummary(node)
      const name = String(summary?.name ?? "").replace(/\(\)$/, "")
      const file = String(summary?.file ?? "").replace(/\\/g, "/").toLowerCase()
      if (
        !architectureSeedNameEligible({ name, file, kind: summary?.kind, line: summary?.line,
          origin: node._origin, callable: node._callable, callableClass: node._callable_class })
        || !isImplementationSourcePath(file)
        || (graph.aliases.get(normalizedGraphName(name))?.length ?? 0) !== 1
        || !file
        || /(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./.test(file)
      ) continue
      const degree = (graph.outgoing.get(node.id)?.length ?? 0) + (graph.incoming.get(node.id)?.length ?? 0)
      const localRelevance = [...queryTerms].filter((term) => `${name} ${file}`.toLowerCase().includes(term)).length
      const score = localRelevance * 10_000 + degree - (isAuxiliaryArchitecturePath(file) ? 20_000 : 0)
      if (score > bestScore) { bestNode = node; bestScore = score }
    }
    addNode(bestNode, "graphify-community-center", communityId, domainTerms)
  }

  const primarySubsystemCount = new Set(
    [...candidates.values()]
      .filter((c) => !c.auxiliary_path && !c.secondary_or_subproject)
      .map((c) => String(c.subsystem ?? "")),
  ).size
  if (candidates.size < limit || primarySubsystemCount < limit) {
    for (const node of graph.nodes.values()) addNode(node, "graph-degree-fallback")
  }

  const ranked = [...candidates.values()].sort((left, right) =>
    Number(right.score) - Number(left.score)
      || Number(right.degree) - Number(left.degree)
      || String(left.name).localeCompare(String(right.name)),
  )
  const selected: JsonObject[] = []
  const usedSubsystems = new Set<string>()
  const usedPaths = new Set<string>()
  const coveredTerms = new Set<string>()
  const secondaryCap = Math.max(1, Math.floor(limit / 4))
  let secondarySelectedCount = 0
  while (selected.length < limit) {
    const available = ranked
      .filter((candidate) => (
        candidate.exact_query_symbol
          ? !usedPaths.has(candidate.path)
          : !usedSubsystems.has(candidate.subsystem)
      ) && !selected.includes(candidate))
      .map((candidate) => ({
        candidate,
        new_terms: (candidate.matched_terms ?? []).filter((term: string) => !coveredTerms.has(term)).length,
      }))
      .sort((left, right) =>
        Number(right.candidate.exact_query_symbol) - Number(left.candidate.exact_query_symbol)
          || Number(left.candidate.auxiliary_path) - Number(right.candidate.auxiliary_path)
          || right.new_terms - left.new_terms
          || Number(right.candidate.architecture_role) - Number(left.candidate.architecture_role)
          || Number(right.candidate.architecture_function) - Number(left.candidate.architecture_function)
          || Number(right.candidate.score) - Number(left.candidate.score),
      )
    const primaryNonSecondary = !secondaryQueryRequested
      ? available.filter((item) => !item.candidate.secondary_or_subproject)
      : available
    const availableCapped = !secondaryQueryRequested
      ? available.filter((item) => !item.candidate.secondary_or_subproject || secondarySelectedCount < secondaryCap)
      : available
    const pool = primaryNonSecondary.length > 0
      ? primaryNonSecondary
      : availableCapped.length > 0
        ? availableCapped
        : available
    const next = pool[0]?.candidate
    if (!next) break
    selected.push(next)
    if (next.secondary_or_subproject) secondarySelectedCount += 1
    usedPaths.add(next.path)
    usedSubsystems.add(next.subsystem)
    for (const term of next.matched_terms ?? []) coveredTerms.add(term)
  }
  return {
    selected,
    considered: ranked.length,
    query_explicit_symbols: [...explicitQuerySymbols.keys()].sort(),
    query_terms: [...queryTerms].sort(),
    covered_terms: [...coveredTerms].sort(),
    term_coverage: queryTerms.size
      ? Math.round((coveredTerms.size / queryTerms.size) * 1000) / 1000
      : 1,
    graphify_artifacts: {
      analysis: Boolean(analysis),
      domain_candidates: Boolean(domains),
      communities_considered: domainRows.length,
    },
  }
}

async function architectureSeedSignature(
  graphPath: string,
  currentCommit: string,
  state: SessionState,
  query: string,
  limit: number,
  includeRequiredTopics: boolean,
  subprojectRoots: readonly string[] = [],
) {
  const directory = path.dirname(graphPath)
  const signatures = await Promise.all(
    [graphPath, path.join(directory, "analysis.json"), path.join(directory, "domain-candidates.json")]
      .map(async (file) => {
        try {
          const stat = await lstat(file)
          return `${file}:${stat.size}:${stat.mtimeMs}`
        } catch {
          return `${file}:missing`
        }
      }),
  )
  return createHash("sha256")
    .update(JSON.stringify({
      seed_algorithm: 13,
      signatures,
      currentCommit,
      query,
      topics: includeRequiredTopics ? state.requiredTopics : [],
      limit,
      includeRequiredTopics,
      subprojectRoots,
    }))
    .digest("hex")
}

async function cachedArchitectureSeedCandidates(
  state: SessionState,
  graph: GraphIndex,
  graphPath: string,
  currentCommit: string,
  query: string,
  limit: number,
  includeRequiredTopics = true,
  subprojectRoots: readonly string[] = [],
) {
  const key = await architectureSeedSignature(graphPath, currentCommit, state, query, limit, includeRequiredTopics, subprojectRoots)
  const memory = architectureSeedMemoryCache.get(key)
  if (memory) return { ...memory, cache: { hit: true, layer: "memory", key: key.slice(0, 12) } }
  const disk = await loadArchitectureSeedDiskCache()
  const persisted = (disk.entries as Record<string, JsonObject>)?.[key]?.selection
  if (persisted?.selected && Array.isArray(persisted.selected)) {
    architectureSeedMemoryCache.set(key, persisted)
    return { ...persisted, cache: { hit: true, layer: "disk", key: key.slice(0, 12) } }
  }
  const selection = await architectureSeedCandidates(state, graph, graphPath, query, limit, includeRequiredTopics, subprojectRoots)
  architectureSeedMemoryCache.set(key, selection)
  await saveArchitectureSeedDiskCache(key, selection)
  return { ...selection, cache: { hit: false, layer: "computed", key: key.slice(0, 12) } }
}

export function architectureSemanticCandidates(
  graph: GraphIndex,
  resources: JsonObject[],
  excluded: Set<string>,
  limit: number,
) {
  const semanticPaths: Array<{ path: string; score: number; directory: boolean }> = []
  for (const resource of resources) {
    const repositoryPath = String(resource.citation?.repository_path ?? "")
    const file = (repositoryPath || normalizeEvidenceFile(String(resource.uri ?? ""))).replace(/\\/g, "/")
    if (!file) continue
    const directory = file.endsWith("/.overview.md")
    semanticPaths.push({
      path: directory ? file.slice(0, -"/.overview.md".length) : file,
      score: Number(resource.score ?? 0),
      directory,
    })
  }
  const candidates: JsonObject[] = []
  for (const node of graph.nodes.values()) {
    const summary = graphNodeSummary(node)
    const file = String(summary?.file ?? "").replace(/\\/g, "/")
    const semanticMatch = semanticPaths
      .filter((item) => item.directory ? file.startsWith(`${item.path}/`) : file === item.path)
      .sort((left, right) => right.score - left.score)[0]
    if (!semanticMatch) continue
    const semanticScore = semanticMatch.score
    const name = String(summary?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, "")
    const normalized = normalizedGraphName(name)
    const architectureFunction = /^(?:append|build|consume|create|evaluate|get|handle|ingest|load|parse|process|read|register|resolve|run|save|start|write)[A-Z][A-Za-z0-9_$]*$/.test(name)
    if (
      (!/^[A-Z][A-Za-z0-9_$]*$/.test(name) && !architectureFunction)
      || /^[A-Z0-9_$]+$/.test(name)
      || excluded.has(normalized)
      || (graph.aliases.get(normalized)?.length ?? 0) !== 1
      || /(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./.test(file.toLowerCase())
    ) continue
    const architectureRole = /(Server|Manager|Runner|Toolkit|Service|Router|Registry|Controller|Engine|Builder|Adapter|Channel|Client|Application|App|Consumer|Pipeline|Coordinator|Orchestrator|Provider|Store|Extension)$/.test(name)
    const dataShape = /(Request|Response|Error|Config|Schema|Payload|Options|State|Type|Meta|Def|Snapshot|Record|Model|Entity|Dto|DTO)$/.test(name)
    const degree = (graph.outgoing.get(node.id)?.length ?? 0) + (graph.incoming.get(node.id)?.length ?? 0)
    const auxiliaryPath = isAuxiliaryArchitecturePath(file)
    const uiPresentation = isUiPresentationPath(file)
    const secondarySubsystem = isSecondarySubsystemPath(file)
    candidates.push({
      name,
      path: file,
      subsystem: graphSubsystem(node),
      degree,
      relevance: 0,
      matched_terms: [],
      domain_terms: [],
      auxiliary_path: auxiliaryPath,
      ui_presentation: uiPresentation,
      architecture_role: architectureRole,
      architecture_function: architectureFunction,
      entrypoint: /(^|\/)(main|index|app|server|cli|router|manager|registry)([._/]|$)/.test(file.toLowerCase()),
      origin: "openviking-semantic-rescue",
      semantic_score: semanticScore,
      score: semanticScore * 10_000 + (architectureRole ? 5_000 : 0) + (architectureFunction ? 4_000 : 0) - (dataShape ? 8_000 : 0) - (auxiliaryPath ? 12_000 : 0) - (uiPresentation ? 5_000 : 0) - (secondarySubsystem ? 2_500 : 0) + Math.min(degree, 999),
    })
  }
  const sorted = candidates.sort((left, right) => Number(right.score) - Number(left.score))
  const nonAuxiliary = sorted.filter((candidate) => !candidate.auxiliary_path)
  const rankedPool = nonAuxiliary.length >= limit ? nonAuxiliary : [...nonAuxiliary, ...sorted.filter((candidate) => candidate.auxiliary_path)]
  const selected: JsonObject[] = []
  const usedSubsystems = new Set<string>()
  for (const candidate of rankedPool) {
    if (usedSubsystems.has(candidate.subsystem)) continue
    selected.push(candidate)
    usedSubsystems.add(candidate.subsystem)
    if (selected.length >= limit) break
  }
  return selected
}

function addSemanticArchitectureCandidates(primary: JsonObject[], semantic: JsonObject[], limit: number) {
  const selected = [...primary]
  const names = new Set(primary.map((item) => normalizedGraphName(item.name)))
  const addedSubsystems = new Set<string>()
  for (const candidate of semantic) {
    const normalized = normalizedGraphName(candidate.name)
    if (!normalized || names.has(normalized) || addedSubsystems.has(candidate.subsystem)) continue
    selected.push(candidate)
    names.add(normalized)
    addedSubsystems.add(candidate.subsystem)
    if (selected.length >= limit) break
  }
  return selected.slice(0, limit)
}

function evaluateGraphExpansion(state: SessionState) {
  const limits = limitsForState(state)
  const base = {
    batch: state.graphPlansVerified + 1,
    graph_batches_used: state.usage.graph,
    graph_batch_limit: limits.graph,
    verified_subsystems: [...state.graphVerifiedSubsystems].sort(),
  }
  const ineligibleReason = state.task !== "architecture"
    ? "task is not architecture"
    : state.graphMode !== "auto"
      ? `graph_mode=${state.graphMode} does not allow adaptive expansion`
      : state.profile !== "broad"
        ? `profile=${state.profile} keeps a single graph batch`
        : !["balanced", "accuracy"].includes(state.routingObjective)
          ? `routing_objective=${state.routingObjective} keeps a single graph batch`
          : state.usage.graph >= limits.graph
            ? "graph batch limit reached"
            : state.graphPlansVerified !== 1
              ? "expansion is evaluated only after the first verified graph batch"
              : undefined
  if (ineligibleReason) return { eligible: false, reason: ineligibleReason, ...base }

  const selected: string[] = []
  const usedSubsystems = new Set<string>()
  const evaluatedCandidates: JsonObject[] = []
  const excluded = {
    inferred: 0,
    visited: 0,
    absent_from_verified_source: 0,
    no_expected_new_subsystem: 0,
    duplicate_subsystem: 0,
  }
  const expectedNewSubsystems = new Set<string>()
  for (const candidate of state.graphExpansionCandidates) {
    const normalized = normalizedGraphName(candidate.name)
    const evaluation = {
      name: candidate.name,
      subsystem: candidate.subsystem,
      predicted_subsystems: candidate.expansionSubsystems,
      located_non_inferred_neighbors: candidate.locatedNonInferredNeighbors,
    }
    if (candidate.inferred) {
      excluded.inferred += 1
      evaluatedCandidates.push({ ...evaluation, decision: "excluded", reason: "inferred_edge" })
      continue
    }
    if (state.graphVisitedAnchors.has(normalized)) {
      excluded.visited += 1
      evaluatedCandidates.push({ ...evaluation, decision: "excluded", reason: "visited_anchor" })
      continue
    }
    if (!state.observedExactIdentifiers.has(normalized)) {
      excluded.absent_from_verified_source += 1
      evaluatedCandidates.push({ ...evaluation, decision: "excluded", reason: "absent_from_verified_source" })
      continue
    }
    const novelSubsystems = candidate.expansionSubsystems.filter((subsystem) =>
      !state.graphVerifiedSubsystems.has(subsystem),
    )
    if (!novelSubsystems.length) {
      excluded.no_expected_new_subsystem += 1
      evaluatedCandidates.push({ ...evaluation, decision: "excluded", reason: "no_expected_new_subsystem" })
      continue
    }
    if (usedSubsystems.has(candidate.subsystem)) {
      excluded.duplicate_subsystem += 1
      evaluatedCandidates.push({ ...evaluation, decision: "excluded", reason: "duplicate_anchor_subsystem" })
      continue
    }
    selected.push(candidate.name)
    usedSubsystems.add(candidate.subsystem)
    for (const subsystem of novelSubsystems) expectedNewSubsystems.add(subsystem)
    evaluatedCandidates.push({ ...evaluation, decision: "selected", expected_new_subsystems: novelSubsystems })
    if (selected.length >= 4) break
  }
  const diagnostics = {
    candidate_count: state.graphExpansionCandidates.length,
    eligible_anchor_count: selected.length,
    expected_new_subsystems: [...expectedNewSubsystems].sort(),
    expected_window_cap: Math.min(3, selected.length),
    excluded,
    candidate_evaluations: evaluatedCandidates.slice(0, 12),
    ...base,
  }
  if (selected.length < 2 || expectedNewSubsystems.size < 2) {
    return { eligible: false, reason: "fewer than two source-grounded anchors predict two new subsystems", ...diagnostics }
  }
  return {
    eligible: true,
    reason: "verified source exposed at least two non-inferred anchors in new subsystems",
    ...diagnostics,
    input: {
      names: selected,
      direction: "both",
      relations: ["calls", "imports", "references"],
      path_hints: [],
      per_node_limit: 3,
      diversify: true,
      detail: false,
    },
  }
}

export async function loadGraph(graphPath: string): Promise<GraphIndex> {
  const stat = await lstat(graphPath)
  if (!stat.isFile()) throw new Error(`Configured Graphify path is not a file: ${graphPath}`)
  if (stat.size > 256 * 1024 * 1024) throw new Error(`Graphify graph exceeds the 256 MB safety limit: ${graphPath}`)
  const cached = graphCache.get(graphPath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached
  const inflight = graphInFlight.get(graphPath)
  if (inflight && inflight.mtimeMs === stat.mtimeMs && inflight.size === stat.size) return inflight.promise

  const buildPromise = (async (): Promise<GraphIndex> => {
    const raw = JSON.parse(await Bun.file(graphPath).text()) as JsonObject
    const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : []
    const rawEdges = Array.isArray(raw.links) ? raw.links : Array.isArray(raw.edges) ? raw.edges : []
    const nodes = new Map<string, GraphNode>()
    const sourceFiles = new Set<string>()
    const aliases = new Map<string, string[]>()
    const outgoing = new Map<string, GraphEdge[]>()
    const incoming = new Map<string, GraphEdge[]>()
    let semanticEndpointEdges = 0
    let fallbackEndpointEdges = 0
    let metadataInferredEdges = 0
    let metadataNonInferredEdges = 0
    let locatedEdges = 0
    let excludedNodes = 0
    let excludedEdges = 0

    for (const item of rawNodes) {
      const id = String(item?.id ?? "")
      if (!id) continue
      const node = { ...item, id }
      if (!graphNodeIsUsable(node)) {
        excludedNodes += 1
        continue
      }
      nodes.set(id, node)
      const file = safeRelativeSourcePath(node.file ?? node.path ?? node.filepath ?? node.source_file)
      if (file) sourceFiles.add(file)
      for (const alias of graphNodeAliases(node)) aliases.set(alias, [...(aliases.get(alias) ?? []), id])
    }
    for (const item of rawEdges) {
      const storedSource = String(item?.source?.id ?? item?.source ?? "")
      const storedTarget = String(item?.target?.id ?? item?.target ?? "")
      const semanticSource = String(item?._src?.id ?? item?._src ?? "")
      const semanticTarget = String(item?._tgt?.id ?? item?._tgt ?? "")
      const hasSemanticEndpoints = Boolean(
        semanticSource && semanticTarget && nodes.has(semanticSource) && nodes.has(semanticTarget),
      )
      const source = hasSemanticEndpoints ? semanticSource : storedSource
      const target = hasSemanticEndpoints ? semanticTarget : storedTarget
      if (!source || !target || !nodes.has(source) || !nodes.has(target)) {
        excludedEdges += 1
        continue
      }
      if (hasSemanticEndpoints) semanticEndpointEdges += 1
      else fallbackEndpointEdges += 1
      const edge = { ...item, source, target }
      if (graphEdgeIsInferred(edge)) metadataInferredEdges += 1
      else metadataNonInferredEdges += 1
      if (completeGraphPosition(graphEdgeSource(edge))) locatedEdges += 1
      outgoing.set(source, [...(outgoing.get(source) ?? []), edge])
      incoming.set(target, [...(incoming.get(target) ?? []), edge])
    }

    const index: GraphIndex = {
      path: graphPath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      builtAtCommit: String(raw.built_at_commit ?? "").trim() || undefined,
      commit: String(raw.commit ?? "").trim() || undefined,
      directed: raw.directed === true,
      nodes,
      sourceFiles,
      aliases,
      outgoing,
      incoming,
      semanticEndpointEdges,
      fallbackEndpointEdges,
      metadataInferredEdges,
      metadataNonInferredEdges,
      locatedEdges,
      excludedNodes,
      excludedEdges,
    }
    for (const node of nodes.values()) {
      for (const alias of graphOwnerQualifiedAliases(index, node)) {
        const ids = aliases.get(alias) ?? []
        if (!ids.includes(node.id)) ids.push(node.id)
        aliases.set(alias, ids)
      }
    }
    graphCache.set(graphPath, index)
    return index
  })()

  graphInFlight.set(graphPath, { mtimeMs: stat.mtimeMs, size: stat.size, promise: buildPromise })
  try {
    return await buildPromise
  } finally {
    if (graphInFlight.get(graphPath)?.promise === buildPromise) graphInFlight.delete(graphPath)
  }
}

const gitQueryCache = new Map<string, { value: string; expiresAt: number }>()
async function cachedGitStdout(worktree: string, key: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const normalized = path.resolve(worktree)
  const cacheKey = `${normalized}::${key}`
  const now = Date.now()
  if (process.env.OPENVIKING_DISABLE_GIT_CACHE !== "1") {
    const cached = gitQueryCache.get(cacheKey)
    if (cached && cached.expiresAt > now) return { stdout: cached.value, stderr: "", exitCode: 0 }
  }
  const proc = Bun.spawn(["git", "-C", worktree, ...args], { stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (exitCode === 0 && process.env.OPENVIKING_DISABLE_GIT_CACHE !== "1") {
    gitQueryCache.set(cacheKey, { value: stdout, expiresAt: Date.now() + 2000 })
  }
  return { stdout, stderr, exitCode }
}

async function currentGitCommit(worktree: string): Promise<string> {
  const { stdout, stderr, exitCode } = await cachedGitStdout(worktree, "rev-parse:HEAD", ["rev-parse", "HEAD"])
  if (exitCode !== 0) throw new Error(`Unable to read Git commit: ${stderr.trim()}`)
  return stdout.trim()
}

function compact(value: unknown): string {
  if (value && typeof value === "object" && (value as JsonObject)._budget?.checkpoint_triggered
    && (legacyAgentControlsEnabled() || (value as JsonObject)._budget?.checkpoint_snapshot?.artifact_mode === true)) {
    const snapshot = (value as JsonObject)._budget.checkpoint_snapshot
    return JSON.stringify({
      automatic_checkpoint: true,
      topics_without_observed_provenance: snapshot?.topics_without_observed_provenance ?? [],
      recommended_action: snapshot?.recommended_action,
      ...(value as JsonObject),
      directive: `AUTOMATIC_CHECKPOINT: ${snapshot?.recommended_action ?? "Inspect checkpoint_snapshot before continuing."}`,
    })
  }
  return JSON.stringify(value)
}

async function conceptPageSnapshot(root: string, worktree: string): Promise<string | undefined> {
  try {
    const gitText = async (args: string[]) => {
      const proc = Bun.spawn(["git", "-C", worktree, ...args], { stdout: "pipe", stderr: "pipe" })
      const [output, exit] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      if (exit !== 0 || output.length > 32 * 1024 * 1024) throw new Error("repository snapshot unavailable")
      return output
    }
    const [commit, status, diff, untracked, indexMeta] = await Promise.all([
      gitText(["rev-parse", "HEAD"]),
      gitText(["status", "--porcelain=v1", "--untracked-files=all"]),
      gitText(["diff", "HEAD", "--binary"]),
      gitText(["ls-files", "--others", "--exclude-standard", "-z"]),
      run(["read", `${root}/SOURCE_CONTEXT_META.json`, "-o", "json"]),
    ])
    if (typeof indexMeta?.result !== "string") return undefined
    const hash = createHash("sha256")
    hash.update(path.resolve(worktree)).update("\0").update(root).update("\0")
    hash.update(commit).update("\0").update(status).update("\0").update(diff).update("\0")
    hash.update(indexMeta.result)
    for (const relative of untracked.split("\0").filter(Boolean)) {
      const absolute = path.resolve(worktree, relative)
      if (!absolute.startsWith(`${path.resolve(worktree)}${path.sep}`)) return undefined
      const info = await lstat(absolute)
      if (!info.isFile() || info.size > 4 * 1024 * 1024) return undefined
      hash.update(relative).update("\0").update(await readFile(absolute)).update("\0")
    }
    return hash.digest("hex")
  } catch {
    return undefined
  }
}

async function saveConceptPages(root: string, context: any, id: string, pages: JsonObject[]): Promise<boolean> {
  if (!CONCEPT_PAGE_CACHE || pages.length < 2) return false
  const snapshot = await conceptPageSnapshot(root, context.worktree)
  if (!snapshot) return false
  const record = {
    version: 1,
    root,
    worktree: path.resolve(context.worktree),
    snapshot,
    expires_at: Date.now() + 24 * 60 * 60 * 1000,
    pages,
  }
  const serialized = JSON.stringify(record)
  if (serialized.length > 8 * 1024 * 1024) return false
  try {
    await mkdir(CONCEPT_PAGE_CACHE, { recursive: true })
    if (!process.env.OPENVIKING_CONCEPT_PAGE_CACHE?.trim()) {
      // Prune only this tool's default dedicated cache, never a caller-supplied directory.
      for (const name of await readdir(CONCEPT_PAGE_CACHE)) {
        if (!/^[0-9a-f]{32}\.json$/.test(name)) continue
        const target = path.join(CONCEPT_PAGE_CACHE, name)
        try {
          const info = await lstat(target)
          if (info.isFile() && Date.now() - info.mtimeMs > 48 * 60 * 60 * 1000) await unlink(target)
        } catch {
          // Cache cleanup must not prevent retrieval.
        }
      }
    }
    await writeFile(path.join(CONCEPT_PAGE_CACHE, `${id}.json`), serialized, { encoding: "utf8", mode: 0o600, flag: "wx" })
    return true
  } catch {
    return false
  }
}

// Include the answer boundary before serialization/fitting, not in a plugin suffix.
// Concept retrieval is ordinary recovery; explicit audit/report routes stay separate.
export function conceptPartialRecoveryDirective(instruction: string, evidenceNote = ""): string {
  return legacyAgentControlsEnabled()
    ? `${instruction} Answer requested code facts with citations and necessary qualifications or gaps. Keep retrieval bookkeeping internal unless requested.`
    : retrievalEvidenceDirective("PARTIAL_FINAL", evidenceNote)
}

// Optional navigation must not change evidence fitting or promote a file hit
// into a verified entity. Append only after the original packet is complete.
export function attachConceptSemanticSourceLeads(packet: JsonObject, leads: JsonObject[], requestedChars: number): JsonObject {
  if (legacyAgentControlsEnabled() || packet.status !== "PARTIAL_FINAL" || !leads.length) return packet
  const originalChars = JSON.stringify(packet).length
  const sources = leads.map((lead) => ({
    uri: lead.uri,
    repository_path: lead.citation_status === "verified-worktree-file" ? lead.repository_path : undefined,
    citation_status: lead.citation_status,
    score: lead.score,
  }))
  const makePacket = (count: number) => {
    const result: JsonObject = {
      ...packet,
      semantic_source_leads: {
        evidence_class: "semantic-file-navigation",
        scope: "Additional matches outside initial source enrichment. These rows supply no source evidence or verified entity/behavior; not an exhaustive repository inventory.",
        candidate_count: sources.length,
        returned_count: count,
        omitted_count: sources.length - count,
        sources: sources.slice(0, count),
      },
    }
    if (packet.output_budget) {
      result.output_budget = { ...packet.output_budget }
      for (let pass = 0; pass < 5; pass += 1) {
        const chars = JSON.stringify(result).length
        result.output_budget.returned_chars = chars
        result.output_budget.within_budget = chars <= requestedChars
        if (typeof packet.output_budget.original_chars === "number") {
          result.output_budget.original_chars = packet.output_budget.original_chars + chars - originalChars
        }
      }
    }
    return result
  }
  for (let count = sources.length; count > 0; count -= 1) {
    const result = makePacket(count)
    if (JSON.stringify(result).length <= requestedChars) return result
  }
  return packet
}

// Keep the last returned summaries in the existing session, not every response.
// The optional lookup notice must fit after all source and candidate locations.
function attachIndexedCandidateLookup(packet: JsonObject, indexed: JsonObject[], root: string, query: string, context: any, requestedChars: number): JsonObject {
  if (legacyAgentControlsEnabled() || packet.status !== "PARTIAL_FINAL" || packet.handoff_mode !== "source-first"
    || !indexed.length || !Number.isFinite(requestedChars) || requestedChars <= 0
    || typeof context?.sessionID !== "string" || !context.sessionID || context.sessionID === "unknown"
    || typeof context?.worktree !== "string" || !context.worktree) return packet
  const abstracts = new Map(indexed.filter(row => row && typeof row.uri === "string"
    && typeof row.indexed_abstract === "string" && row.indexed_abstract.trim()).map(row => [row.uri, row.indexed_abstract]))
  const visible = [...(packet.concept_discovery?.sources ?? []), ...(packet.semantic_source_leads?.sources ?? [])]
  const seen = new Set<string>()
  const summaries = visible.flatMap((row: JsonObject) => {
    const text = abstracts.get(row.uri)
    if (!text || seen.has(row.uri) || row.citation_status !== "verified-worktree-file"
      || typeof row.repository_path !== "string" || !safeRelativeScope(row.repository_path)
      || /[:\r\n\x00]/.test(row.repository_path)) return []
    seen.add(row.uri)
    return [{ uri: row.uri, repository_path: row.repository_path, indexed_abstract: text }]
  })
  if (!summaries.length) return packet
  const originalChars = JSON.stringify(packet).length
  const result: JsonObject = {
    ...packet,
    indexed_summary_lookup: {
      operation: "ov_find", root, query, select_uris_with: "summary_uris", optional: true,
      available_count: summaries.length,
    },
  }
  if (packet.output_budget) {
    result.output_budget = { ...packet.output_budget }
    for (let pass = 0; pass < 5; pass += 1) {
      const chars = JSON.stringify(result).length
      result.output_budget.returned_chars = chars
      result.output_budget.within_budget = chars <= requestedChars
      if (typeof packet.output_budget.original_chars === "number") {
        result.output_budget.original_chars = packet.output_budget.original_chars + chars - originalChars
      }
    }
  }
  if (JSON.stringify(result).length <= requestedChars) {
    getState(context).indexedCandidateSummaries = { root, query, worktree: path.resolve(context.worktree), sources: summaries }
    return result
  }
  return packet
}

function cachedIndexedCandidateSummaries(args: JsonObject, context: any): JsonObject {
  const cap = args.context_char_budget ?? 24_000
  if (!Number.isInteger(cap) || cap < 8_000 || cap > 24_000
    || !Array.isArray(args.summary_uris) || !args.summary_uris.length || args.summary_uris.length > 32
    || args.summary_uris.some((uri: unknown) => typeof uri !== "string" || !uri)) throw new Error("Invalid indexed-summary lookup input")
  const state = sessions.get(sessionID(context)), snapshot = state?.indexedCandidateSummaries
  const unavailable = { status: "INDEXED_SUMMARIES_UNAVAILABLE", reason: "no-matching-session-snapshot", backend_calls: 0,
    scope: "No cached index summary for this request. This is not a source absence or relevance result; inspect current source or choose another retrieval explicitly." }
  if (legacyAgentControlsEnabled() || state?.artifactMode || typeof context?.sessionID !== "string"
    || !context.sessionID || context.sessionID === "unknown" || typeof context?.worktree !== "string" || !context.worktree
    || !snapshot || snapshot.root !== String(args.root).trim().replace(/\/$/, "") || snapshot.query !== args.query
    || snapshot.worktree !== path.resolve(context.worktree)) return unavailable
  const requested = [...new Set<string>(args.summary_uris)], byUri = new Map(snapshot.sources.map(row => [row.uri, row]))
  const sources = requested.flatMap(uri => byUri.has(uri) ? [byUri.get(uri)!] : [])
  const missing = requested.filter(uri => !byUri.has(uri))
  for (let count = sources.length; count >= 0; count -= 1) {
    const result: JsonObject = {
      status: count ? "INDEXED_CANDIDATE_SUMMARIES" : sources.length ? "OUTPUT_BUDGET_TOO_SMALL" : "INDEXED_SUMMARIES_UNAVAILABLE",
      evidence_class: "indexed-summary-navigation", assessment: "not-performed", backend_calls: 0,
      scope: "Verbatim summaries from the last returned semantic candidate snapshot, not current source, verified declarations, relevance decisions or behavior proof.",
      sources: sources.slice(0, count), unavailable_uris: missing, omitted_uris: sources.slice(count).map(row => row.uri),
    }
    if (JSON.stringify(result).length <= cap) return result
  }
  return { status: "OUTPUT_BUDGET_TOO_SMALL", backend_calls: 0, sources: [] }
}

// Preserve the resolver's search limitations, not a new completeness claim.
// This optional suffix cannot displace source or change paging/closure.
export function attachConceptSearchBoundary(packet: JsonObject, boundary: JsonObject | undefined, requestedChars: number): JsonObject {
  if (legacyAgentControlsEnabled() || packet.status !== "PARTIAL_FINAL" || packet.search_boundary
    || !Array.isArray(packet.symbols) || !packet.symbols.length || !boundary
    || !Number.isFinite(requestedChars) || requestedChars <= 0) return packet
  const originalChars = JSON.stringify(packet).length
  const result: JsonObject = { ...packet, search_boundary: boundary }
  if (packet.output_budget) {
    result.output_budget = { ...packet.output_budget }
    for (let pass = 0; pass < 5; pass += 1) {
      const chars = JSON.stringify(result).length
      result.output_budget.returned_chars = chars
      result.output_budget.within_budget = chars <= requestedChars
      if (typeof packet.output_budget.original_chars === "number") {
        result.output_budget.original_chars = packet.output_budget.original_chars + chars - originalChars
      }
    }
  }
  return JSON.stringify(result).length <= requestedChars ? result : packet
}

export function fitConceptEvidenceOverflow(input: {
  numberedRanges: JsonObject[]
  compactRanges: JsonObject[]
  evidenceByClause: Record<string, number[]>
  topicCoverage: JsonObject[]
  requestedTopics: string[]
  requestedChars: number
  originalChars: number
  scope: string
  discoveryLocked?: boolean
}): JsonObject | undefined {
  const clauses = Object.entries(input.evidenceByClause).map(([clause, ids]) => ({
    clause,
    ids: ids.filter((id) => Number.isInteger(id) && id >= 1 && id <= input.compactRanges.length),
  })).filter((row) => row.ids.length)
  const selected = new Map<number, JsonObject>()
  const makePacket = (ranges: Map<number, JsonObject>) => {
    const ordered = [...ranges.entries()].sort(([left], [right]) => left - right)
    const positions = new Map(ordered.map(([id], index) => [id, index + 1]))
    const evidenceByClause: Record<string, number[]> = {}
    const missing = clauses.filter((row) => {
      const retained = row.ids.flatMap((id) => positions.has(id) ? [positions.get(id)!] : [])
      if (retained.length) evidenceByClause[row.clause] = retained
      return retained.length !== row.ids.length
    }).map((row) => row.clause)
    const missingKeys = new Set(missing.map((clause) => clause.toLowerCase()))
    const topicForClause = (clause: string) => input.topicCoverage.find((topic) =>
      (topic.clauses ?? []).some((item: JsonObject) => String(item.clause ?? "").toLowerCase() === clause.toLowerCase()),
    )?.topic ?? clause
    const recoveryScope = input.requestedTopics.filter((topic) => input.topicCoverage.some((item) =>
      item.topic === topic && (item.clauses ?? []).some((clause: JsonObject) => missingKeys.has(String(clause.clause ?? "").toLowerCase())),
    ))
    if (!missing.length || !recoveryScope.length) recoveryScope.push(...input.requestedTopics.filter((topic) => !recoveryScope.includes(topic)))
    const omittedPaths = [...new Set(input.compactRanges.flatMap((range, index) =>
      positions.has(index + 1) ? [] : [String(range.repository_path ?? "")],
    ))].filter(Boolean).slice(0, 12)
    const packet: JsonObject = {
      status: "PARTIAL_FINAL",
      discovery_locked: !legacyAgentControlsEnabled() ? input.discoveryLocked : undefined,
      answer_packet: {
        evidence_by_clause: evidenceByClause,
        evidence_by_clause_role: "navigation-only",
        claim_proof_status: "agent-verification-required",
        verified_range_evidence: ordered.map(([, range]) => range),
        omitted_range_count: input.compactRanges.length - ordered.length,
      },
      quality_floor: {
        baseline_recovery_required: true,
        recovery_scope: recoveryScope,
        recovery_budget: conceptRecoveryBudget(recoveryScope, input.requestedTopics),
        recovery_plan: {
          evidence_contract: {
            clauses: missing.map((clause) => ({ topic: topicForClause(clause), clause, status: "missing" })),
            summary: { covered: clauses.length - missing.length, missing: missing.length, ambiguous: 0 },
          },
          closure_gap: missing.length ? "omitted-verified-ranges" : "terminal-proof-metadata-omitted",
          candidate_paths: omittedPaths,
          action: missing.length
            ? "Reuse retained source; recover only original requested facts still unproven with bounded ordinary reads. Named missing clauses describe omitted evidence, not every proof gap. A partial range set cannot prove an exhaustive inventory."
            : "All source ranges are retained, but terminal proof metadata was omitted. Verify requested claims in those ranges; do not assert an exhaustive inventory without an independent check.",
        },
      },
      completion: { request_closed: false, closure_semantics: "retrieval-coverage-only", claim_proof_status: "agent-verification-required", scope: input.scope },
      directive: conceptPartialRecoveryDirective(missing.length
        ? "PARTIAL_FINAL: reuse retained ranges. Recover only original requested facts still unproven, not just marked missing clauses. Do not reread source, claim a complete inventory, or restart ov_* discovery."
        : "PARTIAL_FINAL: all source ranges are retained but terminal proof metadata is absent. Verify claims in these ranges; do not claim an exhaustive inventory or repeat ov_* discovery."),
      output_budget: {
        requested_chars: input.requestedChars,
        original_chars: input.originalChars,
        returned_chars: 0,
        compacted: true,
        strategies: ["partial-verified-evidence"],
        source_windows_preserved: true,
        within_budget: false,
      },
    }
    for (let pass = 0; pass < 3; pass += 1) {
      packet.output_budget.returned_chars = JSON.stringify(packet).length
      packet.output_budget.within_budget = packet.output_budget.returned_chars <= input.requestedChars
    }
    return packet
  }
  const ids = input.compactRanges.map((_range, index) => index + 1)
  while (selected.size < ids.length) {
    const ranked = ids.filter((id) => !selected.has(id) && clauses.some((row) => row.ids.includes(id))).map((id) => {
      const relevant = clauses.filter((row) => row.ids.includes(id))
      const newClauses = relevant.filter((row) => !row.ids.some((other) => selected.has(other))).length
      const size = JSON.stringify(input.compactRanges[id - 1]).length
      return { id, score: (newClauses * 4 + relevant.length) / Math.max(1, size) }
    }).sort((left, right) => right.score - left.score || left.id - right.id)
    let added = false
    for (const { id } of ranked) {
      for (const range of [input.numberedRanges[id - 1], input.compactRanges[id - 1]]) {
        if (!range) continue
        const trial = new Map(selected).set(id, range)
        if (JSON.stringify(makePacket(trial)).length > input.requestedChars) continue
        selected.set(id, range)
        added = true
        break
      }
      if (added) break
    }
    if (!added) break
  }
  if (!selected.size) return undefined
  const packet = makePacket(selected)
  return JSON.stringify(packet).length <= input.requestedChars ? packet : undefined
}

export function promoteNumberedClosedEvidence(
  packet: JsonObject,
  numberedRanges: JsonObject[],
  requestedChars: number,
): JsonObject {
  const ranges = packet.answer_packet?.verified_range_evidence as JsonObject[] | undefined
  if (!Array.isArray(ranges) || ranges.length !== numberedRanges.length || JSON.stringify(packet).length > requestedChars) return packet
  const clauseIds = Object.values(packet.answer_packet?.evidence_by_clause ?? {}) as number[][]
  const options = ranges.flatMap((range, index) => {
    if (range.source_excerpt === undefined || !numberedRanges[index]?.numbered_excerpt) return []
    const addedChars = JSON.stringify(numberedRanges[index]).length - JSON.stringify(range).length
    if (addedChars <= 0) return []
    const linkedClauses = clauseIds.filter((ids) => ids.includes(index + 1)).length
    return [{ index, score: (linkedClauses + 1) / addedChars }]
  }).sort((left, right) => right.score - left.score || left.index - right.index)
  const refresh = () => {
    for (let pass = 0; pass < 3; pass += 1) {
      packet.output_budget.returned_chars = JSON.stringify(packet).length
      packet.output_budget.within_budget = packet.output_budget.returned_chars <= requestedChars
    }
  }
  for (const { index } of options) {
    const compactRange = ranges[index]
    const previousBudget = { ...packet.output_budget }
    ranges[index] = numberedRanges[index]
    refresh()
    if (JSON.stringify(packet).length > requestedChars) {
      ranges[index] = compactRange
      // Roll back measurement too: false is one character longer than true,
      // so refreshing from the rejected state can make an exact-fit packet overflow.
      packet.output_budget = previousBudget
    }
  }
  return packet
}

function parseToolOutput(value: unknown): JsonObject {
  if (typeof value === "string") return JSON.parse(value) as JsonObject
  return (value ?? {}) as JsonObject
}

export function architectureOutputBudget(packet: JsonObject, requestedChars: number, fitSourceExcerpts = true) {
  const refreshMeasurement = (result: JsonObject) => {
    // The serialized counter and true/false flag contribute to their own size.
    for (let pass = 0; pass < 4; pass += 1) {
      result.output_budget.returned_chars = JSON.stringify(result).length
      result.output_budget.within_budget = result.output_budget.returned_chars <= requestedChars
    }
  }
  const originalChars = JSON.stringify(packet).length
  if (originalChars <= requestedChars) {
    const result = {
      ...packet,
      output_budget: {
        requested_chars: requestedChars,
        original_chars: originalChars,
        returned_chars: originalChars,
        compacted: false,
        source_windows_preserved: true,
        within_budget: true,
      },
    }
    refreshMeasurement(result)
    return result
  }

  const context = packet.context as JsonObject | undefined
  const symbolResult = context?.symbol_result as JsonObject | undefined
  const compactedResults = (symbolResult?.results ?? []).map((item: JsonObject) => ({
    requested_symbol: item.requested_symbol,
    symbol: item.symbol,
    resolution: item.resolution,
    exact_definition_count: item.exact_definition_count,
    resolved_definition_count: item.resolved_definition_count,
    definitions: Array.isArray(item.definitions) ? item.definitions.slice(0, 1) : [],
    import_count: Array.isArray(item.imports) ? item.imports.length : 0,
    usage_count: Array.isArray(item.usages) ? item.usages.length : 0,
    test_count: Array.isArray(item.tests) ? item.tests.length : 0,
  }))
  let result: JsonObject = {
    ...packet,
    context: context
      ? {
          ...context,
          retrieval_metrics: undefined,
          symbol_result: symbolResult
            ? { ...symbolResult, results: compactedResults }
            : undefined,
          source_result: context.source_result
            ? {
                ...context.source_result,
                post_graph_routing: context.source_result.post_graph_routing
                  ? {
                      status: context.source_result.post_graph_routing.status,
                      decision: context.source_result.post_graph_routing.decision,
                      objective: context.source_result.post_graph_routing.objective,
                    }
                  : undefined,
                graph_batch_routing: (context.source_result.graph_batch_routing ?? []).map((item: JsonObject) => ({
                  status: item.status,
                  decision: item.decision,
                  objective: item.objective,
                })),
              }
            : undefined,
          context_packet: context.context_packet
            ? {
                ...context.context_packet,
                observed_citations: (context.context_packet.observed_citations ?? []).slice(0, 8),
              }
            : undefined,
        }
      : undefined,
  }
  const strategies = [
    "summarize-symbol-classification",
    "deduplicate-inner-retrieval-metrics",
    "summarize-batch-routing",
    "deduplicate-citation-ledger",
  ]

  if (result.context?.graph_selection?.verification_plan) {
    const plan = result.context.graph_selection.verification_plan
    result.context.graph_selection = {
      ...result.context.graph_selection,
      verification_plan: {
        count: plan.count ?? plan.items?.length ?? 0,
        items: (plan.items ?? []).map((item: JsonObject) => ({
          anchor: item.anchor,
          relation: item.relation,
          direction: item.direction,
          neighbor: item.neighbor?.name ?? item.neighbor,
          item: item.item,
        })),
      },
    }
    strategies.push("summarize-graph-plan")
  }
  if (JSON.stringify(result).length > requestedChars && result.context?.context_packet?.observed_citations) {
    result.context.context_packet.observed_citations = result.context.context_packet.observed_citations.slice(0, 8)
    strategies.push("cap-duplicate-citations")
  }
  if (JSON.stringify(result).length > requestedChars && result.context?.symbol_result?.routing) {
    const routing = result.context.symbol_result.routing
    result.context.symbol_result.routing = {
      decision: routing.decision,
      reason: routing.reason,
      objective: routing.objective,
      required_next_tool: routing.required_next_tool,
      required_next_input: routing.required_next_input,
    }
    strategies.push("summarize-completed-routing")
  }
  if (JSON.stringify(result).length > requestedChars) {
    const terminalCompaction = compactArchitectureTerminalMetadata(result, legacyAgentControlsEnabled())
    result = terminalCompaction.packet
    strategies.push(...terminalCompaction.strategies)
  }
  if (fitSourceExcerpts && JSON.stringify(result).length > requestedChars) {
    const fitted = fitArchitectureAnswerPacket(result, requestedChars)
    result = fitted.packet
    if (fitted.compacted) strategies.push("fit-source-excerpts-to-terminal-budget")
  }
  result.output_budget = {
    requested_chars: requestedChars,
    original_chars: originalChars,
    returned_chars: 0,
    compacted: true,
    strategies,
    source_windows_preserved: true,
    within_budget: false,
    overflow_reason: "verified source windows are never text-truncated",
  }
  refreshMeasurement(result)
  if (result.output_budget.within_budget) delete result.output_budget.overflow_reason
  refreshMeasurement(result)
  return result
}

function classifySymbolMatch(uri: string, content: string): "definition" | "import" | "test" | "usage" {
  return classifySymbolSourceMatch(uri, content)
}

function compactSymbolHit(match: JsonObject) {
  return {
    uri: match.uri,
    repository_path: match.repository_path,
    citation_status: match.citation_status,
    backend_path: match.backend_path,
    line: match.line,
    content: String(match.content ?? "").slice(0, 220),
    source_origin: match.source_origin,
    enclosing_definition: match.enclosing_definition,
  }
}

function pathParts(uri: string): string[] {
  return normalizeEvidenceFile(uri).toLowerCase().split("/").filter(Boolean)
}

function commonPathPrefix(left: string, right: string): number {
  const a = pathParts(left)
  const b = pathParts(right)
  let count = 0
  while (count < a.length && count < b.length && a[count] === b[count]) count += 1
  return count
}

function sourceStem(uri: string): string {
  return path.basename(normalizeEvidenceFile(uri)).replace(/(?:\.test|\.spec)?\.[^.]+$/i, "").replace(/^test[_-]?/i, "").toLowerCase()
}

function rankDirectTest(match: JsonObject, symbol: string, definitionUris: string[]) {
  const uri = String(match.uri ?? "")
  const content = String(match.content ?? "")
  const normalized = uri.toLowerCase()
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const directCall = new RegExp(`(?:\\b${escaped}\\s*\\(|\\.${escaped}\\s*\\()`, "i").test(content)
  const importOnly = /^\s*(?:from\s+\S+\s+import\s|import\s|use\s+|#include\s+|require\s*\()/i.test(content)
  const mockOnly = /monkeypatch|mock\.|patch\s*\(|jest\.mock|vi\.mock/i.test(content) && !directCall
  const unitPath = /(^|\/)(?:tests?\/unit|unit_tests)(\/|$)/.test(normalized)
  const integrationPath = /(^|\/)(?:integration|e2e|system)(?:[_-]?tests?)?(\/|$)/.test(normalized)
  const nearestDefinition = definitionUris
    .map((definition) => ({ definition, prefix: commonPathPrefix(uri, definition), sameStem: sourceStem(uri) === sourceStem(definition) }))
    .sort((left, right) => Number(right.sameStem) - Number(left.sameStem) || right.prefix - left.prefix)[0]
  const score = 100
    + (directCall ? 35 : 0)
    + (nearestDefinition?.sameStem ? 35 : 0)
    + Math.min(20, (nearestDefinition?.prefix ?? 0) * 4)
    + (unitPath ? 15 : 0)
    - (importOnly ? 30 : 0)
    - (mockOnly ? 25 : 0)
    - (integrationPath ? 20 : 0)
  return {
    ...compactSymbolHit(match),
    direct_test_score: score,
    directness: directCall ? "call-text-candidate" : importOnly ? "import-reference" : mockOnly ? "mock-reference" : "symbol-reference",
    nearest_definition: nearestDefinition?.definition,
    ranking_factors: {
      direct_call: directCall,
      same_source_stem: Boolean(nearestDefinition?.sameStem),
      common_path_prefix: nearestDefinition?.prefix ?? 0,
      unit_path: unitPath,
      integration_path: integrationPath,
      import_only: importOnly,
      mock_only: mockOnly,
    },
  }
}

function rankImpactUsage(match: JsonObject, symbol: string, state: SessionState) {
  const uri = String(match.uri ?? "")
  const content = String(match.content ?? "")
  const normalized = normalizeEvidenceFile(uri).toLowerCase()
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const directInstantiation = new RegExp(`\\b${escaped}\\s*\\(`).test(content)
  const directStaticAccess = new RegExp(`\\b${escaped}\\s*\\.`).test(content)
  const topicTerms = [...new Set(state.requiredTopics.flatMap(topicTokens))]
  const haystack = `${normalized} ${content}`.toLowerCase()
  const matchedTopicTerms = topicTerms.filter((term) => haystack.includes(term))
  const reexport = /(^|\/)__init__\.py$/.test(normalized)
    || /^\s*(?:export\s*\{|module\.exports|pub\s+use)\b/.test(content)
  const production = !/(^|\/)(?:tests?|specs?|fixtures?)(\/|$)/.test(normalized)
  const verifiedImplementation = match.citation_status === "verified-worktree-file" && isImplementationSourcePath(normalized)
  const score = 100
    + (directInstantiation ? 80 : 0)
    + (directStaticAccess ? 35 : 0)
    + (/\.get_tools\s*\(/.test(content) ? 20 : 0)
    + Math.min(35, matchedTopicTerms.length * 5)
    + (production ? 10 : 0)
    + (verifiedImplementation ? 120 : -80)
    - (reexport ? 90 : 0)
  return {
    ...compactSymbolHit(match),
    impact_score: score,
    ranking_factors: {
      direct_instantiation: directInstantiation,
      direct_static_access: directStaticAccess,
      get_tools_call: /\.get_tools\s*\(/.test(content),
      matched_topic_terms: matchedTopicTerms,
      production,
      reexport,
    },
  }
}

function compactRankedTest(match: JsonObject) {
  return {
    ...compactSymbolHit(match),
    direct_test_score: match.direct_test_score,
    directness: match.directness,
  }
}

function compactRankedUsage(match: JsonObject) {
  return {
    ...compactSymbolHit(match),
    impact_score: match.impact_score,
  }
}

export function symbolVerificationWindow(match: JsonObject, kind: "definition" | "usage" | "test") {
  const line = Math.max(1, Number(match.line ?? 1))
  if (kind === "definition") {
    const uri = String(match.uri ?? "")
    const content = String(match.content ?? "")
    const cppAggregate = /\.(?:h|hh|hpp|hxx|c|cc|cpp|cxx)$/i.test(uri)
      && /\b(?:class|struct)\b.*(?:\{|:\s*(?:public|protected|private)\b)/.test(content)
    // C/C++ class declarations commonly depend on an adjacent enum, alias, or
    // policy declared immediately above the class. Preserve that local context
    // so default arguments and signature types are evidence, not guesses.
    const leadingContext = cppAggregate ? 12 : 2
    return { uri: match.uri, start: Math.max(1, line - leadingContext), end: line + 27 }
  }
  if (kind === "test") return { uri: match.uri, start: Math.max(1, line - 8), end: line + 21 }
  return { uri: match.uri, start: Math.max(1, line - 8), end: line + 11 }
}

function architectureTopicCanonicalWindows(topic: string, sourceRoot: string) {
  const windows: JsonObject[] = []
  if (/\b(?:next(?:\.js)?|node|npm|typescript|react)\b/i.test(topic)) {
    windows.push({ uri: `${sourceRoot}/package.json`, start: 1, end: 120, basis: "explicit-runtime-manifest" })
  }
  if (/\b(?:prisma|sqlite)\b/i.test(topic)) {
    windows.push({ uri: `${sourceRoot}/prisma/schema.prisma`, start: 1, end: 100, basis: "explicit-prisma-schema" })
  }
  if (/\b(?:pyproject|python)\b/i.test(topic)) {
    windows.push({ uri: `${sourceRoot}/pyproject.toml`, start: 1, end: 100, basis: "explicit-python-manifest" })
  }
  if (/\b(?:cargo|rust)\b/i.test(topic)) {
    windows.push({ uri: `${sourceRoot}/Cargo.toml`, start: 1, end: 100, basis: "explicit-rust-manifest" })
  }
  if (/\bgo(?:lang)?\b/i.test(topic)) {
    windows.push({ uri: `${sourceRoot}/go.mod`, start: 1, end: 100, basis: "explicit-go-manifest" })
  }
  return windows
}

function graphFreshnessResult(result: JsonObject): JsonObject {
  const graphCommit = String(result.graph_commit ?? "")
  const currentCommit = String(result.current_commit ?? "")
  const compared = Boolean(graphCommit && currentCommit)
  const commitEqual = compared && currentCommit.startsWith(graphCommit)
  const verified = result.available === true && result.commit_match === true
  return {
    ...result,
    freshness: {
      verified,
      basis: verified && result.manifest_snapshot?.matched === true
        ? "graphify-root-manifest"
        : verified && commitEqual ? "commit-and-source-change-check" : "unverified",
      commit_comparison: compared ? commitEqual ? "match" : "mismatch" : "unavailable",
    },
  }
}

export async function graphPreflight(context: any): Promise<JsonObject> {
  const graphPath = await resolveGraphPath(context)
  try {
    const stat = await lstat(graphPath)
    if (!stat.isFile()) return graphFreshnessResult({ available: false, graph_path: graphPath, commit_match: false, reason: "graph path is not a regular file" })
  } catch (error) {
    return graphFreshnessResult({
      available: false,
      graph_path: graphPath,
      commit_match: false,
      reason: (error as any)?.code === "ENOENT" ? "graph file not found" : "graph path is unreadable",
    })
  }
  const [graphMetadata, currentCommit] = await Promise.all([
    graphCommitMetadata(graphPath),
    currentGitCommit(context.worktree).catch(() => ""),
  ])
  const graphCommit = String(graphMetadata.commit ?? "")
  if (!currentCommit) {
    return graphFreshnessResult({
      available: true,
      graph_path: graphPath,
      graph_commit: graphCommit || null,
      graph_commit_source: graphMetadata.source,
      commit_match: false,
      reason: "current Git commit unavailable",
    })
  }
  let manifestSnapshot: JsonObject | undefined
  let relevantChanges: string[] = []
  let partialOverlay: JsonObject | undefined
  {
    const graphDirectory = path.dirname(graphPath)
    try {
      const normalizedWorktree = path.resolve(context.worktree)
      const gitStatusPromise = cachedGitStdout(
        normalizedWorktree,
        "status:porcelain",
        ["status", "--porcelain=v1", "--untracked-files=all"],
      )
      const [rawRoot, rawManifest] = await Promise.all([
        readFile(path.join(graphDirectory, ".graphify_root"), "utf8"),
        readFile(path.join(graphDirectory, "manifest.json"), "utf8"),
      ])
      const recordedRoot = rawRoot.trim()
      const manifest = JSON.parse(rawManifest) as Record<string, { mtime?: number }>
      const normalizeIdentity = (value: string) => {
        const normalized = path.resolve(value).replace(/\\/g, "/")
        return IS_WINDOWS ? normalized.toLowerCase() : normalized
      }
      const rootMatch = normalizeIdentity(recordedRoot) === normalizeIdentity(normalizedWorktree)
      const currentMtimes: Record<string, number> = {}
      const unsafePaths: string[] = []
      const [_, statusRes] = await Promise.all([
        Promise.all(Object.keys(manifest).map(async (repositoryPath) => {
          const absolute = path.resolve(normalizedWorktree, repositoryPath)
          const inside = absolute === normalizedWorktree || absolute.startsWith(`${normalizedWorktree}${path.sep}`)
          if (!inside) {
            unsafePaths.push(repositoryPath)
            return
          }
          try {
            currentMtimes[repositoryPath] = (await lstat(absolute)).mtimeMs
          } catch {
            // The pure evaluator records absent files as missing.
          }
        })),
        gitStatusPromise,
      ])
      const snapshot = evaluateGraphifyManifestSnapshot(manifest, currentMtimes)
      const { stdout: statusOutput, exitCode: statusExit } = statusRes
      const workingChanges = statusExit === 0
        ? statusOutput.split(/\r?\n/).map((line) => line.slice(3).trim()).filter(Boolean)
        : ["<git-status-unavailable>"]
      let committedChanges: string[] = []
      let diffOk = true
      if (graphCommit && !currentCommit.startsWith(graphCommit)) {
        const diffProc = Bun.spawn(["git", "-C", normalizedWorktree, "diff", "--name-only", graphCommit, currentCommit, "--"], { stdout: "pipe", stderr: "pipe" })
        const [diffOutput, diffExit] = await Promise.all([new Response(diffProc.stdout).text(), diffProc.exited])
        if (diffExit === 0) committedChanges = diffOutput.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
        else diffOk = false
      }
      const changedPaths = [...new Set([...workingChanges, ...committedChanges].map((value) => value.includes(" -> ") ? value.split(" -> ").at(-1)! : value))]
      const dirtyPaths = changedPaths.filter((value) =>
        !FRESHNESS_IGNORE.some((prefix) => value === prefix.replace(/\/$/, "") || value.startsWith(prefix)),
      )
      const codeChanges = dirtyPaths.filter((value) => /\.(?:py|js|jsx|ts|tsx|rs|go|java|kt|kts|c|h|cc|cpp|cxx|hpp|hh|cs|rb|php|swift|scala|lua|sql|sh|bash|zsh|vue|svelte)$/i.test(value))
      for (const repositoryPath of codeChanges) {
        if (Object.hasOwn(currentMtimes, repositoryPath)) continue
        const absolute = path.resolve(normalizedWorktree, repositoryPath)
        try { currentMtimes[repositoryPath] = (await lstat(absolute)).mtimeMs } catch { /* deleted */ }
      }
      const failedMtimes = new Map<string, number>()
      try {
        const errorLines = (await readFile(path.join(graphDirectory, "update-errors.jsonl"), "utf8")).split(/\r?\n/).filter(Boolean)
        for (const line of errorLines.slice(-500)) {
          const entry = JSON.parse(line)
          if (entry?.file && Number.isFinite(Number(entry.mtime_ms))) failedMtimes.set(String(entry.file).replace(/\\/g, "/"), Number(entry.mtime_ms))
        }
      } catch { /* no isolated parse failures */ }
      const changeCovered = (repositoryPath: string) => {
        const recordedMs = Number(manifest[repositoryPath]?.mtime ?? NaN) * 1000
        const currentMs = Number(currentMtimes[repositoryPath] ?? NaN)
        if (!Number.isFinite(currentMs)) return !Object.hasOwn(manifest, repositoryPath)
        return (Number.isFinite(recordedMs) && Math.abs(recordedMs - currentMs) <= 2000)
          || (failedMtimes.has(repositoryPath) && Math.abs(failedMtimes.get(repositoryPath)! - currentMs) <= 2000)
      }
      relevantChanges = codeChanges.filter((repositoryPath) => !changeCovered(repositoryPath))
      const changesCovered = relevantChanges.length === 0
      const matched = snapshot.matched && rootMatch && unsafePaths.length === 0 && changesCovered
      manifestSnapshot = {
        ...snapshot,
        root_match: rootMatch,
        unsafe_paths: unsafePaths.slice(0, 20),
        dirty_paths: dirtyPaths.slice(0, 20),
        relevant_changed_paths: relevantChanges.slice(0, 200),
        changes_covered: changesCovered,
        matched,
      }
      const staleFiles = [...new Set([
        ...snapshot.changed_paths,
        ...snapshot.missing_paths,
        ...relevantChanges,
      ].map((item) => safeRelativeSourcePath(item) ?? String(item ?? "").replace(/\\/g, "/").replace(/^\.\//, "")).filter(Boolean))]
      const staleRatio = snapshot.entry_count > 0 ? Math.round((staleFiles.length / snapshot.entry_count) * 1000) / 1000 : 1
      const commitMatchedPreview = matched || (Boolean(graphCommit) && currentCommit.startsWith(graphCommit) && relevantChanges.length === 0)
      const partialOverlayEligible = !commitMatchedPreview
        && rootMatch
        && unsafePaths.length === 0
        && statusExit === 0
        && diffOk
        && snapshot.entry_count > 0
        && staleFiles.length > 0
        && staleFiles.length <= 10
        && staleRatio <= 0.25
      partialOverlay = {
        eligible: partialOverlayEligible,
        stale_files: staleFiles.slice(0, 20),
        stale_count: staleFiles.length,
        stale_ratio: staleRatio,
        max_stale_files: 10,
        max_stale_ratio: 0.25,
      }
    } catch (error) {
      manifestSnapshot = {
        matched: false,
        reason: error instanceof Error ? error.message.split("\n")[0] : String(error),
      }
    }
  }
  const commitMatch = manifestSnapshot?.matched === true
    || (Boolean(graphCommit) && currentCommit.startsWith(graphCommit) && relevantChanges.length === 0)
  return graphFreshnessResult({
    available: true,
    graph_path: graphPath,
    graph_commit: graphCommit || null,
    graph_commit_source: graphCommit ? graphMetadata.source : "graphify-manifest-snapshot",
    current_commit: currentCommit,
    commit_match: commitMatch,
    manifest_snapshot: manifestSnapshot,
    ...(partialOverlay ? { partial_overlay: partialOverlay } : {}),
    reason: commitMatch
      ? graphCommit
        ? "graph metadata and changed-source manifest match the current worktree"
        : "Graphify root and manifest mtimes match the current worktree"
      : partialOverlay?.eligible === true
        ? `partial overlay active: ${partialOverlay.stale_count} dirty file(s) overlaid with live disk reads`
        : "graph metadata or changed-source manifest differs from the current worktree",
  })
}

function graphifyAvailability(): JsonObject {
  const executable = executablePath(GRAPHIFY)
  return {
    installed: Boolean(executable),
    configured_executable: GRAPHIFY,
    executable: executable ?? null,
  }
}

async function graphifyCapability(repository: string): Promise<JsonObject> {
  const executable = executablePath(GRAPHIFY)
  if (!executable) {
    return { compatible: false, reason: "GRAPHIFY_NOT_INSTALLED", executable: null }
  }
  const cacheKey = path.resolve(executable)
  const cached = graphifyCapabilityCache.get(cacheKey)
  if (cached) return cached
  const probe = (async () => {
    const help = await runGraphify(["--help"], repository, 5_000, 32_000)
    const output = String(help.output ?? "")
    const capabilities = {
      extract: /(^|\n)\s*extract\s+<[^>]+>/i.test(output),
      code_only: /(^|\s)--code-only(?:\s|$)/i.test(output),
      output_directory: /(^|\s)--(?:out|output)(?:\s|$|[=,])/i.test(output),
    }
    return {
      compatible: help.ok === true && Object.values(capabilities).every(Boolean),
      reason: help.ok !== true
        ? String(help.reason ?? "GRAPHIFY_CAPABILITY_PROBE_FAILED")
        : Object.values(capabilities).every(Boolean)
          ? "GRAPHIFY_CODE_ONLY_SUPPORTED"
          : "GRAPHIFY_REQUIRED_CAPABILITIES_MISSING",
      executable,
      capabilities,
      probe_exit_code: help.exit_code ?? null,
      probe_timed_out: help.timed_out === true,
    }
  })()
  graphifyCapabilityCache.set(cacheKey, probe)
  return probe
}

function sameNativePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left).replace(/\\/g, "/")
  const normalizedRight = path.resolve(right).replace(/\\/g, "/")
  return IS_WINDOWS
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight
}

async function runGraphify(command: string[], repository: string, timeoutMs: number, outputLimit = 4_000): Promise<JsonObject> {
  const executable = executablePath(GRAPHIFY)
  if (!executable) {
    return { ok: false, reason: "GRAPHIFY_NOT_INSTALLED", exit_code: null, output: "" }
  }
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn([executable, ...command], {
      cwd: repository,
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    })
  } catch (error) {
    return {
      ok: false,
      reason: "GRAPHIFY_NOT_EXECUTABLE",
      exit_code: null,
      output: error instanceof Error ? error.message.split("\n")[0] : String(error),
    }
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    proc.kill()
  }, timeoutMs)
  let stdout: string
  let stderr: string
  let exitCode: number
  try {
    ;[stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
  } catch (error) {
    return {
      ok: false,
      reason: "GRAPHIFY_NOT_EXECUTABLE",
      exit_code: null,
      output: error instanceof Error ? error.message.split("\n")[0] : String(error),
    }
  } finally {
    clearTimeout(timer)
  }
  const combined = `${stdout}\n${stderr}`.trim()
  return {
    ok: exitCode === 0 && !timedOut,
    exit_code: exitCode,
    timed_out: timedOut,
    output: combined.slice(-outputLimit),
  }
}

async function graphifyPython(): Promise<string | undefined> {
  const executable = executablePath(GRAPHIFY)
  const candidates = [
    GRAPHIFY_PYTHON,
    executable ? path.join(path.dirname(executable), IS_WINDOWS ? "python.exe" : "python") : "",
    IS_WINDOWS ? "python" : "python3",
  ].filter(Boolean)
  for (const candidate of [...new Set(candidates)]) {
    const resolved = executablePath(candidate)
    if (!resolved) continue
    const probe = Bun.spawn([resolved, "-c", "import graphify.watch"], { stdout: "pipe", stderr: "pipe" })
    const timer = setTimeout(() => probe.kill(), 5_000)
    const exitCode = await probe.exited.catch(() => -1)
    clearTimeout(timer)
    if (exitCode === 0) return resolved
  }
  return undefined
}

async function runGraphifyIncremental(repository: string, changedPaths: string[], timeoutMs: number): Promise<JsonObject> {
  const python = await graphifyPython()
  if (!python || !(await existingRegularFile(GRAPHIFY_INCREMENTAL))) {
    return {
      ok: false,
      reason: "GRAPHIFY_INCREMENTAL_UNAVAILABLE",
      python: python ?? null,
      adapter: GRAPHIFY_INCREMENTAL,
    }
  }
  const proc = Bun.spawn([python, GRAPHIFY_INCREMENTAL], {
    cwd: repository,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      OV_GRAPH_REPOSITORY: repository,
      OV_GRAPH_CHANGED_PATHS: JSON.stringify(changedPaths),
    },
  })
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; proc.kill() }, timeoutMs)
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).finally(() => clearTimeout(timer))
  const marker = stdout.split(/\r?\n/).reverse().find((line) => line.startsWith("OV_GRAPH_INCREMENTAL_RESULT="))
  let result: JsonObject = {}
  try { result = marker ? JSON.parse(marker.slice("OV_GRAPH_INCREMENTAL_RESULT=".length)) : {} } catch { result = {} }
  return {
    ...result,
    ok: exitCode === 0 && !timedOut && result.ok === true,
    exit_code: exitCode,
    timed_out: timedOut,
    output: `${stdout}\n${stderr}`.trim().slice(-4_000),
    python,
    adapter: GRAPHIFY_INCREMENTAL,
  }
}

async function statusSnapshot(): Promise<JsonObject> {
  const data = await run(["status", "-o", "json"])
  const queue = String(data?.result?.components?.queue?.status ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /Embedding|Semantic|TOTAL/i.test(line))
    .slice(0, 6)
  const vectors = String(data?.result?.components?.vikingdb?.status ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /context|TOTAL/i.test(line))
    .slice(0, 3)
  return {
    healthy: data?.result?.is_healthy === true,
    errors: data?.result?.errors ?? [],
    queue,
    vectors,
  }
}

async function mapSnapshots(roots: string[]): Promise<JsonObject[]> {
  return Promise.all(roots.map(async (root) => {
    try {
      const data = await run(["ls", root, "-o", "json"])
      const entries = Array.isArray(data?.result) ? data.result : []
      return {
        root,
        entries: entries.map((entry: JsonObject) => ({
          uri: entry.uri,
          type: entry.isDir ? "directory" : "file",
          size: entry.size ?? 0,
        })),
        count: entries.length,
      }
    } catch (error) {
      return { root, error: (error instanceof Error ? error.message : String(error)).split("\n")[0] }
    }
  }))
}

async function freshnessSnapshot(root: string, context: any): Promise<JsonObject> {
  const metadataPromise = run(["read", `${root}/SOURCE_CONTEXT_META.json`, "-o", "json"])
  const commitPromise = cachedGitStdout(context.worktree, "rev-parse:HEAD", ["rev-parse", "HEAD"])
  const statusPromise = cachedGitStdout(context.worktree, "status:porcelain", ["status", "--porcelain=v1", "--untracked-files=all"])
  const [metadata, commitRes, statusRes] = await Promise.all([metadataPromise, commitPromise, statusPromise])
  const commitOutput = commitRes.stdout
  const commitError = commitRes.stderr
  const commitExit = commitRes.exitCode
  const statusOutput = statusRes.stdout
  const statusError = statusRes.stderr
  const statusExit = statusRes.exitCode
  if (typeof metadata?.result !== "string") throw new Error("SOURCE_CONTEXT_META.json is unavailable")
  if (commitExit !== 0) throw new Error(`Unable to read Git commit: ${commitError.trim()}`)
  if (statusExit !== 0) throw new Error(`Unable to read Git status: ${statusError.trim()}`)
  const indexed = JSON.parse(metadata.result)
  const resolvedCommit = commitOutput.trim()
  const changedPaths = statusOutput
    .split(/\r?\n/)
    .map((line) => line.slice(3).trim())
    .filter(Boolean)
    .flatMap((value) => value.split(" -> "))
    .map((value) => value.replace(/^\.\//, ""))
  const ignoredDirtyPaths = changedPaths.filter((value) =>
    FRESHNESS_IGNORE.some((prefix) => value === prefix.replace(/\/$/, "") || value.startsWith(prefix)),
  )
  const dirtyPaths = changedPaths.filter((value) => !ignoredDirtyPaths.includes(value))
  const dirty = dirtyPaths.length > 0
  const indexedCommit = String(indexed.commit ?? "")
  const indexedRepository = String(indexed.repository ?? "").trim()
  const normalizeRepositoryIdentity = (value: string) => {
    const normalized = path.resolve(value).replace(/\\/g, "/")
    return IS_WINDOWS ? normalized.toLowerCase() : normalized
  }
  const normalizedIndexedRepository = indexedRepository ? normalizeRepositoryIdentity(indexedRepository) : ""
  const normalizedWorktree = normalizeRepositoryIdentity(context.worktree)
  const repositoryMatch = Boolean(normalizedIndexedRepository) && normalizedIndexedRepository === normalizedWorktree
  const fresh = repositoryMatch && Boolean(indexedCommit) && resolvedCommit.startsWith(indexedCommit) && !dirty
  return {
    root,
    repository: indexedRepository || null,
    current_repository: path.resolve(context.worktree),
    repository_match: repositoryMatch,
    indexed_commit: indexedCommit,
    current_commit: resolvedCommit,
    dirty,
    dirty_paths: dirtyPaths.slice(0, 20),
    ignored_dirty_path_count: ignoredDirtyPaths.length,
    ignored_dirty_paths: ignoredDirtyPaths.slice(0, 3),
    freshness_ignore: FRESHNESS_IGNORE,
    fresh,
    directive: !repositoryMatch
      ? "The source index does not identify this worktree. Do not treat indexed content as current repository evidence."
      : dirty
        ? "The worktree has uncommitted changes. Treat indexed source as a lead and verify material claims locally."
        : "The worktree identity matches and is clean; commit equality determines freshness.",
  }
}

async function timedStartupPart(name: string, operation: () => Promise<JsonObject>): Promise<JsonObject> {
  const started = performance.now()
  try {
    const result = await operation()
    return { name, ok: true, elapsed_ms: Math.round(performance.now() - started), result }
  } catch (error) {
    return {
      name,
      ok: false,
      elapsed_ms: Math.round(performance.now() - started),
      error: (error instanceof Error ? error.message : String(error)).split("\n")[0],
    }
  }
}

function definitionName(content: string, repositoryPath?: string): string | undefined {
  return repositoryPath ? symbolDefinitionName(content, repositoryPath) : sourceDefinitionName(content)
}

const RELATION_OR_SCOPE_TERMS = /(?:usage|usages|reference|references|caller|callee|call\s+chain|dependenc|impact|test|architecture|subsystem|flow|route|import|inherit|override|method|member|responsibilit|behavio(?:u)?r|role|how\s+(?:does|is)|调用|引用|依赖|影响|测试|架构|流程|导入|继承|重写|方法|成员|职责|行为|作用|如何工作|怎么工作)/i
const EXPLICIT_SOURCE_LOCATION_TERMS = /(?::\d+(?:-\d+)?\b|\blines?\s+\d+|source\s+window|code\s+snippet|this\s+code|第\s*\d+\s*行|第?\s*\d+\s*(?:到|至|-)\s*\d+\s*行|代码片段|这段代码|这些行|精确上下文)/i

export const begin = tool({
  description: "Start a low-level inventory, diagnostic, artifact or multi-batch session. Composite retrieval tools start themselves; do not precede them with ov_begin.",
  args: {
    task: tool.schema
      .enum(["code-retrieval", "architecture", "change-impact", "bug-diagnosis", "test-analysis"])
      .default("code-retrieval")
      .describe("Routing hint: general lookup, repository-wide architecture, or specialized investigation"),
    profile: tool.schema.enum(["auto", "compact", "balanced", "broad"]).default("auto"),
    graph_mode: tool.schema
      .enum(["auto", "off", "required"])
      .default("auto")
      .describe("auto routes; off forbids graph access; required fails without usable graph evidence"),
    routing_objective: tool.schema
      .enum(["balanced", "speed", "token", "accuracy"])
      .default("balanced")
      .describe("balanced/token/accuracy favor fresh graphs for calibrated focused impact; speed favors native routing"),
    startup_mode: tool.schema
      .enum(["fast", "manual"])
      .default("fast")
      .describe("fast combines health/freshness/root mapping; manual leaves separate startup calls"),
    startup_scope: tool.schema
      .enum(["full", "exact-source"])
      .default("full")
      .describe("full prepares discovery; exact-source checks freshness for supplied bounded source ranges"),
    required_topics: requiredTopicsSchema
      .describe("Original facts for retrieval provenance; coverage is not task completion or semantic proof"),
    required_inventories: tool.schema
      .array(tool.schema.string().min(2))
      .max(6)
      .default([])
      .describe("Explicit exact lists for this session; not a final-answer format requirement"),
    artifact_mode: tool.schema
      .boolean()
      .default(false)
      .describe("Opt in only for explicitly requested evidence finalization or validated report artifacts"),
    root: tool.schema
      .string()
      .optional()
      .describe(`${sourceRootDescription}; binds all discovery calls`),
  },
  async execute(args, context) {
    args = { ...args, required_topics: requiredTopicsSchema.parse(args.required_topics) }
    const installationError = openVikingInstallationError()
    if (installationError) return compact({ started: false, ...installationError })
    const id = sessionID(context)
    const existing = sessions.get(id)
    if (existing && Object.values(existing.usage).some((count) => count > 0)) {
      return compact({
        started: false,
        reason: "session already consumed budget; budget cannot be reset",
        failure_code: "SESSION_ALREADY_ACTIVE",
        ...budgetSnapshot(existing),
        recovery: {
          session_preserved: true,
          start_options_applied: false,
          continuation_operations: ["ov_resolve_symbol_context", "ov_read_windows"],
          note: "Reuse current or in-flight retrieval results before choosing additional work. These are optional continuations under the existing root, settings, freshness, pending-plan/discovery gates and remaining budgets; no continuation has run. Fresh-start options, including an explicit graph requirement, were not applied by this rejected request.",
        },
      })
    }
    const task = args.task as TaskType
    if (args.root && !String(args.root).trim().startsWith("viking://")) {
      throw new Error(sourceRootInputError)
    }
    if (CONFIGURED_SOURCE_ROOT && !CONFIGURED_SOURCE_ROOT.startsWith("viking://")) {
      throw new Error("OPENVIKING_SOURCE_ROOT must be a viking:// URI")
    }
    const requestedSourceRoot = args.root ? args.root.trim().replace(/\/$/, "") : undefined
    const sourceRoot = CONFIGURED_SOURCE_ROOT ?? requestedSourceRoot
    const requestedProfile = args.profile ?? "auto"
    const requested = requestedProfile === "auto" ? AUTO_PROFILE[task] : (requestedProfile as BudgetProfile)
    const profile = forcedProfile() ?? requested
    const requestedGraphMode = (args.graph_mode ?? "auto") as GraphMode
    const graphMode = forcedGraphMode() ?? requestedGraphMode
    const requestedRoutingObjective = (args.routing_objective ?? "balanced") as RoutingObjective
    const routingObjective = forcedRoutingObjective() ?? requestedRoutingObjective
    const requestedStartupMode = (args.startup_mode ?? "fast") as StartupMode
    const startupMode = forcedStartupMode() ?? requestedStartupMode
    const startupScope = (args.startup_scope ?? "full") as StartupScope
    if (startupScope === "exact-source" && !sourceRoot) {
      throw new Error("startup_scope=exact-source requires an exact native code-source root")
    }
    const deferExactSource = startupMode === "fast"
      && startupScope === "exact-source"
      && (args as JsonObject).__defer_exact_source === true
    const state: SessionState = {
      task,
      profile,
      artifactMode: args.artifact_mode ?? false,
      usage: emptyUsage(),
      finalized: false,
      reportValidated: false,
      sourceRoot,
      evidenceFiles: new Set(),
      evidenceRanges: new Map(),
      evidenceTerms: new Map(),
      requiredTopics: [...new Set((args.required_topics ?? []).map((item) => item.trim().toLowerCase()))],
      requiredInventories: [...new Set((args.required_inventories ?? []).map((item) => item.trim().toLowerCase()))],
      searchedTerms: new Set(),
      exactSearchTerms: new Set(),
      observedExactIdentifiers: new Set(),
      exactDefinitionIdentifiers: new Set(),
      graphAnchorDefinitions: new Map(),
      checkpointCompleted: false,
      pendingGraphPlan: undefined,
      graphPlanCompleted: false,
      pendingNativePlan: undefined,
      fallbackNativePlan: undefined,
      nativePlanCompleted: false,
      discoveryLocked: false,
      graphMode,
      graphRouteDecision: graphMode === "off" ? "GRAPH_DISABLED" : "UNDECIDED",
      graphRouteReason: graphMode === "off" ? "graph_mode=off" : undefined,
      graphRouteAnchors: [],
      graphVisitedAnchors: new Set(),
      graphExpansionCandidates: [],
      graphVerifiedSubsystems: new Set(),
      graphPlansVerified: 0,
      graphExpansionDecision: undefined,
      routingObjective,
      graphPreflight: undefined,
      startupMode,
      startupScope,
      startupStatus: undefined,
      startupFreshness: undefined,
      startupMaps: undefined,
      semanticFindFailures: 0,
      semanticFindCircuitOpen: false,
      architectureBootstrapActive: false,
      activeSymbolRetrieval: false,
    }
    sessions.set(id, state)
    let startup: JsonObject = {
      mode: startupMode,
      scope: startupScope,
      completed: false,
      reason: startupMode === "manual" ? "manual startup requested" : "source root is required for the complete fast startup",
      required_separate_calls: startupMode === "manual" ? ["ov_status", "ov_freshness", "ov_map"] : [],
    }
    if (startupMode === "fast") {
      const started = performance.now()
      const operations: Promise<JsonObject>[] = []
      if (startupScope === "full") operations.push(timedStartupPart("status", statusSnapshot))
      if (state.sourceRoot && !deferExactSource) {
        operations.push(timedStartupPart("freshness", () => freshnessSnapshot(state.sourceRoot!, context)))
        if (startupScope === "full") {
          operations.push(timedStartupPart("map", async () => ({ maps: await mapSnapshots([state.sourceRoot!]) })))
        }
      }
      const parts = await Promise.all(operations)
      const statusPart = parts.find((part) => part.name === "status")
      if (statusPart?.ok === false && String(statusPart.error ?? "").includes("OPENVIKING_NOT_INSTALLED")) {
        sessions.delete(id)
        return compact({ started: false, ...openVikingInstallationError(), status: "OPENVIKING_NOT_INSTALLED", terminal: true, reason: statusPart.error })
      }
      const freshnessPart = parts.find((part) => part.name === "freshness")
      const mapPart = parts.find((part) => part.name === "map")
      if (statusPart?.ok) state.startupStatus = statusPart.result
      if (freshnessPart?.ok) {
        state.startupFreshness = freshnessPart.result
        state.fresh = freshnessPart.result?.fresh === true
      }
      if (mapPart?.ok) {
        state.startupMaps = mapPart.result?.maps ?? []
        if (state.startupMaps?.some((item) => !item.error)) state.usage.map = 1
      }
      const summarizedParts = parts.map((part) => {
        if (!part.ok) return part
        if (part.name === "status") {
          return {
            name: part.name,
            ok: true,
            elapsed_ms: part.elapsed_ms,
            healthy: part.result?.healthy === true,
            error_count: Array.isArray(part.result?.errors) ? part.result.errors.length : 0,
          }
        }
        if (part.name === "freshness") {
          return {
            name: part.name,
            ok: true,
            elapsed_ms: part.elapsed_ms,
            fresh: part.result?.fresh === true,
            indexed_commit: part.result?.indexed_commit,
            current_commit: part.result?.current_commit,
            dirty: part.result?.dirty === true,
            dirty_path_count: Array.isArray(part.result?.dirty_paths) ? part.result.dirty_paths.length : 0,
            ignored_dirty_path_count: Number(part.result?.ignored_dirty_path_count
              ?? (Array.isArray(part.result?.ignored_dirty_paths) ? part.result.ignored_dirty_paths.length : 0)),
          }
        }
        const maps = Array.isArray(part.result?.maps) ? part.result.maps : []
        return {
          name: part.name,
          ok: true,
          elapsed_ms: part.elapsed_ms,
          roots: maps.map((item: JsonObject) => ({
            root: item.root,
            count: item.count,
            ...(state.task === "architecture" && Array.isArray(item.entries)
              ? { entries: item.entries.map((entry: JsonObject) => String(entry.uri ?? "").split("/").filter(Boolean).at(-1)).filter(Boolean) }
              : {}),
            error: item.error,
          })),
        }
      })
      const mappedRoot = state.startupMaps?.find((item) => item.root === state.sourceRoot)
      const indexReady = Boolean(state.sourceRoot)
        && freshnessPart?.ok === true
        && (startupScope === "exact-source" || Boolean(mappedRoot && !mappedRoot.error))
      startup = {
        mode: startupMode,
        scope: startupScope,
        completed: !deferExactSource && parts.every((part) => part.ok),
        index_ready: deferExactSource ? undefined : indexReady,
        deferred_exact_source: deferExactSource || undefined,
        parallel_elapsed_ms: Math.round(performance.now() - started),
        parts: summarizedParts,
        cached_tools: parts.filter((part) => part.ok).map((part) => `ov_${part.name}`),
        next_tool: indexReady
          ? (startupScope === "exact-source" ? "ov_read_windows" : "ov_resolve_symbol_context")
          : "ov_index_repository",
        required_next_input: indexReady || !state.sourceRoot
          ? undefined
          : { root: state.sourceRoot, action: "inspect" },
        directive: deferExactSource
          ? "The exact-source session is initialized. The composite caller must run freshness and the bounded source plan concurrently, then join both results before returning context."
          : !indexReady
            ? "The current repository index is missing, unavailable, unmanaged, or belongs to another worktree. Inspect it with ov_index_repository before discovery."
          : startupScope === "exact-source"
            ? "The exact-source freshness gate is complete. Read only the caller-supplied bounded source plan; general discovery still requires full startup."
          : "Startup checks are complete in this response. Do not call ov_status, ov_freshness, or ov_map again; continue with exact symbol routing and source verification.",
      }
    }
    return compact({
      started: true,
      forced_by_environment: Boolean(forcedProfile()),
      source_root_forced_by_environment: Boolean(CONFIGURED_SOURCE_ROOT),
      graph_mode_forced_by_environment: Boolean(forcedGraphMode()),
      routing_objective_forced_by_environment: Boolean(forcedRoutingObjective()),
      startup_mode_forced_by_environment: Boolean(forcedStartupMode()),
      calibration_status: CALIBRATION_STATUS[task],
      inventory_directive: state.artifactMode || legacyAgentControlsEnabled()
        ? state.requiredInventories.length
          ? "Exact inventories are blocking: use parser or structured metadata and submit count, complete unique items, and a complete observed range."
          : "No exact inventory was declared. If the user asks for all items or an exact count, restart before discovery with required_inventories populated."
        : state.requiredInventories.length
          ? "Collect the declared exact lists from parser or structured source within their observed scope. This retrieval requirement does not prescribe the final answer format."
          : "No exact inventory was declared for this retrieval session.",
      startup,
      task,
      profile,
      graph_mode: graphMode,
      routing_objective: routingObjective,
      startup_mode: startupMode,
      startup_scope: startupScope,
      source_root: sourceRoot,
      freshness: state.fresh,
      required_topics: state.requiredTopics,
      required_inventories: state.requiredInventories,
      artifact_mode: state.artifactMode,
      limits: limitsForState(state),
      directive: startupMode === "fast"
        ? startup.index_ready === false
          ? "Repository onboarding is required. Follow startup.next_tool and startup.required_next_input; do not run discovery against an absent or unowned index."
          : "Startup is complete. Call ov_resolve_symbol_context for known identifiers; it follows the selected graph/native route and reads the mandatory source plan in one tool call."
        : "Complete the listed startup calls before discovery.",
    })
  },
})

function repositoryOnboardingGate(started: JsonObject): string | undefined {
  const startup = started.startup as JsonObject | undefined
  if (startup?.index_ready !== false) return undefined
  return compact({
    status: "REPOSITORY_INDEX_REQUIRED",
    source_root: started.source_root,
    startup,
    required_next_tool: "ov_index_repository",
    required_next_input: startup.required_next_input ?? { root: started.source_root, action: "inspect" },
    directive: "The target repository is not ready in OpenViking. Inspect the destination, create it only when missing, then restart retrieval with the returned root.",
  })
}

export const budget = tool({
  description: "Inspect counters and remaining tool-local capacity for this OpenViking retrieval session.",
  args: {},
  async execute(_args, context) {
    const state = getState(context)
    if (checkpointDue(state)) state.checkpointCompleted = true
    return compact(budgetSnapshot(state))
  },
})

export const finalize_evidence = tool({
  description: "Validate evidence coverage and end discovery. A passing result locks discovery; the complete draft must then pass ov_validate_report before it can be emitted.",
  args: {
    claims: tool.schema
      .array(
        tool.schema.object({
          claim: tool.schema.string().min(3),
          evidence_types: tool.schema
            .array(tool.schema.enum(EVIDENCE_TYPES))
            .min(1)
            .max(5)
            .describe("Use only these canonical evidence labels; relationship or boundary alone does not make a claim strong"),
          locations: tool.schema.array(tool.schema.string()).min(1).max(5),
        }),
      )
      .min(1)
      .max(20),
    coverage: tool.schema
      .array(tool.schema.enum(COVERAGE_TYPES))
      .min(1)
      .max(5)
      .describe("Task coverage labels, distinct from required topic names"),
    topic_evidence: tool.schema
      .array(
        tool.schema.object({
          topic: tool.schema.string().min(2),
          locations: tool.schema.array(tool.schema.string()).min(1).max(5),
        }),
      )
      .max(12)
      .default([]),
    gaps: tool.schema.array(tool.schema.string()).max(10).default([]),
    gap_details: tool.schema
      .array(
        tool.schema.object({
          topic: tool.schema.string().min(2).describe("Exact required_topics value that remains unresolved"),
          attempted_tools: tool.schema
            .array(tool.schema.enum([
              "ov_grep", "ov_symbols", "ov_find", "ov_python_ast", "ov_structural",
              "ov_read_window", "ov_read_windows", "ov_verify", "ov_local_search", "ov_graph_neighbors",
            ]))
            .min(1)
            .max(6),
          queries: tool.schema.array(tool.schema.string().min(1)).min(1).max(8),
          searched_scopes: tool.schema.array(tool.schema.string().min(1)).min(1).max(8),
          reason_code: tool.schema.enum([
            "NO_MATCH", "AMBIGUOUS_SYMBOL", "DYNAMIC_RUNTIME", "BACKEND_UNAVAILABLE",
            "OUT_OF_SCOPE", "BUDGET_EXHAUSTED", "STATIC_ANALYSIS_LIMIT",
          ]),
          impact: tool.schema.string().min(8).max(400),
        }),
      )
      .max(10)
      .default([])
      .describe("Auditable unresolved-topic records; narrative gaps alone never satisfy a required topic"),
    inventories: tool.schema
      .array(
        tool.schema.object({
          label: tool.schema.string().min(2),
          expected_count: tool.schema.number().int().min(1).max(100),
          items: tool.schema.array(tool.schema.string().min(1)).min(1).max(100),
          locations: tool.schema.array(tool.schema.string()).min(1).max(5),
        }),
      )
      .max(6)
      .default([]),
  },
  async execute(args, context) {
    const state = getState(context)
    const requirements: Record<TaskType, string[]> = {
      "code-retrieval": ["definition", "relationship"],
      architecture: ["definition", "relationship", "test", "boundary"],
      "change-impact": ["definition", "relationship", "test"],
      "bug-diagnosis": ["definition", "relationship", "test"],
      "test-analysis": ["definition", "test", "negative-check"],
    }
    const minimumClaims = state.task === "architecture" ? 6 : 4
    const suppliedCoverage = new Set(args.coverage.map((item) => item.toLowerCase()))
    const requiredCoverage = requirements[state.task]
    const missingCoverage = requiredCoverage.filter((item) => !suppliedCoverage.has(item))
    const strongTypes = new Set([
      "definition",
      "import",
      "call",
      "test",
      "source-window",
      "local-verification",
      "parser-definition",
      "parser-import",
      "parser-inheritance",
      "parser-override",
      "parser-test-definition",
    ])
    const uniqueClaims = [
      ...new Map(args.claims.map((claim) => [claim.claim.trim().toLowerCase(), claim])).values(),
    ]
    const strongClaims = uniqueClaims.filter((claim) => {
      const strongType = claim.evidence_types.some((item) => strongTypes.has(item.toLowerCase()))
      const observedLocation = claim.locations.some((location) =>
        locationWasObserved(state, location),
      )
      return strongType && observedLocation
    }).length
    const observedClaims = uniqueClaims.filter((claim) =>
      claim.locations.some(
        (location) => locationWasObserved(state, location),
      ),
    )
    const coverageTypes: Record<string, Set<string>> = {
      definition: new Set(["definition", "parser-definition"]),
      relationship: new Set(["relationship", "import", "call", "parser-import", "parser-inheritance", "parser-override"]),
      test: new Set(["test", "parser-test-definition"]),
      boundary: new Set(["boundary", "source-window", "local-verification"]),
      "negative-check": new Set(["negative-check", "local-verification"]),
    }
    const manifestBoundary = /(^|\/)(?:pyproject\.toml|package\.json|cargo\.toml|go\.mod|dockerfile|docker-compose[^/]*\.ya?ml)$|(^|\/)deploy\//i
    const coverageEvidenceCounts = Object.fromEntries(
      requiredCoverage.map((coverage) => [
        coverage,
        observedClaims.filter((claim) => {
          if (claim.evidence_types.some((item) => coverageTypes[coverage]?.has(item.toLowerCase()))) return true
          return coverage === "boundary" && claim.locations.some((location) =>
            manifestBoundary.test(normalizeEvidenceFile(location, state.sourceRoot)),
          )
        }).length,
      ]),
    ) as Record<string, number>
    if (requiredCoverage.includes("negative-check") && state.usage.local_search === 0) {
      coverageEvidenceCounts["negative-check"] = 0
    }
    const unsupportedCoverage = requiredCoverage.filter(
      (coverage) => suppliedCoverage.has(coverage) && coverageEvidenceCounts[coverage] === 0,
    )
    const submittedSupportedTopics = state.requiredTopics.filter((requiredTopic) =>
      submittedTopicEvidenceIsGrounded(state, requiredTopic, args.topic_evidence ?? []),
    )
    const supportedTopics = state.requiredTopics.filter((requiredTopic) =>
      submittedSupportedTopics.includes(requiredTopic)
        || topicEvidenceIsSupported(state, requiredTopic, [...state.evidenceFiles]),
    )
    const missingTopics = state.requiredTopics.filter((topic) => !supportedTopics.includes(topic))
    const gapUsageKey: Record<string, BudgetKey> = {
      ov_grep: "grep",
      ov_symbols: "grep",
      ov_find: "find",
      ov_python_ast: "ast",
      ov_structural: "structural",
      ov_read_window: "read_window",
      ov_read_windows: "read_window",
      ov_verify: "verify",
      ov_local_search: "local_search",
      ov_graph_neighbors: "graph",
    }
    const validGapDetails: JsonObject[] = []
    const invalidGapDetails: JsonObject[] = []
    for (const detail of args.gap_details ?? []) {
      const topic = detail.topic.trim().toLowerCase()
      const queries = detail.queries.map((query) => query.trim().toLowerCase()).filter(Boolean)
      const reasons: string[] = []
      if (!missingTopics.includes(topic)) reasons.push("topic is not an unresolved required topic")
      for (const attemptedTool of detail.attempted_tools) {
        const key = gapUsageKey[attemptedTool]
        if (!key || state.usage[key] === 0) reasons.push(`${attemptedTool} has no recorded session usage`)
      }
      const unrecordedQueries = queries.filter((query) => !state.searchedTerms.has(query))
      if (unrecordedQueries.length) reasons.push(`queries were not executed: ${unrecordedQueries.join(", ")}`)
      const topicQueryText = queries.join(" ")
      const uncoveredTokens = topicTokens(topic).filter((token) => !topicQueryText.includes(token))
      if (uncoveredTokens.length) reasons.push(`queries do not identify topic tokens: ${uncoveredTokens.join(", ")}`)
      const unsafeScopes = detail.searched_scopes.filter((scope) => !safeRelativeScope(scope))
      if (unsafeScopes.length) reasons.push(`unsafe searched scopes: ${unsafeScopes.join(", ")}`)
      const audited = { ...detail, topic, queries, reasons }
      if (reasons.length) invalidGapDetails.push(audited)
      else validGapDetails.push(audited)
    }
    const disclosedMissingTopics = missingTopics.filter((topic) =>
      validGapDetails.some((detail) => detail.topic === topic),
    )
    const undisclosedMissingTopics = missingTopics.filter((topic) => !disclosedMissingTopics.includes(topic))
    const inventories = args.inventories ?? []
    const inventoryByLabel = new Map(
      inventories.map((inventory) => [inventory.label.trim().toLowerCase(), inventory]),
    )
    const missingInventories = state.requiredInventories.filter((label) => !inventoryByLabel.has(label))
    const invalidInventories = inventories.flatMap((inventory) => {
      const uniqueItems = new Set(inventory.items.map((item) => item.trim().toLowerCase()))
      const observedSource = inventory.locations.some((location) => locationWasObserved(state, location))
      const reasons = []
      if (uniqueItems.size !== inventory.items.length) reasons.push("duplicate items")
      if (uniqueItems.size !== inventory.expected_count) reasons.push(`expected ${inventory.expected_count}, received ${uniqueItems.size} unique items`)
      if (!observedSource) reasons.push("no observed source location")
      return reasons.length ? [`${inventory.label}: ${reasons.join(", ")}`] : []
    })
    const failures = []
    if (uniqueClaims.length < minimumClaims) failures.push(`need at least ${minimumClaims} unique claims`)
    if (strongClaims < Math.min(4, minimumClaims)) failures.push("need at least four claims with strong source evidence")
    if (missingCoverage.length) failures.push(`missing coverage: ${missingCoverage.join(", ")}`)
    if (unsupportedCoverage.length) {
      failures.push(`coverage lacks observed line-qualified claims: ${unsupportedCoverage.join(", ")}`)
    }
    if (missingInventories.length) failures.push(`missing exact inventories: ${missingInventories.join(", ")}`)
    if (invalidInventories.length) failures.push(`invalid exact inventories: ${invalidInventories.join("; ")}`)
    if (invalidGapDetails.length) failures.push("invalid structured gap details; inspect invalid_gap_details")
    if (undisclosedMissingTopics.length) {
      failures.push(`required topics need observed evidence or a valid structured gap detail: ${undisclosedMissingTopics.join(", ")}`)
    }
    const topicWarnings = missingTopics.length
      ? [`required topics without exact path/search provenance: ${missingTopics.join(", ")}`]
      : []
    const passed = failures.length === 0
    if (passed) {
      state.finalized = true
      state.reportValidated = false
    }
    else state.discoveryLocked = false
    return compact({
      passed,
      directive: passed
        ? missingTopics.length
          ? "EVIDENCE_FINALIZED_WITH_GAPS: discovery is locked. Draft with allowed_citations only, disclose valid_gap_details, and call ov_validate_report. Do not emit the answer yet."
          : "EVIDENCE_FINALIZED: discovery is locked. Draft with allowed_citations only and call ov_validate_report. Do not emit the answer yet."
        : "Continue only for the blocking evidence failures",
      failures,
      warnings: topicWarnings,
      claim_count: args.claims.length,
      unique_claim_count: uniqueClaims.length,
      strong_claim_count: strongClaims,
      observed_evidence_files: state.evidenceFiles.size,
      coverage: args.coverage,
      coverage_evidence_counts: coverageEvidenceCounts,
      boundary_manifest_inference: "Observed root manifests, package manifests, Docker manifests, and deploy paths count as boundary evidence.",
      required_topics: state.requiredTopics,
      disclosed_missing_topics: disclosedMissingTopics,
      undisclosed_missing_topics: undisclosedMissingTopics,
      submitted_supported_topics: submittedSupportedTopics,
      supported_topics: supportedTopics,
      missing_topics: missingTopics,
      topic_audit_passed: missingTopics.length === 0,
      required_inventories: state.requiredInventories,
      inventories: inventories.map((inventory) => ({
        ...inventory,
        unique_count: new Set(inventory.items.map((item) => item.trim().toLowerCase())).size,
      })),
      output_contract: inventories.length
        ? "Reproduce every submitted inventory item in the final answer; do not summarize an exact inventory by count alone."
        : undefined,
      gaps: args.gaps ?? [],
      valid_gap_details: validGapDetails,
      invalid_gap_details: invalidGapDetails,
      allowed_citations: passed ? observedCitationLedger(state) : undefined,
      citation_contract: passed
        ? "Every repository citation in the draft must stay inside one allowed_citations range. Do not cite remembered or inferred line numbers."
        : undefined,
      _budget: passed
        ? { profile: state.profile, usage: state.usage, finalized: true, report_validated: false }
        : budgetSnapshot(state),
    })
  },
})

export const validate_report = tool({
  description: "Validate the exact final draft after evidence finalization. Checks output size, repository paths, line bounds, and whether every citation was observed in this session.",
  args: {
    draft: tool.schema.string().min(1).describe("Complete final answer exactly as it will be emitted; any later edit invalidates the approval"),
  },
  async execute(args, context) {
    const state = getState(context)
    const submittedDraft = String(args.draft)
    const canonicalized = canonicalizeReportCitationPaths(submittedDraft, state)
    const draft = canonicalized.draft
    const characterCount = draft.length
    const lineCount = draft.split(/\r?\n/).length
    const citations = extractReportCitations(draft)
    const failures: string[] = []
    const citationAudit: JsonObject[] = []
    if (!state.finalized) failures.push("evidence has not passed ov_finalize_evidence")
    if (characterCount > 18_000) failures.push(`draft exceeds 18000 characters (${characterCount})`)
    if (lineCount > 170) failures.push(`draft exceeds 170 lines (${lineCount})`)
    if (!citations.length) failures.push("draft has no repository-relative code citation")
    if (!citations.some((citation) => citation.start)) failures.push("draft has no line-qualified code citation")

    const worktree = path.resolve(context?.worktree ?? process.cwd())
    for (const citation of citations) {
      const reasons: string[] = []
      const absolute = path.resolve(worktree, citation.path)
      if (absolute === worktree || !absolute.startsWith(`${worktree}${path.sep}`)) {
        reasons.push("path escapes worktree")
      } else {
        try {
          if (!(await lstat(absolute)).isFile()) {
            reasons.push("path is not a file")
          } else {
            const normalized = normalizeEvidenceFile(citation.path, state.sourceRoot)
            if (!state.evidenceFiles.has(normalized)) reasons.push("file was not observed in this session")
            if (citation.start) {
              const lines = splitSourceLines(await readFile(absolute, "utf8"))
              const end = citation.end ?? citation.start
              if (citation.start > lines.length || end > lines.length) {
                reasons.push(`line range exceeds file length ${lines.length}`)
              } else if (!locationWasObserved(state, `${normalized}:${citation.start}-${end}`)) {
                reasons.push("line range was not observed in this session")
              }
            }
          }
        } catch {
          reasons.push("file does not exist in worktree")
        }
      }
      citationAudit.push({ citation: citation.raw, passed: reasons.length === 0, reasons })
    }
    const invalidCitations = citationAudit.filter((item) => !item.passed)
    if (invalidCitations.length) failures.push(`${invalidCitations.length} citation(s) failed validation`)
    const passed = failures.length === 0
    state.reportValidated = passed
    const fingerprint = reportFingerprint(draft)
    if (passed) {
      const commitToken = `REPORT_COMMIT:${fingerprint}`
      return compact({
        passed: true,
        status: "REPORT_OK",
        directive: "Output only commit_token, with no surrounding text. The OpenCode plugin will replace it with the exact validated draft.",
        commit_token: commitToken,
        character_count: characterCount,
        line_count: lineCount,
        citation_count: citations.length,
        citation_path_rewrites: canonicalized.rewrites.length ? canonicalized.rewrites : undefined,
        report_fingerprint: fingerprint,
      })
    }
    return compact({
      passed: false,
      status: "REPORT_REWRITE_REQUIRED",
      directive: "Revise only the failed constraints using allowed_citations, then call ov_validate_report again with the complete draft.",
      failures,
      invalid_citations: invalidCitations,
      allowed_citations: observedCitationLedger(state),
      character_count: characterCount,
      character_limit: 18_000,
      line_count: lineCount,
      line_limit: 170,
      citation_count: citations.length,
      citation_path_rewrites: canonicalized.rewrites.length ? canonicalized.rewrites : undefined,
      report_fingerprint: fingerprint,
    })
  },
})

export const status = tool({
  description: "Optional health/queue diagnostic, not a retrieval prerequisite or proof that semantic search succeeds.",
  args: {},
  async execute(_args, context) {
    const installationError = openVikingInstallationError()
    if (installationError) return compact(installationError)
    const state = getState(context)
    if (state.startupStatus) {
      return compact({ ...state.startupStatus, cached_from: "ov_begin", charged: 0, directive: "Continue to ov_symbols; do not repeat startup checks." })
    }
    const snapshot = await statusSnapshot()
    state.startupStatus = snapshot
    return compact(snapshot)
  },
})

export const index_repository = tool({
  description: "Inspect/create/resume this worktree's source index. Imports are asynchronous vectors-only; resume writes identity metadata only for a locally recorded build.",
  args: {
    root: tool.schema
      .string()
      .default(DEFAULT_ROOT)
      .describe("Exact viking:// destination for this repository source index"),
    action: tool.schema
      .enum(["inspect", "create", "resume"])
      .default("inspect")
      .describe("inspect is read-only; create requires a missing destination; resume finalizes a recorded import after unlock"),
    wait_timeout_seconds: tool.schema
      .number()
      .int()
      .min(30)
      .max(1800)
      .default(600),
    confirm_external_processing: tool.schema
      .boolean()
      .default(false)
      .describe("True only with explicit user authorization: indexing may send source to the embedding provider and incur cost. OPENVIKING_AUTO_INDEX=1 is administrator preauthorization."),
  },
  async execute(args, context) {
    const installationError = openVikingInstallationError()
    if (installationError) return compact({ action: args.action, root: args.root || DEFAULT_ROOT, ...installationError })
    const root = bindRoot(context, args.root || DEFAULT_ROOT)
    const repository = path.resolve(context.worktree)
    const commit = await currentGitCommit(repository)
    const indexCreationAuthorized = OPENVIKING_AUTO_INDEX || args.confirm_external_processing === true
    const createInput = (destination: string) => ({
      root: destination,
      action: "create",
      wait_timeout_seconds: args.wait_timeout_seconds ?? 600,
      confirm_external_processing: true,
    })
    let health: JsonObject
    try {
      health = await statusSnapshot()
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (reason.includes("OPENVIKING_NOT_INSTALLED")) {
        return compact({
          status: "OPENVIKING_NOT_INSTALLED",
          terminal: true,
          action: args.action,
          root,
          executable: OV,
          reason,
          directive: "OpenViking is not installed or cannot be executed. Stop this SKILL route and install/configure OpenViking before retrying.",
        })
      }
      return compact({
        status: "OPENVIKING_UNAVAILABLE",
        terminal: true,
        action: args.action,
        root,
        executable: OV,
        reason: reason.split("\n")[0],
        directive: "OpenViking is installed but its service is unavailable. Start or repair the configured service before retrying this SKILL route.",
      })
    }
    if (health.healthy !== true) {
      return compact({
        status: "OPENVIKING_UNAVAILABLE",
        action: args.action,
        root,
        health,
        directive: "OpenViking is configured but not healthy. Start or repair the service before inspecting or creating a repository index.",
      })
    }
    let existing: JsonObject | undefined
    try {
      existing = await run(["stat", root, "-o", "json"])
    } catch {
      existing = undefined
    }

    if (existing) {
      try {
        const freshness = await freshnessSnapshot(root, context)
        if (freshness.repository_match === false) {
          const state = getState(context)
          if (!CONFIGURED_SOURCE_ROOT && root === DEFAULT_ROOT) {
            const namespacedRoot = repositoryNamespaceRoot(repository)
            state.sourceRoot = namespacedRoot
            state.discoveryLocked = false
            const namespacedExisting = await run(["stat", namespacedRoot, "-o", "json"]).catch(() => undefined)
            if (!namespacedExisting) {
              const pending = await indexBuildRecord(namespacedRoot, repository)
              if (pending) {
                return compact({
                  status: "INDEX_ROOT_REDIRECT",
                  reason: "DEFAULT_ROOT_OCCUPIED",
                  action: args.action,
                  root: namespacedRoot,
                  redirected_from: root,
                  repository,
                  deterministic_namespace: true,
                  required_next_tool: "ov_index_repository",
                  required_next_input: { root: namespacedRoot, action: "inspect", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
                  directive: "The legacy default root belongs to another worktree. Inspect the deterministic repository namespace exactly as returned; a recorded build may already be in progress. Do not invent or alter the root.",
                })
              }
              return compact({
                status: indexCreationAuthorized ? "INDEX_MISSING" : "INDEX_CREATION_CONFIRMATION_REQUIRED",
                reason: "DEFAULT_ROOT_OCCUPIED",
                action: "inspect",
                root: namespacedRoot,
                redirected_from: root,
                repository,
                exists: false,
                managed: false,
                deterministic_namespace: true,
                confirmation_required: !indexCreationAuthorized,
                ...(indexCreationAuthorized
                  ? { required_next_tool: "ov_index_repository", required_next_input: createInput(namespacedRoot) }
                  : { proposed_next_tool: "ov_index_repository", proposed_next_input: createInput(namespacedRoot) }),
                directive: indexCreationAuthorized
                  ? "The legacy default root belongs to another worktree and this repository's deterministic namespace is free. Create only with required_next_input; do not overwrite the legacy root or invent another destination."
                  : "Initial indexing may send repository source to the configured embedding provider and incur cost. Ask the user for explicit authorization; only after confirmation call proposed_next_input unchanged. Do not overwrite the legacy root or invent another destination.",
              })
            }
            try {
              const namespacedFreshness = await freshnessSnapshot(namespacedRoot, context)
              if (namespacedFreshness.repository_match === true) {
                return compact({
                  status: "INDEX_PRESENT",
                  reason: "DEFAULT_ROOT_REDIRECTED",
                  action: args.action,
                  root: namespacedRoot,
                  redirected_from: root,
                  exists: true,
                  managed: true,
                  deterministic_namespace: true,
                  freshness: namespacedFreshness,
                  directive: "The legacy default root belongs to another worktree. The deterministic repository namespace is present and identity-matched; use this returned root for the retrieval route.",
                })
              }
              state.discoveryLocked = true
              return compact({
                status: "PARTIAL_FINAL",
                reason: "INDEX_NAMESPACE_COLLISION",
                action: args.action,
                root: namespacedRoot,
                redirected_from: root,
                exists: true,
                managed: true,
                deterministic_namespace: true,
                freshness: namespacedFreshness,
                quality_floor: {
                  baseline_recovery_required: true,
                  recovery_scope: ["Unresolved requirements of the current question, verified in the current worktree"],
                },
                directive: "PARTIAL_FINAL: the deterministic repository namespace is already owned by another worktree. Do not overwrite it or guess a third root; use ordinary OpenCode repository search/read for this question.",
              })
            } catch (namespaceError) {
              return compact({
                status: "INDEX_ROOT_REDIRECT",
                reason: "NAMESPACE_REQUIRES_INSPECTION",
                action: args.action,
                root: namespacedRoot,
                redirected_from: root,
                repository,
                exists: true,
                managed: false,
                deterministic_namespace: true,
                detail: (namespaceError instanceof Error ? namespaceError.message : String(namespaceError)).split("\n")[0],
                required_next_tool: "ov_index_repository",
                required_next_input: { root: namespacedRoot, action: "inspect", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
                directive: "The deterministic repository namespace exists but needs ordinary ownership/build inspection. Call required_next_input exactly; do not adopt, overwrite, or rename it.",
              })
            }
          }
          state.discoveryLocked = true
          return compact({
            status: "PARTIAL_FINAL",
            reason: "INDEX_IDENTITY_MISMATCH",
            action: args.action,
            root,
            exists: true,
            managed: true,
            freshness: {
              repository: freshness.repository,
              current_repository: freshness.current_repository,
              repository_match: false,
              indexed_commit: freshness.indexed_commit,
              current_commit: freshness.current_commit,
            },
            quality_floor: {
              baseline_recovery_required: true,
              recovery_scope: ["Unresolved requirements of the current question, verified in the current worktree"],
            },
            directive: "PARTIAL_FINAL: this index belongs to another worktree. End OpenViking discovery and use ordinary OpenCode repository search/read for the current question. Do not guess another root, create an index, or call report tools in this session. Existing indexed content is not evidence for this repository.",
          })
        }
        return compact({
          status: "INDEX_PRESENT",
          action: args.action,
          root,
          exists: true,
          managed: true,
          freshness,
          directive: freshness.repository_match === false
            ? "This root belongs to another worktree. Choose another viking:// root; it was not overwritten."
            : "The repository index exists. Route explicit source windows to ov_retrieve_source_window, known symbols to ov_retrieve_symbol_context, repository architecture to ov_architecture_context, and only multi-batch or diagnostic work to ov_begin.",
        })
      } catch (error) {
        const pending = await indexBuildRecord(root, repository)
        if (pending) {
          const task = await indexTaskSnapshot(root, pending.task_id)
          const taskStatus = String(task?.status ?? "unknown").toLowerCase()
          const locked = existing?.result?.isLocked === true
          if (taskStatus === "failed" || taskStatus === "cancelled") {
            return compact({
              status: "INDEX_BUILD_FAILED",
              action: args.action,
              root,
              exists: true,
              managed: false,
              locked,
              build: pending,
              task,
              directive: "The locally recorded repository import failed. The root was not adopted or overwritten; inspect OpenViking task errors and choose a new destination or remove the failed root explicitly outside this tool.",
            })
          }
          if (args.action !== "resume" || locked) {
            return compact({
              status: locked ? "INDEX_BUILDING" : "INDEX_READY_TO_FINALIZE",
              action: args.action,
              root,
              exists: true,
              managed: false,
              locked,
              build: pending,
              task,
              required_next_tool: "ov_index_repository",
              required_next_input: { root, action: "resume", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
              directive: locked
                ? "The locally recorded vectors-only import is still locked. Retry required_next_input later; do not start a second import."
                : "The locally recorded import root is unlocked. Call required_next_input to write identity metadata and close freshness.",
            })
          }

          const timeoutSeconds = args.wait_timeout_seconds ?? 600
          const metadata = JSON.stringify({
            schema: "openviking-code-source/1",
            repository,
            commit: pending.commit || commit,
            indexed_at: new Date().toISOString(),
            created_by: "openviking-graphify-code-retrieval",
          })
          let metadataResult: JsonObject
          try {
            metadataResult = await run([
              "write", `${root}/SOURCE_CONTEXT_META.json`,
              "--content", metadata,
              "--mode", "create",
              "--processing-mode", "vectors_only",
              "--wait",
              "--timeout", String(timeoutSeconds),
              "-o", "json",
            ], (timeoutSeconds + 30) * 1000)
          } catch (resumeError) {
            const refreshed = await run(["stat", root, "-o", "json"]).catch(() => undefined)
            return compact({
              status: "INDEX_BUILDING",
              action: "resume",
              root,
              exists: true,
              managed: false,
              locked: refreshed?.result?.isLocked === true,
              build: pending,
              task,
              reason: (resumeError instanceof Error ? resumeError.message : String(resumeError)).split("\n")[0],
              required_next_tool: "ov_index_repository",
              required_next_input: { root, action: "resume", wait_timeout_seconds: timeoutSeconds },
              directive: "OpenViking was still busy while identity metadata was being written. Retry the same resume input later; do not create another import.",
            })
          }
          await saveIndexBuildRecord(undefined, root, repository)
          const state = getState(context)
          state.startupFreshness = undefined
          state.startupMaps = undefined
          state.fresh = undefined
          const freshness = await freshnessSnapshot(root, context)
          return compact({
            status: "INDEX_CREATED",
            action: "resume",
            root,
            repository,
            exists: true,
            managed: true,
            metadata_result: metadataResult,
            freshness,
            required_next_tool: "ov_begin",
            directive: "The asynchronous vectors-only import is now owned by this worktree and freshness metadata is present. Start a new retrieval session with this exact root.",
          })
        }
        return compact({
          status: "INDEX_PRESENT_UNMANAGED",
          action: args.action,
          root,
          exists: true,
          managed: false,
          reason: (error instanceof Error ? error.message : String(error)).split("\n")[0],
          directive: "The destination exists without readable SOURCE_CONTEXT_META.json and has no matching local build record. It was not adopted or overwritten. Choose a new root or repair its ownership explicitly.",
        })
      }
    }

    if (!existing && !CONFIGURED_SOURCE_ROOT && root === DEFAULT_ROOT) {
      const state = getState(context)
      const namespacedRoot = repositoryNamespaceRoot(repository)
      const namespacedExisting = await run(["stat", namespacedRoot, "-o", "json"]).catch(() => undefined)
      if (namespacedExisting) {
        state.sourceRoot = namespacedRoot
        state.discoveryLocked = false
        try {
          const namespacedFreshness = await freshnessSnapshot(namespacedRoot, context)
          if (namespacedFreshness.repository_match === true) {
            return compact({
              status: "INDEX_PRESENT",
              reason: "DEFAULT_ROOT_REDIRECTED",
              action: args.action,
              root: namespacedRoot,
              redirected_from: root,
              exists: true,
              managed: true,
              deterministic_namespace: true,
              freshness: namespacedFreshness,
              directive: "The legacy default root is absent, while the deterministic repository namespace is present and identity-matched; use this returned root for the retrieval route.",
            })
          }
          state.discoveryLocked = true
          return compact({
            status: "PARTIAL_FINAL",
            reason: "INDEX_NAMESPACE_COLLISION",
            action: args.action,
            root: namespacedRoot,
            redirected_from: root,
            exists: true,
            managed: true,
            deterministic_namespace: true,
            freshness: namespacedFreshness,
            quality_floor: {
              baseline_recovery_required: true,
              recovery_scope: ["Unresolved requirements of the current question, verified in the current worktree"],
            },
            directive: "PARTIAL_FINAL: the deterministic repository namespace is already owned by another worktree. Do not overwrite it or guess a third root; use ordinary OpenCode repository search/read for this question.",
          })
        } catch (namespaceError) {
          return compact({
            status: "INDEX_ROOT_REDIRECT",
            reason: "NAMESPACE_REQUIRES_INSPECTION",
            action: args.action,
            root: namespacedRoot,
            redirected_from: root,
            repository,
            exists: true,
            managed: false,
            deterministic_namespace: true,
            detail: (namespaceError instanceof Error ? namespaceError.message : String(namespaceError)).split("\n")[0],
            required_next_tool: "ov_index_repository",
            required_next_input: { root: namespacedRoot, action: "inspect", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
            directive: "The deterministic repository namespace exists but needs ordinary ownership/build inspection. Call required_next_input exactly; do not adopt, overwrite, or rename it.",
          })
        }
      }
      const pendingNamespaced = await indexBuildRecord(namespacedRoot, repository)
      if (pendingNamespaced) {
        state.sourceRoot = namespacedRoot
        state.discoveryLocked = false
        return compact({
          status: "INDEX_ROOT_REDIRECT",
          reason: "DEFAULT_ROOT_ABSENT_NAMESPACE_BUILDING",
          action: args.action,
          root: namespacedRoot,
          redirected_from: root,
          repository,
          deterministic_namespace: true,
          required_next_tool: "ov_index_repository",
          required_next_input: { root: namespacedRoot, action: "inspect", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
          directive: "The legacy default root is absent and a build is already recorded under the deterministic repository namespace. Inspect that namespace exactly as returned.",
        })
      }
    }

    const pendingWithoutRoot = await indexBuildRecord(root, repository)
    if (pendingWithoutRoot) {
      const task = await indexTaskSnapshot(root, pendingWithoutRoot.task_id)
      const taskStatus = String(task?.status ?? "unknown").toLowerCase()
      if (taskStatus === "failed" || taskStatus === "cancelled") {
        return compact({
          status: "INDEX_BUILD_FAILED",
          action: args.action,
          root,
          exists: false,
          managed: false,
          build: pendingWithoutRoot,
          task,
          directive: "The recorded asynchronous import failed before a destination became visible. Inspect the task error; do not retry create until the failed build record is explicitly repaired.",
        })
      }
      return compact({
        status: "INDEX_BUILDING",
        action: args.action,
        root,
        exists: false,
        managed: false,
        build: pendingWithoutRoot,
        task,
        required_next_tool: "ov_index_repository",
        required_next_input: { root, action: "resume", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
        directive: "A locally recorded asynchronous import has not exposed its destination yet. Retry resume later; do not submit a second create request.",
      })
    }

    if (args.action === "resume") {
      return compact({
        status: "INDEX_MISSING",
        action: "resume",
        root,
        exists: false,
        managed: false,
        directive: "No destination exists to resume. Inspect first, then use the exact create input returned for INDEX_MISSING.",
      })
    }

    const useDeterministicNamespace = !CONFIGURED_SOURCE_ROOT && root === DEFAULT_ROOT
    const targetRoot = useDeterministicNamespace ? repositoryNamespaceRoot(repository) : root
    if (useDeterministicNamespace) {
      const state = getState(context)
      state.sourceRoot = targetRoot
      state.discoveryLocked = false
    }

    if (args.action !== "create" || !indexCreationAuthorized) {
      return compact({
        status: indexCreationAuthorized ? "INDEX_MISSING" : "INDEX_CREATION_CONFIRMATION_REQUIRED",
        action: args.action,
        root: targetRoot,
        ...(useDeterministicNamespace ? { redirected_from: root, deterministic_namespace: true } : {}),
        exists: false,
        managed: false,
        confirmation_required: !indexCreationAuthorized,
        ...(indexCreationAuthorized
          ? { required_next_tool: "ov_index_repository", required_next_input: createInput(targetRoot) }
          : { proposed_next_tool: "ov_index_repository", proposed_next_input: createInput(targetRoot) }),
        directive: indexCreationAuthorized
          ? useDeterministicNamespace
            ? "OpenViking is configured, and neither the legacy default root nor this repository's isolated namespace has an index yet. Create the index in required_next_input's isolated namespace before retrieval."
            : "OpenViking is configured, but this repository has not been indexed. Create the index before retrieval."
          : "Initial indexing may send repository source to the configured embedding provider and incur cost. Ask the user for explicit authorization; only after confirmation call proposed_next_input unchanged. Set OPENVIKING_AUTO_INDEX=1 only for environments whose administrator has preauthorized this processing.",
      })
    }

    const ignoreDirs = [
      ".git", ".knowledge-graph", "graphify-out", ".opencode", "node_modules", "dist", "build",
      "target", ".venv", "venv", "__pycache__",
    ].join(",")
    let pending: IndexBuildRecord = {
      root: targetRoot,
      repository,
      commit,
      started_at: new Date().toISOString(),
    }
    await saveIndexBuildRecord(pending, targetRoot, repository)
    let imported: JsonObject
    try {
      imported = await run([
        "add-resource", repository,
        "--to", targetRoot,
        "--ignore-dirs", ignoreDirs,
        "--processing-mode", "vectors_only",
        "--no-progress",
        "-o", "json",
      ])
    } catch (error) {
      const created = await run(["stat", targetRoot, "-o", "json"]).catch(() => undefined)
      if (!created) await saveIndexBuildRecord(undefined, targetRoot, repository)
      return compact({
        status: created ? "INDEX_BUILDING" : "INDEX_CREATE_FAILED",
        action: "create",
        root: targetRoot,
        ...(useDeterministicNamespace ? { redirected_from: root, deterministic_namespace: true } : {}),
        repository,
        exists: Boolean(created),
        managed: false,
        locked: created?.result?.isLocked === true,
        build: pending,
        reason: (error instanceof Error ? error.message : String(error)).split("\n")[0],
        required_next_tool: created ? "ov_index_repository" : undefined,
        required_next_input: created ? { root: targetRoot, action: "resume", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 } : undefined,
        directive: created
          ? "The import request timed out after creating the root. Resume the recorded build; do not submit a second import."
          : "The import failed before the destination was created. Inspect OpenViking health, then retry the original create input.",
      })
    }
    const taskId = String(imported?.result?.task_id ?? imported?.task_id ?? "") || undefined
    pending = { ...pending, task_id: taskId }
    await saveIndexBuildRecord(pending, targetRoot, repository)
    const created = await run(["stat", targetRoot, "-o", "json"]).catch(() => undefined)
    const task = await indexTaskSnapshot(targetRoot, taskId)
    return compact({
      status: "INDEX_BUILDING",
      action: "create",
      root: targetRoot,
      ...(useDeterministicNamespace ? { redirected_from: root, deterministic_namespace: true } : {}),
      repository,
      exists: Boolean(created),
      managed: false,
      locked: created?.result?.isLocked === true,
      processing_mode: "vectors_only",
      build: pending,
      task,
      import_result: imported,
      required_next_tool: "ov_index_repository",
      required_next_input: { root: targetRoot, action: "resume", wait_timeout_seconds: args.wait_timeout_seconds ?? 600 },
      directive: "The vectors-only repository import started asynchronously. Retry required_next_input until the root unlocks; resume will then write SOURCE_CONTEXT_META.json. Do not start another import.",
    })
  },
})

export const graph_repository = tool({
  description: "Inspect/create/incrementally update the local Graphify graph. Never installs Graphify; create/update require explicit repository-write authorization.",
  args: {
    action: tool.schema
      .enum(["inspect", "create", "update", "status"])
      .default("inspect")
      .describe("inspect/status are read-only; create builds a missing canonical graph; update uses compatible changed-path rebuilding"),
    changed_paths: tool.schema
      .array(tool.schema.string().min(1))
      .max(200)
      .default([])
      .describe("Changed/added/deleted repository-relative code paths; empty uses preflight relevant_changed_paths"),
    wait_timeout_seconds: tool.schema
      .number()
      .int()
      .min(30)
      .max(1800)
      .default(600),
    confirm_repository_write: tool.schema
      .boolean()
      .default(false)
      .describe("True only when the current user explicitly authorizes graph writes; analysis, graph eligibility and graph_mode=required do not authorize them."),
  },
  async execute(args, context) {
    const repository = path.resolve(context.worktree)
    const graphPath = await resolveGraphPath(context)
    const canonicalGraphPath = path.resolve(repository, "graphify-out", "graph.json")
    const graphify = graphifyAvailability()
    const preflight = await graphPreflight(context)

    if (preflight.available === true && (preflight.commit_match === true || args.action !== "update")) {
      const changedPaths = preflight.manifest_snapshot?.relevant_changed_paths ?? []
      return compact({
        status: preflight.commit_match === true ? "GRAPH_PRESENT" : "GRAPH_STALE",
        action: args.action,
        repository,
        graph_path: graphPath,
        graphify,
        preflight,
        ...(preflight.commit_match === false && changedPaths.length
          ? {
              eligible_changed_paths: changedPaths,
              fallback_graph_mode: "off",
            }
          : {}),
        directive: preflight.commit_match === true
          ? "A fresh repository graph is available. Continue the eligible graph route."
          : changedPaths.length
            ? "The graph is stale and changed code paths were detected. Continue with graph_mode=off unless the user explicitly authorizes updating repository graph artifacts; only then call action=update with eligible_changed_paths and confirm_repository_write=true. Never run a full rebuild."
            : "The graph exists but freshness is unproven and no safe changed-path set was derived. Continue with graph_mode=off; do not substitute a full rebuild.",
      })
    }

    if (graphify.installed !== true) {
      return compact({
        status: "GRAPHIFY_NOT_INSTALLED",
        action: args.action,
        repository,
        graph_path: graphPath,
        graphify,
        graph_available: false,
        fallback_graph_mode: "off",
        directive: "Graphify is not installed. Do not install it from this SKILL route; continue the same request through the no-graph path with graph_mode=off.",
      })
    }

    if (!sameNativePath(graphPath, canonicalGraphPath)) {
      return compact({
        status: "GRAPH_CREATE_UNSUPPORTED_PATH",
        action: args.action,
        repository,
        graph_path: graphPath,
        canonical_graph_path: canonicalGraphPath,
        graphify,
        graph_available: false,
        fallback_graph_mode: "off",
        directive: "The configured custom graph is missing and automatic creation is limited to the canonical repository-local graphify-out/graph.json. Preserve the configured destination and continue with graph_mode=off or build it explicitly outside this tool.",
      })
    }

    const capability = await graphifyCapability(repository)
    if (capability.compatible !== true) {
      return compact({
        status: "GRAPHIFY_INCOMPATIBLE",
        action: args.action,
        repository,
        graph_path: graphPath,
        graphify: { ...graphify, capability },
        graph_available: false,
        fallback_graph_mode: "off",
        directive: "The installed Graphify CLI does not prove support for extract, --code-only, and --out/--output. Do not attempt graph creation or install/upgrade it from this SKILL route; continue with graph_mode=off.",
      })
    }

    if (args.action === "update") {
      const requested = (args.changed_paths ?? []).map((value) => value.trim().replace(/\\/g, "/").replace(/^\.\//, ""))
      const detected = preflight.manifest_snapshot?.relevant_changed_paths ?? []
      const changedPaths = [...new Set((requested.length ? requested : detected).filter(Boolean))]
      const unsafe = changedPaths.filter((value) => path.isAbsolute(value) || value.split("/").includes("..") || FRESHNESS_IGNORE.some((prefix) => value.startsWith(prefix)))
      if (!changedPaths.length || unsafe.length) {
        return compact({
          status: "GRAPH_UPDATE_CHANGES_REQUIRED",
          action: "update",
          repository,
          changed_paths: changedPaths,
          unsafe_paths: unsafe,
          fallback_graph_mode: "off",
          directive: "Incremental update requires a non-empty safe set of repository-relative changed code paths. Continue with graph_mode=off; never replace this with a full rebuild.",
        })
      }
      const authorization = graphMutationAuthorization("update", args.confirm_repository_write === true)
      if (!authorization.authorized) {
        return compact({
          status: "GRAPH_UPDATE_CONFIRMATION_REQUIRED",
          action: "update",
          repository,
          graph_path: graphPath,
          changed_paths: changedPaths,
          mutation_authorization: authorization,
          graph_available: false,
          fallback_graph_mode: "off",
          proposed_next_tool: "ov_graph_repository",
          proposed_next_input: { action: "update", changed_paths: changedPaths, wait_timeout_seconds: args.wait_timeout_seconds ?? 600, confirm_repository_write: true },
          directive: "Updating the graph writes repository-local artifacts. Continue with graph_mode=off unless the current user request explicitly authorizes that write; only after authorization call proposed_next_input unchanged.",
        })
      }
      const timeoutSeconds = args.wait_timeout_seconds ?? 600
      const update = await runGraphifyIncremental(repository, changedPaths, timeoutSeconds * 1000)
      graphCache.delete(graphPath)
      graphInFlight.delete(graphPath)
      const completed = await graphPreflight(context)
      if (update.ok !== true) {
        return compact({
          status: String(update.reason ?? "GRAPH_UPDATE_FAILED"),
          action: "update",
          repository,
          graph_path: graphPath,
          changed_paths: changedPaths,
          update,
          preflight: completed,
          fallback_graph_mode: "off",
          directive: "Incremental update did not complete safely. The adapter never falls back to full rebuild; continue with graph_mode=off and inspect the returned reason.",
        })
      }
      return compact({
        status: completed.commit_match === true ? "GRAPH_UPDATED" : "GRAPH_UPDATED_UNVERIFIED",
        action: "update",
        repository,
        graph_path: graphPath,
        changed_paths: changedPaths,
        update,
        preflight: completed,
        fallback_graph_mode: completed.commit_match === true ? undefined : "off",
        directive: completed.commit_match === true
          ? "The changed-path code graph update passed unchanged-node ID stability and freshness checks. Continue the graph route; failed files are excluded and logged."
          : "The changed-path update completed but freshness remains unproven. Continue with graph_mode=off and inspect the update log.",
      })
    }

    if (args.action !== "create") {
      return compact({
        status: "GRAPH_MISSING",
        action: args.action,
        repository,
        graph_path: graphPath,
        graphify: { ...graphify, capability },
        graph_available: false,
        fallback_graph_mode: "off",
        creation_available: true,
        directive: "Graphify is installed but the repository graph is missing. Continue with graph_mode=off. Only when the current user request explicitly authorizes creating repository graph artifacts may you call action=create with confirm_repository_write=true.",
      })
    }

    const authorization = graphMutationAuthorization("create", args.confirm_repository_write === true)
    if (!authorization.authorized) {
      return compact({
        status: "GRAPH_CREATE_CONFIRMATION_REQUIRED",
        action: "create",
        repository,
        graph_path: graphPath,
        mutation_authorization: authorization,
        graph_available: false,
        fallback_graph_mode: "off",
        proposed_next_tool: "ov_graph_repository",
        proposed_next_input: { action: "create", wait_timeout_seconds: args.wait_timeout_seconds ?? 600, confirm_repository_write: true },
        directive: "Creating the graph writes repository-local artifacts. Continue with graph_mode=off unless the current user request explicitly authorizes that write; only after authorization call proposed_next_input unchanged.",
      })
    }

    const timeoutSeconds = args.wait_timeout_seconds ?? 600
    const build = await runGraphify(
      ["extract", repository, "--code-only", "--out", repository],
      repository,
      timeoutSeconds * 1000,
    )
    const completed = await graphPreflight(context)
    if (build.ok !== true || completed.available !== true) {
      return compact({
        status: "GRAPH_CREATE_FAILED",
        action: "create",
        repository,
        graph_path: graphPath,
        graphify: { ...graphify, capability },
        graph_available: completed.available === true,
        build,
        preflight: completed,
        fallback_graph_mode: "off",
        directive: "Graphify did not produce a usable graph. Continue through the no-graph path; do not retry creation in a loop.",
      })
    }
    return compact({
      status: completed.commit_match === true ? "GRAPH_CREATED" : "GRAPH_CREATED_UNVERIFIED",
      action: "create",
      repository,
      graph_path: graphPath,
      graphify: { ...graphify, capability },
      graph_available: true,
      build,
      preflight: completed,
      directive: completed.commit_match === true
        ? "The canonical code-only graph was created and freshness passed. Start a new eligible retrieval route."
        : "The graph was created, but freshness could not be proven. Continue with graph_mode=off unless the graph metadata is repaired explicitly.",
    })
  },
})

export const map = tool({
  description: "Map up to five OpenViking directories in one call. Call once per session; use ov_grep instead of recursive listing.",
  args: {
    roots: tool.schema
      .array(tool.schema.string())
      .min(1)
      .max(5)
      .default([DEFAULT_ROOT])
      .describe("One to five Viking directory URIs to list together"),
  },
  async execute(args, context) {
    const stateBefore = getState(context)
    const routingGate = discoveryRoutingGate(context, "ov_map")
    if (routingGate) return routingGate
    const roots = args.roots?.length ? args.roots : [DEFAULT_ROOT]
    const sourceRoot = stateBefore.sourceRoot
    if (sourceRoot) {
      const invalidRoot = roots.find(
        (root: string) => root.replace(/\/$/, "") !== sourceRoot && !root.startsWith(`${sourceRoot}/`),
      )
      if (invalidRoot) {
        throw new Error(`OpenViking session is bound to ${sourceRoot}; refusing map root ${invalidRoot}`)
      }
    }
    const cachedMaps = stateBefore.startupMaps
    if (cachedMaps?.length && roots.every((root: string) => cachedMaps.some((item) => item.root === root))) {
      return compact({
        maps: roots.map((root: string) => cachedMaps.find((item) => item.root === root)),
        errors: [],
        cached_from: "ov_begin",
        directive: "Continue to ov_symbols; do not repeat startup mapping.",
        _budget: noChargeBudget(stateBefore, "map"),
      })
    }
    if (stateBefore.usage.map >= PROFILE_LIMITS[stateBefore.profile].map) {
      return compact({
        maps: [],
        skipped: roots.map((root: string) => ({ root, reason: "directory map already used in this session" })),
        directive: "Do not map again. Use exact search, the optional one-hop graph, or bounded source windows.",
        _budget: noChargeBudget(stateBefore, "map"),
      })
    }
    const budget = consumeBudget(context, "map")
    const results = await mapSnapshots(roots)
    const maps = results.filter((result) => !result.error)
    const errors = results.filter((result) => result.error)
    if (!maps.length) refundBudget(context, "map")
    const state = getState(context)
    return compact({
      maps,
      errors,
      _budget: maps.length
        ? budget
        : { ...budget, charged: 0, used: state.usage.map, remaining: PROFILE_LIMITS[state.profile].map - state.usage.map },
    })
  },
})

function normalizeRelativeScopePath(raw: string): string | undefined {
  const normalized = raw.trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "")
  if (!normalized || normalized === ".") return ""
  if (/[:\0\r\n]/.test(normalized) || normalized.split("/").some((part) => !part || part === "." || part === "..")) {
    return undefined
  }
  return normalized
}

function globToRegExp(glob: string): RegExp {
  const cleaned = glob.trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "")
  let regex = "^"
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]
    if (ch === "*" && cleaned[i + 1] === "*" && cleaned[i + 2] === "/") {
      regex += "(?:.*/)?"
      i += 2
    } else if (ch === "*") {
      regex += cleaned[i + 1] === "*" ? (i += 1, ".*") : "[^/]*"
    } else if (ch === "?") {
      regex += "[^/]"
    } else if (/[\\^$.|+()[\]{}]/.test(ch)) {
      regex += `\\${ch}`
    } else {
      regex += ch
    }
  }
  return new RegExp(`${regex}$`)
}

export const grep = tool({
  description: "Literal source search, not identity/relationship resolution. Regex/glob-like input is rejected without charge unless force_literal is intentional.",
  args: {
    root: tool.schema.string().default("").describe(sourceRootDescription + "; omit to reuse session root or inspect the repository"),
    scope_uri: tool.schema.string().optional().describe("Optional exact descendant file URI used to constrain the literal search"),
    path: tool.schema.string().optional().describe("Optional repository-relative file or directory path; mapped to scope_uri under root when scope_uri is omitted"),
    include: tool.schema.string().optional().describe("Optional repository-relative file path or filename glob filter (e.g. '*.py' or 'prisma/schema.prisma')"),
    glob: tool.schema.string().optional().describe("Optional compatibility alias for include (repository-relative file path or filename glob filter)"),
    pattern: tool.schema.string().min(1).describe("Literal source substring, including a name, import, call, or declaration text"),
    limit: tool.schema.number().int().min(1).max(12).default(12),
    force_literal: tool.schema
      .boolean()
      .default(false)
      .describe("After shape rejection, confirm symbol/regex/glob-like characters are intentional literals"),
  },
  async execute(args, context) {
    let resolvedRoot = (args.root ?? "").trim()
    if (!resolvedRoot) {
      const existingState = sessions.get(sessionID(context))
      if (existingState?.sourceRoot) {
        resolvedRoot = existingState.sourceRoot
      } else {
        const inspected = parseToolOutput(await index_repository.execute({
          action: "inspect", root: DEFAULT_ROOT, wait_timeout_seconds: 600, confirm_external_processing: false,
        }, context))
        if (inspected.status !== "INDEX_PRESENT") return compact({ ...inspected, route_stage: "index-inspection" })
        resolvedRoot = String(inspected.root)
      }
    }
    bindRoot(context, resolvedRoot)
    const routingGate = discoveryRoutingGate(context, "ov_grep")
    if (routingGate) return routingGate
    const stateBefore = getState(context)
    const legacyLiteralRouting = legacyAgentControlsEnabled() || stateBefore.artifactMode
    const queryDiagnostic = diagnoseGrepPattern(args.pattern, args.force_literal ?? false, legacyLiteralRouting)
    if (queryDiagnostic.decision !== "allow") {
      return compact({
        pattern: args.pattern,
        matches: [],
        count: 0,
        query_guard: queryDiagnostic,
        required_next_tool: queryDiagnostic.suggested_tool,
        required_next_input: queryDiagnostic.suggested_tool === "ov_symbols"
          ? { root: resolvedRoot, symbols: [queryDiagnostic.suggested_symbol] }
          : undefined,
        directive: queryDiagnostic.decision === "redirect"
          ? "Use required_next_tool for this known symbol. This redirect consumed no grep budget."
          : "Rewrite the query as one or more exact literals, choose the suggested tool, or set force_literal=true only when the metacharacters are intended source text. This rejection consumed no grep budget.",
        _budget: noChargeBudget(stateBefore, "grep"),
      })
    }
    const declarationIdentifier = declarationQueryIdentifier(args.pattern)
    if (declarationIdentifier && stateBefore.exactDefinitionIdentifiers.has(declarationIdentifier)) {
      recordSearch(context, args.pattern)
      return compact({
        pattern: args.pattern,
        matches: [],
        count: 0,
        skipped: [{
          pattern: args.pattern,
          reason: "exact definition was already returned by ov_symbols",
        }],
        directive: "Reuse the earlier ov_symbols definition or its suggested source window; do not spend another exact-search call.",
        _budget: noChargeBudget(stateBefore, "grep"),
      })
    }
    const limit = Math.min(args.limit ?? 12, 12)
    const normalizedRoot = resolvedRoot.replace(/\/$/, "")
    let scopeUri = args.scope_uri?.trim()
    const rawPath = args.path?.trim()
    if (!scopeUri && rawPath) {
      const rel = normalizeRelativeScopePath(rawPath)
      if (rel === undefined) {
        throw new Error(`ov_grep path must be a safe repository-relative path: ${rawPath}`)
      }
      scopeUri = rel ? `${normalizedRoot}/${rel}` : normalizedRoot
    }
    const rawInclude = (args.include ?? args.glob)?.trim()
    let includeRegex: RegExp | undefined
    let includeMatchBasename = false
    if (rawInclude) {
      if (/[*?[\]{}]/.test(rawInclude)) {
        includeRegex = globToRegExp(rawInclude)
        includeMatchBasename = !rawInclude.replaceAll("\\", "/").includes("/")
      } else {
        const rel = normalizeRelativeScopePath(rawInclude)
        if (rel === undefined) {
          throw new Error(`ov_grep include must be a safe repository-relative path or glob: ${rawInclude}`)
        }
        if (!scopeUri) scopeUri = rel ? `${normalizedRoot}/${rel}` : normalizedRoot
      }
    }
    if (scopeUri && scopeUri !== normalizedRoot && !scopeUri.startsWith(`${normalizedRoot}/`)) {
      throw new Error(`ov_grep scope_uri must be ${resolvedRoot} or one of its descendants`)
    }
    const budget = consumeBudget(context, "grep")
    recordSearch(context, args.pattern)
    let data: JsonObject
    try {
      data = await run(["grep", regexLiteral(args.pattern), "-u", scopeUri ?? resolvedRoot, "-n", String(limit), "-o", "json"])
    } catch (error) {
      refundBudget(context, "grep")
      throw error
    }
    const result = data?.result ?? {}
    const rawMatches = Array.isArray(result.matches) ? result.matches : []
    const matchesWithCitations = await Promise.all(rawMatches.map(async (match: JsonObject) => ({
      ...match,
      ...(await repositoryCitation(String(match.uri ?? ""), resolvedRoot, context?.worktree)),
    })))
    const matches = includeRegex
      ? matchesWithCitations.filter((match: JsonObject) => {
          const repoPath = String(match.repository_path ?? "").replaceAll("\\", "/")
          if (!repoPath) return false
          return includeRegex!.test(includeMatchBasename ? path.posix.basename(repoPath) : repoPath)
        })
      : matchesWithCitations
    recordExactIdentifiers(context, matches.map((match: JsonObject) => match.content))
    recordEvidence(
      context,
      matches.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
      args.pattern,
    )
    return compact({
      pattern: args.pattern,
      scope_uri: scopeUri,
      ...(rawInclude ? { include: rawInclude } : {}),
      query_advisory: queryDiagnostic.advisory,
      matches: matches.map((match: JsonObject) => ({
        uri: match.uri,
        repository_path: match.repository_path,
        citation_status: match.citation_status,
        backend_path: match.backend_path,
        line: match.line,
        content: String(match.content ?? "").slice(0, 240),
        evidence_type: "source-match",
      })),
      count: includeRegex ? matches.length : (result.count ?? matches.length),
      files_scanned: result.files_scanned,
      _budget: budget,
    })
  },
})

// Internal handoff only: a semantic definition is a name in its selected file,
// not an authorization to resolve that name against an unrelated global hit.
// Filename guesses carry no declaration identity and keep ordinary lookup.
type ConceptDefinitionSource = { symbol: string; uri: string; origin: "definition" | "filename" }
const CALLER_SEARCH_LIMIT = 24
type CallerSearchSample = { pattern: string; root: string; matches?: JsonObject[] }

// Plugin callers use the declared two-argument tool contract. Only the internal
// composite supplies this optional implementation parameter; it is not an
// Agent-configurable search scope or a new public tool argument.
function executeSourceSelected(entry: { execute: (...inputs: any[]) => Promise<unknown> },
  args: JsonObject, context: unknown, sources: readonly ConceptDefinitionSource[], callerSearch?: CallerSearchSample) {
  return entry.execute(args, context, sources, callerSearch)
}

export const symbols = tool({
  description: "Navigate exact symbols: definitions/imports/usages/tests. One grep unit per distinct symbol; skip over-budget symbols without failing the batch.",
  args: {
    root: tool.schema.string().describe(sourceRootDescription),
    symbols: tool.schema.array(tool.schema.string().min(1)).min(1).max(9)
      .describe("Source-declared identifiers. A displayed owner/member name is not necessarily a declaration lookup key; retain actual source qualification and owner/file context, without inventing or stripping qualification."),
    per_symbol_limit: tool.schema
      .number()
      .int()
      .min(1)
      .max(6)
      .default(2)
      .describe("Per-category candidate cap before the total cap"),
    max_total_per_symbol: tool.schema
      .number()
      .int()
      .min(4)
      .max(12)
      .default(8)
      .describe("Total candidate cap per symbol"),
  },
  async execute(args, context, definitionSources: readonly ConceptDefinitionSource[] = [], callerSearch?: CallerSearchSample) {
    bindRoot(context, args.root)
    const routingGate = discoveryRoutingGate(context, "ov_symbols")
    if (routingGate) return routingGate
    const uniqueSymbols = new Map<string, string>()
    for (const value of args.symbols) {
      const symbol = value.trim()
      if (symbol && !uniqueSymbols.has(symbol.toLowerCase())) uniqueSymbols.set(symbol.toLowerCase(), symbol)
    }
    const requestedSymbols = [...uniqueSymbols.values()]
    const stateBefore = getState(context)
    const remainingBefore = PROFILE_LIMITS[stateBefore.profile].grep - stateBefore.usage.grep
    const executableSymbols = requestedSymbols.slice(0, Math.max(0, remainingBefore))
    const skipped = requestedSymbols.slice(executableSymbols.length).map((symbol) => ({
      symbol,
      reason: "insufficient remaining grep budget",
    }))
    if (!executableSymbols.length) {
      return compact({
        results: [],
        errors: [],
        skipped,
        directive: stateBefore.artifactMode || legacyAgentControlsEnabled()
          ? "No symbol was queried. Finalize current evidence or report the unresolved required topics."
          : retrievalEvidenceDirective("NO_SYMBOL_QUERIED", "No nonblank symbol fit this session's remaining grep budget; no new symbol evidence was obtained."),
        _budget: budgetSnapshot(stateBefore),
      })
    }
    const reserved = reserveBudget(context, "grep", executableSymbols.length)
    const perSymbolLimit = Math.min(args.per_symbol_limit ?? 2, 6)
    const maxTotalPerSymbol = Math.min(args.max_total_per_symbol ?? 8, 12)
    // Test-heavy symbols can push production usages past the first 32 grep hits.
    // Keep the Agent-facing response compact while retaining enough relation
    // candidates for general retrieval and focused impact ranking.
    const backendLimit = ["code-retrieval", "change-impact"].includes(stateBefore.task)
      ? 50
      : Math.min(50, Math.max(32, perSymbolLimit * 8))
    const qualifiedPreflight = context?.[COMPOSITE_ROUTING] === true
      && executableSymbols.length === 1 && qualifiedMethodName.test(executableSymbols[0])
      && stateBefore.task === "code-retrieval" && stateBefore.graphMode !== "off"
      && !stateBefore.artifactMode && !legacyAgentControlsEnabled()
      && stateBefore.startupFreshness?.root === args.root && stateBefore.startupFreshness?.fresh === true
      ? await graphPreflight(context) : undefined
    const queried = await Promise.all(
      executableSymbols.map(async (symbol) => {
        recordSearch(context, symbol)
        try {
          const sourceUris = [...new Set(definitionSources
            .filter((item) => item.origin === "definition" && item.symbol.toLowerCase() === symbol.toLowerCase())
            .map((item) => item.uri))]
          if (sourceUris.length > 1) throw new Error("Conflicting semantic definition files; identity remains unresolved")
          const sourceUri = sourceUris[0]
          const qualifiedDefinition = !sourceUri && qualifiedPreflight
            ? await graphQualifiedDefinition(symbol, args.root, context.worktree, qualifiedPreflight) : undefined
          if (sourceUri && (!sourceUri.startsWith(`${args.root.replace(/\/$/, "")}/`)
            || sourceUri.slice(args.root.replace(/\/$/, "").length + 1).split("/")
              .some((part) => [".", ".."].includes(decodeURIComponent(part)) || /[\\\u0000]/.test(part)))) {
            throw new Error("Semantic definition file is outside the bound source root")
          }
          let usedBroadFallback = false
          const searchUri = sourceUri ?? args.root
          let data = await run(["grep", symbol, "-u", searchUri, "-n", String(backendLimit), "-o", "json"])
          let raw = Array.isArray(data?.result?.matches) ? data.result.matches : []
          if (sourceUri && raw.length === 0) {
            usedBroadFallback = true
            data = await run(["grep", symbol, "-u", args.root, "-n", String(backendLimit), "-o", "json"])
            raw = Array.isArray(data?.result?.matches) ? data.result.matches : []
          }
          if (backendLimit < 50 && raw.length >= backendLimit) {
            data = await run(["grep", symbol, "-u", usedBroadFallback ? args.root : searchUri, "-n", "50", "-o", "json"])
            raw = Array.isArray(data?.result?.matches) ? data.result.matches : []
          }
          const inScope = (match: JsonObject) => !sourceUri || usedBroadFallback || match.uri === sourceUri
          // Reuse only results below the smaller inventory cap. A capped
          // request can select different rows. Keep this sample request-local
          // and capture before categorization or the worktree fallback.
          if (callerSearch?.pattern === symbol && searchUri === callerSearch.root
            && backendLimit >= CALLER_SEARCH_LIMIT && raw.length < CALLER_SEARCH_LIMIT && Array.isArray(data?.result?.matches)) {
            callerSearch.matches = raw
          }
          // Count before filtering: an out-of-scope or capped backend response
          // cannot establish a complete file search merely by losing rows.
          let exactSearchComplete = raw.length < Math.min(backendLimit, 32) && raw.every(inScope)
          raw = raw.filter(inScope)
          raw = await Promise.all(raw.map(async (match: JsonObject) => ({
            ...match,
            ...(await repositoryCitation(String(match.uri ?? ""), args.root, context?.worktree)),
          })))
          if (!exactSearchComplete && context?.worktree) {
            try {
              const sourceCitation = sourceUri ? await repositoryCitation(sourceUri, args.root, context.worktree) : undefined
              const sourcePath = sourceCitation?.repository_path
              if (sourceUri && !sourcePath) throw new Error("No verified local path for scoped fallback")
              const proc = Bun.spawn(
                ["git", "-C", context.worktree, "grep", "-n", "-F", "--untracked", "--exclude-standard", "-e", symbol, "--",
                  ...(sourceUri ? [`:(literal)${sourcePath}`] : [".", ":(exclude)graphify-out/**", ":(exclude).knowledge-graph/**"])],
                { stdout: "pipe", stderr: "pipe" },
              )
              const [stdout, _stderr, exitCode] = await Promise.all([
                new Response(proc.stdout).text(),
                new Response(proc.stderr).text(),
                proc.exited,
              ])
              if (exitCode === 0 || exitCode === 1) {
                const rows = stdout.split(/\r?\n/).filter(Boolean)
                const parsedRows = rows.flatMap((line) => {
                  const match = line.match(/^(.+?):(\d+):(.*)$/)
                  if (!match) return []
                  const repositoryPath = match[1].replace(/\\/g, "/").replace(/^\.\//, "")
                  if (sourceUri && repositoryPath !== sourcePath) return []
                  const uri = sourceUri ?? `${args.root}/${repositoryPath}`
                  return [{ uri, line: Number(match[2]), content: match[3], repository_path: repositoryPath }]
                })
                const localRows = await Promise.all(selectSymbolSearchRows(parsedRows, symbol, 200)
                  .map(async (match) => ({ ...match, ...(await repositoryCitation(match.uri, args.root, context.worktree)) })))
                raw = [...raw, ...localRows].filter((item, index, rows) =>
                  rows.findIndex((other) => other.uri === item.uri && other.line === item.line && other.content === item.content) === index,
                )
                exactSearchComplete = rows.length <= 200 && (!sourceUri || parsedRows.length === rows.length)
              }
            } catch {
              exactSearchComplete = false
            }
          }
          // Follow only explicit one-hop local aliases. This closes a common
          // caller blind spot without turning symbol lookup into graph expansion.
          const aliases = simpleLocalSymbolAliases(raw, symbol)
          const aliasScans = await Promise.all(aliases.map(async ({ alias, uri }) => {
            try {
              const aliasData = await run(["grep", alias, "-u", searchUri, "-n", "32", "-o", "json"])
              const aliasRaw = Array.isArray(aliasData?.result?.matches) ? aliasData.result.matches : []
              const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
              const directCall = new RegExp(`\\b${escapedAlias}\\s*\\(`)
              const usageCandidates = aliasRaw
                .filter((match: JsonObject) => String(match.uri ?? "") === uri)
                .filter((match: JsonObject) => directCall.test(String(match.content ?? "")))
                .filter((match: JsonObject) => classifySymbolMatch(String(match.uri ?? ""), String(match.content ?? "")) === "usage")
              const usages = await Promise.all(usageCandidates
                .slice(0, 6)
                .map(async (match: JsonObject) => ({
                  ...compactSymbolHit({
                    ...match,
                    ...(await repositoryCitation(String(match.uri ?? ""), args.root, context?.worktree)),
                  }),
                  alias,
                  alias_of: symbol,
                  relationship: "call-text-through-local-alias-candidate",
                })))
              return { alias, uri, raw_match_count: aliasRaw.length, search_complete: aliasRaw.length < 32,
                usage_candidates_complete: usageCandidates.length === usages.length, usages }
            } catch {
              return { alias, uri, raw_match_count: 0, search_complete: false, usage_candidates_complete: false, usages: [] }
            }
          }))
          const aliasUsages = aliasScans.flatMap((scan) => scan.usages)
          const grouped: Record<string, JsonObject[]> = { definition: [], import: [], usage: [], test: [] }
          for (const match of raw) {
            const kind = classifySymbolMatch(String(match.uri ?? ""), String(match.content ?? ""))
            // The semantic scanner already selected this exact declaration
            // name. A substring match in another local binding or a longer
            // declaration is not a replacement identity, even in that file.
            if (sourceUri && kind === "definition"
              && definitionName(String(match.content ?? ""), String(match.uri ?? ""))?.toLowerCase() !== symbol.toLowerCase()) continue
            grouped[kind].push(match)
          }
          if (qualifiedDefinition) grouped.definition = [qualifiedDefinition]
          grouped.definition.sort((left, right) => {
            const definitionPriority = (match: JsonObject) => {
              const name = definitionName(String(match.content ?? ""), String(match.uri ?? ""))?.toLowerCase() ?? ""
              if (name === symbol.toLowerCase()) return 2
              if (symbol.length >= 4 && name.startsWith(symbol.toLowerCase())) return 1
              return 0
            }
            return definitionPriority(right) - definitionPriority(left)
          })
          const exactDefinitions = qualifiedDefinition ? [qualifiedDefinition] : grouped.definition.filter(
            (match) => definitionName(String(match.content ?? ""), String(match.uri ?? ""))?.toLowerCase() === symbol.toLowerCase(),
          )
          const prefixDefinitions = !sourceUri && exactDefinitions.length === 0 && symbol.length >= 4
            ? grouped.definition.filter((match) =>
                definitionName(String(match.content ?? ""), String(match.uri ?? ""))?.toLowerCase().startsWith(symbol.toLowerCase()),
              )
            : []
          const resolvedDefinitions = exactDefinitions.length > 0
            ? exactDefinitions
            : prefixDefinitions.length === 1
              ? prefixDefinitions
              : []
          const resolvedSymbol = !qualifiedDefinition && resolvedDefinitions.length === 1
            ? definitionName(String(resolvedDefinitions[0].content ?? ""), String(resolvedDefinitions[0].uri ?? "")) ?? symbol
            : symbol
          const resolution = exactDefinitions.length > 0
            ? "exact"
            : resolvedDefinitions.length === 1
              ? "unique-prefix"
              : "unresolved"
          const definitionUris = resolvedDefinitions.map((match) => String(match.uri ?? ""))
          grouped.test = grouped.test
            .map((match) => ({ match, ranked: rankDirectTest(match, resolvedSymbol, definitionUris) }))
            .sort((left, right) => right.ranked.direct_test_score - left.ranked.direct_test_score
              || String(left.ranked.uri).localeCompare(String(right.ranked.uri))
              || Number(left.ranked.line) - Number(right.ranked.line))
            .map(({ match }) => match)
          grouped.usage = grouped.usage
            .map((match) => ({ match, ranked: rankImpactUsage(match, resolvedSymbol, stateBefore) }))
            .sort((left, right) => right.ranked.impact_score - left.ranked.impact_score
              || String(left.ranked.uri).localeCompare(String(right.ranked.uri))
              || Number(left.ranked.line) - Number(right.ranked.line))
            .map(({ match }) => match)
          const candidates: Record<string, JsonObject[]> = {
            definition: grouped.definition.slice(0, perSymbolLimit),
            test: grouped.test.slice(0, perSymbolLimit),
            import: grouped.import.slice(0, perSymbolLimit),
            usage: grouped.usage.slice(0, perSymbolLimit),
          }
          const selectedWithKind: Array<{ kind: string; match: JsonObject }> = []
          for (let index = 0; index < perSymbolLimit && selectedWithKind.length < maxTotalPerSymbol; index += 1) {
            for (const kind of ["definition", "test", "import", "usage"]) {
              const match = candidates[kind][index]
              if (match) selectedWithKind.push({ kind, match })
              if (selectedWithKind.length >= maxTotalPerSymbol) break
            }
          }
          const selected = selectedWithKind.map(({ match }) => compactSymbolHit(match))
          recordExactIdentifiers(context, selectedWithKind.map(({ match }) => match.content))
          const definitions = selectedWithKind.filter(({ kind }) => kind === "definition").map(({ match }) => compactSymbolHit(match))
          const tests = selectedWithKind
            .filter(({ kind }) => kind === "test")
            .map(({ match }) => rankDirectTest(match, resolvedSymbol, definitionUris))
          const imports = selectedWithKind.filter(({ kind }) => kind === "import").map(({ match }) => compactSymbolHit(match))
          const usages = selectedWithKind
            .filter(({ kind }) => kind === "usage")
            .map(({ match }) => rankImpactUsage(match, resolvedSymbol, stateBefore))
          const sourceCache = new Map<string, Promise<string>>()
          const withEnclosingDefinition = async (match: JsonObject) => {
            const repositoryPath = String(match.repository_path ?? "")
            const worktree = String(context?.worktree ?? "")
            if (!worktree || !repositoryPath.toLowerCase().endsWith(".py")) return match
            const absolute = path.resolve(worktree, repositoryPath)
            const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
            if (!absolute.toLowerCase().startsWith(rootPrefix)) return match
            try {
              if (!sourceCache.has(absolute)) sourceCache.set(absolute, readFile(absolute, "utf8"))
              const enclosing = enclosingPythonDefinition(await sourceCache.get(absolute)!, Number(match.line ?? 0))
              return enclosing ? { ...match, enclosing_definition: enclosing } : match
            } catch {
              return match
            }
          }
          const contextualUsages = await Promise.all(usages.map(withEnclosingDefinition))
          const contextualAliasUsages = await Promise.all(aliasUsages.map(withEnclosingDefinition))
          if (resolvedDefinitions.length === 1) {
            getState(context).exactDefinitionIdentifiers.add(normalizedGraphName(resolvedSymbol))
          }
          recordEvidence(
            context,
            selected.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
            resolvedSymbol,
          )
          recordEvidence(
            context,
            definitions.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
            `${resolvedSymbol} definition`,
          )
          recordEvidence(
            context,
            imports.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
            `${resolvedSymbol} import relationship`,
          )
          recordEvidence(
            context,
            contextualUsages.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
            // A usage is a symbol reference, not a resolved invocation. Keep
            // generic references from manufacturing call-topic provenance.
            `${resolvedSymbol} symbol reference`,
          )
          recordEvidence(
            context,
            contextualAliasUsages.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
            `${resolvedSymbol} local alias reference`,
          )
          recordEvidence(
            context,
            tests.filter((match: JsonObject) => match.repository_path).map((match: JsonObject) => ({ path: match.repository_path, line: match.line })),
            `${resolvedSymbol} test direct-test`,
          )
          const seenWindows = new Set<string>()
          const suggestedWindows = selected
            .map((match: JsonObject) => {
              const line = Number(match.line ?? 1)
              const key = `${match.uri}:${line}`
              if (!match.uri || seenWindows.has(key)) return null
              seenWindows.add(key)
              return { uri: match.uri, start: Math.max(1, line - 20), end: line + 60 }
            })
            .filter(Boolean)
            .slice(0, 4)
          const rankedImpactUsages = grouped.usage.slice(0, 3).map((match) => rankImpactUsage(match, resolvedSymbol, stateBefore))
          const nativeVerificationPlan = stateBefore.task === "change-impact"
            ? [
                definitions[0] ? symbolVerificationWindow(definitions[0], "definition") : null,
                ...rankedImpactUsages.map((match) => symbolVerificationWindow(match, "usage")),
                tests[0] ? symbolVerificationWindow(tests[0], "test") : null,
              ].filter(Boolean)
            : [
                definitions[0] ? symbolVerificationWindow(definitions[0], "definition") : null,
                usages[0] ? symbolVerificationWindow(usages[0], "usage") : null,
                tests[0] ? symbolVerificationWindow(tests[0], "test") : null,
              ].filter(Boolean)
          return {
            requested_symbol: symbol,
            ...(sourceUri ? { definition_source_uri: sourceUri } : {}),
            symbol: resolvedSymbol,
            resolution,
            exact_definition_count: exactDefinitions.length,
            resolved_definition_count: resolvedDefinitions.length,
            definitions,
            imports,
            usages: contextualUsages,
            alias_usages: contextualAliasUsages,
            alias_scans: aliasScans.map(({ usages: _usages, ...scan }) => scan),
            tests,
            nearest_direct_test: tests[0] ?? null,
            ranked_impact_usages: rankedImpactUsages,
            native_verification_plan: nativeVerificationPlan,
            suggested_windows: suggestedWindows,
            raw_match_count: raw.length,
            // Current OpenViking grep responses can cap at 32 even when a
            // larger requested limit is accepted. Never claim completeness at
            // that observed backend ceiling.
            exact_search_complete: exactSearchComplete,
            // Backend search completion does not imply that all usage
            // candidates survived category, total-output or alias caps.
            usage_candidates_complete: exactSearchComplete
              && grouped.usage.length === contextualUsages.length
              && aliasScans.every((scan) => scan.search_complete && scan.usage_candidates_complete),
            returned_match_count: selected.length,
            alias_usage_count: aliasUsages.length,
            omitted_by_total_cap: Math.max(
              0,
              Object.values(candidates).reduce((sum, rows) => sum + rows.length, 0) - selected.length,
            ),
          }
        } catch (error) {
          return { symbol, error: error instanceof Error ? error.message.split("\n")[0] : String(error) }
        }
      }),
    )
    const errors = queried.filter((item) => "error" in item)
    if (errors.length) refundBudget(context, "grep", errors.length)
    const state = getState(context)
    const successful = queried.filter((item) => !("error" in item)) as JsonObject[]
    const uniqueAnchors = successful.filter((item) => item.resolved_definition_count === 1).map((item) => String(item.symbol))
    for (const item of queried as JsonObject[]) {
      state.graphAnchorDefinitions.delete(normalizedGraphName(String(item.requested_symbol ?? item.symbol)))
      if (item.resolved_definition_count === 1 && item.definitions?.[0]) {
        state.graphAnchorDefinitions.set(normalizedGraphName(String(item.symbol)), item.definitions[0])
      }
    }
    const nativePlan = successful
      .flatMap((item) => item.native_verification_plan ?? [])
      .filter((item, index, rows) => rows.findIndex((other) => other.uri === item.uri && other.start === item.start && other.end === item.end) === index)
      .slice(0, 5)
    const fastPathEligible = state.task === "change-impact"
      && successful.length === 1
      && uniqueAnchors.length === 1
      && nativePlan.length === 5
      && (successful[0]?.ranked_impact_usages?.length ?? 0) >= 3
      && Boolean(successful[0]?.nearest_direct_test)
    const responseResults = successful.map((item) => ({
      requested_symbol: item.requested_symbol,
      ...(item.definition_source_uri ? { definition_source_uri: item.definition_source_uri } : {}),
      symbol: item.symbol,
      resolution: item.resolution,
      exact_definition_count: item.exact_definition_count,
      resolved_definition_count: item.resolved_definition_count,
      definitions: item.definitions,
      imports: item.imports,
      usages: Array.isArray(item.usages) ? item.usages.map(compactRankedUsage) : [],
      alias_usages: item.alias_usages,
      alias_usage_count: item.alias_usage_count,
      alias_scans: item.alias_scans,
      tests: Array.isArray(item.tests) ? item.tests.map(compactRankedTest) : [],
      raw_match_count: item.raw_match_count,
      exact_search_complete: item.exact_search_complete,
      usage_candidates_complete: item.usage_candidates_complete,
      returned_match_count: item.returned_match_count,
      omitted_by_total_cap: item.omitted_by_total_cap,
    }))
    const requiredGraphSatisfied = state.graphMode === "required" && state.graphPlanCompleted
    const graphCandidate = !requiredGraphSatisfied && uniqueAnchors.length > 0
    const objectiveAllowsGraph = state.graphMode === "required" || state.routingObjective !== "speed" || !fastPathEligible
    const routeEligible = graphCandidate && objectiveAllowsGraph
    const preflight = state.graphMode !== "off" && routeEligible
      ? qualifiedPreflight ?? await graphPreflight(context)
      : {
          skipped: true,
          available: undefined,
          commit_match: undefined,
          reason: state.graphMode === "off"
            ? "graph_mode=off"
            : state.routingObjective === "speed" && graphCandidate && fastPathEligible
              ? "speed objective selects the native closed loop without graph preflight"
              : state.routingObjective === "speed" && graphCandidate
                ? "speed fast path is ineligible; evaluate the balanced graph fallback"
              : "no grounded symbol anchor is available for graph routing",
        }
    state.graphPreflight = preflight
    const graphReady = state.graphMode === "required"
      ? preflight.available === true
      : isGraphUsableForNavigation(preflight)
    if (requiredGraphSatisfied) {
      state.graphRouteDecision = "USE_NATIVE_INDEX"
      state.graphRouteReason = "the required graph batch and canonical source verification plan already completed"
      state.graphRouteAnchors = uniqueAnchors.slice(0, 4)
    } else if (state.graphMode === "off") {
      state.graphRouteDecision = "GRAPH_DISABLED"
      state.graphRouteReason = state.routingObjective === "speed" && !fastPathEligible
        ? "speed fast path is ineligible and graph_mode=off requires a bounded native fallback"
        : "graph_mode=off"
    } else if (routeEligible && graphReady) {
      state.graphRouteDecision = "USE_GRAPH"
      state.graphRouteReason = state.graphMode === "required"
        ? "graph_mode=required has a unique exact anchor and a configured local graph"
        : preflight.partial_overlay?.eligible === true && preflight.commit_match !== true
          ? `${state.routingObjective} objective selected graph with partial_overlay for ${state.task}`
          : `${state.routingObjective} objective selected a fresh graph for ${state.task}`
      state.graphRouteAnchors = uniqueAnchors.slice(0, 4)
    } else if (state.graphMode === "required") {
      state.graphRouteDecision = graphCandidate ? "GRAPH_REQUIRED_UNSATISFIED" : missingGraphAnchorDecision(state)
      state.graphRouteReason = graphCandidate
        ? String(preflight.reason ?? "configured graph is unavailable")
        : "required mode needs one unique exact symbol definition"
    } else {
      state.graphRouteDecision = "USE_NATIVE_INDEX"
      state.graphRouteReason = state.routingObjective === "speed" && graphCandidate && fastPathEligible
          ? "speed objective selected the calibrated native closed loop"
        : uniqueAnchors.length === 0
          ? "no unique exact symbol anchor"
          : routeEligible && !graphReady
            ? String(preflight.reason ?? "graph preflight did not pass")
            : "graph routing prerequisites were not satisfied"
      state.graphRouteAnchors = uniqueAnchors.slice(0, 4)
    }
    if (
      nativePlan.length > 0
      && (state.graphRouteDecision === "GRAPH_DISABLED" || state.graphRouteDecision === "USE_NATIVE_INDEX")
      && !advisoryGraphRouting(context, state)
    ) {
      state.pendingNativePlan = nativePlan
      state.nativePlanCompleted = false
    }
    if (nativePlan.length > 0) state.fallbackNativePlan = nativePlan
    const routing = state.graphRouteDecision === "USE_GRAPH"
      ? {
          decision: "USE_GRAPH",
          required_next_tool: "ov_graph_neighbors",
          required_next_input: {
            names: state.graphRouteAnchors,
            direction: "both",
            relations: ["calls", "imports", "references"],
            path_hints: successful.filter((item) => (item.definition_source_uri || item.definitions?.[0]?.source_origin === "worktree")
              && item.resolved_definition_count === 1
              && item.definitions?.[0]?.repository_path).map((item) => ({ name: item.symbol, path: item.definitions[0].repository_path })),
            per_node_limit: 4,
            diversify: state.task === "architecture",
            detail: false,
          },
          reason: state.graphRouteReason,
          objective: state.routingObjective,
          path_policy: {
            selected: state.graphMode === "required"
              ? "required-graph"
              : state.routingObjective === "speed" && fastPathEligible
                ? "fast-native"
                : "balanced-graph",
            fast_eligible: fastPathEligible,
            requirements: "one unique core symbol, its definition, three ranked production usages, one direct test, and five bounded windows",
          },
          preflight,
        }
      : state.graphRouteDecision === "GRAPH_ANCHOR_REQUIRED"
        ? {
            decision: state.graphRouteDecision,
            reason: state.graphRouteReason,
            objective: state.routingObjective,
            preflight,
            recovery: graphAnchorRecovery,
          }
      : state.graphRouteDecision === "GRAPH_REQUIRED_UNSATISFIED"
        ? {
            decision: state.graphRouteDecision,
            reason: state.graphRouteReason,
            objective: state.routingObjective,
            path_policy: { selected: "required-graph", fast_eligible: fastPathEligible },
            preflight,
            directive: "Required mode cannot fall back to native discovery. Fix the graph or restart with auto/off.",
          }
        : {
          decision: state.graphRouteDecision,
          required_next_tool: nativePlan.length ? "ov_read_windows" : undefined,
          required_next_input: nativePlan.length ? { items: nativePlan } : undefined,
          reason: state.graphRouteReason,
          objective: state.routingObjective,
          path_policy: {
            selected: state.routingObjective === "speed" && fastPathEligible ? "fast-native" : "balanced-native-fallback",
            fast_eligible: fastPathEligible,
            requirements: "one unique core symbol, its definition, three ranked production usages, one direct test, and five bounded windows",
          },
          preflight,
          }
    return compact({
      results: responseResults,
      search_boundary: successful.length && !state.artifactMode && !legacyAgentControlsEnabled()
        ? {
            scope_uri: args.root,
            ...(successful.some((item) => item.definition_source_uri) ? {
              symbol_scopes: successful.map((item) => ({ symbol: item.requested_symbol, scope_uri: item.definition_source_uri ?? args.root })),
              scope_note: "symbol_scopes overrides the root for each name search; a file-scoped result does not enumerate repository-wide references or establish global uniqueness.",
            } : {}),
            completeness: "exact_search_complete reports symbol-name search cap checks, not all callers. Returned matches remain category/total-capped.",
            aliases: "alias_scans covers only recognized explicit local aliases; [] does not exclude other aliases, dynamic or reflective calls.",
          }
        : undefined,
      errors,
      skipped,
      routing: navigationRouting(context, state, routing),
      directive: state.graphRouteDecision === "GRAPH_ANCHOR_REQUIRED"
        ? graphAnchorRecovery.directive
        : advisoryGraphRouting(context, state)
        ? "Use the returned source candidates for unresolved facts; routing is optional navigation, not a prerequisite for exact search or bounded reads."
        : state.graphRouteDecision === "USE_GRAPH"
        ? "Tool routing selected one graph batch; call routing.required_next_tool with routing.required_next_input unchanged."
        : skipped.length
        ? "Some symbols were not queried. Use ov_budget and prioritize unresolved required topics before optional exploration."
        : "Follow routing.required_next_tool with routing.required_next_input unchanged; tests are ordered by direct call, source proximity, and test type.",
      _budget: {
        ...reserved,
        charged: executableSymbols.length - errors.length,
        used: state.usage.grep,
        remaining: PROFILE_LIMITS[state.profile].grep - state.usage.grep,
      },
    })
  },
})

export const graph_neighbors = tool({
  description: "Rank bounded one-hop Graphify leads from exact OpenViking anchors; optionally diversify subsystems. Edges are not source evidence.",
  args: {
    names: tool.schema
      .array(tool.schema.string().min(1))
      .min(1)
      .max(9)
      .describe("Exact names already queried with ov_symbols or ov_grep"),
    direction: tool.schema.enum(["outgoing", "incoming", "both"]).default("both"),
    relations: tool.schema
      .array(tool.schema.string().min(1))
      .max(6)
      .default([])
      .describe("Optional exact relation types such as calls, imports, or inherits"),
    path_hints: tool.schema
      .array(tool.schema.object({
        name: tool.schema.string().min(1),
        path: tool.schema.string().min(1),
      }))
      .max(9)
      .default([])
      .describe("Observed repository-relative paths to disambiguate names"),
    per_node_limit: tool.schema.number().int().min(1).max(6).default(4),
    relationship_scope: relationshipScopeSchema,
    diversify: tool.schema
      .boolean()
      .default(false)
      .describe("Diversify subsystems for repository-wide structure"),
    detail: tool.schema
      .boolean()
      .default(false)
      .describe("Expanded diagnostics; normally false"),
  },
  async execute(args, context) {
    const stateBefore = getState(context)
    const routingGate = discoveryRoutingGate(context, "ov_graph_neighbors")
    if (routingGate) return routingGate
    const relationshipScope = relationshipScopeSchema.parse(args.relationship_scope)
    if (!stateBefore.sourceRoot) throw new Error("Call ov_begin with the exact OpenViking source root before graph navigation")
    if (stateBefore.graphMode === "off") {
      return compact({
        graph_available: undefined,
        routing: { mode: "disabled", graph_mode: "off" },
        directive: "Graph access is disabled for this session. Follow the ranked native verification plan from ov_symbols.",
        _budget: noChargeBudget(stateBefore, "graph"),
      })
    }

    const requestedNames = [...new Set(args.names.map((value) => value.trim()).filter(Boolean))]
    let names = requestedNames.filter((name) => graphNameWasExactSearched(stateBefore, name))
    const skipped: JsonObject[] = requestedNames
      .filter((name) => !names.includes(name))
      .map((name) => ({ name, reason: "no prior exact OpenViking search for this symbol" }))
    if (stateBefore.usage.graph >= limitsForState(stateBefore).graph) {
      return compact({
        graph_available: undefined,
        results: [],
        skipped: requestedNames.map((name) => ({ name, reason: "the adaptive graph-batch limit is already reached" })),
        directive: "Do not query the graph again. Continue with exact search or bounded source windows.",
        _budget: noChargeBudget(stateBefore, "graph"),
      })
    }
    if (!names.length) {
      stateBefore.graphRouteDecision = missingGraphAnchorDecision(stateBefore)
      stateBefore.graphRouteReason = "no graph anchor had prior exact OpenViking grounding"
      return compact({
        graph_available: undefined,
        results: [],
        skipped,
        directive: "No graph anchor was grounded. Exact-search a symbol with ov_symbols or ov_grep before retrying.",
        _budget: noChargeBudget(stateBefore, "graph"),
      })
    }

    // Validate supplied path grounding before loading/traversing the graph or
    // spending a batch. A rejected prerequisite is not an empty graph query.
    const pathHints = new Map<string, string[]>()
    for (const item of args.path_hints ?? []) {
      const key = normalizedGraphName(item.name)
      const value = item.path.trim()
      if (!pathHints.has(key)) pathHints.set(key, [])
      if (!pathHints.get(key)!.includes(value)) pathHints.get(key)!.push(value)
    }
    names = names.filter((name) => {
      const supplied = pathHints.get(normalizedGraphName(name)) ?? []
      if (!supplied.length || supplied.some((hint) =>
        stateBefore.evidenceFiles.has(normalizeEvidenceFile(hint, stateBefore.sourceRoot)))) return true
      skipped.push({
        name,
        reason_code: "PATH_HINT_NOT_GROUNDED",
        supplied_path_hints: supplied,
        reason: "no supplied path hint was observed in an earlier exact result",
      })
      return false
    })
    if (!names.length) {
      return compact({
        status: "GRAPH_REQUEST_NOT_READY",
        reason_code: "PATH_HINT_NOT_GROUNDED",
        results: [],
        skipped,
        directive: "No graph query was executed and no graph batch was charged. Reuse completed exact-result paths or finish the needed exact source grounding before choosing a graph query in this same session. This prerequisite failure does not establish missing graph nodes or edges.",
        _budget: noChargeBudget(stateBefore, "graph"),
      })
    }

    const graphPath = await resolveGraphPath(context)
    let graph: GraphIndex
    try {
      graph = await loadGraph(graphPath)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if ((error as any)?.code === "ENOENT") {
        stateBefore.graphRouteDecision = stateBefore.graphMode === "required" ? "GRAPH_REQUIRED_UNSATISFIED" : "USE_NATIVE_INDEX"
        stateBefore.graphRouteReason = "Graphify graph.json was not found"
        return compact({
          graph_available: false,
          graph_path: graphPath,
          reason: "Graphify graph.json was not found; continue with OpenViking exact, semantic, and local AST navigation.",
          configuration: "Set OPENVIKING_GRAPH_PATH to the persisted Graphify graph.json path.",
          skipped,
          _budget: noChargeBudget(stateBefore, "graph"),
        })
      }
      throw new Error(`Unable to load Graphify graph: ${message}`)
    }

    const supplemented: JsonObject[] = []
    if (args.diversify === true) {
      const selected: string[] = []
      const usedSubsystems = new Set<string>()
      for (const name of names) {
        const node = graphAnchorNode(graph, name)
        if (!node) {
          skipped.push({ name, reason: "no exact Graphify node match" })
          continue
        }
        const subsystem = graphSubsystem(node)
        if (usedSubsystems.has(subsystem)) {
          skipped.push({ name, reason: `architecture diversity cap already selected ${subsystem}` })
          continue
        }
        selected.push(name)
        usedSubsystems.add(subsystem)
      }

      const excluded = new Set(requestedNames.map(normalizedGraphName))
      for (const candidate of graphAutoAnchors(stateBefore, graph, excluded)) {
        if (selected.length >= 4) break
        if (usedSubsystems.has(candidate.subsystem)) continue
        selected.push(candidate.name)
        excluded.add(candidate.normalized)
        usedSubsystems.add(candidate.subsystem)
        supplemented.push({ name: candidate.name, subsystem: candidate.subsystem, grounding: "observed-exact-line" })
      }
      names = selected
    }

    if (!names.length) {
      stateBefore.graphRouteDecision = missingGraphAnchorDecision(stateBefore)
      stateBefore.graphRouteReason = "no grounded name matched a unique Graphify node"
      return compact({
        graph_available: true,
        results: [],
        skipped,
        supplemented,
        directive: "No grounded name matched a Graphify node after architecture diversification. Continue with exact source navigation.",
        _budget: noChargeBudget(stateBefore, "graph"),
      })
    }

    const budget = consumeBudget(context, "graph")
    try {
      for (const name of names) stateBefore.graphVisitedAnchors.add(normalizedGraphName(name))
      const relationFilter = new Set((args.relations ?? []).map((value) => value.trim().toLowerCase()))
      const direction = args.direction ?? "both"
      const limit = Math.min(args.per_node_limit ?? 4, 6)
      const sampleCallerFiles = context?.[COMPOSITE_ROUTING] === true
        && stateBefore.task === "code-retrieval" && !stateBefore.artifactMode && !legacyAgentControlsEnabled()
        && direction === "incoming" && relationFilter.size === 1
        && (relationFilter.has("calls") || relationFilter.has("call"))
      const results = names.map((name) => {
        const allNodeIds = graph.aliases.get(normalizedGraphName(name)) ?? []
        const suppliedPathHints = pathHints.get(normalizedGraphName(name)) ?? []
        const groundedPathHints = suppliedPathHints.filter((hint) =>
          stateBefore.evidenceFiles.has(normalizeEvidenceFile(hint, stateBefore.sourceRoot)),
        )
        const matchedPathHints = groundedPathHints.filter((hint) =>
          allNodeIds.some((id) => graphNodeMatchesPath(graph.nodes.get(id), hint)),
        )
        const pathHint = matchedPathHints[0] ?? groundedPathHints[0] ?? suppliedPathHints[0]
        const pathHintGrounded = suppliedPathHints.length
          ? groundedPathHints.length > 0
          : undefined
        const pathMatchedNodeIds = suppliedPathHints.length && groundedPathHints.length
          ? allNodeIds.filter((id) => groundedPathHints.some((hint) => graphNodeMatchesPath(graph.nodes.get(id), hint)))
          : suppliedPathHints.length
            ? []
            : allNodeIds
        const nodeIds = pathMatchedNodeIds.slice(0, 4)
        const matches = nodeIds.map((id) => graphMatchedNodeSummary(graph, graph.nodes.get(id))).filter(Boolean)
        const candidates: JsonObject[] = []
        const seen = new Set<string>()
        for (const id of nodeIds) {
          const edges = [
            ...(direction === "outgoing" || direction === "both" ? graph.outgoing.get(id) ?? [] : []),
            ...(direction === "incoming" || direction === "both" ? graph.incoming.get(id) ?? [] : []),
          ]
          for (const edge of edges) {
            const relation = graphRelation(edge)
            if (relationFilter.size && !relationFilter.has(relation.toLowerCase())) continue
            const key = `${edge.source}\u0000${edge.target}\u0000${relation}`
            if (seen.has(key)) continue
            seen.add(key)
            const neighborNode = graph.nodes.get(edge.source === id ? edge.target : edge.source)
            const candidate = {
              relation,
              inferred: graphEdgeIsInferred(edge),
              evidence_class: graphEvidenceClass(edge),
              direction: edge.source === id ? "outgoing" : "incoming",
              neighbor: graphNodeSummary(neighborNode),
              subsystem: graphSubsystem(neighborNode),
              edge_source: graphEdgeSource(edge),
              verification_window: graphVerificationWindow(stateBefore.sourceRoot!, edge, neighborNode),
            }
            const topicSignals = graphTopicSignals(stateBefore, candidate, name, sampleCallerFiles)
            candidates.push({ ...candidate, topic_score: topicSignals.score, topic_labels: topicSignals.labels })
          }
        }
        candidates.sort((left, right) =>
          Number(left.inferred) - Number(right.inferred)
            || Number(right.topic_score ?? 0) - Number(left.topic_score ?? 0)
            || graphRelationPriority(String(left.relation)) - graphRelationPriority(String(right.relation))
            || String(left.relation).localeCompare(String(right.relation))
            || String(left.neighbor?.name ?? "").localeCompare(String(right.neighbor?.name ?? "")),
        )
        const scoped = relationshipScope === "cross-file"
          ? selectCrossFileGraphCandidates(candidates,
              pathMatchedNodeIds.length === 1 ? graphNodeSummary(graph.nodes.get(pathMatchedNodeIds[0]))?.file : undefined,
              limit, !IS_WINDOWS)
          : undefined
        const neighbors = scoped?.candidates ?? (sampleCallerFiles
          ? sampleGraphCallersByFile(candidates, limit, !IS_WINDOWS)
          : candidates.slice(0, stateBefore.task === "change-impact" ? Math.min(12, candidates.length) : limit))
        return {
          name,
          grounding: graphGrounding(stateBefore, name),
          path_hint: pathHint,
          supplied_path_hints: suppliedPathHints,
          matched_path_hints: matchedPathHints,
          path_hint_grounded: pathHintGrounded,
          path_hint_matched: suppliedPathHints.length ? pathMatchedNodeIds.length > 0 : undefined,
          matched_nodes: matches,
          unfiltered_matching_nodes: allNodeIds.length,
          ambiguous_match: pathMatchedNodeIds.length > 1,
          omitted_matching_nodes: Math.max(0, pathMatchedNodeIds.length - nodeIds.length),
          neighbors,
          returned_neighbor_limit: limit,
          omitted_neighbors: Math.max(0, (scoped?.eligible ?? candidates.length) - limit),
          ...(scoped ? { relationship_scope: relationshipScope, scope_status: scoped.status,
            scope_excluded_neighbors: candidates.length - scoped.eligible } : {}),
          directive: suppliedPathHints.length && !pathHintGrounded
            ? "The path hint was not observed in an earlier exact result. Continue with exact source navigation; do not infer a graph identity."
            : suppliedPathHints.length && !pathMatchedNodeIds.length
              ? "The grounded path hint matched no graph node. Continue with exact source navigation; do not infer a graph identity."
            : !pathHint && allNodeIds.length > 1
              ? "This name is ambiguous. Treat candidates as low-confidence leads; future calls should provide an observed path_hints entry."
              : undefined,
        }
      })

      const verificationPlan: JsonObject[] = []
      const selectedWindows: JsonObject[] = []
      const selectedSubsystemCounts = new Map<string, number>()
      const verificationPlanLimit = stateBefore.usage.graph > 1 ? 3 : 4
      const overlapsSelectedWindow = (window: JsonObject) => selectedWindows.some((selected) =>
        selected.uri === window.uri && Number(selected.start) <= Number(window.end) && Number(window.start) <= Number(selected.end),
      )
      const maxNeighborRank = Math.max(0, ...results.map((result) => result.neighbors.length))
      const rankedCandidates: Array<{ result: typeof results[number], candidate: JsonObject }> = []
      for (let rank = 0; rank < maxNeighborRank; rank += 1) {
        for (const result of results) {
          if (result.ambiguous_match || result.path_hint_grounded === false || result.path_hint_matched === false) continue
          const candidate = result.neighbors[rank]
          if (candidate?.verification_window) rankedCandidates.push({ result, candidate })
        }
      }

      const isTestCandidate = ({ candidate }: typeof rankedCandidates[number]) =>
        String(candidate.subsystem ?? "").replace(/\\/g, "/").startsWith("tests/")
      const reservedTest = stateBefore.task === "change-impact"
        ? rankedCandidates.find(isTestCandidate)
        : undefined
      const productionLimit = verificationPlanLimit - (reservedTest ? 1 : 0)
      const appendCandidate = ({ result, candidate }: typeof rankedCandidates[number]) => {
        const window = candidate.verification_window as JsonObject
        if (overlapsSelectedWindow(window)) return false
        const subsystem = String(candidate.subsystem ?? "unknown")
        if (stateBefore.task === "change-impact" && (selectedSubsystemCounts.get(subsystem) ?? 0) >= 2) return false
        const item = { uri: window.uri, start: window.start, end: window.end }
        selectedWindows.push(item)
        selectedSubsystemCounts.set(subsystem, (selectedSubsystemCounts.get(subsystem) ?? 0) + 1)
        verificationPlan.push({
          anchor: result.name,
          relation: candidate.relation,
          direction: candidate.direction,
          neighbor: candidate.neighbor,
          ...(!stateBefore.artifactMode && !legacyAgentControlsEnabled() && stateBefore.task === "code-retrieval"
            ? { graph_entity_locator: graphEntityLocator(graphMatchedNodeSummary(
                graph, graph.nodes.get(String(candidate.neighbor?.id ?? "")),
              ) ?? candidate.neighbor) } : {}),
          evidence_class: candidate.evidence_class,
          topic_labels: candidate.topic_labels,
          target_line: window.target_line,
          basis: window.basis,
          item,
        })
        return true
      }
      for (const row of rankedCandidates) {
        if (verificationPlan.length >= productionLimit) break
        if (reservedTest && isTestCandidate(row)) continue
        appendCandidate(row)
      }
      if (reservedTest && verificationPlan.length < verificationPlanLimit) appendCandidate(reservedTest)
      for (const row of rankedCandidates) {
        if (verificationPlan.length >= verificationPlanLimit) break
        if (row === reservedTest || verificationPlan.some((item) => item.neighbor === row.candidate.neighbor)) continue
        appendCandidate(row)
      }

      // A remote call site does not deliver the selected implementation. Reuse
      // exact-definition locators under the same plan cap, retaining at least
      // one relationship window. Explicit direction and other task modes keep
      // their relationship-focused plans. These are locations, not body proof.
      if (stateBefore.task === "code-retrieval" && direction === "both"
        && !stateBefore.artifactMode && !legacyAgentControlsEnabled() && verificationPlan.length) {
        const anchors = results.flatMap(result => {
          // Supplement relationship participants, not every resolved graph node.
          if (!verificationPlan.some(entry => entry.anchor === result.name)) return []
          if (result.ambiguous_match || result.path_hint_grounded === false || result.path_hint_matched === false
            || result.matched_nodes.length !== 1) return []
          const definition = stateBefore.graphAnchorDefinitions.get(normalizedGraphName(result.name))
          const node = result.matched_nodes[0]!
          const line = Number(definition?.line)
          const normalizeFile = (value: unknown) => {
            const file = String(value ?? "").replace(/\\/g, "/").replace(/^\.\//, "")
            return IS_WINDOWS ? file.toLowerCase() : file
          }
          if (!definition?.uri || !String(definition.uri).startsWith(`${stateBefore.sourceRoot!.replace(/\/$/, "")}/`)
            || definition.citation_status !== "verified-worktree-file" || !definition.repository_path
            || !Number.isSafeInteger(line) || line < 1 || node.line !== line
            || normalizeFile(node.file) !== normalizeFile(definition.repository_path)) return []
          return [{ name: result.name, definition, line }]
        })
        // Protect coverage for all selected anchors before replacing anything;
        // otherwise an early anchor can evict a later anchor's existing source.
        const retained = new Set<JsonObject>(verificationPlan.filter(entry => anchors.some(({ definition, line }) =>
          entry.item.uri === definition.uri && entry.item.start <= line && entry.item.end >= line,
        )).map(entry => entry.item))
        let anchorInsert = 0
        for (const { name, definition, line } of anchors) {
          const covered = verificationPlan.find(entry => entry.item.uri === definition.uri
            && entry.item.start <= line && entry.item.end >= line)
          if (covered) { retained.add(covered.item); continue }
          if (verificationPlan.length >= verificationPlanLimit) {
            if (verificationPlan.filter(entry => entry.direction !== "anchor").length <= 1) continue
            let replace = verificationPlan.findLastIndex(entry => !retained.has(entry.item) && entry.direction !== "anchor"
              && verificationPlan.filter(other => other.direction !== "anchor"
                && other.anchor === entry.anchor && other.direction === entry.direction).length > 1)
            // A definition can replace its own sole remote relationship slot:
            // that participant remains represented by the inserted definition.
            // Do not evict another participant's only slot or protected source.
            if (replace < 0) replace = verificationPlan.findLastIndex(entry =>
              !retained.has(entry.item) && entry.direction !== "anchor" && entry.anchor === name)
            if (replace < 0) continue
            verificationPlan.splice(replace, 1)
            selectedWindows.splice(replace, 1)
          }
          const item = { uri: definition.uri, start: Math.max(1, line - 2), end: line + 18 }
          selectedWindows.splice(anchorInsert, 0, item)
          retained.add(item)
          verificationPlan.splice(anchorInsert++, 0, { anchor: name, relation: "definition", direction: "anchor",
            evidence_class: "exact-definition-location", target_line: line, basis: "exact-definition-location", item })
        }
      }

      stateBefore.graphExpansionCandidates = rankedCandidates
        .map(({ candidate }) => {
          const candidateNodeId = String(candidate.neighbor?.id ?? "")
          const candidateSubsystem = String(candidate.subsystem ?? "unknown")
          const expansionSubsystems = new Set<string>()
          let locatedNonInferredNeighbors = 0
          if (candidateNodeId) {
            const expansionEdges = [
              ...(graph.outgoing.get(candidateNodeId) ?? []),
              ...(graph.incoming.get(candidateNodeId) ?? []),
            ]
            const seenEdges = new Set<string>()
            for (const edge of expansionEdges) {
              const relation = graphRelation(edge)
              if (relationFilter.size && !relationFilter.has(relation.toLowerCase())) continue
              if (graphEdgeIsInferred(edge)) continue
              const edgeKey = `${edge.source}\u0000${edge.target}\u0000${relation}`
              if (seenEdges.has(edgeKey)) continue
              seenEdges.add(edgeKey)
              const neighborNode = graph.nodes.get(edge.source === candidateNodeId ? edge.target : edge.source)
              if (!graphVerificationWindow(stateBefore.sourceRoot!, edge, neighborNode)) continue
              locatedNonInferredNeighbors += 1
              const subsystem = graphSubsystem(neighborNode)
              if (subsystem !== "unknown" && subsystem !== candidateSubsystem) expansionSubsystems.add(subsystem)
            }
          }
          return {
            name: String(candidate.neighbor?.name ?? "").replace(/^\.+/, "").replace(/\(\)$/, ""),
            subsystem: candidateSubsystem,
            inferred: candidate.inferred === true,
            expansionSubsystems: [...expansionSubsystems].sort(),
            locatedNonInferredNeighbors,
          }
        })
        .filter((candidate) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(candidate.name))
        .filter((candidate, index, rows) => rows.findIndex((other) => normalizedGraphName(other.name) === normalizedGraphName(candidate.name)) === index)

      const cachedPreflight = stateBefore.graphPreflight?.graph_path === graphPath
        ? stateBefore.graphPreflight
        : undefined
      // Use the same repository/manifest freshness contract as route selection.
      // Graphify code-only graphs need not contain a built_at_commit field.
      const preflight = cachedPreflight ?? await graphPreflight(context)
      const graphCommit = String(preflight.graph_commit ?? "")
      const currentCommit = String(preflight.current_commit ?? "")
      const commitMatch = isGraphUsableForNavigation(preflight)
      const staleOverlaySet = getStaleOverlayFileSet(preflight)
      stateBefore.pendingGraphPlan = commitMatch && selectedWindows.length
        && !advisoryGraphRouting(context, stateBefore) ? selectedWindows : undefined
      let fallbackNativePlanActivated = false
      if (commitMatch && selectedWindows.length && advisoryGraphRouting(context, stateBefore)) {
        stateBefore.graphRouteDecision = "USE_NATIVE_INDEX"
        stateBefore.graphRouteReason = "graph returned optional source leads; no mandatory source plan is active"
      } else if (stateBefore.pendingGraphPlan?.length) {
        stateBefore.graphRouteDecision = "USE_NATIVE_INDEX"
        stateBefore.graphRouteReason = "graph candidates selected; canonical source verification plan is now active"
      } else {
        stateBefore.graphRouteDecision = stateBefore.graphMode === "required" ? "GRAPH_REQUIRED_UNSATISFIED" : "USE_NATIVE_INDEX"
        stateBefore.graphRouteReason = selectedWindows.length
          ? "graph repository/manifest freshness check did not pass"
          : "no unambiguous located verification plan"
        if (stateBefore.graphMode !== "required" && stateBefore.fallbackNativePlan?.length
          && !advisoryGraphRouting(context, stateBefore)) {
          stateBefore.pendingNativePlan = stateBefore.fallbackNativePlan
          stateBefore.nativePlanCompleted = false
          fallbackNativePlanActivated = true
          stateBefore.graphRouteReason += "; activated the canonical native fallback plan"
        }
      }
      const returnedResults = args.detail === true
        ? results
        : results.map((result) => ({
            name: result.name,
            grounding: result.grounding,
            ambiguous_match: result.ambiguous_match,
            matched_nodes: result.ambiguous_match ? result.matched_nodes : undefined,
            matching_nodes: result.unfiltered_matching_nodes,
            omitted_matching_nodes: result.omitted_matching_nodes,
            ...(result.relationship_scope ? { relationship_scope: result.relationship_scope,
              scope_status: result.scope_status, scope_excluded_neighbors: result.scope_excluded_neighbors } : {}),
            neighbors: result.neighbors.map((candidate: JsonObject) => ({
              relation: candidate.relation,
              direction: candidate.direction,
              inferred: candidate.inferred,
              evidence_class: candidate.evidence_class,
              neighbor: {
                name: candidate.neighbor?.name,
                file: candidate.neighbor?.file,
                line: candidate.neighbor?.line,
              },
              source_location: candidate.edge_source,
              topic_labels: candidate.topic_labels,
            })).slice(0, result.returned_neighbor_limit),
            omitted_neighbors: result.omitted_neighbors,
            directive: result.directive,
          }))
      const returnedPlanEntries = args.detail === true
        ? verificationPlan
        : verificationPlan.map((entry) => ({
            anchor: entry.anchor,
            relation: entry.relation,
            direction: entry.direction,
            ...(entry.graph_entity_locator ? { graph_entity_locator: entry.graph_entity_locator } : {}),
            evidence_class: entry.evidence_class,
            topic_labels: entry.topic_labels,
            target_line: entry.target_line,
            ...(entry.basis === "neighbor-definition-location" ? { basis: entry.basis } : {}),
            item: entry.item,
          }))
      return compact({
        graph_available: true,
        graph_path: graphPath,
        graph_stats: {
          nodes: graph.nodes.size,
          edges: [...graph.outgoing.values()].reduce((sum, edges) => sum + edges.length, 0),
          directed: graph.directed,
          semantic_endpoint_edges: graph.semanticEndpointEdges,
          fallback_endpoint_edges: graph.fallbackEndpointEdges,
          metadata_inferred_edges: graph.metadataInferredEdges,
          metadata_non_inferred_edges: graph.metadataNonInferredEdges,
          located_edges: graph.locatedEdges,
          excluded_generated_or_vendored_nodes: graph.excludedNodes,
          excluded_edges_touching_excluded_nodes: graph.excludedEdges,
        },
        graph_commit: graphCommit || null,
        current_commit: currentCommit,
        commit_match: commitMatch,
        freshness: preflight.freshness,
        results: returnedResults,
        verification_plan: {
          count: verificationPlan.length,
          limit: verificationPlanLimit,
          entries: returnedPlanEntries,
          read_windows_items: selectedWindows,
          topic_labels: [...new Set(verificationPlan.flatMap((entry) => entry.topic_labels ?? []))],
          directive: advisoryGraphRouting(context, stateBefore)
            ? "These are optional source-navigation windows, not a mandatory batch. Reuse already supplied rows; inspect only the unresolved relationship and its needed context. Graph locations alone do not establish implementation facts."
            : verificationPlan.length
            ? "Pass read_windows_items unchanged to ov_read_windows, then accept only relationships visible in the returned source ranges."
            : "No unambiguous located edge was selected. Disambiguate with exact path evidence or continue with exact source navigation.",
        },
        routing: navigationRouting(context, stateBefore, selectedWindows.length && commitMatch
          ? {
              mode: "replace-discovery",
              required_next_tool: "ov_read_windows",
              required_next_input: { items: selectedWindows },
              gate: "Other read-window batches are rejected without charge until this source-verification plan is attempted.",
              after_read: stateBefore.artifactMode || legacyAgentControlsEnabled()
                ? "If required topics are covered, finalize; widen only for a named remaining evidence gap."
                : "The source plan is navigation evidence, not task completion. Further investigation depends on the caller's task.",
            }
          : fallbackNativePlanActivated
            ? {
                mode: "replace-discovery-native-fallback",
                required_next_tool: "ov_read_windows",
                required_next_input: { items: stateBefore.pendingNativePlan },
                reason: stateBefore.graphRouteReason,
                gate: "The native fallback plan is now mandatory; other discovery is rejected without charge.",
              }
          : {
              mode: "lead-only",
              reason: selectedWindows.length ? "graph repository/manifest freshness check did not pass" : "no unambiguous located verification plan",
            }),
        skipped,
        supplemented,
        evidence_boundary: {
          all_edges: "Graphify topology only selects candidates; it does not count as observed source evidence.",
          anchor_windows: verificationPlan.some(entry => entry.direction === "anchor")
            ? "A definition locator window is bounded source navigation, not an entire body or proof of a graph relationship."
            : undefined,
          inferred: "An inferred edge is a lead only and must not establish a runtime relationship.",
          edge_classes: "extracted-location has a source location but is still unverified; topology-lead lacks an edge location; inferred-lead is model-derived or semantic. All three require source verification.",
          ast: "An unmarked AST edge is structural navigation evidence, but material relationships still require an exact source window.",
          direction: "Incoming/outgoing uses Graphify _src/_tgt semantic endpoints when present; source/target is only a disclosed fallback.",
          freshness: commitMatch
            ? "The repository/manifest freshness contract passed. Graph edges remain navigation leads until checked against delivered source."
            : "The repository/manifest freshness contract did not pass; treat every result as stale navigation only.",
        },
        directive: stateBefore.artifactMode || legacyAgentControlsEnabled()
          ? "Use returned file/symbol candidates to choose the next ov_symbols, ov_grep, ov_python_ast, or ov_read_windows call. Never submit a graph-only location to ov_finalize_evidence."
          : "Use returned file/symbol candidates for source navigation; graph-only locations do not establish implementation facts.",
        _budget: budget,
      })
    } catch (error) {
      refundBudget(context, "graph")
      throw error
    }
  },
})

export const python_ast = tool({
  description: "Parse OpenViking-selected local Python: definitions/imports/inheritance/overrides, unresolved alias-aware call candidates, and optional module-level test inventories.",
  args: {
    symbols: tool.schema.array(tool.schema.string().min(1)).min(1).max(4),
    paths: tool.schema
      .array(tool.schema.string())
      .min(1)
      .max(8)
      .default(["."])
      .describe("Repository-relative path scopes selected from OpenViking evidence"),
    owners: tool.schema
      .array(tool.schema.string().min(1))
      .max(8)
      .default([])
      .describe("Containing classes to narrow same-name methods/overrides"),
    test_files: tool.schema
      .array(tool.schema.string().min(1))
      .max(4)
      .default([])
      .describe("Grounded Python test files for module-level test_ inventories"),
    per_kind_limit: tool.schema.number().int().min(1).max(8).default(5),
  },
  async execute(args, context) {
    const stateBefore = getState(context)
    const routingGate = discoveryRoutingGate(context, "ov_python_ast")
    if (routingGate) return routingGate
    if (!stateBefore.sourceRoot) {
      return compact({
        status: "PARSER_SESSION_REQUIRED",
        parser: "python-ast",
        directive: "Start or resume the OpenViking retrieval session before parser navigation. This redirect consumed no AST budget.",
        _budget: noChargeBudget(stateBefore, "ast"),
      })
    }
    const requestedPaths = args.paths?.length ? args.paths : ["."]
    const requestedTestFiles = args.test_files ?? []
    const isPythonScope = (value: string) => {
      const normalized = value.trim().replace(/\\/g, "/")
      if (!normalized || normalized === ".") return true
      const extension = path.posix.extname(path.posix.basename(normalized)).toLowerCase()
      return extension === "" || extension === ".py"
    }
    const paths = requestedPaths.filter(isPythonScope)
    const testFiles = requestedTestFiles.filter((value) => path.posix.extname(value.trim().replace(/\\/g, "/")).toLowerCase() === ".py")
    const skippedNonPythonPaths = requestedPaths.filter((value) => !paths.includes(value))
    const skippedNonPythonTestFiles = requestedTestFiles.filter((value) => !testFiles.includes(value))
    if (!paths.length && !testFiles.length) {
      return compact({
        status: "no-python-scopes",
        symbols: args.symbols,
        skipped_non_python_paths: skippedNonPythonPaths,
        skipped_non_python_test_files: skippedNonPythonTestFiles,
        required_next_tool: "ov_structural",
        directive: "No Python file or directory scope remains after input classification. Use ov_structural for these grounded non-Python paths.",
        _budget: noChargeBudget(stateBefore, "ast"),
      })
    }
    const groundedScopes = [...paths, ...testFiles]
    const unsafePaths = groundedScopes.filter((value) => !safeRelativeScope(value))
    if (unsafePaths.length) {
      return compact({
        status: "PARSER_SCOPE_REJECTED",
        parser: "python-ast",
        rejected_paths: unsafePaths,
        reason: "parser scopes must be repository-relative and cannot contain parent traversal",
        directive: "Use a canonical repository-relative path returned by OpenViking. This rejection consumed no AST budget.",
        _budget: noChargeBudget(stateBefore, "ast"),
      })
    }
    const ungroundedPaths = groundedScopes.filter((value) => !scopeHasObservedEvidence(stateBefore, value))
    if (ungroundedPaths.length) {
      return compact({
        status: "PARSER_SCOPE_UNGROUNDED",
        parser: "python-ast",
        ungrounded_paths: ungroundedPaths,
        required_next_tool: "ov_find",
        required_next_input: {
          root: stateBefore.sourceRoot,
          query: `${args.symbols.join(" ")} implementation in ${ungroundedPaths.join(" ")}`,
          limit: 6,
          min_score: 0.25,
          include_overviews: false,
        },
        directive: "Ground the requested scope with the returned OpenViking route before parser navigation. This redirect consumed no AST budget.",
        _budget: noChargeBudget(stateBefore, "ast"),
      })
    }
    const budget = consumeBudget(context, "ast")
    const symbols = [...new Set(args.symbols.map((value) => value.trim()).filter(Boolean))]
    for (const symbol of symbols) recordSearch(context, symbol)
    const command = [
      PYTHON,
      PYTHON_AST,
      "--repo",
      context.worktree,
      "--limit",
      String(Math.min(args.per_kind_limit ?? 5, 8)),
      ...symbols.flatMap((symbol) => ["--symbol", symbol]),
      ...paths.flatMap((value) => ["--path", value]),
      ...(args.owners ?? []).flatMap((owner) => ["--owner", owner]),
      ...testFiles.flatMap((file) => ["--test-file", file]),
    ]
    const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe", env: process.env })
    const timer = setTimeout(() => proc.kill(), 30_000)
    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]).finally(() => clearTimeout(timer))
      if (exitCode !== 0) throw new Error(`Python AST navigation failed (${exitCode}): ${stderr.trim() || stdout.trim()}`)
      const result = JSON.parse(stdout) as JsonObject
      const rows = Array.isArray(result.symbols) ? result.symbols : []
      for (const row of rows) {
        const definitions = Array.isArray(row.definitions) ? row.definitions : []
        const imports = Array.isArray(row.imports) ? row.imports : []
        const inheritance = Array.isArray(row.inheritance_candidates) ? row.inheritance_candidates : []
        const overrides = Array.isArray(row.override_candidates) ? row.override_candidates : []
        const calls = Array.isArray(row.call_candidates) ? row.call_candidates : []
        const hits = [...definitions, ...imports, ...inheritance, ...overrides, ...calls]
        recordEvidence(
          context,
          hits.map((hit: JsonObject) => ({ path: hit.path, line: hit.line })),
          row.symbol,
        )
        recordEvidence(
          context,
          inheritance.map((hit: JsonObject) => ({ path: hit.path, line: hit.line })),
          `${row.symbol} inheritance`,
        )
        recordEvidence(
          context,
          overrides.map((hit: JsonObject) => ({ path: hit.path, line: hit.line })),
          `${row.symbol} override`,
        )
      }
      const testInventories = Array.isArray(result.top_level_test_files) ? result.top_level_test_files : []
      for (const inventory of testInventories) {
        const tests = Array.isArray(inventory.tests) ? inventory.tests : []
        const parsedRange = inventory.parsed_range ?? {}
        recordEvidence(
          context,
          Number(parsedRange.start) > 0 && Number(parsedRange.end) >= Number(parsedRange.start)
            ? [{ path: inventory.path, start: parsedRange.start, end: parsedRange.end }]
            : tests.map((test: JsonObject) => ({ path: test.path, line: test.line })),
          `${tests.map((test: JsonObject) => test.name).join(" ")} test inventory`,
        )
      }
      return compact({
        ...result,
        grounded_paths: paths,
        grounded_test_files: testFiles,
        skipped_non_python_paths: skippedNonPythonPaths,
        skipped_non_python_test_files: skippedNonPythonTestFiles,
        owners: args.owners ?? [],
        evidence_boundary: {
          definitions: "Python parser-extracted definitions are exact source locations.",
          imports: "Python parser-extracted imports are exact source locations.",
          inheritance: "A class base expression is an exact structural relation; static_target may come from an import alias, while runtime_target_resolved remains false.",
          overrides: "parser-override requires both the derived method and a same-name base method definition inside the returned parse scope; candidates without both ends remain unconfirmed.",
          test_inventory: "The requested test module is parsed completely; parsed_range supports the exact module-level test count. Only sync/async functions whose names start with test_ are counted; class methods, nested functions, fixtures, and helpers are excluded.",
          call_candidates: "A matching Call node may include an import-derived static_target, but target_resolved remains false for runtime dispatch; read the source window before claiming a relationship.",
        },
        directive: result.scope_complete
          ? "Use definitions, imports, explicit inheritance, and confirmed parser overrides as structural evidence. Verify material call candidates with ov_read_window or ov_verify."
          : "The Python parse scope was incomplete. Disclose skipped and parse_errors; do not claim repository-wide absence.",
        _budget: budget,
      })
    } catch (error) {
      clearTimeout(timer)
      refundBudget(context, "ast")
      throw error
    }
  },
})

export const structural = tool({
  description: "Bounded structural navigation of OpenViking-grounded JS/TS, Rust, Go, Java/Kotlin, C/C++/CUDA paths. Ranked candidates, not resolved runtime calls.",
  args: {
    symbols: tool.schema.array(tool.schema.string().min(1)).min(1).max(4),
    paths: tool.schema
      .array(tool.schema.string().min(1))
      .min(1)
      .max(8)
      .describe("Repository-relative file or directory scopes previously grounded by OpenViking"),
    per_kind_limit: tool.schema.number().int().min(1).max(8).default(5),
  },
  async execute(args, context) {
    const stateBefore = getState(context)
    const routingGate = discoveryRoutingGate(context, "ov_structural")
    if (routingGate) return routingGate
    if (!stateBefore.sourceRoot) {
      return compact({
        status: "PARSER_SESSION_REQUIRED",
        parser: "structural",
        directive: "Start or resume the OpenViking retrieval session before parser navigation. This redirect consumed no structural budget.",
        _budget: noChargeBudget(stateBefore, "structural"),
      })
    }
    const paths = [...new Set(args.paths.map((value) => value.trim()).filter(Boolean))]
    const unsafePaths = paths.filter((value) => !safeRelativeScope(value))
    if (unsafePaths.length) {
      return compact({
        status: "PARSER_SCOPE_REJECTED",
        parser: "structural",
        rejected_paths: unsafePaths,
        reason: "parser scopes must be repository-relative and cannot contain parent traversal",
        directive: "Use a canonical repository-relative path returned by OpenViking. This rejection consumed no structural budget.",
        _budget: noChargeBudget(stateBefore, "structural"),
      })
    }
    const ungroundedPaths = paths.filter((value) => !scopeHasObservedEvidence(stateBefore, value))
    if (ungroundedPaths.length) {
      return compact({
        status: "PARSER_SCOPE_UNGROUNDED",
        parser: "structural",
        ungrounded_paths: ungroundedPaths,
        required_next_tool: "ov_find",
        required_next_input: {
          root: stateBefore.sourceRoot,
          query: `${args.symbols.join(" ")} implementation in ${ungroundedPaths.join(" ")}`,
          limit: 6,
          min_score: 0.25,
          include_overviews: false,
        },
        directive: "Ground the requested scope with the returned OpenViking route before parser navigation. This redirect consumed no structural budget.",
        _budget: noChargeBudget(stateBefore, "structural"),
      })
    }
    const budget = consumeBudget(context, "structural")
    const symbols = [...new Set(args.symbols.map((value) => value.trim()).filter(Boolean))]
    for (const symbol of symbols) recordSearch(context, symbol)
    const structuralPython = (await graphifyPython()) ?? PYTHON
    const command = [
      structuralPython,
      STRUCTURAL_MAP,
      "--repo",
      context.worktree,
      "--limit",
      String(Math.min(args.per_kind_limit ?? 5, 8)),
      ...symbols.flatMap((symbol) => ["--symbol", symbol]),
      ...paths.flatMap((value) => ["--path", value]),
    ]
    const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe", env: process.env })
    const timer = setTimeout(() => proc.kill(), 12_000)
    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]).finally(() => clearTimeout(timer))
      if (exitCode !== 0) throw new Error(`Structural navigation failed (${exitCode}): ${stderr.trim() || stdout.trim()}`)
      const result = JSON.parse(stdout) as JsonObject
      const plan: ReadWindowInput[] = []
      for (const row of Array.isArray(result.symbols) ? result.symbols : []) {
        const ranked = [
          ...(row.definitions ?? []),
          ...(row.test_references ?? []),
          ...(row.imports ?? []),
          ...(row.references ?? []),
        ]
        for (const hit of ranked) {
          const hitLine = Number(hit.line)
          if (!hit.path || !hitLine) continue
          const hitEnd = Number(hit.end_line)
          const windowEnd = Number.isFinite(hitEnd) && hitEnd >= hitLine
            ? Math.min(Math.max(hitEnd + 5, hitLine + 20), hitLine + 80)
            : hitLine + 45
          const uri = `${stateBefore.sourceRoot}/${String(hit.path).replace(/^\.\//, "")}`
          const item = { uri, start: Math.max(1, hitLine - 15), end: windowEnd }
          if (!plan.some((existing) => existing.uri === item.uri && existing.start === item.start && existing.end === item.end)) {
            plan.push(item)
          }
          if (plan.length >= 4) break
        }
        if (plan.length >= 4) break
      }
      return compact({
        ...result,
        grounded_paths: paths,
        verification_plan: {
          count: plan.length,
          required_next_tool: plan.length ? "ov_read_windows" : undefined,
          required_next_input: plan.length ? { items: plan } : undefined,
        },
        directive: "Use structural candidates only to select source windows. Verify calls, overrides, implementations, and test behavior before claiming them.",
        _budget: budget,
      })
    } catch (error) {
      clearTimeout(timer)
      refundBudget(context, "structural")
      throw error
    }
  },
})

function semanticFallbackTool(state: SessionState): string | undefined {
  const limits = PROFILE_LIMITS[state.profile]
  if (state.usage.local_search < limits.local_search) return "ov_local_search"
  if (state.usage.grep < limits.grep) return "ov_grep"
  return state.artifactMode || legacyAgentControlsEnabled() ? "ov_finalize_evidence" : undefined
}

export const find = tool({
  description: "Find implementation-file leads by behavior/subsystem. With summary_uris, expand cached index summaries from the last source-first result only; no search. Verify behavior in current source.",
  args: {
    root: tool.schema.string().describe(sourceRootDescription),
    query: tool.schema.string().min(2).describe("Behavior, subsystem, dependency, or test concept"),
    limit: tool.schema.number().int().min(1).max(6).default(6),
    min_score: tool.schema.number().min(0).max(1).default(0.25),
    include_overviews: tool.schema.boolean().default(false),
    source_only: tool.schema.boolean().default(false).describe("Exclude documentation and overview resources when verified implementation source is required"),
    summary_uris: tool.schema.array(tool.schema.string().min(1)).min(1).max(32).optional()
      .describe("Optional on-demand navigation: select exact candidate URIs from the last source-first result, with its same root/query/session/worktree. Cache miss never searches; other search options do not apply."),
    context_char_budget: tool.schema.number().int().min(8_000).max(24_000).optional()
      .describe("Cached-summary response cap only; default 24000 characters. Whole summaries only, without changing task scope."),
  },
  async execute(args, context) {
    if (args.summary_uris !== undefined) return compact(cachedIndexedCandidateSummaries(args, context))
    bindRoot(context, args.root)
    const routingGate = discoveryRoutingGate(context, "ov_find")
    if (routingGate) return routingGate
    const state = getState(context)
    if (state.semanticFindCircuitOpen) {
      const requiredNextTool = semanticFallbackTool(state)
      return compact({
        available: false,
        status: "semantic-find-circuit-open",
        query: args.query,
        resources: [],
        count: 0,
        required_next_tool: requiredNextTool,
        directive: requiredNextTool
          ? `SEMANTIC_FIND_UNAVAILABLE: do not call ov_find again in this session; continue with ${requiredNextTool}.`
          : "SEMANTIC_FIND_UNAVAILABLE: this session has no remaining fallback search capacity. The failed search proves no source or relationship; independent repository inspection remains available.",
        _budget: noChargeBudget(state, "find"),
      })
    }
    const budget = consumeBudget(context, "find")
    recordSearch(context, args.query, "semantic")
    const requestedLimit = args.limit ?? 6
    const limit = Math.min(requestedLimit, 6)
    const minScore = args.min_score ?? 0.25
    const includeOverviews = args.include_overviews ?? false
    const sourceOnly = args.source_only ?? false
    const requestLimit = Math.min(50, Math.max(limit * 3, limit))
    let data: JsonObject
    try {
      data = await run([
        "find",
        args.query,
        "--context-type",
        "resource",
        "-u",
        args.root,
        "-n",
        String(requestLimit),
        "-o",
        "json",
      ])
    } catch (error) {
      state.semanticFindFailures += 1
      state.semanticFindCircuitOpen = true
      const limits = PROFILE_LIMITS[state.profile]
      const reserved = Math.max(0, limits.find - state.usage.find)
      state.usage.find = limits.find
      const requiredNextTool = semanticFallbackTool(state)
      return compact({
        available: false,
        status: "semantic-find-backend-failed",
        query: args.query,
        resources: [],
        count: 0,
        backend_error: error instanceof Error ? error.message : String(error),
        semantic_circuit: { open: true, failures: state.semanticFindFailures },
        required_next_tool: requiredNextTool,
        directive: requiredNextTool
          ? `SEMANTIC_FIND_UNAVAILABLE: do not call ov_find again in this session; continue with ${requiredNextTool}.`
          : "SEMANTIC_FIND_UNAVAILABLE: this session has no remaining fallback search capacity. The failed search proves no source or relationship; independent repository inspection remains available.",
        _budget: { ...noChargeBudget(state, "find"), charged: 1, circuit_reserved: reserved },
      })
    }
    const resources = Array.isArray(data?.result?.resources) ? data.result.resources : []
    const seen = new Set<string>()
    const candidates = resources
      .filter((item: JsonObject) => includeOverviews || !String(item.uri).endsWith("/.overview.md"))
      .filter((item: JsonObject) => {
        if (!sourceOnly) return true
        const file = normalizeEvidenceFile(String(item.uri ?? ""), state.sourceRoot).toLowerCase()
        return Boolean(file)
          && !file.startsWith("docs/")
          && !/(^|\/)(?:readme|changelog)(?:\.[^/]*)?$/i.test(file)
          && !/\.(?:md|mdx|rst|txt)$/i.test(file)
          && !/(^|\/)(?:tests?|specs?)(\/|$)|(?:^|[_.-])test(?:[_.-]|$)|\.spec\./i.test(file)
          && isImplementationSourcePath(file)
      })
      .filter((item: JsonObject) => Number(item.score ?? 0) >= minScore)
      .filter((item: JsonObject) => {
        if (!item.uri || seen.has(item.uri)) return false
        seen.add(item.uri)
        return true
      })
      .slice(0, limit)
    const filtered = await Promise.all(candidates.map(async (item: JsonObject) => ({
        uri: item.uri,
        score: item.score,
        level: item.level,
        evidence_type: "semantic-lead",
        citation: await repositoryCitation(String(item.uri), getState(context).sourceRoot, context?.worktree),
      })))
    return compact({
      query: args.query,
      resources: filtered,
      count: filtered.length,
      requested_limit: requestedLimit,
      effective_limit: limit,
      directive: "Inspect relevant source from the returned files. If source-selected symbols need unresolved relationship retrieval in this active session, call ov_resolve_symbol_context; it performs exact search and the selected graph/native plan without restarting counters. ov_retrieve_symbol_context is the fresh-session entry. Cite only verified citation.repository_path values.",
      _budget: budget,
    })
  },
})

export const read_window = tool({
  description: "Read numbered source; requests over 120 lines return explicit continuation, not complete coverage.",
  args: {
    uri: tool.schema.string().describe("Exact Viking file URI returned by ov_grep or ov_find"),
    start: tool.schema.number().int().min(1).describe("First one-based source line"),
    end: tool.schema.number().int().min(1).describe("Requested last one-based line; one call returns at most 120 lines"),
  },
  async execute(args, context) {
    const routingGate = discoveryRoutingGate(context, "ov_read_window")
    if (routingGate) return routingGate
    if (args.end < args.start) throw new Error("end must be greater than or equal to start")
    const sourceRoot = getState(context).sourceRoot
    if (sourceRoot && !args.uri.startsWith(`${sourceRoot}/`)) {
      throw new Error(`OpenViking session is bound to ${sourceRoot}; refusing read URI ${args.uri}`)
    }
    const requestedEnd = args.end
    const boundedEnd = Math.min(args.end, args.start + 119)
    const budget = consumeBudget(context, "read_window")
    let data: JsonObject
    try {
      data = await run(["read", args.uri, "-o", "json"])
    } catch (error) {
      refundBudget(context, "read_window")
      throw error
    }
    if (typeof data?.result !== "string") {
      refundBudget(context, "read_window")
      throw new Error("URI is not an exact readable source file; read_window budget was not consumed")
    }
    const lines = splitSourceLines(data.result)
    if (args.start > lines.length) {
      refundBudget(context, "read_window")
      const state = getState(context)
      return compact({
        uri: args.uri,
        requested_range: { start: args.start, end: requestedEnd },
        returned_range: null,
        total_lines: lines.length,
        evidence_type: "source-window",
        content: "",
        eof: true,
        truncated: false,
        remaining_requested_lines: 0,
        next_window: null,
        directive: "Requested start is beyond end of file; no source lines were returned.",
        _budget: {
          ...budget,
          charged: 0,
          used: state.usage.read_window,
          remaining: PROFILE_LIMITS[state.profile].read_window - state.usage.read_window,
        },
      })
    }
    const start = args.start
    const end = Math.min(boundedEnd, lines.length)
    const lastExistingRequestedLine = Math.min(requestedEnd, lines.length)
    const truncated = end < lastExistingRequestedLine
    const nextWindow = truncated
      ? { start: end + 1, end: Math.min(lastExistingRequestedLine, end + 120) }
      : null
    const content = lines
      .slice(start - 1, end)
      .map((line: string, index: number) => `${start + index}: ${line}`)
      .join("\n")
    const citation = await virtualCitationMetadata(args.uri, sourceRoot, context?.worktree)
    if (citation.repository_path) {
      recordEvidence(context, [{ path: citation.repository_path, start, end }], content)
    }
    return compact({
      uri: args.uri,
      ...citation,
      requested_range: { start: args.start, end: requestedEnd },
      returned_range: { start, end },
      start,
      end,
      total_lines: lines.length,
      evidence_type: "source-window",
      eof: end >= lines.length,
      truncated,
      remaining_requested_lines: Math.max(0, lastExistingRequestedLine - end),
      next_window: nextWindow,
      directive: truncated
        ? "Evidence after returned_range was not read. Request next_window only if it is still required for the claim."
        : "The requested range is complete within the file.",
      content,
      _budget: budget,
    })
  },
})

export const read_windows = tool({
  description: "Read numbered source windows; one unit per window, one backend fetch per distinct URI in the batch.",
  args: {
    items: tool.schema
      .array(
        tool.schema.object({
          uri: tool.schema.string().describe("Exact Viking file URI returned by ov_grep, ov_symbols, or ov_find"),
          start: tool.schema.number().int().min(1),
          end: tool.schema.number().int().min(1).describe("Requested last line; one window returns at most 120 lines"),
        }),
      )
      .min(1)
      .max(5),
  },
  async execute(args, context, callerEntries: readonly JsonObject[] = []) {
    const stateBefore = getState(context)
    let matchedGraphPlan: ReadWindowInput[] | undefined
    let matchedNativePlan: ReadWindowInput[] | undefined
    if (stateBefore.pendingGraphPlan?.length) {
      const requestedKeys = args.items.map((item) => `${item.uri}:${item.start}-${item.end}`).sort()
      const requiredKeys = stateBefore.pendingGraphPlan.map((item) => `${item.uri}:${item.start}-${item.end}`).sort()
      if (JSON.stringify(requestedKeys) !== JSON.stringify(requiredKeys)) {
        return compact({
          windows: [],
          errors: [],
          skipped: args.items.map((item) => ({ ...item, reason: "pending graph verification plan must be read first" })),
          count: 0,
          routing_gate: "GRAPH_PLAN_REQUIRED",
          required_next_input: { items: stateBefore.pendingGraphPlan },
          directive: "Call ov_read_windows next with required_next_input.items unchanged. This rejection consumed no read-window budget.",
          _budget: { ...budgetSnapshot(stateBefore), charged: 0 },
        })
      }
      matchedGraphPlan = [...stateBefore.pendingGraphPlan]
    }
    if (!matchedGraphPlan && stateBefore.pendingNativePlan?.length) {
      const requestedKeys = args.items.map((item) => `${item.uri}:${item.start}-${item.end}`).sort()
      const requiredKeys = stateBefore.pendingNativePlan.map((item) => `${item.uri}:${item.start}-${item.end}`).sort()
      if (JSON.stringify(requestedKeys) !== JSON.stringify(requiredKeys)) {
        return compact({
          windows: [],
          errors: [],
          skipped: args.items.map((item) => ({ ...item, reason: "pending native impact plan must be read first" })),
          count: 0,
          routing_gate: "NATIVE_PLAN_REQUIRED",
          required_next_input: { items: stateBefore.pendingNativePlan },
          directive: "Call ov_read_windows next with required_next_input.items unchanged. This rejection consumed no read-window budget.",
          _budget: { ...budgetSnapshot(stateBefore), charged: 0 },
        })
      }
      matchedNativePlan = [...stateBefore.pendingNativePlan]
    }
    if (!matchedGraphPlan && !matchedNativePlan) {
      const routingGate = discoveryRoutingGate(context, "ov_read_windows")
      if (routingGate) return routingGate
    }
    const sourceRoot = stateBefore.sourceRoot
    const errors: JsonObject[] = []
    const skipped: JsonObject[] = []
    const unique = new Map<string, JsonObject>()
    for (const item of args.items) {
      if (item.end < item.start) {
        errors.push({ uri: item.uri, requested_range: { start: item.start, end: item.end }, error: "end is before start" })
        continue
      }
      if (sourceRoot && !item.uri.startsWith(`${sourceRoot}/`)) {
        errors.push({ uri: item.uri, requested_range: { start: item.start, end: item.end }, error: `session is bound to ${sourceRoot}` })
        continue
      }
      const key = `${item.uri}:${item.start}-${item.end}`
      if (unique.has(key)) {
        skipped.push({ uri: item.uri, requested_range: { start: item.start, end: item.end }, reason: "duplicate window in batch" })
      } else {
        unique.set(key, item)
      }
    }
    const remaining = PROFILE_LIMITS[stateBefore.profile].read_window - stateBefore.usage.read_window
    const requested = [...unique.values()]
    const executable = requested.slice(0, Math.max(0, remaining))
    for (const item of requested.slice(executable.length)) {
      skipped.push({ uri: item.uri, requested_range: { start: item.start, end: item.end }, reason: "insufficient read-window budget" })
    }
    if (!executable.length) {
      return compact({ windows: [], errors, skipped, count: 0, _budget: budgetSnapshot(stateBefore) })
    }
    const reserved = reserveBudget(context, "read_window", executable.length)
    const byUri = new Map<string, Promise<JsonObject>>()
    const useWorktreeOnMiss = Boolean(matchedGraphPlan && context?.[COMPOSITE_ROUTING] === true)
    const staleOverlaySet = getStaleOverlayFileSet(stateBefore.graphPreflight)
    for (const item of executable) {
      if (byUri.has(item.uri)) continue
      const relFromUri = sourceRoot && item.uri.startsWith(`${sourceRoot}/`)
        ? safeRelativeSourcePath(item.uri.slice(sourceRoot.length + 1))
        : undefined
      if (relFromUri && staleOverlaySet.has(relFromUri)) {
        byUri.set(item.uri, readWorktreeSource(relFromUri, context.worktree).then((source) =>
          source && !source.content.includes("\x00")
            ? { result: source.content, _worktree_path: source.repository_path, _dirty_overlay: true }
            : run(["read", item.uri, "-o", "json"]).catch((error) => ({
                _error: error instanceof Error ? error.message.split("\n")[0] : String(error),
              })),
        ))
        continue
      }
      const indexed = run(["read", item.uri, "-o", "json"]).catch((error) => ({
        _error: error instanceof Error ? error.message.split("\n")[0] : String(error),
      }))
      byUri.set(item.uri, useWorktreeOnMiss
        ? indexed.then(data => recoverMissingGraphSource(data, item.uri, sourceRoot, context.worktree))
        : indexed)
    }
    const loaded = new Map<string, JsonObject>()
    await Promise.all([...byUri].map(async ([uri, promise]) => loaded.set(uri, await promise)))
    const callerSourceByUri = new Map<string, string[]>()
    const includeCallerRows = matchedGraphPlan && stateBefore.fresh === true && callerEntries.length > 0
    const windows: JsonObject[] = []
    let refunded = 0
    for (const item of executable) {
      const data = loaded.get(item.uri) ?? {}
      if (data._error || typeof data.result !== "string") {
        errors.push({ uri: item.uri, requested_range: { start: item.start, end: item.end }, error: data._error ?? "URI is not an exact readable source file" })
        refunded += 1
        continue
      }
      const lines = splitSourceLines(data.result)
      if (includeCallerRows && !data._dirty_overlay) callerSourceByUri.set(item.uri, lines)
      if (item.start > lines.length) {
        errors.push({ uri: item.uri, requested_range: { start: item.start, end: item.end }, error: "start is beyond end of file", total_lines: lines.length })
        refunded += 1
        continue
      }
      const boundedEnd = Math.min(item.end, item.start + 119)
      const start = item.start
      const end = Math.min(boundedEnd, lines.length)
      const lastExistingRequestedLine = Math.min(item.end, lines.length)
      const truncated = end < lastExistingRequestedLine
      const content = lines
        .slice(start - 1, end)
        .map((line: string, index: number) => `${start + index}: ${line}`)
        .join("\n")
      const citation = data._dirty_overlay && data._worktree_path
        ? { repository_path: data._worktree_path, citation_status: "verified-worktree-file",
            source_origin: "worktree", worktree_overlay: "live-disk-dirty-file" }
        : data._worktree_path
          ? { repository_path: data._worktree_path, citation_status: "verified-worktree-file",
              source_origin: "worktree", index_read_error: "NOT_FOUND" }
          : await virtualCitationMetadata(item.uri, sourceRoot, context?.worktree)
      const window = {
        uri: item.uri,
        ...citation,
        requested_range: { start: item.start, end: item.end },
        returned_range: { start, end },
        start,
        end,
        total_lines: lines.length,
        evidence_type: "source-window",
        eof: end >= lines.length,
        truncated,
        remaining_requested_lines: Math.max(0, lastExistingRequestedLine - end),
        next_window: truncated ? { start: end + 1, end: Math.min(lastExistingRequestedLine, end + 120) } : null,
        content,
      }
      windows.push(window)
      if (citation.repository_path) {
        recordEvidence(context, [{ path: citation.repository_path, start, end }], content)
      }
    }
    // Reuse the fetched file to show the source at an uncovered caller locator.
    // The separate row does not extend the verified call-site range or prove scope.
    if (includeCallerRows) {
      for (const entry of callerEntries) {
        const locator = entry.graph_entity_locator
        const line = locator?.line
        const uri = entry.item?.uri
        if (!Number.isSafeInteger(line) || line < 1 || line >= entry.target_line) continue
        const window = windows.find(row => row.uri === uri && row.start <= entry.target_line && row.end >= entry.target_line
          && row.citation_status === "verified-worktree-file" && row.repository_path === locator.repository_path)
        if (!window || windows.some(row => row.uri === uri && row.start <= line && row.end >= line)) continue
        const text = callerSourceByUri.get(uri)?.[line - 1]
        if (!text?.trim()) continue
        // For an inferred edge, require the graph label to match a declaration
        // on this row. This only corroborates the locator, not the edge.
        if (entry.evidence_class === "inferred-lead") {
          const caller = String(locator.name ?? "").trim().replace(/^\./, "").replace(/\(\)$/, "")
          if (!graphLookupMember.test(caller) || definitionName(text, locator.repository_path) !== caller) continue
        }
        const numbered = `${line}: ${text}`
        if (!windows.some(row => row.uri === uri && row.caller_locator_source_row === numbered)) {
          window.caller_locator_source_row = numbered
        }
      }
    }
    recordExactIdentifiers(context, windows.map((window) => window.content))
    if (refunded) refundBudget(context, "read_window", refunded)
    const state = getState(context)
    const graphPlanSucceeded = Boolean(
      matchedGraphPlan
      && windows.length === matchedGraphPlan.length
      && errors.length === 0
      && skipped.length === 0,
    )
    let graphExpansionEvaluation: JsonObject | undefined
    if (graphPlanSucceeded) {
      state.pendingGraphPlan = undefined
      state.graphPlanCompleted = true
      state.graphPlansVerified += 1
      for (const window of windows) {
        const file = window.repository_path ?? normalizeEvidenceFile(String(window.uri ?? ""), state.sourceRoot)
        state.graphVerifiedSubsystems.add(pathSubsystem(file))
      }
      const remainingTopics = budgetSnapshot(state).topics_without_observed_provenance
      graphExpansionEvaluation = evaluateGraphExpansion(state)
      state.graphExpansionDecision = graphExpansionEvaluation
      if (graphExpansionEvaluation.eligible && graphExpansionEvaluation.input) {
        state.graphRouteDecision = "USE_GRAPH"
        state.graphRouteReason = "verified first-hop source exposed grounded symbols in additional subsystems"
        state.graphRouteAnchors = graphExpansionEvaluation.input.names
      }
      state.discoveryLocked = !graphExpansionEvaluation.eligible && remainingTopics.length === 0 && state.requiredInventories.length === 0
    }
    const nativePlanSucceeded = Boolean(
      matchedNativePlan
      && windows.length === matchedNativePlan.length
      && errors.length === 0
      && skipped.length === 0,
    )
    if (nativePlanSucceeded) {
      state.pendingNativePlan = undefined
      state.nativePlanCompleted = true
      const remainingTopics = budgetSnapshot(state).topics_without_observed_provenance
      state.discoveryLocked = remainingTopics.length === 0 && state.requiredInventories.length === 0
    }
    const remainingAfterPlan = budgetSnapshot(state).topics_without_observed_provenance
    const escalatedToBalanced = Boolean(
      (graphPlanSucceeded || nativePlanSucceeded)
      && remainingAfterPlan.length > 0
      && state.routingObjective === "speed",
    )
    if (escalatedToBalanced) {
      state.routingObjective = "balanced"
      state.graphRouteReason = "speed verification left named topic gaps; session escalated to balanced gap closure"
    }
    const graphExpansion = graphExpansionEvaluation?.eligible ? graphExpansionEvaluation.input : undefined
    // Ordinary source delivery reports a read result, even after discovery
    // closes or a later read fails. Finalization belongs to explicit controls.
    const controlledRead = state.artifactMode || legacyAgentControlsEnabled()
    const closedPlanDecision = controlledRead ? "FINALIZE_NOW" : "DISCOVERY_PASS_CLOSED"
    const postGraphRouting = matchedGraphPlan
      ? graphPlanSucceeded
        ? {
            status: "GRAPH_PLAN_VERIFIED",
            topics_without_observed_provenance: budgetSnapshot(state).topics_without_observed_provenance,
            objective: state.routingObjective,
            expansion_gate: graphExpansionEvaluation,
            escalated_from: escalatedToBalanced ? "speed" : undefined,
            decision: graphExpansion
              ? "EXPAND_VERIFIED_GRAPH"
              : state.discoveryLocked
              ? closedPlanDecision
              : state.requiredInventories.length
                ? "COMPLETE_DECLARED_INVENTORIES"
                : escalatedToBalanced
                  ? "ESCALATE_BALANCED_GAPS"
                  : "SEARCH_NAMED_GAPS_ONLY",
          }
        : {
            status: "GRAPH_PLAN_INCOMPLETE",
            decision: "RETRY_CANONICAL_PLAN",
            required_next_input: { items: state.pendingGraphPlan },
          }
      : undefined
    const postNativeRouting = matchedNativePlan
      ? nativePlanSucceeded
        ? {
            status: "NATIVE_PLAN_VERIFIED",
            topics_without_observed_provenance: budgetSnapshot(state).topics_without_observed_provenance,
            objective: state.routingObjective,
            escalated_from: escalatedToBalanced ? "speed" : undefined,
            decision: state.discoveryLocked
              ? closedPlanDecision
              : state.requiredInventories.length
                ? "COMPLETE_DECLARED_INVENTORIES"
                : escalatedToBalanced
                  ? "ESCALATE_BALANCED_GAPS"
                  : "SEARCH_NAMED_GAPS_ONLY",
          }
        : {
            status: "NATIVE_PLAN_INCOMPLETE",
            decision: "RETRY_CANONICAL_PLAN",
            required_next_input: { items: state.pendingNativePlan },
          }
      : undefined
    const postPlanDirective = state.discoveryLocked
      ? state.artifactMode
        ? `FINALIZE_NOW: ${matchedNativePlan ? "native-ranked" : "graph-selected"} source and prior exact evidence cover every required topic; continue to the explicitly requested artifact audit.`
        : legacyAgentControlsEnabled()
          ? `CONTEXT_READY: ${matchedNativePlan ? "native-ranked" : "graph-selected"} source and prior exact evidence cover every required topic; return the verified context.`
          : retrievalEvidenceDirective("SOURCE_READ_RESULT", "This reply reports delivered windows and read errors; discovery closure does not resolve earlier evidence gaps.")
      : graphExpansion
        ? "EXPAND_VERIFIED_GRAPH: follow the returned second-batch graph input; only identifiers observed in the first source batch are eligible."
      : escalatedToBalanced
        ? `ESCALATE_BALANCED_GAPS: search only these named gaps: ${remainingAfterPlan.join(", ")}.`
        : matchedGraphPlan
          ? "The graph plan was attempted. Continue only for returned topic gaps or declared exact inventories."
          : matchedNativePlan
            ? "The native impact plan was attempted. Continue only for returned topic gaps or declared exact inventories."
            : "Each returned window is independent evidence. Follow next_window only when the unresolved claim requires it."
    return compact({
      routing_gate: state.discoveryLocked ? controlledRead ? "FINALIZE_NOW" : "SOURCE_READ_RESULT"
        : escalatedToBalanced ? "ESCALATE_BALANCED_GAPS" : undefined,
      required_next_tool: graphExpansion
        ? "ov_graph_neighbors"
        : state.discoveryLocked && state.artifactMode
          ? "ov_finalize_evidence"
          : undefined,
      required_next_input: graphExpansion,
      post_graph_routing: postGraphRouting,
      post_native_routing: postNativeRouting,
      directive: postPlanDirective,
      windows,
      errors,
      skipped,
      count: windows.length,
      unique_backend_reads: byUri.size,
      _budget: {
        ...reserved,
        charged: executable.length - refunded,
        used: state.usage.read_window,
        remaining: PROFILE_LIMITS[state.profile].read_window - state.usage.read_window,
      },
    })
  },
})

export const resolve_symbol_context = tool({
  description: "Continue the active session: resolve source-selected identities and execute graph/native source plans, optionally filtered by direction and relation. Reuse budgets/gates; fresh sessions use ov_retrieve_symbol_context.",
  args: {
    root: tool.schema.string().default("").describe(sourceRootDescription + "; omit to reuse session root or inspect the repository"),
    symbols: tool.schema.array(tool.schema.string().min(1)).min(1).max(9)
      .describe("Source-declared identifiers. A displayed owner/member name is not necessarily a declaration lookup key; retain actual source qualification and owner/file context, without inventing or stripping qualification."),
    per_symbol_limit: tool.schema.number().int().min(1).max(20).default(2),
    max_total_per_symbol: tool.schema.number().int().min(1).max(50).default(8),
    relationship_scope: relationshipScopeSchema,
    direction: tool.schema.enum(["outgoing", "incoming", "both"]).optional()
      .describe("Optional graph direction: incoming for callers, outgoing for callees; omission keeps the existing plan"),
    relations: tool.schema.array(tool.schema.string().min(1)).max(6).optional()
      .describe("Optional graph relation filter, such as calls or inherits; graph vocabulary is backend-specific"),
    per_node_limit: tool.schema.number().int().min(1).max(200).optional()
      .describe("Optional graph neighbor sample limit per anchor (values >6 are clamped to 6)"),
    path: tool.schema.string().optional()
      .describe("Optional compatibility hint accepted and ignored by repository-wide symbol lookup"),
    diversify: tool.schema.boolean().optional()
      .describe("Optional graph subsystem diversity sampling; not a completeness guarantee"),
    graph_mode: tool.schema.enum(["auto", "off", "required"]).optional()
      .describe("Optional compatibility field accepted when continuing an active session"),
    caller_inventory: tool.schema.boolean().optional()
      .describe("Optional compatibility field; when true and direction is omitted, defaults graph direction to incoming"),
  },
  async execute(args, context, definitionSources: readonly ConceptDefinitionSource[] = [], callerSearch?: CallerSearchSample) {
    context = { ...context, [COMPOSITE_ROUTING]: true }
    let resolvedRoot = (args.root ?? "").trim()
    if (!resolvedRoot) {
      const existingState = sessions.get(sessionID(context))
      if (existingState?.sourceRoot) {
        resolvedRoot = existingState.sourceRoot
      } else {
        const inspected = parseToolOutput(await index_repository.execute({
          action: "inspect", root: DEFAULT_ROOT, wait_timeout_seconds: 600, confirm_external_processing: false,
        }, context))
        if (inspected.status !== "INDEX_PRESENT") return compact({ ...inspected, route_stage: "index-inspection" })
        resolvedRoot = String(inspected.root)
      }
    }
    const relationshipScope = relationshipScopeSchema.parse(args.relationship_scope)
    const clampedPerSymbolLimit = Math.min(6, Math.max(1, args.per_symbol_limit ?? 2))
    const clampedMaxTotalPerSymbol = Math.min(12, Math.max(4, args.max_total_per_symbol ?? 8))
    const clampedPerNodeLimit = args.per_node_limit !== undefined ? Math.min(6, Math.max(1, args.per_node_limit)) : undefined
    const executedTools = ["ov_symbols"]
    const stageMetrics: JsonObject[] = []
    const preserveBlocking = !getState(context).artifactMode && !legacyAgentControlsEnabled()
    const rejectedStage = (result: JsonObject) => preserveBlocking
      && ((result.routing_gate && result.attempted_tool) || result.status === "GRAPH_REQUEST_NOT_READY")
    let blockedStage: JsonObject | undefined
    const measured = async (name: string, batch: number, operation: () => Promise<unknown>) => {
      const started = performance.now()
      const result = parseToolOutput(await operation())
      stageMetrics.push({
        tool: name,
        batch,
        elapsed_ms: Math.round((performance.now() - started) * 10) / 10,
        output_chars: JSON.stringify(result).length,
      })
      if (rejectedStage(result)) blockedStage = {
        operation: name,
        status: result.status,
        routing_gate: result.routing_gate,
        reason_code: result.reason_code,
        reason: result.reason,
        directive: result.directive,
        skipped: result.skipped,
        recovery: result.recovery,
        required_next_tool: result.required_next_tool,
        required_next_input: result.required_next_input,
      }
      return result
    }
    const symbolResult = await measured("ov_symbols", 0, () => executeSourceSelected(symbols, {
        root: resolvedRoot,
        symbols: args.symbols,
        per_symbol_limit: clampedPerSymbolLimit,
        max_total_per_symbol: clampedMaxTotalPerSymbol,
      }, context, definitionSources, callerSearch))
    let route = symbolResult.routing as JsonObject | undefined
    const graphResults: JsonObject[] = []
    const sourceResults: JsonObject[] = []
    const effectiveDirection = args.direction ?? (args.caller_inventory === true ? "incoming" : undefined)
    for (let step = 0; step < 6 && !blockedStage && route?.required_next_tool && route.required_next_input; step += 1) {
      if (route.required_next_tool === "ov_graph_neighbors") {
        executedTools.push("ov_graph_neighbors")
        const result = await measured("ov_graph_neighbors", graphResults.length + 1, () =>
          graph_neighbors.execute({ ...route!.required_next_input,
            ...(effectiveDirection !== undefined ? { direction: effectiveDirection } : {}),
            ...(args.relations !== undefined ? { relations: args.relations } : {}),
            ...(clampedPerNodeLimit !== undefined ? { per_node_limit: clampedPerNodeLimit } : {}),
            ...(args.diversify !== undefined ? { diversify: args.diversify } : {}),
            ...(relationshipScope === "cross-file" ? { relationship_scope: relationshipScope } : {}) }, context))
        graphResults.push(result)
        route = result.routing as JsonObject | undefined
        continue
      }
      if (route.required_next_tool === "ov_read_windows") {
        executedTools.push("ov_read_windows")
        const graphBatch = graphResults.at(-1)
        const callerEntries = preserveBlocking && getState(context).task === "code-retrieval"
          && graphBatch?.commit_match === true
          ? (graphBatch.verification_plan?.entries ?? []).filter((entry: JsonObject) =>
              entry.relation === "calls" && entry.direction === "incoming"
              && (entry.evidence_class === "extracted-location"
                || (entry.evidence_class === "inferred-lead" && entry.basis !== "neighbor-definition-location"))
              && entry.graph_entity_locator?.evidence_class === "graph-only-navigation")
          : []
        const result = await measured("ov_read_windows", sourceResults.length + 1, () =>
          read_windows.execute(route!.required_next_input, context, callerEntries))
        sourceResults.push(result)
        route = result.required_next_tool
          ? { required_next_tool: result.required_next_tool, required_next_input: result.required_next_input }
          : undefined
        continue
      }
      break
    }

    const graphPackets = graphResults.filter((result) => !rejectedStage(result))
    const sourcePackets = sourceResults.filter((result) => !rejectedStage(result))
    const graphResult = graphPackets[0]
    const lastSourceResult = sourcePackets.at(-1)
    const sourceResult = lastSourceResult
      ? {
          ...lastSourceResult,
          windows: sourcePackets.flatMap((result) => result.windows ?? []),
          errors: sourcePackets.flatMap((result) => result.errors ?? []),
          skipped: sourcePackets.flatMap((result) => result.skipped ?? []),
          count: sourcePackets.reduce((sum, result) => sum + Number(result.count ?? 0), 0),
          unique_backend_reads: sourcePackets.reduce((sum, result) => sum + Number(result.unique_backend_reads ?? 0), 0),
          graph_batch_routing: sourcePackets.map((result) => result.post_graph_routing).filter(Boolean),
        }
      : undefined

    const state = getState(context)
    const finalState = budgetSnapshot(state)
    const graphCandidates = graphPackets.flatMap((result) =>
      (result.results ?? []).flatMap((item: JsonObject) => item.neighbors ?? []),
    )
    const plannedWindows = graphPackets.reduce(
      (sum, result) => sum + Number(result.verification_plan?.count ?? 0),
      0,
    )
    const verifiedWindows = sourcePackets.reduce((sum, result) => sum + Number(result.count ?? 0), 0)
    const verifiedSubsystems = [...new Set(sourcePackets.flatMap((result) =>
      (result.windows ?? []).map((window: JsonObject) =>
        pathSubsystem(window.repository_path ?? normalizeEvidenceFile(String(window.uri ?? ""), state.sourceRoot)),
      ),
    ))].sort()
    const retrievalMetrics = {
      stages: stageMetrics,
      total_tool_elapsed_ms: Math.round(stageMetrics.reduce((sum, item) => sum + Number(item.elapsed_ms ?? 0), 0) * 10) / 10,
      total_tool_output_chars: stageMetrics.reduce((sum, item) => sum + Number(item.output_chars ?? 0), 0),
      graph_batches: graphPackets.length,
      graph_candidates_returned: graphCandidates.length,
      inferred_graph_candidates: graphCandidates.filter((candidate: JsonObject) => candidate.inferred === true).length,
      planned_source_windows: plannedWindows,
      verified_source_windows: verifiedWindows,
      candidate_to_window_rate: graphCandidates.length
        ? Math.round((plannedWindows / graphCandidates.length) * 1000) / 1000
        : 0,
      source_verification_yield: plannedWindows
        ? Math.round((verifiedWindows / plannedWindows) * 1000) / 1000
        : 0,
      verified_subsystems: verifiedSubsystems,
      expansion_gate: state.graphExpansionDecision,
    }
    const contextReady = !blockedStage && (sourceResult?.routing_gate === "FINALIZE_NOW" || state.discoveryLocked)
    // Standalone tools return active handoffs. Once this composite has completed
    // them, retain their provenance without presenting the old handoffs as work.
    // Read failures, pending plans and explicit controller modes keep their contract.
    const completedStageHandoff = contextReady && !state.artifactMode && !legacyAgentControlsEnabled()
      && Number(sourceResult?.count ?? 0) > 0
      && !sourceResult?.errors?.length && !sourceResult?.skipped?.length
      && !state.pendingGraphPlan?.length && !state.pendingNativePlan?.length
    const stageRouting = (routing: JsonObject | undefined) => {
      if (!completedStageHandoff || !routing?.required_next_tool
        || !executedTools.includes(routing.required_next_tool)) return routing
      const { required_next_tool, required_next_input, gate, after_read, ...provenance } = routing
      return {
        ...provenance,
        handoff_status: "executed-in-composite",
        executed_next_tool: required_next_tool,
        executed_next_input: required_next_input,
      }
    }
    const stagePlan = (plan: JsonObject | undefined) => completedStageHandoff
      && executedTools.includes("ov_read_windows") && plan?.read_windows_items?.length
      ? { ...plan, directive: "The composite executed this source plan. Its entries retain navigation provenance, not pending read instructions or proof of relationship semantics." }
      : plan
    const requiredNextTool = blockedStage ? blockedStage.required_next_tool : contextReady
      ? state.artifactMode ? "ov_finalize_evidence" : undefined
      : sourceResult?.required_next_tool
        ?? route?.required_next_tool
        ?? symbolResult?.required_next_tool
    const coverageByTask: Record<TaskType, string[]> = {
      "code-retrieval": ["definition", "relationship"],
      architecture: ["definition", "relationship", "test", "boundary"],
      "change-impact": ["definition", "relationship", "test"],
      "bug-diagnosis": ["definition", "relationship", "test"],
      "test-analysis": ["definition", "test", "negative-check"],
    }
    const compactSourceResult = sourceResult
      ? {
          routing_gate: sourceResult.routing_gate,
          required_next_tool: sourceResult.required_next_tool,
          post_graph_routing: sourceResult.post_graph_routing,
          graph_batch_routing: sourceResult.graph_batch_routing,
          post_native_routing: sourceResult.post_native_routing,
          directive: sourceResult.directive,
          windows: sourceResult.windows,
          errors: sourceResult.errors,
          skipped: sourceResult.skipped,
          count: sourceResult.count,
          unique_backend_reads: sourceResult.unique_backend_reads,
        }
      : undefined
    return compact({
      status: blockedStage
        ? requiredNextTool ? "ROUTE_REQUIRES_MANUAL_ACTION" : "SYMBOL_CONTEXT_PARTIAL"
        : contextReady
        ? state.artifactMode ? "FINALIZE_NOW" : "CONTEXT_READY"
        : sourceResult
        ? "SYMBOL_CONTEXT_VERIFIED"
        : requiredNextTool
          ? "ROUTE_REQUIRES_MANUAL_ACTION"
          : "SYMBOL_CONTEXT_PARTIAL",
      executed_tools: executedTools,
      ...(blockedStage ? { blocked_stage: blockedStage } : {}),
      model_round_trips_saved: Math.max(0, executedTools.length - 1),
      retrieval_metrics: retrievalMetrics,
      symbol_result: {
        results: symbolResult.results,
        search_boundary: symbolResult.search_boundary,
        errors: symbolResult.errors,
        skipped: symbolResult.skipped,
        routing: stageRouting(symbolResult.routing),
      },
      graph_selection: graphResult
        ? {
            graph_available: graphResult.graph_available,
            graph_stats: graphResult.graph_stats,
            commit_match: graphResult.commit_match,
            freshness: graphResult.freshness,
            ...(relationshipScope === "cross-file" ? { relationship_scope: relationshipScope,
              scope_results: (graphResult.results ?? []).map((row: JsonObject) => ({ symbol: row.name,
                status: row.scope_status, excluded_neighbors: row.scope_excluded_neighbors })) } : {}),
            symbol_identity_candidates: (graphResult.results ?? []).some((row: JsonObject) => row.ambiguous_match && row.matched_nodes?.length)
              ? (graphResult.results ?? []).filter((row: JsonObject) =>
              row.ambiguous_match && row.matched_nodes?.length).map((row: JsonObject) => ({
                symbol: row.name, matches: row.matched_nodes, omitted_matching_nodes: row.omitted_matching_nodes,
              })) : undefined,
            verification_plan: stagePlan(graphResult.verification_plan),
            routing: stageRouting(graphResult.routing),
          }
        : undefined,
      graph_batches: graphPackets.length > 1
        ? graphPackets.map((result, index) => ({
            batch: index + 1,
            graph_available: result.graph_available,
            commit_match: result.commit_match,
            freshness: result.freshness,
            verification_plan: stagePlan(result.verification_plan),
          }))
        : undefined,
      source_result: compactSourceResult,
      discovery_locked: contextReady || state.discoveryLocked,
      required_next_tool: requiredNextTool,
      required_next_input: blockedStage ? blockedStage.required_next_input
        : contextReady ? undefined : sourceResult?.required_next_input ?? route?.required_next_input,
      context_packet: contextReady
        ? {
            required_topics: state.requiredTopics,
            unresolved_topics: finalState.topics_without_observed_provenance,
            observed_citations: observedCitationLedger(state, 24),
            graph_plan_status: finalState.graph_plan_status,
            native_plan_status: finalState.native_plan_status,
            directive: legacyAgentControlsEnabled()
              ? "Return canonical paths, exact ranges, verified excerpts, relationship provenance, and unresolved limits from this packet and source_result.windows."
              : "This packet contains canonical source locations, observed citations, and retrieval limits. Relationship candidates need relevant current-source evidence.",
          }
        : undefined,
      finalization_packet: contextReady && state.artifactMode
        ? {
            coverage: coverageByTask[state.task],
            required_topics: state.requiredTopics,
            observed_citations: observedCitationLedger(state, 24),
            directive: "Build claims and topic_evidence only from these observed citations, then call ov_finalize_evidence next.",
          }
        : undefined,
      directive: blockedStage ? blockedStage.directive
        : symbolResult.routing?.decision === "GRAPH_ANCHOR_REQUIRED" ? graphAnchorRecovery.directive
        : contextReady
        ? state.artifactMode
          ? "FINALIZE_NOW: do not call another discovery tool. Continue with ov_finalize_evidence because artifact_mode=true."
          : legacyAgentControlsEnabled()
            ? "CONTEXT_READY: do not call another discovery or report tool. Return context_packet and the verified source windows."
            : retrievalEvidenceDirective("CONTEXT_READY")
        : sourceResult
        ? legacyAgentControlsEnabled()
          ? "The router-selected plan has been read. Use source_result.windows as evidence; continue only for named topic gaps or declared inventories."
          : retrievalEvidenceDirective("SYMBOL_CONTEXT_VERIFIED", "The router-selected source plan was read; its windows and reported gaps define this packet's scope.")
        : requiredNextTool
          ? `Automatic routing stopped before ${requiredNextTool}; follow required_next_input unchanged.`
          : legacyAgentControlsEnabled()
            ? "No mandatory source plan was produced. Inspect symbol resolution errors and continue only for a named evidence gap."
            : retrievalEvidenceDirective("SYMBOL_CONTEXT_PARTIAL", "No mandatory source plan was produced; symbol resolution errors remain in the result."),
      _budget: {
        profile: finalState.profile,
        usage: finalState.usage,
        remaining: finalState.remaining,
        discovery_locked: finalState.discovery_locked,
      },
    })
  },
})

export const retrieve_source_window = tool({
  description: "Read caller-supplied source ranges via OpenViking for explicit path/line/snippet questions only; no relationship/test/dependency/impact/architecture expansion.",
  args: {
    root: tool.schema.string().describe(sourceRootDescription),
    path: tool.schema.string().min(1).optional().describe("Single canonical repository-relative file path"),
    start: tool.schema.number().int().min(1).optional().describe("Single first line"),
    end: tool.schema.number().int().min(1).optional().describe("Single last line"),
    locations: tool.schema
      .array(tool.schema.object({
        path: tool.schema.string().min(1).describe("Canonical repository-relative file path"),
        start: tool.schema.number().int().min(1),
        end: tool.schema.number().int().min(1).describe("Last line; each range accepts at most 120 lines"),
      }))
      .max(5)
      .default([])
      .describe("Use instead of path/start/end for multiple ranges; total at most 240 lines"),
    query: tool.schema.string().min(1).describe("Original question containing the explicit source location or snippet intent"),
    profile: tool.schema.enum(["auto", "compact", "balanced", "broad"]).default("auto"),
    startup_mode: tool.schema.enum(["fast", "manual"]).default("fast"),
    context_char_budget: tool.schema.number().int().min(3_000).max(20_000).default(8_000),
    detail: tool.schema.boolean().default(false).describe("Include startup/gate/budget/retrieval diagnostics"),
  },
  async execute(args, context) {
    const operationStarted = performance.now()
    const batchLocations = Array.isArray(args.locations) ? args.locations : []
    const hasAnySingleField = args.path !== undefined || args.start !== undefined || args.end !== undefined
    const hasCompleteSingle = Boolean(args.path) && Number(args.start) > 0 && Number(args.end) > 0
    const inputShapeValid = batchLocations.length > 0 ? !hasAnySingleField : hasCompleteSingle
    const rawLocations = batchLocations.length
      ? batchLocations
      : hasCompleteSingle
        ? [{ path: args.path, start: args.start, end: args.end }]
        : []
    const requestedLocations = rawLocations.map((item) => ({
      path: String(item.path ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, ""),
      start: Number(item.start),
      end: Number(item.end),
    }))
    const locationKeys = requestedLocations.map((item) => `${item.path}:${item.start}-${item.end}`)
    const lineCount = requestedLocations.reduce((sum, item) => sum + Math.max(0, item.end - item.start + 1), 0)
    const routingQuery = String(args.query ?? "").replace(
      /(?:\.?\/)?[A-Za-z0-9_.@+-]+(?:[\\/][A-Za-z0-9_.@+ -]+)+\.(?:py|pyi|ts|tsx|js|jsx|mjs|cjs|rs|go|java|kt|kts|c|cc|cpp|cxx|h|hpp|cu|cuh|sh|md|json|ya?ml|toml)(?::\d+(?:-\d+)?)?/gi,
      " ",
    )
    const gates = {
      exclusive_input_shape: inputShapeValid,
      one_to_five_locations: requestedLocations.length >= 1 && requestedLocations.length <= 5,
      safe_repository_path: requestedLocations.length > 0 && requestedLocations.every((item) =>
        safeRelativeScope(item.path)
        && path.posix.normalize(item.path) === item.path
        && item.path !== "."
        && !item.path.endsWith("/")),
      valid_range: requestedLocations.length > 0 && requestedLocations.every((item) => item.end >= item.start),
      bounded_to_120_lines: requestedLocations.length > 0
        && requestedLocations.every((item) => item.end - item.start + 1 <= 120),
      bounded_to_240_total_lines: lineCount > 0 && lineCount <= 240,
      no_duplicate_locations: new Set(locationKeys).size === locationKeys.length,
      explicit_source_location: EXPLICIT_SOURCE_LOCATION_TERMS.test(String(args.query ?? "")),
      no_relationship_or_scope_expansion: !RELATION_OR_SCOPE_TERMS.test(routingQuery),
    }
    if (!Object.values(gates).every(Boolean)) {
      return compact({
        status: "SOURCE_WINDOW_FAST_PATH_INELIGIBLE",
        route: { decision: "GENERAL_RETRIEVAL_REQUIRED", gates, location_count: requestedLocations.length },
        next_step: {
          decision: "GROUND_SYMBOL_THEN_RETRIEVE",
          tools: ["ov_grep", "ov_retrieve_symbol_context"],
        },
        directive: "This input cannot prove the requested relationship or broader behavior. Exact-search a candidate symbol, then pass the grounded symbol and original question to ov_retrieve_symbol_context; use architecture retrieval for repository-wide structure.",
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      })
    }

    const root = String(args.root).trim().replace(/\/$/, "")
    const started = parseToolOutput(await begin.execute({
      root,
      task: "code-retrieval",
      profile: args.profile ?? "auto",
      graph_mode: "off",
      routing_objective: "speed",
      startup_mode: args.startup_mode ?? "fast",
      startup_scope: "exact-source",
      required_topics: [],
      required_inventories: [],
      artifact_mode: false,
    }, context))
    if (started.started !== true) {
      const locked = sessions.get(sessionID(context))?.discoveryLocked === true
      const lockedAlreadyActive = locked && started.failure_code === "SESSION_ALREADY_ACTIVE"
      return compact({
        status: "START_FAILED",
        embedded_tools: ["ov_begin"],
        reason: started.reason,
        ...(started.failure_code === "SESSION_ALREADY_ACTIVE"
          ? {
              failure_code: started.failure_code,
              budget: lockedAlreadyActive
                ? { profile: started.profile, usage: started.usage, discovery_locked: true }
                : started,
            }
          : {}),
        directive: lockedAlreadyActive
          ? "This discovery pass is closed (discovery_locked=true). Reuse delivered source windows; use ov_verify for known repository file paths/ranges or scoped native grep/read for remaining gaps. Do not call ov_retrieve_symbol_context, ov_retrieve_concept_context, ov_resolve_symbol_context, or ov_read_windows."
          : started.failure_code === "SESSION_ALREADY_ACTIVE"
            ? "This session already contains retrieval work. Reuse its results; ov_read_windows can read known ranges under the same session's existing settings and gates. This request's fresh-start options were not applied. Do not retry a fresh-session entry to reset counters."
            : "The source-window fast path could not start a fresh measured session.",
      })
    }
    const onboardingGate = repositoryOnboardingGate(started)
    if (onboardingGate) return onboardingGate

    const state = getState(context)
    const plan = requestedLocations.map((item) => ({ uri: `${root}/${item.path}`, start: item.start, end: item.end }))
    state.graphRouteDecision = "USE_NATIVE_INDEX"
    state.graphRouteReason = "caller supplied bounded canonical source ranges"
    state.pendingNativePlan = plan
    state.fallbackNativePlan = plan
    state.nativePlanCompleted = false
    let startup = started.startup as JsonObject | undefined
    const deferredExactSource = startup?.deferred_exact_source === true
    const concurrentStarted = performance.now()
    const freshnessTask = deferredExactSource
      ? timedStartupPart("freshness", () => freshnessSnapshot(root, context))
      : Promise.resolve(undefined)
    const sourceTask = read_windows.execute({ items: plan }, context)
    const [deferredFreshnessPart, sourceOutput] = await Promise.all([freshnessTask, sourceTask])
    if (deferredExactSource) {
      if (deferredFreshnessPart?.ok) {
        state.startupFreshness = deferredFreshnessPart.result
        state.fresh = deferredFreshnessPart.result?.fresh === true
      } else {
        state.fresh = false
      }
      const freshnessResult = deferredFreshnessPart?.result
      const summarizedFreshness = deferredFreshnessPart?.ok
        ? {
            name: "freshness",
            ok: true,
            elapsed_ms: deferredFreshnessPart.elapsed_ms,
            fresh: freshnessResult?.fresh === true,
            indexed_commit: freshnessResult?.indexed_commit,
            current_commit: freshnessResult?.current_commit,
            dirty: freshnessResult?.dirty === true,
            dirty_path_count: Array.isArray(freshnessResult?.dirty_paths) ? freshnessResult.dirty_paths.length : 0,
            ignored_dirty_path_count: Number(freshnessResult?.ignored_dirty_path_count
              ?? (Array.isArray(freshnessResult?.ignored_dirty_paths) ? freshnessResult.ignored_dirty_paths.length : 0)),
          }
        : deferredFreshnessPart
      startup = {
        ...startup,
        completed: deferredFreshnessPart?.ok === true,
        deferred_exact_source: undefined,
        parallel_elapsed_ms: Math.round(performance.now() - concurrentStarted),
        parts: summarizedFreshness ? [summarizedFreshness] : [],
        cached_tools: deferredFreshnessPart?.ok ? ["ov_freshness"] : [],
      }
    }
    const sourceResult = parseToolOutput(sourceOutput)
    const windows = Array.isArray(sourceResult.windows) ? sourceResult.windows : []
    const freshnessPart = Array.isArray(startup?.parts)
      ? startup.parts.find((part: JsonObject) => part.name === "freshness")
      : undefined
    const fresh = deferredExactSource ? freshnessPart?.fresh === true : started.freshness === true
    const canonicalMatches = requestedLocations.every((requested) => windows.some((window: JsonObject) =>
      window?.citation_status === "verified-worktree-file"
      && window?.repository_path === requested.path
      && window?.returned_range?.start === requested.start
      && window?.returned_range?.end === requested.end))
    const exactWindowSet = canonicalMatches && windows.length === requestedLocations.length
    const currentWorktreeVerified = fresh && exactWindowSet
    if (!fresh) {
      state.discoveryLocked = false
      state.pendingNativePlan = undefined
    }
    const finalState = budgetSnapshot(state)
    const response: JsonObject = {
      status: currentWorktreeVerified
        ? "CONTEXT_READY"
        : exactWindowSet && !fresh
          ? "SOURCE_WINDOW_REQUIRES_LOCAL_VERIFY"
          : "SOURCE_WINDOW_CONTEXT_PARTIAL",
      embedded_tools: ["ov_begin", "ov_read_windows"],
      external_round_trips_saved: 1,
      route: {
        decision: requestedLocations.length === 1 ? "SOURCE_WINDOW_FAST_PATH" : "SOURCE_WINDOWS_FAST_PATH",
        reason: state.graphRouteReason,
        graph_skipped_by_explicit_location: true,
        location_count: requestedLocations.length,
        ...(args.detail ? { gates } : {}),
      },
      freshness: {
        fresh,
        indexed_commit: freshnessPart?.indexed_commit,
        current_commit: freshnessPart?.current_commit,
        dirty: freshnessPart?.dirty,
        current_worktree_verified: currentWorktreeVerified,
      },
      verified_context: {
        windows,
        count: sourceResult.count,
        errors: sourceResult.errors,
        skipped: sourceResult.skipped,
        unique_backend_reads: sourceResult.unique_backend_reads,
      },
      retrieval_metrics: {
        grep_calls: 0,
        graph_batches: 0,
        planned_source_windows: requestedLocations.length,
        verified_source_windows: currentWorktreeVerified ? windows.length : 0,
        source_verification_yield: currentWorktreeVerified ? 1 : 0,
      },
      context_packet: {
        coverage: ["source-window"],
        locations: windows.map((window: JsonObject) => ({
          repository_path: window.repository_path,
          returned_range: window.returned_range,
        })),
        directive: legacyAgentControlsEnabled()
          ? "Answer only from this verified source range. Do not infer relationships, tests, dependencies, runtime behavior, or repository-wide conclusions."
          : "This packet supplies only the requested source ranges. Unshown relationships, tests, dependencies, and repository-wide behavior are not established by these ranges.",
      },
      required_next_tool: exactWindowSet && !fresh ? "ov_verify" : undefined,
      required_next_input: exactWindowSet && !fresh
        ? { items: requestedLocations.map((item) => ({ path: item.path, start: item.start, end: item.end })) }
        : undefined,
      directive: currentWorktreeVerified
        ? legacyAgentControlsEnabled()
          ? "CONTEXT_READY: return the canonical path, exact range, verified excerpt, and any limits; do not widen discovery."
          : retrievalEvidenceDirective("CONTEXT_READY", "Canonical paths and returned_range describe the supplied source, not unshown implementation extents.")
        : exactWindowSet && !fresh
          ? "The indexed windows were located, but the index is stale or the worktree is dirty. Call ov_verify with required_next_input unchanged before using current-code claims."
        : "The caller-supplied source range was not verified exactly. Report the partial result or use ordinary retrieval; do not claim this path/range as canonical.",
      operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      ...(args.detail ? {
        startup: {
          mode: started.startup_mode,
          completed: startup?.completed === true,
          elapsed_ms: startup?.parallel_elapsed_ms,
          source_root: started.source_root,
        },
        budget: {
          profile: finalState.profile,
          usage: { grep: finalState.usage?.grep, graph: finalState.usage?.graph, read_window: finalState.usage?.read_window },
          remaining: { grep: finalState.remaining?.grep, graph: finalState.remaining?.graph, read_window: finalState.remaining?.read_window },
          discovery_locked: finalState.discovery_locked,
        },
      } : {}),
    }
    const originalChars = JSON.stringify({ started, sourceResult }).length
    response.output_budget = {
      requested_chars: args.context_char_budget ?? 8_000,
      original_chars: originalChars,
      returned_chars: 0,
      compacted: true,
      ...(args.detail ? { strategies: ["caller-supplied-locations", "bounded-source-windows", "skip-search-and-graph"] } : {}),
      source_windows_preserved: true,
      within_budget: false,
    }
    response.output_budget.returned_chars = JSON.stringify(response).length
    response.output_budget.within_budget = response.output_budget.returned_chars <= response.output_budget.requested_chars
    return compact(response)
  },
})

async function worktreeCallerMatches(worktree: string, pattern: string) {
  try {
    const proc = Bun.spawn([
      "git", "-C", worktree, "grep", "-z", "-n", "-I", "-E", "--untracked", "--exclude-standard",
      "-m", String(CALLER_SEARCH_LIMIT), "-e", `(^|[^[:alnum:]_$])${pattern}[[:space:]]*[(]`, "--", ".",
      ":(exclude)graphify-out/**", ":(exclude).knowledge-graph/**",
    ], { stdout: "pipe", stderr: "pipe" })
    const [stdout, , exitCode] = await Promise.all([
      new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
    ])
    if (exitCode !== 0 && exitCode !== 1) return undefined
    return stdout.split(/\r?\n/).flatMap((row) => {
      const [file, line, content] = row.split("\0")
      const repositoryPath = safeRelativeSourcePath(file)
      if (!repositoryPath || !isCodeSourcePath(repositoryPath) || content === undefined) return []
      return [{ repository_path: repositoryPath, line: Number(line), content }]
    })
  } catch {
    return undefined
  }
}

async function callerInventory(root: string, context: any, symbols: JsonObject[], windows: JsonObject[], fresh: boolean,
  crossFile: boolean, callerSearch?: CallerSearchSample) {
  const symbol = symbols.length === 1 ? symbols[0] : undefined
  const definition = symbol?.definitions?.[0]
  const name = String(symbol?.symbol ?? "")
  const qualification = name.match(qualifiedMethodName)
  const member = qualification?.[2] ?? name
  const unavailable = (reason: string) => ({ status: "unavailable", reason })
  if (!fresh || !context.worktree || symbol?.resolution !== "exact" || symbol.exact_definition_count !== 1
    || definition?.citation_status !== "verified-worktree-file" || !graphLookupMember.test(member)) {
    return unavailable("A fresh index and one exact, current declaration are needed for member-name source sampling.")
  }
  const pattern = regexLiteral(member)
  const localMatches = await worktreeCallerMatches(context.worktree, pattern)
  let matches: JsonObject[] | undefined = localMatches
  if (!matches && callerSearch?.pattern === pattern && callerSearch.root === root) matches = callerSearch.matches
  if (!matches) {
    const state = getState(context)
    if (state.usage.grep >= limitsForState(state).grep) return unavailable("No grep batch remains in this retrieval session.")
    // A qualified lookup may miss call text with a different receiver spelling.
    reserveBudget(context, "grep")
    try {
      const data = await run(["grep", pattern, "-u", root, "-n", String(CALLER_SEARCH_LIMIT), "-o", "json"])
      if (!Array.isArray(data?.result?.matches)) throw new Error("Missing grep result")
      matches = data.result.matches as JsonObject[]
      recordSearch(context, member)
    } catch {
      refundBudget(context, "grep")
      return unavailable("Member-name search failed. Search current source if caller coverage is needed.")
    }
  }

  const prefix = `${root.replace(/\/$/, "")}/`
  const callText = new RegExp(`(?<![\\p{L}\\p{N}_$])${regexLiteral(member)}\\s*\\(`, "u")
  const distinct = new Set<string>()
  const candidates = matches.slice(0, CALLER_SEARCH_LIMIT).flatMap(match => {
    const uri = String(match.uri ?? "")
    const file = localMatches ? match.repository_path
      : uri.startsWith(prefix) ? safeRelativeSourcePath(uri.slice(prefix.length)) : undefined
    const line = Number(match.line)
    const content = String(match.content ?? "")
    if (!file || !isCodeSourcePath(file) || !Number.isSafeInteger(line) || line < 1 || !callText.test(content)
      || (file === definition.repository_path && (crossFile || line === definition.line))) return []
    const key = `${file}:${line}`
    if (distinct.has(key)) return []
    distinct.add(key)
    return [{ file, line, content, uri: uri || `${prefix}${file}` }]
  })
  const uncovered = candidates.filter(({ file, line }) => !windows.some(window =>
    window.citation_status === "verified-worktree-file" && window.repository_path === file
    && window.start <= line && window.end >= line))
  // Preserve all candidate locations. Give short excerpts to uncovered
  // implementation files before spending them on the declaration's file.
  const bySource = [...uncovered].sort((a, b) =>
    Number(isImplementationSourcePath(b.file)) - Number(isImplementationSourcePath(a.file))
    || Number(a.file === definition.repository_path) - Number(b.file === definition.repository_path))
  const sources = new Map<string, Promise<string[]>>()
  const receiverPattern = new RegExp(`([\\p{L}_$][\\p{L}\\p{N}_$]*)\\s*(?:\\.|::|->)\\s*${regexLiteral(member)}\\s*\\(`, "u")
  const excerpts = await Promise.all(bySource.slice(0, 4).map(async ({ file, line, content, uri }) => {
    if (!sources.has(file)) sources.set(file, readWorktreeSource(file, context.worktree, 1024 * 1024)
      .then(source => source ? splitSourceLines(source.content) : []))
    const rows = await sources.get(file)!
    if (rows[line - 1]?.trimEnd() !== content.trimEnd()) return undefined
    const end = Math.min(line + 4, rows.length)
    const receiver = qualification ? content.match(receiverPattern)?.[1] : undefined
    let receiverAssignment: JsonObject | undefined
    if (receiver && receiver !== qualification?.[1]) {
      for (let index = line - 2; index >= Math.max(0, line - 81); index--) {
        const row = rows[index]
        if (!row.includes(receiver) || !simpleLocalSymbolAliases([{ uri, content: row }], qualification![1])
          .some(candidate => candidate.alias === receiver)) continue
        receiverAssignment = { line: index + 1, content: row.slice(0, 320), kind: "possible-lexical-assignment" }
        break
      }
    }
    return {
      repository_path: file, line, line_range: { start: line, end },
      excerpt: rows.slice(line - 1, end).map((row, i) => `${line + i}: ${row.slice(0, 320)}`).join("\n"),
      ...(receiverAssignment ? { receiver_assignment: receiverAssignment } : {}),
    }
  }))

  return {
    status: "lexical-candidates", member, search_limit_reached: matches.length >= CALLER_SEARCH_LIMIT,
    search_scope: localMatches ? "tracked-and-nonignored-untracked-worktree" : "openviking-index",
    claim_boundary: `${localMatches ? "Worktree search" : "OpenViking index search"} found these candidates. Graph leads are listed separately in graph_verification.provenance. Cite current source for calls. A text match does not prove receiver binding or caller completeness.`,
    candidate_count: candidates.length,
    uncovered_locations: uncovered.map(({ file, line }) => ({ repository_path: file, line })),
    current_source: excerpts.filter(Boolean),
  }
}

// Follow a missing same-owner call only when it connects an invocation and a
// declaration already present in one current source window.
async function sameFileCallBridge(graph: GraphIndex, provenance: JsonObject[], windows: JsonObject[], worktree: string) {
  const sources = new Map<string, Awaited<ReturnType<typeof readWorktreeSource>>>()
  const callPosition = (edge: GraphEdge, file: string) => {
    const position = graphEdgeSource(edge)
    return graphRelation(edge).toLowerCase() === "calls" && !graphEdgeIsInferred(edge)
      && completeGraphPosition(position) && safeRelativeSourcePath(position.file) === file ? position.line : undefined
  }
  const memberCall = (row: string | undefined, member: string) =>
    row?.trim().match(/^(?:return\s+)?(?:await\s+)?(?:self\s*\.|this\s*(?:\.|->))\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/u)?.[1] === member

  for (const edge of provenance) {
    const owner = edge.graph_entity_locator?.enclosing_entity
    const window = windows[edge.verified_window - 1]
    const file = safeRelativeSourcePath(window?.repository_path)
    const range = window?.returned_range
    if (edge.direction !== "incoming" || edge.relation !== "calls" || edge.evidence_class !== "extracted-location"
      || !owner || !file || owner.repository_path !== file || !isImplementationSourcePath(file)
      || window.citation_status !== "verified-worktree-file" || !range || typeof window.content !== "string") continue
    const visible = new Map<number, string>()
    for (const line of splitSourceLines(window.content)) {
      const match = line.match(/^(\d+): (.*)$/)
      if (match && Number(match[1]) >= range.start && Number(match[1]) <= range.end) visible.set(Number(match[1]), match[2])
    }
    const methods = new Map((graph.outgoing.get(owner.node_id) ?? []).flatMap(method => {
      const declaration = graphNodeSummary(graph.nodes.get(method.target))
      if (graphRelation(method) !== "method" || graphEdgeIsInferred(method) || !completeGraphPosition(declaration)
        || safeRelativeSourcePath(declaration.file) !== file) return []
      const name = String(declaration.name ?? "").trim().replace(/\(\)$/, "").split(/::|\./).at(-1) ?? ""
      return graphLookupMember.test(name) ? [[declaration.id, { name, line: declaration.line }] as const] : []
    }))
    for (const [id, target] of methods) {
      if (symbolDefinitionName(visible.get(target.line) ?? "", file) !== target.name) continue
      for (const gap of graph.incoming.get(id) ?? []) {
        const caller = methods.get(gap.source)
        const missing = callPosition(gap, file)
        if (!caller || gap.source === id || !missing || missing <= caller.line
          || windows.some(part => part.repository_path === file && part.citation_status === "verified-worktree-file"
            && part.start <= missing && missing <= part.end)) continue
        const entry = (graph.incoming.get(gap.source) ?? []).flatMap(start => {
          const line = callPosition(start, file)
          return line && start.source !== gap.source && start.source !== id
            && methods.has(start.source) && memberCall(visible.get(line), caller.name) ? [line] : []
        })[0]
        if (!entry) continue
        if (!sources.has(file)) sources.set(file, await readWorktreeSource(file, worktree, 1024 * 1024))
        const source = sources.get(file)
        if (!source) continue
        const rows = splitSourceLines(source.content)
        if (rows[entry - 1] !== visible.get(entry) || rows[target.line - 1] !== visible.get(target.line)
          || symbolDefinitionName(rows[caller.line - 1] ?? "", file) !== caller.name
          || !memberCall(rows[missing - 1], target.name)) continue
        const start = Math.max(1, missing - 4)
        const end = Math.min(rows.length, missing + 4)
        return {
          repository_path: file, citation_status: "verified-worktree-file", source_origin: "worktree",
          evidence_type: "same-file-graph-call-window", start, end, returned_range: { start, end },
          graph_connection: { visible_call_line: entry, call_line: missing, visible_declaration_line: target.line },
          caller_declaration: `${caller.line}: ${rows[caller.line - 1]}`,
          content: rows.slice(start - 1, end).map((line, offset) => `${start + offset}: ${line}`).join("\n"),
        }
      }
    }
  }
}

const NON_INTERMEDIATE_CALLER_PATH = /(?:^|\/)(?:routes?|handlers?|controllers?|cli|main|app)\b|\/route\.[^/]+$/i
const PRIORITY_SECOND_HOP_PATH = /(?:^|\/)(?:api|routes?|handlers?|controllers?|cli|server|gateway|main)\b|\/route\.[^/]+$/i
const TEST_FILE_PATH = /(^|\/)tests?(\/|$)|unit_tests|\.spec\.|\.test\./i

function verifiedDeclarationLine(rows: string[], file: string, symbolName: string, hintedLine?: number): number | undefined {
  if (Number.isSafeInteger(hintedLine) && hintedLine! >= 1 && hintedLine! <= rows.length) {
    const row = rows[hintedLine! - 1] ?? ""
    if (definitionName(row, file) === symbolName || sourceDeclarationName(row, file) === symbolName) return hintedLine!
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? ""
    if (definitionName(row, file) === symbolName || sourceDeclarationName(row, file) === symbolName) return i + 1
  }
  return undefined
}

function resolveGraphNodeId(graph: GraphIndex, name: unknown, repositoryPath: string, hintedId?: string): string | undefined {
  if (hintedId && graph.nodes.has(hintedId)) return hintedId
  const normalized = normalizedGraphName(name)
  if (!normalized) return undefined
  const candidates = (graph.aliases.get(normalized) ?? []).filter((id) => graphNodeMatchesPath(graph.nodes.get(id), repositoryPath))
  return candidates[0]
}

export async function secondHopIncomingCallersBridge(
  graph: GraphIndex,
  provenance: JsonObject[],
  windows: JsonObject[],
  worktree: string,
): Promise<JsonObject[]> {
  const seenCallerIds = new Set<string>()
  const secondHopCandidates: Array<{
    score: number
    callerSimpleName: string
    callerFile: string
    edge: GraphEdge
    sourceNode: GraphNode
    sourceFile: string
  }> = []

  for (const entry of provenance) {
    if (entry.direction !== "incoming" || !["call", "calls"].includes(String(entry.relation ?? "").toLowerCase())) continue
    const locator = entry.source_enclosing_callable ?? entry.graph_entity_locator
    const callerFile = safeRelativeSourcePath(entry.repository_path ?? locator?.repository_path)
    if (!callerFile || !isImplementationSourcePath(callerFile) || NON_INTERMEDIATE_CALLER_PATH.test(callerFile) || TEST_FILE_PATH.test(callerFile)) continue
    const callerName = String(locator?.name ?? "").trim()
    const callerSimpleName = callerName.replace(/^\./, "").replace(/\(\)$/, "").split(/::|[.#/]/).at(-1) ?? ""
    if (!graphLookupMember.test(callerSimpleName)) continue
    const callerNodeId = resolveGraphNodeId(graph, callerName, callerFile, entry.graph_entity_locator?.node_id)
    if (!callerNodeId || seenCallerIds.has(callerNodeId)) continue
    seenCallerIds.add(callerNodeId)

    for (const edge of graph.incoming.get(callerNodeId) ?? []) {
      const rel = graphRelation(edge).toLowerCase()
      if (!["call", "calls", "indirect_call"].includes(rel) || edge.source === callerNodeId) continue
      const sourceNode = graph.nodes.get(edge.source)
      const sourceSummary = graphNodeSummary(sourceNode)
      const sourceFile = safeRelativeSourcePath(sourceSummary?.file ?? graphEdgeSource(edge)?.file)
      if (!sourceNode || !sourceFile || sourceFile === callerFile || !isImplementationSourcePath(sourceFile)
        || graphPathIsGeneratedOrVendored(sourceFile) || TEST_FILE_PATH.test(sourceFile)) continue
      const score = (PRIORITY_SECOND_HOP_PATH.test(sourceFile) ? 100 : 0)
        + (!isAuxiliaryArchitecturePath(sourceFile) ? 20 : 0)
        + (!graphEdgeIsInferred(edge) ? 10 : 0)
        - graphRelationPriority(rel)
      secondHopCandidates.push({ score, callerSimpleName, callerFile, edge, sourceNode, sourceFile })
    }
  }

  secondHopCandidates.sort((a, b) => b.score - a.score || a.sourceFile.localeCompare(b.sourceFile))
  const results: JsonObject[] = []
  const seenFiles = new Set<string>()
  for (const item of secondHopCandidates) {
    if (results.length >= 2) break
    if (seenFiles.has(item.sourceFile)) continue
    if (windows.some((w) => w.repository_path === item.sourceFile && w.citation_status === "verified-worktree-file")) continue
    const source = await readWorktreeSource(item.sourceFile, worktree, 1024 * 1024)
    if (!source || source.content.includes("\x00")) continue
    const rows = splitSourceLines(source.content)
    const callPattern = new RegExp(`(?<![\\p{L}\\p{N}_$])${regexLiteral(item.callerSimpleName)}\\s*\\(`, "u")
    const hintedCallLine = graphEdgeSource(item.edge)?.line
    const isValidCallRow = (row: string | undefined) => Boolean(
      row && callPattern.test(row)
      && !/^\s*(?:\/\/|#|\/\*|\*)/.test(row)
      && definitionName(row, item.sourceFile) !== item.callerSimpleName
      && sourceDeclarationName(row, item.sourceFile) !== item.callerSimpleName,
    )
    let callLine = Number.isSafeInteger(hintedCallLine) && isValidCallRow(rows[hintedCallLine! - 1]) ? hintedCallLine : undefined
    if (!callLine) {
      for (let i = 0; i < rows.length; i++) {
        if (isValidCallRow(rows[i])) {
          callLine = i + 1
          break
        }
      }
    }
    if (!callLine) continue
    const sourceSummary = graphNodeSummary(item.sourceNode)
    let declLine = sourceSummary?.line
    if (!Number.isSafeInteger(declLine) || declLine! < 1 || declLine! > callLine || !rows[declLine! - 1]?.trim()) {
      declLine = undefined
      for (let i = callLine - 1; i >= Math.max(0, callLine - 100); i--) {
        if (definitionName(rows[i], item.sourceFile) || sourceDeclarationName(rows[i], item.sourceFile)) {
          declLine = i + 1
          break
        }
      }
    }
    let start = Math.max(1, callLine - 28)
    let end = Math.min(rows.length, callLine + 12, start + 44)
    let fullEnclosingHandler = false
    if (declLine && PRIORITY_SECOND_HOP_PATH.test(item.sourceFile)) {
      const declEnd = boundedDeclarationEndLine(rows, declLine, item.sourceFile, 100)
      if (declEnd && declEnd >= callLine && (declEnd - declLine + 1) <= 100) {
        start = declLine
        end = declEnd
        fullEnclosingHandler = true
      } else if (callLine - declLine <= 60) {
        start = declLine
        end = Math.min(rows.length, Math.max(end, callLine + 20), start + 99)
      }
    }
    seenFiles.add(item.sourceFile)
    results.push({
      repository_path: item.sourceFile,
      citation_status: "verified-worktree-file",
      source_origin: "worktree",
      evidence_type: "second-hop-caller-window",
      via_caller: item.callerSimpleName,
      via_file: item.callerFile,
      start,
      end,
      returned_range: { start, end },
      ...(fullEnclosingHandler ? { full_enclosing_handler: true } : {}),
      ...(declLine && declLine < start && rows[declLine - 1]?.trim()
        ? { caller_locator_source_row: `${declLine}: ${rows[declLine - 1]}` }
        : {}),
      content: rows.slice(start - 1, end).map((row, offset) => `${start + offset}: ${row}`).join("\n"),
    })
  }
  return results
}

export async function thinWrapperDelegateBridge(
  graph: GraphIndex,
  symbolSummaries: JsonObject[],
  windows: JsonObject[],
  worktree: string,
): Promise<{ window: JsonObject; delegateCallees: JsonObject[] } | undefined> {
  const symbol = symbolSummaries[0]
  const def = symbol?.definitions?.[0]
  const defFile = safeRelativeSourcePath(def?.repository_path)
  if (symbol?.resolution !== "exact" || def?.citation_status !== "verified-worktree-file" || !defFile || !Number.isSafeInteger(def?.line)) {
    return undefined
  }
  const symText = String(symbol.symbol ?? "").trim()
  const memberSimple = symText.split(/::|[.#/]/).at(-1) ?? ""
  const aliasCandidates = [
    ...(graph.aliases.get(normalizedGraphName(symText)) ?? []),
    ...(memberSimple ? graph.aliases.get(normalizedGraphName(memberSimple)) ?? [] : []),
  ]
  const matchedNodes = [...new Set(aliasCandidates)]
    .map((id) => graph.nodes.get(id))
    .filter((node): node is GraphNode => Boolean(node && graphNodeMatchesPath(node, defFile)))
    .sort((a, b) => {
      const aLine = graphNodeSummary(a)?.line
      const bLine = graphNodeSummary(b)?.line
      const aDist = Number.isSafeInteger(aLine) ? Math.abs(aLine! - def.line) : 1_000_000
      const bDist = Number.isSafeInteger(bLine) ? Math.abs(bLine! - def.line) : 1_000_000
      return aDist - bDist
    })
  const defNode = matchedNodes[0]
  if (!defNode) return undefined

  const defSource = await readWorktreeSource(defFile, worktree, 1024 * 1024)
  if (!defSource || defSource.content.includes("\x00")) return undefined
  const defRows = splitSourceLines(defSource.content)
  const defEnd = boundedDeclarationEndLine(defRows, def.line, defFile) ?? Math.min(defRows.length, def.line + 30)
  const isSmallWrapper = (defEnd - def.line) <= 30
  const defBody = defRows.slice(def.line - 1, defEnd).join("\n")

  const delegateCandidates: Array<{
    score: number
    targetNode: GraphNode
    targetFile: string
    targetSimpleName: string
    hintedLine?: number
  }> = []
  for (const edge of graph.outgoing.get(defNode.id) ?? []) {
    const rel = graphRelation(edge).toLowerCase()
    if (!["call", "calls", "indirect_call"].includes(rel) || graphEdgeIsInferred(edge) || edge.target === defNode.id) continue
    const targetNode = graph.nodes.get(edge.target)
    const targetSummary = graphNodeSummary(targetNode)
    const targetFile = safeRelativeSourcePath(targetSummary?.file)
    if (!targetNode || !targetFile || !isImplementationSourcePath(targetFile) || TEST_FILE_PATH.test(targetFile)) continue
    const targetSimpleName = String(targetSummary?.name ?? "").trim().replace(/^\./, "").replace(/\(\)$/, "").split(/::|[.#/]/).at(-1) ?? ""
    if (!graphLookupMember.test(targetSimpleName) || targetSimpleName === memberSimple) continue
    const callPattern = new RegExp(`(?<![\\p{L}\\p{N}_$])${regexLiteral(targetSimpleName)}\\s*\\(`, "u")
    if (!callPattern.test(defBody)) continue
    const sameFilePrivate = targetFile === defFile && targetSimpleName.startsWith("_")
    if (!isSmallWrapper && !sameFilePrivate) continue
    const score = (sameFilePrivate ? 100 : 0) + (!isAuxiliaryArchitecturePath(targetFile) ? 20 : 0)
    delegateCandidates.push({ score, targetNode, targetFile, targetSimpleName, hintedLine: targetSummary?.line })
  }
  delegateCandidates.sort((a, b) => b.score - a.score)

  for (const candidate of delegateCandidates) {
    const targetSource = candidate.targetFile === defFile ? defSource : await readWorktreeSource(candidate.targetFile, worktree, 1024 * 1024)
    if (!targetSource || targetSource.content.includes("\x00")) continue
    const targetRows = splitSourceLines(targetSource.content)
    const declLine = verifiedDeclarationLine(targetRows, candidate.targetFile, candidate.targetSimpleName, candidate.hintedLine)
    if (!declLine) continue
    if (windows.some((w) => w.repository_path === candidate.targetFile && w.citation_status === "verified-worktree-file"
      && w.start <= declLine && w.end >= declLine)) continue
    const start = declLine
    const end = Math.min(targetRows.length, declLine + 100)
    const seenCallees = new Set<string>()
    const delegateCallees: JsonObject[] = []
    for (const outEdge of graph.outgoing.get(candidate.targetNode.id) ?? []) {
      const rel = graphRelation(outEdge).toLowerCase()
      if (!["call", "calls", "indirect_call"].includes(rel)) continue
      const calleeSummary = graphNodeSummary(graph.nodes.get(outEdge.target))
      const calleeFile = safeRelativeSourcePath(calleeSummary?.file)
      const calleeName = String(calleeSummary?.name ?? "").trim().replace(/^\./, "").replace(/\(\)$/, "").split(/::|[.#/]/).at(-1) ?? ""
      if (!calleeFile || calleeFile === candidate.targetFile || !isImplementationSourcePath(calleeFile)
        || TEST_FILE_PATH.test(calleeFile) || !calleeName) continue
      const key = `${calleeFile}:${calleeName}`
      if (seenCallees.has(key)) continue
      seenCallees.add(key)
      delegateCallees.push({
        symbol: calleeName,
        repository_path: calleeFile,
        ...(Number.isSafeInteger(calleeSummary?.line) ? { line: calleeSummary!.line } : {}),
      })
      if (delegateCallees.length >= 6) break
    }
    if (delegateCallees.length < 6) {
      const delegateBody = targetRows.slice(start - 1, end).join("\n")
      const header = targetRows.slice(0, Math.min(80, targetRows.length)).join("\n")
      const aliasMap = new Map<string, string>()
      for (const m of header.matchAll(/\bimport\s+([\p{L}_$][\p{L}\p{N}_$]*)\s+as\s+([\p{L}_$][\p{L}\p{N}_$]*)/gu)) {
        aliasMap.set(m[1], m[2])
      }
      for (const node of graph.nodes.values()) {
        if (!graphNodeMatchesPath(node, candidate.targetFile)) continue
        for (const outEdge of graph.outgoing.get(node.id) ?? []) {
          if (graphRelation(outEdge).toLowerCase() !== "imports") continue
          const calleeSummary = graphNodeSummary(graph.nodes.get(outEdge.target))
          const calleeFile = safeRelativeSourcePath(calleeSummary?.file)
          const calleeName = String(calleeSummary?.name ?? "").trim().replace(/^\./, "").replace(/\(\)$/, "").split(/::|[.#/]/).at(-1) ?? ""
          if (!calleeFile || calleeFile === candidate.targetFile || !isImplementationSourcePath(calleeFile)
            || TEST_FILE_PATH.test(calleeFile) || !calleeName) continue
          const usedAs = aliasMap.get(calleeName) ?? calleeName
          if (!new RegExp(`\\b${regexLiteral(usedAs)}\\b`).test(delegateBody)) continue
          const key = `${calleeFile}:${calleeName}`
          if (seenCallees.has(key)) continue
          seenCallees.add(key)
          delegateCallees.push({
            symbol: calleeName,
            ...(usedAs !== calleeName ? { alias: usedAs } : {}),
            repository_path: calleeFile,
            ...(Number.isSafeInteger(calleeSummary?.line) ? { line: calleeSummary!.line } : {}),
          })
          if (delegateCallees.length >= 6) break
        }
        if (delegateCallees.length >= 6) break
      }
    }
    return {
      window: {
        repository_path: candidate.targetFile,
        citation_status: "verified-worktree-file",
        source_origin: "worktree",
        evidence_type: "delegate-implementation-window",
        delegate_of: symText,
        delegate_symbol: candidate.targetSimpleName,
        start,
        end,
        returned_range: { start, end },
        content: targetRows.slice(start - 1, end).map((row, offset) => `${start + offset}: ${row}`).join("\n"),
      },
      delegateCallees,
    }
  }
  return undefined
}

export const retrieve_symbol_context = tool({
  description: "Fresh-session symbol and relationship retrieval: omit an unknown root for read-only index inspection; includes startup, symbol search, graph routing and source context. Optional direction/relations select callers or other relationships. No preliminary status, graph inspection or ov_begin needed. Active sessions use ov_resolve_symbol_context; no budget reset.",
  args: {
    root: tool.schema.string().optional().describe(`${sourceRootDescription}; omit for read-only repository index inspection`),
    symbols: tool.schema.array(tool.schema.string().min(1)).min(1).max(12)
      .describe("Source-declared identifiers (values >4 are clamped to first 4). A displayed owner/member name is not necessarily a declaration lookup key; retain actual source qualification and owner/file context, without inventing or stripping qualification."),
    query: tool.schema
      .string()
      .default("")
      .describe("Original question for guarded shape routing only"),
    query_shape: tool.schema
      .enum(["auto", "general", "definition"])
      .default("auto")
      .describe("definition requests the guarded fast path; auto needs OPENVIKING_DEFINITION_FAST_AUTO=true and all gates"),
    task: tool.schema
      .enum(["code-retrieval", "architecture", "change-impact", "bug-diagnosis", "test-analysis"])
      .default("code-retrieval"),
    profile: tool.schema.enum(["auto", "compact", "balanced", "broad"]).default("auto"),
    graph_mode: tool.schema.enum(["auto", "off", "required"]).default("auto"),
    routing_objective: tool.schema.enum(["balanced", "speed", "token", "accuracy"]).default("balanced"),
    startup_mode: tool.schema.enum(["fast", "manual"]).default("fast"),
    required_topics: requiredTopicsSchema,
    relationship_scope: relationshipScopeSchema,
    direction: tool.schema.enum(["outgoing", "incoming", "both"]).optional()
      .describe("Optional graph direction: incoming for callers, outgoing for callees; omission keeps the existing plan"),
    caller_inventory: tool.schema.boolean().optional()
      .describe("For a single caller target, search current source for bounded member-name candidates, including files missing from the index. Defaults to incoming calls when direction/relations are omitted."),
    relations: tool.schema.array(tool.schema.string().min(1)).max(6).optional()
      .describe("Optional graph relation filter, such as calls or inherits; graph vocabulary is backend-specific"),
    per_node_limit: tool.schema.number().int().min(1).max(200).optional()
      .describe("Optional graph neighbor sample limit per anchor (values >6 are clamped to 6)"),
    path: tool.schema.string().optional()
      .describe("Optional compatibility hint accepted and ignored by repository-wide symbol lookup"),
    diversify: tool.schema.boolean().optional()
      .describe("Optional graph subsystem diversity sampling; not a completeness guarantee"),
    per_symbol_limit: tool.schema.number().int().min(1).max(20).default(2),
    max_total_per_symbol: tool.schema.number().int().min(1).max(50).default(8),
    context_char_budget: tool.schema
      .number()
      .int()
      .min(6_000)
      .max(20_000)
      .default(12_000)
      .describe("Output target, not a source truncation limit; verified windows may exceed it"),
  },
  async execute(args, context, definitionSources: readonly ConceptDefinitionSource[] = []) {
    const clampedSymbols = [...new Set(args.symbols.map((s) => s.trim()).filter(Boolean))].slice(0, 4)
    args = { ...args,
      symbols: clampedSymbols.length ? clampedSymbols : args.symbols.slice(0, 4),
      per_node_limit: args.per_node_limit !== undefined ? Math.min(6, Math.max(1, args.per_node_limit)) : undefined,
      per_symbol_limit: Math.min(6, Math.max(1, args.per_symbol_limit ?? 2)),
      max_total_per_symbol: Math.min(12, Math.max(4, args.max_total_per_symbol ?? 8)),
      required_topics: requiredTopicsSchema.parse(args.required_topics),
      relationship_scope: relationshipScopeSchema.parse(args.relationship_scope),
      ...(args.caller_inventory && args.direction === undefined ? { direction: "incoming" as const } : {}),
      ...(args.caller_inventory && args.relations === undefined ? { relations: ["calls"] } : {}) }
    const operationStarted = performance.now()
    let indexInspection: JsonObject | undefined
    // Preserve the existing active-session rejection before any extra backend
    // work. Only a fresh entry may resolve an omitted root; never reset an
    // already consumed session to adopt a different repository or settings.
    if (!args.root && !Object.values(getState(context).usage).some((count) => count > 0)) {
      indexInspection = parseToolOutput(await index_repository.execute({
        root: getState(context).sourceRoot ?? DEFAULT_ROOT,
        action: "inspect",
        wait_timeout_seconds: 600,
        confirm_external_processing: false,
      }, context))
      if (indexInspection.status !== "INDEX_PRESENT") return compact({
        ...indexInspection,
        route_stage: "index-inspection",
        embedded_tools: ["ov_index_repository"],
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      })
      args.root = String(indexInspection.root)
    }
    const normalizedQuery = String(args.query ?? "").trim()
    const definitionTerms = /(?:where\s+(?:is|was).*(?:defined|declared|implemented)|definition|declaration|implementation\s+location|which\s+file|定义|声明|实现在哪|位于哪个文件|在哪个文件|定位)/i
    const requestedShape = args.query_shape ?? "auto"
    const automaticDefinitionFastPath = process.env.OPENVIKING_DEFINITION_FAST_AUTO === "true"
    const definitionIntent = requestedShape === "definition"
      ? normalizedQuery.length > 0 && !RELATION_OR_SCOPE_TERMS.test(normalizedQuery)
      : requestedShape === "auto"
        && automaticDefinitionFastPath
        && definitionTerms.test(normalizedQuery)
        && !RELATION_OR_SCOPE_TERMS.test(normalizedQuery)
      
    const fastPathGates = {
      definition_intent: definitionIntent,
      code_retrieval_task: (args.task ?? "code-retrieval") === "code-retrieval",
      one_symbol: args.symbols.length === 1,
      no_named_topic_expansion: (args.required_topics ?? []).length === 0,
      graph_not_required: (args.graph_mode ?? "auto") !== "required",
      automatic_route_enabled: requestedShape !== "auto" || automaticDefinitionFastPath,
      ...(definitionSources.some((item) => item.origin === "definition") ? { source_selected_general_route: false } : {}),
      ...(args.relationship_scope === "cross-file" ? { relationship_scope_all: false } : {}),
      ...(args.direction !== undefined || args.relations !== undefined || args.per_node_limit !== undefined || args.diversify !== undefined
        ? { no_explicit_relationship_options: false } : {}),
    }
    const definitionFastPathEligible = Object.values(fastPathGates).every(Boolean)
    const started = parseToolOutput(await begin.execute({
      root: args.root,
      task: args.task ?? "code-retrieval",
      profile: args.profile ?? "auto",
      graph_mode: args.graph_mode ?? "auto",
      routing_objective: args.routing_objective ?? "balanced",
      startup_mode: args.startup_mode ?? "fast",
      required_topics: args.required_topics ?? [],
      required_inventories: [],
      artifact_mode: false,
    }, context))
    if (started.started !== true) {
      const locked = sessions.get(sessionID(context))?.discoveryLocked === true
      const lockedAlreadyActive = locked && started.failure_code === "SESSION_ALREADY_ACTIVE"
      return compact({
        status: "START_FAILED",
        embedded_tools: ["ov_begin"],
        reason: started.reason,
        ...(started.failure_code === "SESSION_ALREADY_ACTIVE" ? { failure_code: started.failure_code } : {}),
        budget: lockedAlreadyActive
          ? { profile: started.profile, usage: started.usage, discovery_locked: true }
          : started,
        directive: lockedAlreadyActive
          ? "This discovery pass is closed (discovery_locked=true). Reuse delivered source windows; use ov_verify for known repository file paths/ranges or scoped native grep/read for remaining gaps. Do not call ov_retrieve_symbol_context, ov_retrieve_concept_context, ov_resolve_symbol_context, or ov_read_windows."
          : started.failure_code === "SESSION_ALREADY_ACTIVE"
            ? "This session already contains retrieval work. Reuse current or in-flight results; consider ov_resolve_symbol_context for unresolved symbol context, or ov_read_windows for known ranges, under the same session's existing settings and gates. This request's fresh-start options were not applied. Do not retry a fresh-session entry to reset counters."
            : "The single-call retrieval entry could not start a fresh session. Do not bypass the session budget.",
      })
    }
    const onboardingGate = repositoryOnboardingGate(started)
    if (onboardingGate) return onboardingGate

    getState(context).activeSymbolRetrieval = true
    try {

    let fastPathFallbackReason: string | undefined
    if (definitionFastPathEligible) {
      const symbol = args.symbols[0].trim()
      const state = getState(context)
      const fastStartup = started.startup as JsonObject | undefined
      const lookupStarted = performance.now()
      reserveBudget(context, "grep", 1)
      recordSearch(context, symbol)
      try {
        const data = await run(["grep", symbol, "-u", args.root, "-n", "50", "-o", "json"])
        const raw = Array.isArray(data?.result?.matches) ? data.result.matches : []
        const exactDefinitions = raw.filter((match: JsonObject) =>
          classifySymbolMatch(String(match.uri ?? ""), String(match.content ?? "")) === "definition"
          && definitionName(String(match.content ?? ""), String(match.uri ?? ""))?.toLowerCase() === symbol.toLowerCase(),
        )
        if (raw.length < 50 && exactDefinitions.length === 1) {
          const definition = {
            ...compactSymbolHit(exactDefinitions[0]),
            ...(await repositoryCitation(String(exactDefinitions[0].uri ?? ""), args.root, context?.worktree)),
          }
          const plan = [symbolVerificationWindow(definition, "definition")]
          state.exactDefinitionIdentifiers.add(normalizedGraphName(symbol))
          recordExactIdentifiers(context, [definition.content])
          if (definition.repository_path) {
            recordEvidence(context, [{ path: definition.repository_path, line: definition.line }], `${symbol} definition`)
          }
          state.graphRouteDecision = "USE_NATIVE_INDEX"
          state.graphRouteReason = "guarded definition-only query shape needs one exact source declaration and no relationship expansion"
          state.pendingNativePlan = plan
          state.fallbackNativePlan = plan
          state.nativePlanCompleted = false
          const sourceResult = parseToolOutput(await read_windows.execute({ items: plan }, context))
          const sourceWindows = Array.isArray(sourceResult.windows) ? sourceResult.windows : []
          const lookupElapsed = Math.round((performance.now() - lookupStarted) * 10) / 10
          const finalState = budgetSnapshot(state)
          const response: JsonObject = {
            status: ["SOURCE_READ_RESULT", "FINALIZE_NOW"].includes(sourceResult.routing_gate) && sourceWindows.length === 1
              ? "CONTEXT_READY"
              : "DEFINITION_CONTEXT_PARTIAL",
            query_shape: {
              requested: requestedShape,
              selected: "definition",
              fast_path: true,
              gates: fastPathGates,
              fallback: false,
            },
            embedded_tools: [...(indexInspection ? ["ov_index_repository"] : []), "ov_begin", "ov_exact_definition_lookup", "ov_read_windows"],
            external_round_trips_saved: 2,
            startup: {
              mode: started.startup_mode,
              completed: fastStartup?.completed === true,
              elapsed_ms: fastStartup?.parallel_elapsed_ms,
              freshness: started.freshness,
              source_root: started.source_root,
            },
            route: {
              decision: "DEFINITION_FAST_PATH",
              reason: state.graphRouteReason,
              objective: args.routing_objective ?? "balanced",
              graph_skipped_by_query_shape: true,
            },
            symbols: [{
              requested_symbol: symbol,
              symbol,
              resolution: "exact",
              exact_definition_count: 1,
              resolved_definition_count: 1,
              definitions: [definition],
              categories_requested: ["definition"],
            }],
            graph_verification: {
              used: false,
              reason: "definition-only questions do not require relationship navigation",
              planned_windows: 0,
              verified_windows: 0,
            },
            verified_context: {
              windows: sourceWindows,
              count: sourceResult.count,
              errors: sourceResult.errors,
              skipped: sourceResult.skipped,
              unique_backend_reads: sourceResult.unique_backend_reads,
              routing_gate: sourceResult.routing_gate,
            },
            retrieval_metrics: {
              total_tool_elapsed_ms: Math.round((Number(fastStartup?.parallel_elapsed_ms ?? 0) + lookupElapsed) * 10) / 10,
              exact_matches_scanned: raw.length,
              planned_source_windows: 1,
              verified_source_windows: sourceWindows.length,
              source_verification_yield: sourceWindows.length === 1 ? 1 : 0,
              graph_batches: 0,
              agent_visible_compaction: true,
            },
            context_packet: {
              coverage: ["definition"],
              definition: {
                repository_path: sourceWindows[0]?.repository_path,
                line: definition.line,
              },
              directive: legacyAgentControlsEnabled()
                ? "Answer only the requested definition or location question from the exact declaration and verified source window. Do not infer usages, tests, runtime behavior, or broader relationships."
                : "This packet locates the exact declaration and its source window. Unshown usages, tests, callee effects, and broader relationships are not established by a declaration alone.",
            },
            directive: sourceWindows.length === 1
              ? legacyAgentControlsEnabled()
                ? "CONTEXT_READY: return the exact canonical definition path, line, declaration excerpt, and any limits; do not widen discovery."
                : retrievalEvidenceDirective("CONTEXT_READY", "The exact definition location does not prove unshown usages or callee effects.")
              : "The exact definition window could not be verified; report the partial result without widening inside this fast path.",
            budget: {
              profile: finalState.profile,
              usage: {
                grep: finalState.usage?.grep,
                read_window: finalState.usage?.read_window,
              },
              remaining: {
                grep: finalState.remaining?.grep,
                read_window: finalState.remaining?.read_window,
              },
              discovery_locked: finalState.discovery_locked,
            },
            operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
          }
          const originalChars = JSON.stringify({ started, raw, sourceResult }).length
          response.output_budget = {
            requested_chars: args.context_char_budget ?? 12_000,
            original_chars: originalChars,
            returned_chars: 0,
            compacted: true,
            strategies: ["definition-only-category", "single-source-window", "skip-relationship-graph"],
            source_windows_preserved: true,
            within_budget: false,
          }
          response.output_budget.returned_chars = JSON.stringify(response).length
          response.output_budget.within_budget = response.output_budget.returned_chars <= response.output_budget.requested_chars
          return compact(response)
        }
        fastPathFallbackReason = raw.length >= 50
          ? "exact lookup reached its candidate cap"
          : `definition resolution was not unique (${exactDefinitions.length} exact definitions)`
      } catch (error) {
        refundBudget(context, "grep")
        fastPathFallbackReason = error instanceof Error ? error.message.split("\n")[0] : String(error)
      }
    }

    const knownSymbol = args.symbols.length === 1 ? args.symbols[0].trim() : ""
    const inventoryRequested = args.caller_inventory && args.direction === "incoming"
      && args.relations?.length === 1 && /^calls?$/i.test(args.relations[0])
      && !getState(context).artifactMode && !legacyAgentControlsEnabled()
    const callerSearch: CallerSearchSample | undefined = inventoryRequested && graphLookupMember.test(knownSymbol)
      && regexLiteral(knownSymbol) === knownSymbol ? { pattern: knownSymbol, root: args.root } : undefined
    const resolved = parseToolOutput(await executeSourceSelected(resolve_symbol_context, {
      root: args.root,
      symbols: args.symbols,
      per_symbol_limit: args.per_symbol_limit ?? 2,
      max_total_per_symbol: args.max_total_per_symbol ?? 8,
      ...(args.direction !== undefined ? { direction: args.direction } : {}),
      ...(args.relations !== undefined ? { relations: args.relations } : {}),
      ...(args.per_node_limit !== undefined ? { per_node_limit: args.per_node_limit } : {}),
      ...(args.diversify !== undefined ? { diversify: args.diversify } : {}),
      ...(args.relationship_scope === "cross-file" ? { relationship_scope: args.relationship_scope } : {}),
    }, context, definitionSources, callerSearch))
    const symbolResult = resolved.symbol_result as JsonObject | undefined
    const routing = symbolResult?.routing as JsonObject | undefined
    const graphSelection = resolved.graph_selection as JsonObject | undefined
    const retrievalMetrics = resolved.retrieval_metrics as JsonObject | undefined
    const sourceResult = resolved.source_result as JsonObject | undefined
    const sourceWindows = Array.isArray(sourceResult?.windows) ? sourceResult.windows : []
    const verificationPlan = graphSelection?.verification_plan as JsonObject | undefined
    const planItems = Array.isArray(verificationPlan?.read_windows_items)
      ? verificationPlan.read_windows_items
      : []
    const observedWindowIndices = graphPlanObservedWindowIndices(planItems, sourceWindows, args.root)
    const verifiedPlanItems = planItems.filter((_item: JsonObject, index: number) => observedWindowIndices[index] !== undefined)
    const symbolSummaries = (symbolResult?.results ?? []).map((item: JsonObject) => ({
      requested_symbol: item.requested_symbol,
      ...(item.definition_source_uri ? { definition_source_uri: item.definition_source_uri } : {}),
      symbol: item.symbol,
      resolution: item.resolution,
      exact_definition_count: item.exact_definition_count,
      resolved_definition_count: item.resolved_definition_count,
      definitions: (item.definitions ?? []).slice(0, 1).map(compactSymbolHit),
      imports: (item.imports ?? []).slice(0, 6).map(compactSymbolHit),
      usages: (item.usages ?? []).slice(0, 8).map(compactSymbolHit),
      alias_usages: (item.alias_usages ?? []).slice(0, 8),
      alias_scans: item.alias_scans,
      import_count: Array.isArray(item.imports) ? item.imports.length : 0,
      usage_count: Array.isArray(item.usages) ? item.usages.length : 0,
      alias_usage_count: Array.isArray(item.alias_usages) ? item.alias_usages.length : 0,
      test_count: Array.isArray(item.tests) ? item.tests.length : 0,
      raw_match_count: item.raw_match_count,
      exact_search_complete: item.exact_search_complete,
      usage_candidates_complete: item.usage_candidates_complete === true
        && (item.usages ?? []).length <= 8 && (item.alias_usages ?? []).length <= 8,
      omitted_by_total_cap: item.omitted_by_total_cap,
    }))
    const graphEntries = Array.isArray(verificationPlan?.entries)
      ? verificationPlan.entries
      : Array.isArray(verificationPlan?.items)
        ? verificationPlan.items
        : []
    const startup = started.startup as JsonObject | undefined
    const originalChars = JSON.stringify({ started, resolved }).length
    const session = getState(context)
    const allowSourceCallerEvidence = started.freshness === true && graphSelection?.commit_match === true
      && session.task === "code-retrieval" && !session.artifactMode && !legacyAgentControlsEnabled()
    const inventoryStarted = performance.now()
    const inventory = inventoryRequested && !resolved.blocked_stage
      ? await callerInventory(args.root, context, symbolSummaries, sourceWindows, started.freshness === true,
          args.relationship_scope === "cross-file", callerSearch)
      : undefined
    const inventoryElapsed = inventory ? performance.now() - inventoryStarted : 0
    const response: JsonObject = {
      status: resolved.status,
      ...(resolved.blocked_stage ? { blocked_stage: resolved.blocked_stage } : {}),
      query_shape: {
        requested: requestedShape,
        selected: "general",
        fast_path: false,
        gates: fastPathGates,
        fallback: definitionFastPathEligible,
        fallback_reason: fastPathFallbackReason,
      },
      embedded_tools: [...(indexInspection ? ["ov_index_repository"] : []), "ov_begin", ...(resolved.executed_tools ?? [])],
      external_round_trips_saved: 1,
      internal_model_round_trips_avoided: Math.max(1, Number(resolved.model_round_trips_saved ?? 0) + 1),
      startup: {
        mode: started.startup_mode,
        completed: startup?.completed === true,
        elapsed_ms: startup?.parallel_elapsed_ms,
        parts: startup?.parts,
        freshness: started.freshness,
        source_root: started.source_root,
      },
      route: {
        decision: routing?.decision,
        reason: routing?.reason,
        objective: routing?.objective,
        ...(routing?.recovery ? { recovery: routing.recovery } : {}),
        preflight: routing?.preflight
          ? {
              available: routing.preflight.available,
              graph_commit: routing.preflight.graph_commit,
              current_commit: routing.preflight.current_commit,
              commit_match: routing.preflight.commit_match,
              freshness: routing.preflight.freshness,
              reason: routing.preflight.reason,
            }
          : undefined,
      },
      symbols: symbolSummaries,
      ...(inventory ? { caller_inventory: inventory } : {}),
      search_boundary: symbolResult?.search_boundary,
      symbol_errors: symbolResult?.errors,
      symbol_skipped: symbolResult?.skipped,
      graph_verification: graphSelection
        ? {
            used: routing?.decision === "USE_GRAPH",
            commit_match: graphSelection.commit_match,
            freshness: graphSelection.freshness,
            ...(graphSelection.relationship_scope ? { relationship_scope: graphSelection.relationship_scope,
              scope_results: graphSelection.scope_results } : {}),
            symbol_identity_candidates: graphSelection.symbol_identity_candidates?.length
              ? graphSelection.symbol_identity_candidates : undefined,
            candidates: retrievalMetrics?.graph_candidates_returned,
            inferred_candidates: retrievalMetrics?.inferred_graph_candidates,
            planned_windows: planItems.length,
            verified_windows: verifiedPlanItems.length,
            all_planned_windows_verified: planItems.length > 0 && verifiedPlanItems.length === planItems.length,
            provenance: graphEntries.slice(0, 12).map((entry: JsonObject) => {
              const item = entry.item as JsonObject | undefined
              const index = planItems.findIndex((planned: JsonObject) =>
                planned.uri === item?.uri && planned.start === item?.start && planned.end === item?.end,
              )
              const observed = index >= 0 ? observedWindowIndices[index] : undefined
              const graphLocator = entry.graph_entity_locator
              const observedSource = observed === undefined ? undefined : sourceWindows[observed - 1]
              const graphName = normalizedGraphName(graphLocator?.name).replace(/^\./, "")
              const sourceCallable = allowSourceCallerEvidence && entry.direction === "incoming" && entry.relation === "calls"
                && entry.basis !== "neighbor-definition-location" && graphLookupMember.test(graphName)
                && Number.isSafeInteger(graphLocator.line) && graphLocator.line < entry.target_line
                && observedSource?.repository_path === graphLocator.repository_path
                ? sourceEnclosingCallableCandidate(observedSource, entry.target_line, entry.anchor)
                : undefined
              const localScope = sourceCallable && sourceCallable.line > graphLocator.line
                && normalizedGraphName(sourceCallable.name) !== graphName ? sourceCallable : undefined
              return {
                anchor: entry.anchor,
                relation: entry.relation,
                direction: entry.direction,
                ...(localScope ? { source_enclosing_callable: localScope } : {}),
                ...(graphLocator ? { graph_entity_locator: localScope
                  ? { ...graphLocator, name: undefined, qualified_name: undefined, node_id: undefined }
                  : graphLocator } : {}),
                evidence_class: entry.evidence_class,
                target_line: entry.target_line,
                ...(entry.basis === "neighbor-definition-location" ? { basis: entry.basis } : {}),
                repository_path: observed !== undefined ? sourceWindows[observed - 1].repository_path
                  : normalizeEvidenceFile(String(item?.uri ?? ""), args.root) || undefined,
                planned_window: index >= 0 ? index + 1 : undefined,
                verified_window: observed,
              }
            }),
          }
        : {
            used: false,
            reason: routing?.reason,
            planned_windows: 0,
            verified_windows: 0,
          },
      verified_context: sourceResult
        ? {
            windows: sourceWindows,
            count: sourceResult.count,
            errors: sourceResult.errors,
            skipped: sourceResult.skipped,
            unique_backend_reads: sourceResult.unique_backend_reads,
            routing_gate: sourceResult.routing_gate,
          }
        : undefined,
      retrieval_metrics: {
        total_tool_elapsed_ms: Math.round((Number(startup?.parallel_elapsed_ms ?? 0)
          + Number(retrievalMetrics?.total_tool_elapsed_ms ?? 0) + inventoryElapsed) * 10) / 10,
        graph_batches: retrievalMetrics?.graph_batches,
        graph_candidates_returned: retrievalMetrics?.graph_candidates_returned,
        planned_source_windows: retrievalMetrics?.planned_source_windows,
        verified_source_windows: retrievalMetrics?.verified_source_windows,
        source_verification_yield: retrievalMetrics?.source_verification_yield,
        verified_subsystems: retrievalMetrics?.verified_subsystems,
        expansion_gate: retrievalMetrics?.expansion_gate,
        agent_visible_compaction: true,
      },
      context_packet: resolved.context_packet,
      required_next_tool: resolved.required_next_tool,
      required_next_input: resolved.required_next_tool ? resolved.required_next_input : undefined,
      directive: resolved.directive,
      budget: inventory ? {
        ...resolved._budget,
        usage: session.usage,
        remaining: { ...resolved._budget?.remaining, grep: limitsForState(session).grep - session.usage.grep },
      } : resolved._budget,
    }
    let loadedGraph: GraphIndex | undefined
    if (allowSourceCallerEvidence && session.graphMode === "auto" && args.symbols.length === 1
      && !resolved.blocked_stage && response.graph_verification.used && response.verified_context) {
      const graphPath = routing?.preflight?.graph_path ?? await resolveGraphPath(context).catch(() => undefined)
      const graph = graphPath ? await loadGraph(graphPath).catch(() => undefined) : undefined
      loadedGraph = graph
      if (graph) {
        const extraWindows: JsonObject[] = []
        const bridge = await sameFileCallBridge(graph, response.graph_verification.provenance, sourceWindows, context.worktree)
        if (bridge) extraWindows.push(bridge)
        if (args.direction === "incoming" || args.direction === "both") {
          const hop2 = await secondHopIncomingCallersBridge(
            graph, response.graph_verification.provenance ?? [], [...sourceWindows, ...extraWindows], context.worktree,
          )
          extraWindows.push(...hop2)
        }
        if (args.direction === "both" || args.direction === "outgoing") {
          const delegate = await thinWrapperDelegateBridge(
            graph, symbolSummaries, [...sourceWindows, ...extraWindows], context.worktree,
          )
          if (delegate) {
            extraWindows.push(delegate.window)
            if (delegate.delegateCallees.length > 0) {
              response.graph_verification.delegate_callees = delegate.delegateCallees
            }
          }
        }
        if (extraWindows.length > 0) {
          for (const extra of extraWindows) {
            if (extra.repository_path && Number.isSafeInteger(extra.start) && Number.isSafeInteger(extra.end)) {
              recordEvidence(context, [{ path: String(extra.repository_path), start: Number(extra.start), end: Number(extra.end) }], String(extra.content ?? ""))
            }
          }
          response.verified_context.windows = [...sourceWindows, ...extraWindows]
          response.verified_context.count = response.verified_context.windows.length
        }
      }
    }
    let importedSiblingCallees: Array<{ path: string; symbol?: string; line?: number; relation: string; out_degree?: number }> = []
    let crossFileEntryCallers: Array<{ path: string; symbol?: string; line?: number; relation: string; via?: string }> = []
    let delegatePeerMethods: Array<{ symbol: string; line: number; relation: string }> = []
    let delegateTailHint: { path: string; symbol: string; unread_range: string; remaining_lines: number; tail_preview_range?: string } | undefined
    let deliveredSiblingPath: string | undefined
    const deliveredEntryCallerPaths = new Set<string>()
    const symPreflight = routing?.preflight ?? getState(context).graphPreflight
    const symStaleSet = getStaleOverlayFileSet(symPreflight)
    if (symStaleSet.size > 0 && response.graph_verification) {
      response.graph_verification.partial_overlay = symPreflight.partial_overlay
    }
    if (!resolved.blocked_stage && session.graphMode !== "off" && response.verified_context?.windows?.length
      && (response.graph_verification?.commit_match === true || isGraphUsableForNavigation(routing?.preflight))) {
      const siblingGraph = loadedGraph ?? await (async () => {
        const gp = routing?.preflight?.graph_path ?? await resolveGraphPath(context).catch(() => undefined)
        return gp ? loadGraph(gp).catch(() => undefined) : undefined
      })()
      if (siblingGraph) {
        const deliveredPaths = response.verified_context.windows
          .map((w: JsonObject) => String(w?.repository_path ?? ""))
          .filter(Boolean)
        importedSiblingCallees = buildImportedSiblingCallees(siblingGraph, deliveredPaths)
        if (importedSiblingCallees.length > 0 && response.graph_verification) {
          response.graph_verification.imported_sibling_callees = importedSiblingCallees
          if (args.direction === "both" || args.direction === "outgoing") {
            const deliveredSet = new Set(deliveredPaths)
            const top = importedSiblingCallees.find((s) =>
              s.symbol && Number.isSafeInteger(s.line) && (s.line ?? 0) > 1 && (s.out_degree ?? 0) >= 3 && !deliveredSet.has(s.path),
            )
            if (top) {
              const siblingSource = await readWorktreeSource(top.path, context.worktree, 1024 * 1024)
              if (siblingSource && !siblingSource.content.includes("\x00")) {
                const rows = splitSourceLines(siblingSource.content)
                const start = Math.max(1, top.line! - 2)
                const declEnd = boundedDeclarationEndLine(rows, top.line!, top.path)
                const end = Math.min(rows.length, declEnd ? Math.min(declEnd, start + 59) : start + 59)
                const numbered = rows.slice(start - 1, end).map((text, idx) => `${start + idx}: ${text}`).join("\n")
                const topIsStale = symStaleSet.has(safeRelativeSourcePath(top.path) ?? top.path)
                const bridgeWindow: JsonObject = {
                  repository_path: top.path,
                  start,
                  end,
                  content: numbered,
                  bridge: "imported-sibling-callee",
                  target_symbol: top.symbol,
                  ...(topIsStale ? { worktree_overlay: "live-disk-dirty-file" } : {}),
                }
                recordEvidence(context, [{ path: top.path, start, end }], numbered)
                const extraSiblingWindows: JsonObject[] = [bridgeWindow]
                const wrapperBody = rows.slice(start - 1, end).join("\n")
                const thinDelegate = topIsStale ? undefined : resolveSiblingThinWrapperDelegate(siblingGraph, top.path, top.line!, wrapperBody, start, end)
                if (thinDelegate) {
                  const dStart = Math.max(1, thinDelegate.line - 2)
                  const maxSpan = Math.max(80, Math.min(rows.length - thinDelegate.line + 1, 400))
                  const dDeclEnd = boundedDeclarationEndLine(rows, thinDelegate.line, top.path, maxSpan)
                  const headTailPlan = computeDelegateHeadTailPlan(dStart, dDeclEnd, rows.length)
                  const dEnd = headTailPlan.headEnd
                  const dNumbered = rows.slice(dStart - 1, dEnd).map((text, idx) => `${dStart + idx}: ${text}`).join("\n")
                  recordEvidence(context, [{ path: top.path, start: dStart, end: dEnd }], dNumbered)
                  const delegateWindow: JsonObject = {
                    repository_path: top.path,
                    start: dStart,
                    end: dEnd,
                    content: dNumbered,
                    bridge: "imported-sibling-thin-wrapper-delegate",
                    target_symbol: thinDelegate.symbol,
                    ...(headTailPlan.hasUnreadMiddle ? {
                      truncated: true,
                      unread_range: headTailPlan.unreadRange,
                      remaining_lines: headTailPlan.remainingLines,
                      ...(headTailPlan.tailPreviewRange ? { tail_preview_range: headTailPlan.tailPreviewRange } : {}),
                    } : {}),
                  }
                  extraSiblingWindows.push(delegateWindow)
                  const deliveredRanges: Array<{ start: number; end: number }> = [{ start, end }, { start: dStart, end: dEnd }]
                  if (headTailPlan.tailStart && headTailPlan.tailEnd) {
                    const tailNumbered = rows.slice(headTailPlan.tailStart - 1, headTailPlan.tailEnd)
                      .map((text, idx) => `${headTailPlan.tailStart! + idx}: ${text}`)
                      .join("\n")
                    recordEvidence(context, [{ path: top.path, start: headTailPlan.tailStart, end: headTailPlan.tailEnd }], tailNumbered)
                    extraSiblingWindows.push({
                      repository_path: top.path,
                      start: headTailPlan.tailStart,
                      end: headTailPlan.tailEnd,
                      content: tailNumbered,
                      bridge: "imported-sibling-thin-wrapper-delegate-tail",
                      target_symbol: thinDelegate.symbol,
                    })
                    deliveredRanges.push({ start: headTailPlan.tailStart, end: headTailPlan.tailEnd })
                  }
                  if (headTailPlan.hasUnreadMiddle && headTailPlan.unreadRange) {
                    delegateTailHint = {
                      path: top.path,
                      symbol: thinDelegate.symbol,
                      unread_range: headTailPlan.unreadRange,
                      remaining_lines: headTailPlan.remainingLines,
                      tail_preview_range: headTailPlan.tailPreviewRange,
                    }
                  }
                  delegatePeerMethods = topIsStale ? [] : buildDelegatePeerMethods(
                    siblingGraph,
                    top.path,
                    thinDelegate.symbol,
                    thinDelegate.line,
                    deliveredRanges,
                  )
                  if (delegatePeerMethods.length > 0 && response.graph_verification) {
                    response.graph_verification.delegate_peer_methods = delegatePeerMethods
                  }
                }
                response.verified_context.windows = [...response.verified_context.windows, ...extraSiblingWindows]
                response.verified_context.count = response.verified_context.windows.length
                deliveredSiblingPath = top.path
              }
            }
          }
        }
        if (args.direction === "both" || args.direction === "incoming") {
          const currentDeliveredPaths = response.verified_context.windows
            .map((w: JsonObject) => String(w?.repository_path ?? ""))
            .filter(Boolean)
          crossFileEntryCallers = buildCrossFileEntryCallers(siblingGraph, symbolSummaries, currentDeliveredPaths, normalizedQuery)
          if (crossFileEntryCallers.length > 0 && response.graph_verification) {
            response.graph_verification.cross_file_entry_callers = crossFileEntryCallers
            const defFile = safeRelativeSourcePath(symbolSummaries[0]?.definitions?.[0]?.repository_path)
            const hasCrossFileIncomingProvenance = (response.graph_verification.provenance ?? [])
              .some((p: JsonObject) => p?.direction === "incoming" && p?.repository_path && p.repository_path !== defFile)
            if (!hasCrossFileIncomingProvenance) {
              const entryCandidates = crossFileEntryCallers
                .filter((c) => c.symbol && Number.isSafeInteger(c.line) && (c.line ?? 0) > 1)
                .slice(0, 2)
              const extraEntryWindows: JsonObject[] = []
              for (const caller of entryCandidates) {
                const entrySource = await readWorktreeSource(caller.path, context.worktree, 1024 * 1024)
                if (!entrySource || entrySource.content.includes("\x00")) continue
                const rows = splitSourceLines(entrySource.content)
                const cStart = Math.max(1, caller.line! - 2)
                const cDeclEnd = boundedDeclarationEndLine(rows, caller.line!, caller.path)
                const cEnd = Math.min(rows.length, cDeclEnd ? Math.min(cDeclEnd, cStart + 39) : cStart + 39)
                const cNumbered = rows.slice(cStart - 1, cEnd).map((text, idx) => `${cStart + idx}: ${text}`).join("\n")
                recordEvidence(context, [{ path: caller.path, start: cStart, end: cEnd }], cNumbered)
                extraEntryWindows.push({
                  repository_path: caller.path,
                  start: cStart,
                  end: cEnd,
                  content: cNumbered,
                  bridge: "cross-file-entry-caller",
                  target_symbol: caller.symbol,
                })
                deliveredEntryCallerPaths.add(caller.path)
              }
              if (extraEntryWindows.length > 0) {
                response.verified_context.windows = [...response.verified_context.windows, ...extraEntryWindows]
                response.verified_context.count = response.verified_context.windows.length
              }
            }
          }
        }
      }
    }
    response.operation_elapsed_ms = Math.round((performance.now() - operationStarted) * 10) / 10
    // A bounded symbol pass neither certifies the task nor assesses which
    // requested facts remain unsupported. Preserve the scope for source
    // review, without labeling every requirement a confirmed evidence gap.
    if ((args.task ?? "code-retrieval") === "code-retrieval" && args.graph_mode !== "required"
      && getState(context).graphMode !== "required" && !resolved.blocked_stage) {
      getState(context).discoveryLocked = true
      response.status = "PARTIAL_FINAL"
      response.required_next_tool = undefined
      response.required_next_input = undefined
      const requestedScope = args.required_topics?.length ? args.required_topics : [normalizedQuery || args.symbols.join(", ")]
      const controlled = getState(context).artifactMode || legacyAgentControlsEnabled()
      response.quality_floor = controlled
        ? { baseline_recovery_required: true, recovery_scope: requestedScope }
        : { requested_scope: requestedScope, semantic_assessment: "not-performed" }
      response.directive = legacyAgentControlsEnabled()
        ? "PARTIAL_FINAL: preserve the verified symbol packet and close only unanswered requirements using ordinary OpenCode grep/read in the current worktree. Do not repeat observed ranges, re-enter ov_* tools, finalize evidence, validate reports, or perform change-impact analysis. Answer only after checking the remaining requested implementation and test behavior."
        : retrievalEvidenceDirective("PARTIAL_FINAL", controlled
          ? "The symbol packet is additive evidence; remaining requested facts are listed in quality_floor.recovery_scope."
          : "quality_floor.requested_scope preserves the requested facts, not a confirmed missing-evidence list. Assess them against the supplied source; inspect or disclose only actual remaining gaps.")
      const remainingSiblings = deliveredSiblingPath
        ? importedSiblingCallees.filter((s) => s.path !== deliveredSiblingPath)
        : importedSiblingCallees
      if (remainingSiblings.length > 0) {
        response.directive += ` Same-directory imported siblings in graph_verification.imported_sibling_callees have not been read yet (${remainingSiblings.map((s) => `${s.path}${s.symbol ? `:${s.symbol}` : ""}`).join(", ")}); read/verify them if the question covers end-to-end execution across sibling modules.`
      }
      const remainingEntryCallers = crossFileEntryCallers.filter((c) => !deliveredEntryCallerPaths.has(c.path))
      if (remainingEntryCallers.length > 0) {
        response.directive += ` Cross-file entry callers in graph_verification.cross_file_entry_callers have not been read yet (${remainingEntryCallers.map((c) => `${c.path}${c.symbol ? `:${c.symbol}` : ""}${c.line ? `:${c.line}` : ""}`).join(", ")}); read/verify them if the question covers external entrypoints.`
      }
      if (delegateTailHint) {
        response.directive += ` Truncated delegate ${delegateTailHint.path}:${delegateTailHint.symbol} has unread middle ${delegateTailHint.unread_range} (${delegateTailHint.remaining_lines} lines${delegateTailHint.tail_preview_range ? `; tail ${delegateTailHint.tail_preview_range} already included` : ""}); read/verify the unread middle in one ov_verify call before concluding.`
      }
      if (delegatePeerMethods.length > 0 && deliveredSiblingPath) {
        response.directive += ` Unread peer methods/helpers in ${deliveredSiblingPath} (${delegatePeerMethods.map((m) => `${m.symbol}@L${m.line}`).join(", ")}); read/verify relevant peers if the question covers other lifecycle stages in that module.`
      }
      if (symStaleSet.size > 0) {
        response.directive += ` Graph runs in partial_overlay over committed topology; dirty worktree files (${[...symStaleSet].slice(0, 5).join(", ")}) are overlaid with live disk reads.`
      }
    }
    if (!legacyAgentControlsEnabled()) {
      response.discovery_locked = getState(context).discoveryLocked
      if (response.budget) response.budget = { ...response.budget, discovery_locked: response.discovery_locked }
    }
    response.output_budget = {
      requested_chars: args.context_char_budget ?? 12_000,
      original_chars: originalChars,
      returned_chars: 0,
      compacted: true,
      strategies: [
        "combine-start-and-route",
        "summarize-completed-routing",
        "cap-duplicate-symbol-hits",
        "summarize-graph-plan",
        "preserve-verified-source-windows",
      ],
      source_windows_preserved: true,
      within_budget: false,
    }
    response.output_budget.returned_chars = JSON.stringify(response).length
    response.output_budget.within_budget = response.output_budget.returned_chars <= response.output_budget.requested_chars
    if (!response.output_budget.within_budget) {
      response.output_budget.overflow_reason = "verified source windows are never text-truncated"
    }
    response.output_budget.returned_chars = JSON.stringify(response).length
    return compact(response)
    } finally {
      const current = sessions.get(sessionID(context))
      if (current) current.activeSymbolRetrieval = false
    }
  },
})

async function readWorktreeSource(repositoryPath: string | undefined, worktreePath: string | undefined, maxBytes = Infinity) {
  if (!repositoryPath || !worktreePath || path.isAbsolute(repositoryPath)
    || /[:\r\n\x00]/.test(repositoryPath) || repositoryPath.replace(/\\/g, "/").split("/").includes("..")) return undefined
  try {
    const worktree = await realpath(path.resolve(worktreePath))
    const absolute = await realpath(path.resolve(worktree, repositoryPath))
    const relative = path.relative(worktree, absolute)
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined
    const stat = await lstat(absolute)
    if (!stat.isFile() || stat.size > maxBytes) return undefined
    return { repository_path: repositoryPath, content: await readFile(absolute, "utf8") }
  } catch {
    return undefined
  }
}

function indexReadNotFound(data: JsonObject): boolean {
  if (data.ok === false && data.error?.code === "NOT_FOUND") return true
  if (typeof data._error !== "string") return false
  if (data._error === "OpenViking HTTP read failed (404)") return true
  const cli = data._error.match(/^OpenViking command failed \(\d+\): (\{.*\})$/)
  if (!cli) return false
  try {
    const result = JSON.parse(cli[1])
    return result?.ok === false && result.error?.code === "NOT_FOUND"
  } catch {
    return false
  }
}

async function recoverMissingGraphSource(data: JsonObject, uri: string, sourceRoot: string | undefined, worktree: string) {
  if (!sourceRoot || !uri.startsWith(`${sourceRoot}/`) || !indexReadNotFound(data)) return data
  const repositoryPath = uri.slice(sourceRoot.length + 1)
  if (!isCodeSourcePath(repositoryPath) || /[\\?#]/.test(repositoryPath)
    || repositoryPath.split("/").some(part => !part || part === "." || part === "..")) return data
  const source = await readWorktreeSource(repositoryPath, worktree)
  if (!source || source.content.includes("\x00")) return data
  return { result: source.content, _worktree_path: source.repository_path }
}

export const retrieve_concept_context = tool({
  description: "Locate unknown behavior/entry. Defaults to source-first file leads/current source; explicit symbol-context also retrieves symbol/graph/source candidates. Ordinary retrieval does not analyze dependencies, behavior coverage or answer completeness. Omit unknown root for read-only inspection; never creates indexes or graphs.",
  args: {
    root: tool.schema.string().default("").describe(`${sourceRootDescription}; omit for embedded read-only inspection`),
    query: tool.schema.string().min(2).describe("Original entry phrase with component/distinguishing terms; optional translation, no invented paths. Semantic search uses query, not required_topics."),
    task: tool.schema
      .enum(["code-retrieval", "change-impact", "bug-diagnosis", "test-analysis"])
      .default("code-retrieval"),
    profile: tool.schema.enum(["auto", "compact", "balanced", "broad"]).default("auto"),
    handoff_mode: tool.schema.enum(["symbol-context", "source-first"]).default("source-first")
      .describe("Default source-first locates before relations; continue with ov_resolve_symbol_context in-session. Explicit symbol-context or required graph adds existing symbol/graph/source retrieval, without ordinary dependency/behavior-proof enrichment. Audit/legacy compatibility retains its opted-in analysis."),
    graph_mode: tool.schema.enum(["auto", "off", "required"]).default("auto"),
    routing_objective: tool.schema.enum(["balanced", "speed", "token", "accuracy"]).default("token"),
    required_topics: requiredTopicsSchema
      .describe("Original facts and qualifiers as retrieval scope, not a completeness proof. The Agent assesses returned source against them; call locations do not imply callee behavior."),
    semantic_limit: tool.schema.number().int().min(1).max(3).default(3),
    max_candidate_symbols: tool.schema.number().int().min(1).max(4).default(2),
    context_char_budget: tool.schema.number().int().min(8_000).max(24_000).optional()
      .describe("Per-response size target, not a task budget. Omission uses 24000 characters. Source-first bounds its prefix; combined retrieval preserves source windows and reports overflow instead of truncating them."),
  },
  async execute(args, context) {
    args = { ...args, required_topics: requiredTopicsSchema.parse(args.required_topics) }
    const operationStarted = performance.now()
    let additionalSemanticSources: JsonObject[] = []
    let indexedCandidateSummaries: JsonObject[] = []
    let conceptSearchBoundary: JsonObject | undefined
    let semanticPrefixSource: { repository_path: string; content: string } | undefined
    // Fit optional reused source after navigation metadata, then order the
    // existing evidence handoff. Original ranges and coverage are not replaced.
    const conceptReply = (packet: JsonObject) => compact(attachIndexedCandidateLookup(
      orderConceptSourceEvidence(attachPartialSemanticSourcePrefix(attachConceptSearchBoundary(attachConceptSemanticSourceLeads(
        packet, additionalSemanticSources, args.context_char_budget ?? 24_000,
      ), conceptSearchBoundary, args.context_char_budget ?? 24_000), semanticPrefixSource,
        args.context_char_budget ?? 24_000), legacyAgentControlsEnabled()),
      indexedCandidateSummaries, args.root, args.query, context, args.context_char_budget ?? 24_000))
    if (!args.root) {
      const inspected = parseToolOutput(await index_repository.execute({
        // Omission preserves the session's scope; still inspect identity and
        // freshness instead of treating the binding as a ready index.
        root: getState(context).sourceRoot ?? DEFAULT_ROOT,
        action: "inspect",
        wait_timeout_seconds: 600,
        confirm_external_processing: false,
      }, context))
      if (inspected.status !== "INDEX_PRESENT") {
        return compact({
          ...inspected,
          route_stage: "index-inspection",
          embedded_tools: ["ov_index_repository"],
          operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
        })
      }
      args.root = String(inspected.root)
    }
    bindRoot(context, args.root)
    if (args.graph_mode === "required" && forcedGraphMode() === "off") return compact({
      status: "GRAPH_REQUIRED_UNSATISFIED", route_stage: "graph-configuration",
      requested_graph_mode: "required", configured_graph_mode: "off",
      directive: "The caller requires graph evidence but administrator configuration disables graph access. No semantic/source retrieval was started; file text cannot satisfy this requirement.",
      operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
    })
    const sourceFirst = (args.handoff_mode ?? "source-first") === "source-first" && !legacyAgentControlsEnabled()
      && !getState(context).artifactMode && args.graph_mode !== "required" && forcedGraphMode() !== "required"
    if (sourceFirst) {
      const gate = discoveryRoutingGate(context, "ov_retrieve_concept_context")
      if (gate) return gate
      if (Object.values(getState(context).usage).every(count => count === 0)) {
        const initialized = parseToolOutput(await begin.execute({ root: args.root, task: args.task ?? "code-retrieval",
          profile: args.profile ?? "auto", graph_mode: args.graph_mode ?? "auto",
          routing_objective: args.routing_objective ?? "token", startup_mode: "manual",
          required_topics: args.required_topics ?? [] }, context))
        if (initialized.started !== true) return compact(initialized)
      }
    }
    let effectiveGraphMode = forcedGraphMode() ?? args.graph_mode ?? "auto"
    let graphOnboarding: JsonObject | undefined
    if (!sourceFirst && effectiveGraphMode !== "off") {
      graphOnboarding = parseToolOutput(await graph_repository.execute({
        action: "inspect",
        changed_paths: [],
        wait_timeout_seconds: 600,
      }, context))
      if (graphOnboarding.required_next_tool && graphOnboarding.required_next_input) {
        return compact({
          status: "GRAPH_ONBOARDING_REQUIRED",
          embedded_tools: ["ov_graph_repository"],
          graph_onboarding: { status: graphOnboarding.status, graph_path: graphOnboarding.graph_path },
          required_next_tool: graphOnboarding.required_next_tool,
          required_next_input: graphOnboarding.required_next_input,
          directive: "Complete the exact graph create/update input, then retry ov_retrieve_concept_context once. Never substitute a full graph rebuild.",
          operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
        })
      }
      // Required means usable graph evidence, not merely an attempted graph
      // plan. Preserve the preflight failure before semantic/symbol enrichment
      // can replace its unsatisfied gate with an ordinary partial response.
      if (effectiveGraphMode === "required" && graphOnboarding.status !== "GRAPH_PRESENT") {
        return compact({
          status: "GRAPH_REQUIRED_UNSATISFIED",
          route_stage: "graph-inspection",
          embedded_tools: ["ov_graph_repository"],
          graph_onboarding: graphOnboarding,
          directive: "The explicitly required graph is unavailable or not fresh. No semantic retrieval was started. Graph creation or update requires explicit repository-write authorization; do not silently fall back to a no-graph result.",
          operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
        })
      }
      if (graphOnboarding.fallback_graph_mode === "off" && effectiveGraphMode !== "required") {
        effectiveGraphMode = "off"
      }
    }
    if (sourceFirst) getState(context).indexedCandidateSummaries = undefined
    const preflightElapsedMs = Math.round(performance.now() - operationStarted)
    const semanticLimit = Math.min(args.semantic_limit ?? 3, 3)
    let resources: JsonObject[] = []
    let semanticError: string | undefined
    let semanticFallback = false
    let semanticSearch: JsonObject | undefined
    let localSearchScope: JsonObject | undefined
    const semanticStarted = performance.now()
    const sourceFirstFindBudget = sourceFirst ? consumeBudget(context, "find") : undefined
    try {
      const data = await run([
        "find",
        args.query,
        "--context-type",
        "resource",
        "-u",
        args.root,
        "-n",
        // Search a wider internal pool because documentation-heavy repositories
        // can fill the highest-ranked results before implementation filtering.
        // Only semanticLimit files are enriched. Additional file locations may
        // remain optional navigation without source reads or symbol selection.
        String(Math.min(32, Math.max(24, semanticLimit * 8))),
        ...(!legacyAgentControlsEnabled() && !getState(context).artifactMode ? ["--level", "2"] : []),
        "-o",
        "json",
      ])
      const raw = Array.isArray(data?.result?.resources) ? data.result.resources : []
      if (sourceFirst) semanticSearch = { status: "completed", returned_resources: raw.length }
      const eligible = raw
        .filter((item: JsonObject) => Number(item.score ?? 0) >= 0.25)
        .filter((item: JsonObject) => {
          const file = normalizeEvidenceFile(String(item.uri ?? ""), args.root).toLowerCase()
          return Boolean(file)
            && !file.startsWith("docs/")
            && !/(^|\/)(?:readme|changelog)(?:\.[^/]*)?$/i.test(file)
            && !/\.(?:md|mdx|rst|txt)$/i.test(file)
            && !/(^|\/)(?:tests?|specs?)(\/|$)|(?:^|[_.-])test(?:[_.-]|$)|\.spec\./i.test(file)
            && isImplementationSourcePath(file)
        })
      if (semanticSearch) semanticSearch.eligible_file_candidates = eligible.length
      if (sourceFirst) indexedCandidateSummaries = eligible.map((item: JsonObject) => ({
        uri: item.uri, indexed_abstract: item.abstract,
      }))
      const filtered = eligible.slice(0, semanticLimit)
      resources = await Promise.all(filtered.map(async (item: JsonObject) => ({
        uri: item.uri,
        score: item.score,
        citation: await repositoryCitation(String(item.uri ?? ""), args.root, context?.worktree),
      })))
      if (!legacyAgentControlsEnabled()) {
        const seen = new Set(filtered.map((item: JsonObject) => String(item.uri ?? "")))
        const additional = eligible.slice(semanticLimit).filter((item: JsonObject) => {
          const uri = String(item.uri ?? "")
          if (seen.has(uri)) return false
          seen.add(uri)
          return true
        })
        additionalSemanticSources = await Promise.all(additional.map(async (item: JsonObject) => ({
          uri: item.uri,
          score: item.score,
          ...(await repositoryCitation(String(item.uri ?? ""), args.root, context?.worktree)),
        })))
      }
    } catch (error) {
      if (sourceFirst) refundBudget(context, "find")
      if (sourceFirst && !semanticSearch) semanticSearch = { status: "failed" }
      semanticError = error instanceof Error ? error.message : String(error)
    }
    // A failed semantic backend is not a "no match" result. Lexical ranking
    // after a timeout can promote unrelated source and mislabel it as covered.
    // Return named gaps for ordinary recovery instead of laundering that guess
    // through the symbol and relationship pipeline.
    if (!resources.length && !semanticError) {
      if (sourceFirst) localSearchScope = { status: "inventory-unavailable", complete: false,
        selection: "tracked-implementation-git-order" }
      try {
        const worktree = path.resolve(String(context?.worktree ?? ""))
        if (worktree) {
          const proc = Bun.spawn(["git", "-C", worktree, "ls-files", "-z", "--", "."], { stdout: "pipe", stderr: "pipe" })
          const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
          if (exitCode === 0) {
            const eligible = stdout.split("\0")
              .map((item) => item.replace(/\\/g, "/"))
              .filter((item) => item && isImplementationSourcePath(item))
              .filter((item) => !/(^|\/)(?:tests?|specs?|examples?|bench(?:marks)?|docs?)(\/|$)/i.test(item))
            const tracked = eligible.slice(0, 600)
            const scanScope: JsonObject | undefined = sourceFirst ? {
              status: "scanned", selection: "tracked-implementation-git-order",
              eligible_files: eligible.length, selected_files: tracked.length, scanned_files: 0,
              path_limit: 600, file_char_limit: 300_000, total_char_limit: 8_000_000,
              scanned_chars: 0, skipped_files: 0, truncated_files: 0,
              path_cap_omitted_files: eligible.length - tracked.length, char_cap_omitted_files: 0,
              complete: false,
            } : undefined
            if (scanScope) localSearchScope = scanScope
            let remainingChars = 8_000_000
            let attemptedFiles = 0
            const localSources: Array<{ repository_path: string; content: string }> = []
            for (const repositoryPath of tracked) {
              if (remainingChars <= 0) break
              attemptedFiles += 1
              const absolute = path.resolve(worktree, repositoryPath)
              const rootPrefix = `${worktree}${path.sep}`.toLowerCase()
              if (!absolute.toLowerCase().startsWith(rootPrefix)) {
                if (scanScope) scanScope.skipped_files += 1
                continue
              }
              try {
                const fullContent = await readFile(absolute, "utf8")
                const content = fullContent.slice(0, Math.min(300_000, remainingChars))
                remainingChars -= content.length
                localSources.push({ repository_path: repositoryPath, content })
                if (scanScope) {
                  scanScope.scanned_files += 1
                  scanScope.scanned_chars += content.length
                  if (content.length < fullContent.length) scanScope.truncated_files += 1
                }
              } catch {
                if (scanScope) scanScope.skipped_files += 1
                // Skip unreadable or non-text tracked files without aborting the bounded fallback.
              }
            }
            if (scanScope) {
              scanScope.char_cap_omitted_files = tracked.length - attemptedFiles
              scanScope.complete = scanScope.scanned_files === eligible.length
                && scanScope.truncated_files === 0 && scanScope.skipped_files === 0
            }
            resources = rankLocalConceptSources(
              localSources,
              args.query,
              args.required_topics ?? [],
              semanticLimit,
            ).map((item) => ({
              uri: `${args.root}/${item.repository_path}`,
              score: item.lexical_score,
              citation: { repository_path: item.repository_path, citation_status: "verified-worktree-file" },
              local_content: item.content,
              origin: "bounded-local-lexical-fallback",
            }))
            semanticFallback = resources.length > 0
          }
        }
      } catch {
        // Preserve the existing bounded ordinary-repository recovery contract.
      }
    }
    const semanticElapsedMs = Math.round(performance.now() - semanticStarted)
    if (!resources.length && semanticError?.startsWith("OPENVIKING_NOT_INSTALLED:")) {
      return compact({
        status: "OPENVIKING_NOT_INSTALLED",
        embedded_tools: ["internal-semantic-search"],
        detail: semanticError.split("\n")[0],
        directive: "Install and configure OpenViking before using this SKILL route; do not substitute ordinary repository search for a missing required dependency.",
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      })
    }
    if (!resources.length) {
      const missing: JsonObject = {
        status: "PARTIAL_FINAL",
        embedded_tools: ["internal-semantic-search"],
        concept_discovery: {
          query: args.query,
          semantic_status: semanticError ? "backend-failed" : "no-source-match",
          semantic_error: semanticError?.split("\n")[0],
          semantic_search: semanticSearch,
          local_search_scope: localSearchScope,
          sources: [],
          candidate_symbols: [],
        },
        quality_floor: {
          baseline_recovery_required: true,
          recovery_scope: args.required_topics?.length ? args.required_topics : [args.query],
          recovery_budget: legacyAgentControlsEnabled() ? { ordinary_repository_call_target: 3 } : undefined,
        },
        directive: conceptPartialRecoveryDirective(`${semanticError
          ? "Semantic discovery failed; no source or relationship is proven."
          : "No implementation source survived semantic filtering."} Use one batched ordinary repository search for the named behavior, then read only the best candidate files. Cite each recovered evidence group with its full repository-relative path and line range; answer only requested, source-supported facts. Do not restart ov_* discovery.`, semanticError
          ? "Semantic discovery failed; no source or relationship is proven."
          : "No implementation source survived semantic filtering; no source or relationship is proven."),
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      }
      const cap = args.context_char_budget ?? 24_000
      return compact(sourceFirst && JSON.stringify(missing).length > cap
        ? { status: "OUTPUT_BUDGET_TOO_SMALL", handoff_mode: "source-first", requested_chars: cap,
          minimum_metadata_chars: JSON.stringify(missing).length,
          directive: "The retained query/request scope does not fit this response bound. No source was delivered; the original request remains with the caller." }
        : missing)
    }

    if (sourceFirst) {
      const partial: JsonObject = {
        status: "PARTIAL_FINAL", handoff_mode: "source-first", discovery_locked: getState(context).discoveryLocked,
        concept_discovery: { query: args.query, semantic_status: semanticFallback ? "bounded-local-lexical-fallback" : "ok",
          semantic_search: semanticSearch,
          local_search_scope: localSearchScope,
          source_candidates_count: resources.length, source_candidates_omitted: 0,
          sources: resources.map(resource => ({ uri: resource.uri, repository_path: resource.citation?.repository_path,
            citation_status: resource.citation?.citation_status, score: resource.score })),
          candidate_symbols: [], symbol_resolution: "not-performed" },
        graph_verification: { used: false, reason: "deferred-until-source-grounded" },
        quality_floor: { requested_scope: args.required_topics?.length ? args.required_topics : [args.query],
          semantic_assessment: "not-performed" },
        source_read: { status: "not-delivered" },
        _budget: { find: sourceFirstFindBudget },
        directive: retrievalEvidenceDirective("PARTIAL_FINAL", "Reuse supplied rows; eof=true means the entire file was delivered, not task completion. Inspect unresolved facts natively; unresolved source-grounded relationships may use ov_resolve_symbol_context in this same session."),
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      }
      const cap = args.context_char_budget ?? 24_000
      while (JSON.stringify(partial).length > cap && partial.concept_discovery.sources.length) {
        partial.concept_discovery.sources.pop()
        partial.concept_discovery.source_candidates_omitted += 1
      }
      if (JSON.stringify(partial).length > cap) return compact({ status: "OUTPUT_BUDGET_TOO_SMALL",
        handoff_mode: "source-first", requested_chars: cap, minimum_metadata_chars: JSON.stringify(partial).length,
        directive: "The retained query/request scope does not fit this response bound. No source was delivered and no task fact was established; the original request remains with the caller." })
      const readBudget = consumeBudget(context, "read_window")
      const source = await readWorktreeSource(resources[0]?.citation?.repository_path, context?.worktree)
      if (source) {
        const withContainer = { ...partial, source_read: { status: "delivered" },
          quality_floor: { ...partial.quality_floor, recovery_plan: { verified_range_evidence: [] } },
          _budget: { ...partial._budget, read_window: readBudget },
          operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10 }
        const withSource = attachPartialSemanticSourcePrefix(withContainer, source, cap)
        if (withSource !== withContainer) {
          const row = withSource.quality_floor.recovery_plan.verified_range_evidence[0]
          recordEvidence(context, [{ path: source.repository_path, start: row.line_range.start, end: row.line_range.end }])
          return conceptReply(withSource)
        }
      }
      refundBudget(context, "read_window")
      partial.operation_elapsed_ms = Math.round((performance.now() - operationStarted) * 10) / 10
      return conceptReply(partial)
    }

    const enrichmentStarted = performance.now()
    const enriched = await Promise.all(resources.map(async (resource: JsonObject) => {
      const uri = String(resource.uri ?? "")
      let content = String(resource.local_content ?? "")
      if (!content) {
        try {
          const data = await run(["read", uri, "-o", "json"])
          if (typeof data?.result === "string") content = data.result.split(/\r?\n/).slice(0, 5_000).join("\n")
        } catch {
          // Filename fallback remains available when a semantic resource cannot be read.
        }
      }
      const citation = resource.citation as JsonObject | undefined
      return {
        uri,
        path: String(citation?.repository_path ?? "") || undefined,
        score: Number(resource.score ?? 0),
        content,
      }
    }))
    const enrichmentElapsedMs = Math.round(performance.now() - enrichmentStarted)
    const requestedBudget = args.context_char_budget ?? 24_000
    const candidateLimit = conceptCandidateLimit(
      args.required_topics?.length ?? 0,
      args.max_candidate_symbols ?? 2,
    )
    const selected = selectConceptSymbols(enriched, args.query, candidateLimit, args.required_topics)
    if (!selected.length) {
      const ordinaryFileOnly = !legacyAgentControlsEnabled() && !getState(context).artifactMode
      const partial: JsonObject = {
        status: "PARTIAL_FINAL",
        embedded_tools: ["internal-semantic-search", "internal-source-definition-scan"],
        concept_discovery: {
          query: args.query,
          sources: enriched.map(({ uri, path: repositoryPath, score }) => ({ uri, repository_path: repositoryPath, score })),
          candidate_symbols: [],
        },
        quality_floor: {
          baseline_recovery_required: true,
          recovery_scope: args.required_topics?.length ? args.required_topics : [args.query],
          recovery_budget: legacyAgentControlsEnabled() ? { ordinary_repository_call_target: 3 } : undefined,
        },
        directive: conceptPartialRecoveryDirective("Semantic source files were found but no exact definition candidate was derivable. Use one batched ordinary repository search over these paths; do not repeat semantic search.",
          ordinaryFileOnly ? "No definition candidate was derived. Any supplied file-prefix rows establish source content only; relevance and requested behaviors remain unassessed." : ""),
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      }
      if (ordinaryFileOnly && enriched[0]?.path && context?.worktree) {
        const source = await readWorktreeSource(enriched[0].path, context.worktree)
        if (source) {
            const withContainer = { ...partial, quality_floor: { ...partial.quality_floor,
              recovery_plan: { verified_range_evidence: [] } },
              operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10 }
            const withSource = attachPartialSemanticSourcePrefix(withContainer, source, requestedBudget)
            if (withSource !== withContainer) return conceptReply(withSource)
        }
      }
      partial.operation_elapsed_ms = Math.round((performance.now() - operationStarted) * 10) / 10
      return conceptReply(partial)
    }

    const resolutionStarted = performance.now()
    const resolved = parseToolOutput(await executeSourceSelected(retrieve_symbol_context, {
      root: args.root,
      symbols: selected.map((item) => item.symbol),
      query: args.query,
      query_shape: "general",
      task: args.task ?? "code-retrieval",
      profile: args.profile ?? "auto",
      graph_mode: effectiveGraphMode,
      routing_objective: args.routing_objective ?? "token",
      startup_mode: "fast",
      required_topics: args.required_topics ?? [],
      per_symbol_limit: 3,
      max_total_per_symbol: 8,
      context_char_budget: Math.max(6_000, requestedBudget - 1_200),
    }, context, legacyAgentControlsEnabled() ? [] : selected))
    const symbolResolutionElapsedMs = Math.round(performance.now() - resolutionStarted)
    conceptSearchBoundary = resolved.search_boundary
    if (!legacyAgentControlsEnabled() && !getState(context).artifactMode) {
      // v5.1 retrieval boundary: source-backed navigation is the handoff.
      // Keep lower-level errors, graph requirements, positions and source
      // unchanged. Do not infer dependencies, inventory closure or behavior
      // support merely to decide whether the Agent may answer its question.
      const packet: JsonObject = parseToolOutput(conceptReply({
        ...resolved,
        concept_discovery: {
          query: args.query,
          sources: enriched.map(({ uri, path: repositoryPath, score }) => ({ uri, repository_path: repositoryPath, score })),
          candidate_symbols: selected.map(({ symbol, path: repositoryPath, origin }) => ({ symbol, repository_path: repositoryPath, origin })),
        },
        quality_floor: {
          ...resolved.quality_floor,
          requested_scope: args.required_topics?.length ? args.required_topics : [args.query],
          semantic_assessment: "not-performed",
        },
        operation_elapsed_ms: Math.round((performance.now() - operationStarted) * 10) / 10,
      }))
      packet.output_budget = { requested_chars: requestedBudget, returned_chars: 0,
        source_windows_preserved: true, within_budget: false }
      // Measure the outer handoff, not the inner symbol packet. The source
      // result's complete windows and failure metadata must remain intact.
      for (let pass = 0; pass < 4; pass += 1) {
        packet.output_budget.returned_chars = JSON.stringify(packet).length
        packet.output_budget.within_budget = packet.output_budget.returned_chars <= requestedBudget
        packet.output_budget.overflow_reason = packet.output_budget.within_budget
          ? undefined : "Source windows and lower-level failure metadata are preserved without text truncation."
      }
      return compact(packet)
    }
    const postResolutionStarted = performance.now()
    const priorEmbedded = Array.isArray(resolved.embedded_tools) ? resolved.embedded_tools : []
    const resolvedSymbols = Array.isArray(resolved.symbols) ? resolved.symbols : []
    const resolvedVerified = resolved.verified_context as JsonObject | undefined
    const resolvedWindows = Array.isArray(resolvedVerified?.windows) ? resolvedVerified.windows : []
    const verifiedWindows = resolvedWindows
      .filter((window: JsonObject) => window.repository_path && window.citation_status === "verified-worktree-file")
      .slice(0, 4)
      .map((window: JsonObject) => ({
        repository_path: window.repository_path,
        citation_status: window.citation_status,
        returned_range: window.returned_range,
        evidence_type: window.evidence_type,
        content: window.content,
      }))
    const requestedTopics = args.required_topics?.length ? args.required_topics : [args.query]
    const baseConceptTopicCoverage = evaluatePacketTopicCoverage(requestedTopics, verifiedWindows)
    const lookupTopicRequested = requestedTopics.some((topic) =>
      /\b(?:lookup|mapping|map|table|dictionary|registry|index)\s*(?:data)?\b|查表|映射|字典|索引数据/i.test(topic),
    )
    const dependencyIdentifiers = lookupTopicRequested
      ? lookupDependencyIdentifiers(verifiedWindows.map((window: JsonObject) => String(window.content ?? "")))
      : []
    const lookupDependencyDefinitions = (await Promise.all(dependencyIdentifiers.map(async (identifier) => {
      try {
        const data = await run(["grep", identifier, "-u", args.root, "-n", "32", "-o", "json"])
        const raw = Array.isArray(data?.result?.matches) ? data.result.matches : []
        const exact = raw.find((match: JsonObject) =>
          definitionName(String(match.content ?? ""), String(match.uri ?? "")) === identifier
            && classifySymbolMatch(String(match.uri ?? ""), String(match.content ?? "")) === "definition",
        )
        if (!exact) return null
        const source = await run(["read", String(exact.uri ?? ""), "-o", "json"])
        const lines = typeof source?.result === "string" ? splitSourceLines(source.result) : []
        const line = Number(exact.line ?? 0)
        if (!line || !String(lines[line - 1] ?? "").includes(identifier)) return null
        return {
          symbol: identifier,
          ...compactSymbolHit({
            ...exact,
            ...(await repositoryCitation(String(exact.uri ?? ""), args.root, context?.worktree)),
          }),
          evidence_type: "verified-dependency-definition",
          search_complete: raw.length < 32,
        }
      } catch {
        return null
      }
    }))).filter(Boolean) as JsonObject[]
    const definitionBehaviorSources = (await Promise.all(resolvedSymbols.flatMap((item: JsonObject) =>
      (item.definitions ?? []).slice(0, 1).map(async (definition: JsonObject) => {
        const repositoryPath = String(definition.repository_path ?? "")
        const worktree = String(context?.worktree ?? "")
        if (!repositoryPath || !worktree) return null
        const absolute = path.resolve(worktree, repositoryPath)
        const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
        if (!absolute.toLowerCase().startsWith(rootPrefix)) return null
        try {
          return {
            symbol: String(item.symbol ?? definition.symbol ?? ""),
            repository_path: repositoryPath,
            content: await readFile(absolute, "utf8"),
            definition_line: Number(definition.line ?? 1),
          }
        } catch {
          return null
        }
      }),
    ))).filter(Boolean) as Array<{ symbol: string; repository_path: string; content: string; definition_line: number }>
    const enrichedBehaviorSources = (await Promise.all(enriched
      .filter((item) => item.path && item.content && isImplementationSourcePath(String(item.path)))
      .map(async (item) => {
        const repositoryPath = String(item.path)
        const worktree = String(context?.worktree ?? "")
        if (!repositoryPath || !worktree) return null
        const absolute = path.resolve(worktree, repositoryPath)
        const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
        if (!absolute.toLowerCase().startsWith(rootPrefix)) return null
        try {
          return {
            symbol: "",
            repository_path: repositoryPath,
            content: await readFile(absolute, "utf8"),
            definition_line: 1,
          }
        } catch {
          return null
        }
      }))).filter(Boolean) as Array<{ symbol: string; repository_path: string; content: string; definition_line: number }>
    if (!legacyAgentControlsEnabled() && !getState(context).artifactMode) {
      // Do not guess an entity for an omitted semantic file or perform another
      // read: this buffer is the existing current-worktree enrichment read.
      semanticPrefixSource = enrichedBehaviorSources.find(source => source.repository_path === enriched[0]?.path)
    }
    const usageBehaviorPaths = [...new Set(resolvedSymbols.flatMap((item: JsonObject) =>
      (item.usages ?? []).map((usage: JsonObject) => String(usage.repository_path ?? "")),
    ).filter((repositoryPath: string) => repositoryPath && isImplementationSourcePath(repositoryPath)))].slice(0, 4)
    const usageBehaviorSources = (await Promise.all(usageBehaviorPaths.map(async (repositoryPath) => {
      const worktree = String(context?.worktree ?? "")
      if (!worktree) return null
      const absolute = path.resolve(worktree, repositoryPath)
      const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
      if (!absolute.toLowerCase().startsWith(rootPrefix)) return null
      try {
        return {
          symbol: "",
          repository_path: repositoryPath,
          content: await readFile(absolute, "utf8"),
          definition_line: 1,
        }
      } catch {
        return null
      }
    }))).filter(Boolean) as Array<{ symbol: string; repository_path: string; content: string; definition_line: number }>
    const behaviorSources = [
      ...definitionBehaviorSources,
      ...enrichedBehaviorSources,
      ...usageBehaviorSources,
    ].filter((item, index, rows) => rows.findIndex((other) => other.repository_path === item.repository_path) === index).slice(0, 8)
    const selectedSymbolNames = resolvedSymbols.map((item: JsonObject) => String(item.symbol ?? "")).filter(Boolean)
    const dependencyAnalyses = behaviorSources.map((source) => {
      const verifiedWindow = verifiedWindows.find((window: JsonObject) =>
        String(window.repository_path ?? "") === source.repository_path,
      )
      const returnedRange = verifiedWindow?.returned_range as JsonObject | undefined
      if (!returnedRange) return { source, analysis: { language: sourceLanguage(source.repository_path), dependencies: [], unresolved_candidates: [] } }
      return { source, analysis: definitionDependencyAnalysis({
        repositoryPath: source.repository_path,
        content: source.content,
        symbol: source.symbol,
        definitionLine: source.definition_line,
        contextStart: Number(returnedRange.start ?? source.definition_line),
        contextEnd: Number(returnedRange.end ?? source.definition_line),
        maxDependencies: 4,
        maxUnresolvedCandidates: 6,
        excludedSymbols: selectedSymbolNames,
      }) }
    })
    const localDependencyDefinitions = dependencyAnalyses.flatMap(({ analysis }) =>
      analysis.dependencies.map((dependency) => ({
        ...dependency,
        citation_status: "verified-worktree-file",
      })),
    ).filter((item: JsonObject, index: number, rows: JsonObject[]) =>
      rows.findIndex((other) =>
        other.repository_path === item.repository_path
          && other.symbol === item.symbol
          && other.line === item.line,
      ) === index,
    ).slice(0, 8)
    const requestedTopicTokens = new Set(requestedTopics.flatMap((topic) => tokenizeTopic(topic)))
    const crossFileCandidateRows = dependencyAnalyses.flatMap(({ analysis }) => analysis.unresolved_candidates)
      .filter((candidate, index, rows) => rows.findIndex((other) => other.symbol === candidate.symbol) === index)
      .filter((candidate) => tokenizeTopic(
        candidate.symbol.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " "),
      ).some((token) => requestedTopicTokens.has(token)))
      .slice(0, 6)
    let crossFileDependencyStatus = crossFileCandidateRows.length ? "attempted-no-unique-definition" : "not-needed"
    let crossFileDependencyDefinitions: JsonObject[] = []
    if (crossFileCandidateRows.length) {
      try {
        const pattern = `(?:${crossFileCandidateRows.map((candidate) => regexLiteral(candidate.symbol)).join("|")})`
        const data = await run(["grep", pattern, "-u", args.root, "-n", "96", "-o", "json"])
        const raw = Array.isArray(data?.result?.matches) ? data.result.matches : []
        const selectedMatches = selectUniqueDependencyDefinitionMatches(
          crossFileCandidateRows.map((candidate) => candidate.symbol),
          raw,
        )
        crossFileDependencyDefinitions = (await Promise.all(selectedMatches.map(async ({ symbol, match }) => {
          const uri = String(match.uri ?? "")
          const citation = await repositoryCitation(uri, args.root, context?.worktree)
          const repositoryPath = String(citation.repository_path ?? "")
          const worktree = String(context?.worktree ?? "")
          if (!repositoryPath || !worktree) return null
          const absolute = path.resolve(worktree, repositoryPath)
          const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
          if (!absolute.toLowerCase().startsWith(rootPrefix)) return null
          const evidence = declarationEvidenceAt({
            repositoryPath,
            content: await readFile(absolute, "utf8"),
            line: Number(match.line ?? 0),
            expectedSymbol: symbol,
          })
          if (!evidence) return null
          return {
            ...evidence,
            relation: crossFileCandidateRows.find((candidate) => candidate.symbol === symbol)?.relation
              ?? "signature-or-member-type",
            parser_level: "structural-cross-file",
            citation_status: "verified-worktree-file",
            evidence_type: "verified-cross-file-dependency-definition",
          }
        }))).filter(Boolean) as JsonObject[]
        crossFileDependencyStatus = crossFileDependencyDefinitions.length === crossFileCandidateRows.length
          ? "resolved-unique-exact"
          : "partial-or-ambiguous"
      } catch {
        crossFileDependencyStatus = "search-failed"
      }
    }
    const dependencyDefinitions = [
      ...lookupDependencyDefinitions,
      ...localDependencyDefinitions,
      ...crossFileDependencyDefinitions,
    ]
      .filter((item: JsonObject, index: number, rows: JsonObject[]) =>
        rows.findIndex((other) =>
          other.repository_path === item.repository_path
            && other.symbol === item.symbol
            && other.line === item.line,
        ) === index,
      )
    const dependencyBehaviorPaths = [...new Set(dependencyDefinitions
      .map((item: JsonObject) => String(item.repository_path ?? ""))
      .filter((repositoryPath: string) => repositoryPath && isImplementationSourcePath(repositoryPath)))].slice(0, 4)
    const dependencyBehaviorSources = (await Promise.all(dependencyBehaviorPaths.map(async (repositoryPath) => {
      const worktree = String(context?.worktree ?? "")
      if (!worktree) return null
      const absolute = path.resolve(worktree, repositoryPath)
      const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
      if (!absolute.toLowerCase().startsWith(rootPrefix)) return null
      try {
        return {
          symbol: "",
          repository_path: repositoryPath,
          content: await readFile(absolute, "utf8"),
          definition_line: 1,
        }
      } catch {
        return null
      }
    }))).filter(Boolean) as Array<{ symbol: string; repository_path: string; content: string; definition_line: number }>
    const rangeBehaviorSources = [...behaviorSources, ...dependencyBehaviorSources]
      .filter((item, index, rows) => rows.findIndex((other) => other.repository_path === item.repository_path) === index)
      .slice(0, 12)
    const detectedLanguages = [...new Set(rangeBehaviorSources.map((source) => sourceLanguage(source.repository_path)))]
    const behaviorEvidence = conceptBehaviorEvidence(
      requestedTopics,
      behaviorSources,
      String(resolvedSymbols[0]?.symbol ?? ""),
    )
    const conceptTopicCoverage = conceptClosureDecision({
      query: args.query,
      topicCoverage: baseConceptTopicCoverage.topic_coverage,
      symbols: resolvedSymbols,
      verifiedWindows,
      dependencyDefinitions,
      behaviorEvidence,
    })
    const unresolvedTopics = conceptImplementationActionGuard(
      args.query,
      conceptTopicCoverage.topic_coverage,
      [],
    ).flatMap((item: JsonObject) => item.missing_clauses ?? [])
    const exhaustiveTopicPattern = /\b(?:all|every|complete|entire|production|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b.*\b(?:polic(?:y|ies)|operations?|paths?|callers?|usages?|constructions?|initiali[sz]ations?)\b|\b(?:full[- ]?queue|concrete|bounded\s+queue|direct)\b.*\b(?:policies|operations|paths|callers|usages)\b|全部|所有|完整|生产路径/i
    const exhaustiveCoverageRows = conceptTopicCoverage.topic_coverage.filter((item: JsonObject) =>
      exhaustiveTopicPattern.test(String(item.topic ?? "")) && (item.missing_clauses ?? []).length,
    )
    const exhaustiveClauseTokens = new Set(exhaustiveCoverageRows.flatMap((item: JsonObject) =>
      (item.missing_clauses ?? []).flatMap((clause: unknown) => tokenizeTopic(String(clause ?? ""))),
    ))
    const exhaustiveDependencyAnchors = crossFileDependencyDefinitions
      .map((item: JsonObject) => String(item.symbol ?? ""))
      .filter((symbol, index, rows) => symbol && rows.indexOf(symbol) === index)
      .map((symbol) => ({
        symbol,
        overlap: tokenizeTopic(symbol.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " "))
          .filter((token) => exhaustiveClauseTokens.has(token)).length,
      }))
      .filter((item) => item.overlap > 0)
      .sort((left, right) => right.overlap - left.overlap || right.symbol.length - left.symbol.length)
      .slice(0, 2)
      .map((item) => item.symbol)
    const selectedDefinitionAnchorFallback = resolvedSymbols.length ? [] : selected
      .filter((item) => item.origin === "definition" && conceptUnresolvedInventoryAnchor(item.symbol))
      .slice(0, 2)
      .map((item) => item.symbol)
    const inventoryAnchors = [...new Set([
      ...resolvedSymbols.slice(0, 2).map((item: JsonObject) => String(item.symbol ?? "")),
      ...selectedDefinitionAnchorFallback,
      ...exhaustiveDependencyAnchors,
    ].filter((symbol) => /^[A-Za-z_$][A-Za-z0-9_$:]{2,}$/.test(symbol)))]
      .slice(0, 6)
    const exactInventory: JsonObject = {
      attempted: exhaustiveCoverageRows.length > 0,
      scope: "tracked production implementation files containing at least one verified component anchor",
      claim_boundary: "anchor-bounded static inventory; excludes generated, reflective, dynamic paths",
      anchors: inventoryAnchors,
      single_batch_search: exhaustiveCoverageRows.length > 0 && inventoryAnchors.length > 0,
      search_complete: false,
      production_match_count: 0,
      production_paths: [],
      files_read: 0,
      occurrence_count: 0,
      construction_occurrences: [],
      verified_topics: [],
    }
    const inventorySources: Array<{ symbol: string; repository_path: string; content: string; definition_line: number }> = []
    if (exactInventory.attempted) {
      const worktree = String(context?.worktree ?? "")
      if (!worktree) {
        exactInventory.error = "worktree-unavailable"
      } else if (!inventoryAnchors.length) {
        exactInventory.error = "no-verified-component-anchor"
      } else {
        try {
          const grepArgs = ["git", "-C", worktree, "grep", "-n", "-I", "-F"]
          for (const anchor of inventoryAnchors) grepArgs.push("-e", anchor)
          grepArgs.push("--", ".")
          const proc = Bun.spawn(grepArgs, { stdout: "pipe", stderr: "pipe", env: process.env })
          const [stdout, stderr, exitCode] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
          ])
          if (exitCode !== 0) {
            exactInventory.error = exitCode === 1 ? "no-production-anchor-match" : `git-grep-failed:${stderr.trim().split(/\r?\n/)[0] || exitCode}`
          } else {
            const excludedProductionPath = /(?:^|\/)(?:tests?|specs?|examples?|samples?|bench(?:marks?)?|docs?|documentation)(?:\/|$)/i
            const productionOccurrences = stdout.split(/\r?\n/).flatMap((value) => {
              const match = value.match(/^(.+?):(\d+):(.*)$/)
              if (!match) return []
              const repositoryPath = match[1].trim().replace(/\\/g, "/")
              if (!repositoryPath || !isImplementationSourcePath(repositoryPath) || excludedProductionPath.test(repositoryPath)) return []
              return [{ repository_path: repositoryPath, line: Number(match[2]), content: match[3].trim() }]
            })
            const productionPaths = [...new Set(productionOccurrences.map((item) => item.repository_path))]
              .sort()
            const escapedInventoryAnchors = inventoryAnchors.map(regexLiteral).join("|")
            const constructionOccurrences = productionOccurrences
              .filter((item) => /\b(?:new|make_shared|make_unique)\b/i.test(item.content))
              .slice(0, 24)
              .map((item) => ({
                repository_path: item.repository_path,
                line: item.line,
                kind: item.content.match(/\b(make_shared|make_unique|new)\b/i)?.[1]?.toLowerCase() ?? "construction",
                anchor: inventoryAnchors.find((anchor) => item.content.includes(anchor)),
              }))
            exactInventory.production_match_count = productionPaths.length
            exactInventory.production_paths = productionPaths
            exactInventory.occurrence_count = productionOccurrences.length
            exactInventory.construction_occurrences = constructionOccurrences
            exactInventory.direct_new_occurrence_count = productionOccurrences.filter((item) =>
              new RegExp(`\\bnew\\s+(?:(?:[A-Za-z_$][A-Za-z0-9_$]*)::)*(?:${escapedInventoryAnchors})\\b`).test(item.content),
            ).length
            if (!productionPaths.length) {
              exactInventory.error = "no-production-implementation-match"
            } else if (productionPaths.length > 12) {
              exactInventory.error = "production-file-cap-exceeded"
              exactInventory.file_cap = 12
              exactInventory.production_paths = productionPaths.slice(0, 12)
              exactInventory.production_paths_omitted = productionPaths.length - 12
              // A capped search is diagnostic only; its first 24 construction
              // matches must not look like a complete component inventory.
              exactInventory.construction_occurrences = []
            } else {
              let totalChars = 0
              for (const repositoryPath of productionPaths) {
                const absolute = path.resolve(worktree, repositoryPath)
                const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
                if (!absolute.toLowerCase().startsWith(rootPrefix)) throw new Error("inventory-path-outside-worktree")
                const content = await readFile(absolute, "utf8")
                if (content.length > 300_000) throw new Error(`inventory-file-cap-exceeded:${repositoryPath}`)
                totalChars += content.length
                if (totalChars > 2_000_000) throw new Error("inventory-total-cap-exceeded")
                inventorySources.push({ symbol: "", repository_path: repositoryPath, content, definition_line: 1 })
              }
              exactInventory.files_read = inventorySources.length
              exactInventory.total_chars_read = totalChars
              exactInventory.search_complete = inventorySources.length === productionPaths.length
            }
          }
        } catch (error) {
          exactInventory.error = error instanceof Error ? error.message : String(error)
          inventorySources.length = 0
        }
      }
    }
    const inventorySupportSources: Array<{ symbol: string; repository_path: string; content: string; definition_line: number }> = []
    if (exactInventory.search_complete && inventorySources.length) {
      const worktree = String(context?.worktree ?? "")
      const dependencySourcePaths = new Set(crossFileDependencyDefinitions.map((item: JsonObject) => String(item.repository_path ?? "")))
      let dependencyFrontier = inventorySources
      for (let depth = 0; depth < 2 && dependencyFrontier.length; depth += 1) {
        const includeCandidates = dependencyFrontier.flatMap((source) => {
          const paths = [...source.content.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)]
            .map((match) => match[1].replace(/\\/g, "/"))
          return paths.flatMap((includePath) => {
            const repositoryPaths = [includePath, `include/${includePath}`]
            const rootPrefix = `${path.resolve(worktree)}${path.sep}`.toLowerCase()
            const repositoryPath = repositoryPaths.find((candidate) => {
              const absolute = path.resolve(worktree, candidate)
              return isImplementationSourcePath(candidate)
                && absolute.toLowerCase().startsWith(rootPrefix)
                && existsSync(absolute)
                && !inventorySources.some((item) => item.repository_path === candidate)
                && !inventorySupportSources.some((item) => item.repository_path === candidate)
            })
            return repositoryPath ? [{
              repository_path: repositoryPath,
              from_dependency_source: dependencySourcePaths.has(source.repository_path),
              generic: /(?:^|\/)(?:common|config|compat|types?|defines?)\.[^.]+$/i.test(repositoryPath),
            }] : []
          })
        })
          .filter((item, index, rows) => rows.findIndex((other) => other.repository_path === item.repository_path) === index)
          .sort((left, right) => Number(right.from_dependency_source) - Number(left.from_dependency_source)
            || Number(left.generic) - Number(right.generic)
            || left.repository_path.localeCompare(right.repository_path))
          .slice(0, 2)
        const nextFrontier: typeof inventorySupportSources = []
        for (const item of includeCandidates) {
          try {
            const content = await readFile(path.resolve(worktree, item.repository_path), "utf8")
            if (content.length <= 300_000) {
              const source = { symbol: "", repository_path: item.repository_path, content, definition_line: 1 }
              inventorySupportSources.push(source)
              nextFrontier.push(source)
            }
          } catch {
            // Optional bounded support never upgrades the exact anchor inventory.
          }
        }
        dependencyFrontier = nextFrontier
      }
      exactInventory.support_dependency_paths = inventorySupportSources.map((item) => item.repository_path)
    }
    const expandedRangeSources = [...rangeBehaviorSources, ...inventorySources, ...inventorySupportSources]
      .filter((item, index, rows) => rows.findIndex((other) => other.repository_path === item.repository_path) === index)
      .slice(0, 24)
    const normalizeInventoryTopic = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ")
    const exhaustiveClauseKeys = new Set(exhaustiveCoverageRows
      .flatMap((item: JsonObject) => item.missing_clauses ?? [])
      .map(normalizeInventoryTopic))
    const exhaustiveUnresolvedTopics = unresolvedTopics.filter((topic: string) =>
      exhaustiveClauseKeys.has(normalizeInventoryTopic(topic)),
    )
    const ordinaryUnresolvedTopics = unresolvedTopics.filter((topic: string) =>
      !exhaustiveClauseKeys.has(normalizeInventoryTopic(topic)),
    )
    const inventoryRangeSources = [...inventorySources, ...inventorySupportSources]
      .filter((item, index, rows) => rows.findIndex((other) => other.repository_path === item.repository_path) === index)
    const pairedIngressForwarding = /\b(?:logs?|logging|records?)\b/i.test(args.query)
      && /\bflush\b/i.test(args.query)
      && /\b(?:caller|producer|submitter|ingress|entry)\b/i.test(args.query)
      && requestedTopics.some((topic) => /\b(?:ingress|receive|caller|producer|entry)\b/i.test(topic))
    const multiActionDispatchTopics = requestedTopics.filter((topic) =>
      /\bdispatch(?:ing|ed)?\b|分派/i.test(topic)
        && [ /\blog\b|日志/i, /\bflush\b|刷新/i, /\b(?:terminate|termination)\b|终止/i ]
          .filter((pattern) => pattern.test(topic)).length >= 2,
    )
    const recoveryRangeHints = [
      ...conceptMethodRangeHints(ordinaryUnresolvedTopics, expandedRangeSources, 48, [], requestedTopics),
      ...conceptMethodRangeHints(multiActionDispatchTopics, expandedRangeSources, 8),
      ...(pairedIngressForwarding
        ? conceptMethodRangeHints(["log record ingress forwarding", "flush request ingress forwarding"], expandedRangeSources, 8)
        : []),
      ...conceptMethodRangeHints(exhaustiveUnresolvedTopics, inventoryRangeSources, 48, exactInventory.construction_occurrences),
    ].reduce<JsonObject[]>((rows, hint: JsonObject) => {
      const existing = rows.find((item) =>
        item.repository_path === hint.repository_path
          && item.symbol === hint.symbol
          && Number(item.line_range?.start ?? 0) === Number(hint.line_range?.start ?? 0),
      )
      if (!existing) return [...rows, hint]
      existing.topics = [...new Set([...(existing.topics ?? []), ...(hint.topics ?? [])])]
      existing.matched_terms = [...new Set([...(existing.matched_terms ?? []), ...(hint.matched_terms ?? [])])]
      return rows
    }, [])
    const initialRangeEvidence = conceptMethodRangeEvidence(recoveryRangeHints, expandedRangeSources, 32)
    const missingConstructionOccurrences = exactInventory.construction_occurrences.filter((occurrence: JsonObject) =>
      !initialRangeEvidence.some((range: JsonObject) =>
        range.repository_path === occurrence.repository_path
          && Number(range.line_range?.start ?? 0) <= Number(occurrence.line)
          && Number(range.line_range?.end ?? 0) >= Number(occurrence.line),
      ),
    )
    const occurrenceHints = conceptConstructionOccurrenceHints(
      requestedTopics,
      missingConstructionOccurrences,
      inventoryRangeSources,
    )
    let recoveryRangeEvidence = [
      ...initialRangeEvidence,
      ...conceptMethodRangeEvidence(occurrenceHints, inventoryRangeSources, 24),
    ]
    // Semantic candidates can vary between identical runs. Resolve nearby type
    // dependencies from the verified ranges themselves, not only from the
    // earlier (and potentially different) semantic/definition source set.
    const rangeTypeContexts = recoveryRangeEvidence.flatMap((evidence: JsonObject) => {
      const repositoryPath = String(evidence.repository_path ?? "")
      const source = expandedRangeSources.find((item) => item.repository_path === repositoryPath)
      if (!source) return []
      const lines = splitSourceLines(String(source.content ?? ""))
      const start = Math.max(1, Number(evidence.line_range?.start ?? 1))
      const end = Math.min(lines.length, Number(evidence.line_range?.end ?? start))
      const contexts = []
      for (let line = start; line <= end; line += 1) {
        const declaration = lines[line - 1] ?? ""
        if (!/\b(?:class|struct|enum|interface|trait|record|type|protocol)\b/.test(declaration)) continue
        const symbol = sourceDeclarationName(declaration, repositoryPath)
        if (symbol) contexts.push({ source, repositoryPath, symbol, line, end })
      }
      return contexts
    }).filter((item, index, rows) => rows.findIndex((other) =>
      other.repositoryPath === item.repositoryPath && other.symbol === item.symbol,
    ) === index).slice(0, 4)
    const rangeLocalDependencyDefinitions = rangeTypeContexts.flatMap(({ source, repositoryPath, symbol, line, end }) => {
      const primary = definitionDependencyAnalysis({
        repositoryPath, content: String(source.content ?? ""), symbol,
        definitionLine: line, contextStart: line, contextEnd: end,
        maxDependencies: 4, maxUnresolvedCandidates: 0, excludedSymbols: selectedSymbolNames,
      }).dependencies
      const secondary = primary.flatMap((dependency) => definitionDependencyAnalysis({
        repositoryPath, content: String(source.content ?? ""), symbol: dependency.symbol,
        definitionLine: dependency.line,
        contextStart: dependency.line_range.start,
        contextEnd: dependency.line_range.end,
        maxDependencies: 2, maxUnresolvedCandidates: 0,
        excludedSymbols: [symbol, ...selectedSymbolNames],
      }).dependencies)
      return [...primary, ...secondary]
    }).filter((item, index, rows) => rows.findIndex((other) =>
      other.repository_path === item.repository_path && other.symbol === item.symbol && other.line === item.line,
    ) === index).slice(0, 8)
    const normalizedEvidenceTopics = new Set(recoveryRangeEvidence
      .flatMap((item: JsonObject) => conceptRangeLocatedTopics(item))
      .map(normalizeInventoryTopic)
      .filter(Boolean))
    const exhaustiveCandidateHints = recoveryRangeHints.filter((hint: JsonObject) =>
      (hint.topics ?? [hint.topic]).some((topic: unknown) => exhaustiveCoverageRows.some((row: JsonObject) =>
        (row.missing_clauses ?? []).some((clause: unknown) => normalizeInventoryTopic(clause) === normalizeInventoryTopic(topic)),
      )),
    )
    const exhaustiveHintCovered = (hint: JsonObject) => recoveryRangeEvidence.some((evidence: JsonObject) =>
      evidence.repository_path === hint.repository_path
        && Number(evidence.line_range?.start ?? 0) <= Number(hint.line_range?.start ?? 0)
        && Number(evidence.line_range?.end ?? 0) >= Number(hint.line_range?.end ?? 0)
        && (hint.topics ?? [hint.topic]).every((topic: unknown) =>
          conceptRangeLocatedTopics(evidence).some((value: unknown) => normalizeInventoryTopic(value) === normalizeInventoryTopic(topic)),
        ),
    )
    exactInventory.exhaustive_candidate_range_count = exhaustiveCandidateHints.length
    exactInventory.exhaustive_candidate_ranges_covered = exhaustiveCandidateHints.filter(exhaustiveHintCovered).length
    const exhaustivelyVerifiedTopics = exactInventory.search_complete
      ? exhaustiveCoverageRows.filter((item: JsonObject) =>
          (item.missing_clauses ?? []).length > 0
          && (item.missing_clauses ?? []).every((clause: unknown) =>
            normalizedEvidenceTopics.has(normalizeInventoryTopic(clause))
              && exhaustiveCandidateHints.some((hint: JsonObject) =>
                (hint.topics ?? [hint.topic]).some((topic: unknown) =>
                  normalizeInventoryTopic(topic) === normalizeInventoryTopic(clause),
                ),
              ),
          )
          && exhaustiveCandidateHints.every((hint: JsonObject) => {
            const relevantClauses = (item.missing_clauses ?? []).map(normalizeInventoryTopic)
            const relevant = (hint.topics ?? [hint.topic]).some((topic: unknown) =>
              relevantClauses.includes(normalizeInventoryTopic(topic)),
            )
            return !relevant || exhaustiveHintCovered(hint)
          }),
        ).map((item: JsonObject) => String(item.topic ?? ""))
      : []
    exactInventory.verified_topics = exhaustivelyVerifiedTopics
    const finishTopicCoverage = () => {
      exactInventory.verified_topics = exhaustivelyVerifiedTopics
      const guarded = conceptConstructionEvidenceGuard(conceptImplementationActionGuard(
        args.query,
        conceptCoverageWithRangeEvidence(
          conceptTopicCoverage.topic_coverage,
          recoveryRangeEvidence,
          exhaustivelyVerifiedTopics,
        ),
        recoveryRangeEvidence,
      ), exactInventory.construction_occurrences, recoveryRangeEvidence)
      exactInventory.verified_topics = exhaustivelyVerifiedTopics.filter((topic: string) =>
        guarded.some((item: JsonObject) => item.topic === topic && item.supported),
      )
      return conceptRetrievalProofBoundary(conceptTerminalRangeGuard(
        conceptStaticInventoryBoundaryCoverage(guarded, exactInventory),
        recoveryRangeEvidence,
      ))
    }
    const directSymbolCallSites = resolvedSymbols.flatMap((item: JsonObject) => {
      const escaped = String(item.symbol ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const directCall = escaped ? new RegExp(`\\b${escaped}\\s*\\(`) : /$a/
      return [
        ...(item.usages ?? []).filter((usage: JsonObject) => directCall.test(String(usage.content ?? ""))),
        ...(item.alias_usages ?? []),
      ].map((site: JsonObject) => ({ ...site, queried_symbol: String(item.symbol ?? ""),
        relationship: site.alias ? "call-text-through-local-alias-candidate" : "call-text-candidate" }))
    })
    const mergeRecoveryRanges = (ranges: JsonObject[]) => {
      for (const range of ranges) {
        const existing = recoveryRangeEvidence.find((item: JsonObject) =>
          item.repository_path === range.repository_path
            && Number(item.line_range?.start ?? 0) <= Number(range.line_range?.start ?? 0)
            && Number(item.line_range?.end ?? 0) >= Number(range.line_range?.end ?? 0))
        if (existing) {
          Object.assign(existing, mergeConceptRangeTopics(existing, range))
        } else {
          recoveryRangeEvidence.push(range)
        }
      }
    }
    let finalTopicCoverage = finishTopicCoverage()
    // Provisional windows can appear to cover an action but fail the final
    // source-range proof. Reconsider only those terminal gaps once, without
    // expanding exhaustive claims or repeating semantic search.
    const terminalLocalGaps = [...new Set(finalTopicCoverage
      .flatMap((item: JsonObject) => item.missing_clauses ?? [])
      .filter((topic: string) => !exhaustiveClauseKeys.has(normalizeInventoryTopic(topic))))]
    if (terminalLocalGaps.length) {
      const lateHints = conceptMethodRangeHints(terminalLocalGaps, expandedRangeSources, 8, [], requestedTopics)
      const lateRanges = conceptMethodRangeEvidence(lateHints, expandedRangeSources, 8)
      mergeRecoveryRanges(lateRanges)
      if (lateRanges.length) finalTopicCoverage = finishTopicCoverage()
    }
    const terminalAnchorGaps = [...new Set(finalTopicCoverage.flatMap((item: JsonObject) => item.missing_clauses ?? []))]
    const definitionGaps = terminalAnchorGaps.filter((topic: string) => /\b(?:definition|implementation)\b|定义|实现/i.test(topic))
    const directCallerGaps = terminalAnchorGaps.filter((topic: string) => /\b(?:direct\s+callers?|production\s+callers?)\b|直接调用/i.test(topic))
    const sourceAvailable = (repositoryPath: string) => expandedRangeSources.some((source) => source.repository_path === repositoryPath)
    const anchorHints = [
      ...definitionGaps.flatMap((topic: string) => resolvedSymbols.flatMap((item: JsonObject) =>
        (item.definitions ?? []).slice(0, 1).flatMap((definition: JsonObject) => {
          const repositoryPath = String(definition.repository_path ?? "")
          const line = Number(definition.line ?? 0)
          return sourceAvailable(repositoryPath) && line > 0 ? [{
            topic, repository_path: repositoryPath, symbol: String(item.symbol ?? ""),
            line_range: { start: line, end: line }, matched_terms: ["exact-definition"],
          }] : []
        }),
      )),
      ...directCallerGaps.flatMap((topic: string) => directSymbolCallSites.flatMap((site: JsonObject) => {
        const repositoryPath = String(site.repository_path ?? "")
        const line = Number(site.line ?? 0)
        if (!sourceAvailable(repositoryPath) || !isImplementationSourcePath(repositoryPath)
          || /(?:^|\/)(?:tests?|specs?|examples?|samples?|bench(?:marks?)?|docs?|documentation)(?:\/|$)/i.test(repositoryPath)
          || line <= 0) return []
        return [{ topic, repository_path: repositoryPath, symbol: String(site.symbol ?? ""),
          line_range: { start: line, end: line }, matched_terms: ["lexical-call-candidate"] }]
      })),
    ]
    if (anchorHints.length) {
      mergeRecoveryRanges(conceptMethodRangeEvidence(anchorHints, expandedRangeSources, 24))
      finalTopicCoverage = finishTopicCoverage()
    }
    const directCallerTargetAnchor = conceptDirectCallerTargetAnchor(
      requestedTopics, recoveryRangeEvidence, resolvedSymbols, String(enriched[0]?.path ?? ""),
    )
    const anchoredDirectCallInventory = directCallerTargetAnchor
      ? conceptDirectCallInventoriesBySymbol(resolvedSymbols, directSymbolCallSites, recoveryRangeEvidence)
        .find((item) => item.symbol === directCallerTargetAnchor.symbol)
      : undefined
    if (conceptDirectCallerTargetAmbiguity(requestedTopics, resolvedSymbols.length)
      && !(directCallerTargetAnchor && anchoredDirectCallInventory?.lexical_call_candidates_complete === true)) {
      finalTopicCoverage = finalTopicCoverage.map((item: JsonObject) => {
        if (!conceptDirectCallerTargetAmbiguity([String(item.topic ?? "")], resolvedSymbols.length)) return item
        const gap = "direct caller target ambiguous across resolved symbols"
        return {
          ...item,
          clauses: [...(item.clauses ?? []), { clause: gap, retrieval_covered: false, retrieval_basis: "target-identity-unverified" }],
          retrieval_covered: false,
          missing_clauses: [...new Set([...(item.missing_clauses ?? []), gap])],
          coverage_basis: "multiple-resolved-symbols-require-target-identity",
        }
      })
    }
    const finalUnresolvedTopics = finalTopicCoverage.flatMap((item: JsonObject) => item.missing_clauses ?? [])
    const finalConceptTopicCoverage = {
      ...conceptTopicCoverage,
      topic_coverage: finalTopicCoverage,
      unresolved_topics: finalUnresolvedTopics,
      supported_topics: [],
      retrieved_topics: finalTopicCoverage.filter((item: JsonObject) => item.retrieval_covered).map((item: JsonObject) => item.topic),
      request_closed: finalTopicCoverage.length > 0 && finalTopicCoverage.every((item: JsonObject) => item.retrieval_covered),
    }
    const recoveryBudget = conceptRecoveryBudget(finalUnresolvedTopics, requestedTopics)
    const relationshipPattern = /\b(?:callers?|call\s*sites?|references?|usages?|constructed|construction|inherit(?:s|ance)?|implement(?:s|ations?)?)\b|调用|引用|构造|继承|实现关系/i
    const relationshipEvidenceComplete = finalConceptTopicCoverage.relationship_evidence_complete
    const recoveryScope = finalConceptTopicCoverage.request_closed
      ? []
      : finalUnresolvedTopics.length
        ? finalUnresolvedTopics
        : requestedTopics.filter((topic) => relationshipPattern.test(topic))
    if (!finalConceptTopicCoverage.request_closed && !recoveryScope.length) recoveryScope.push(args.query)
    const recoveryContract = conceptRecoveryContract(
      recoveryScope,
      finalConceptTopicCoverage.topic_coverage,
      verifiedWindows,
      resolvedSymbols,
      legacyAgentControlsEnabled(),
    )
    const aliasBindings = resolvedSymbols.flatMap((item: JsonObject) => (item.alias_scans ?? []).flatMap((scan: JsonObject) => {
      const escapedAlias = String(scan.alias ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const escapedSymbol = String(item.symbol ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const binding = escapedAlias && escapedSymbol
        ? new RegExp(`\\b${escapedAlias}\\s*(?::=|=)\\s*${escapedSymbol}\\b`)
        : /$a/
      return (item.usages ?? [])
        .filter((usage: JsonObject) => usage.uri === scan.uri && binding.test(String(usage.content ?? "")))
        .map((usage: JsonObject) => ({
          alias: scan.alias,
          alias_of: item.symbol,
          repository_path: usage.repository_path,
          uri: usage.uri,
          line: usage.line,
          content: usage.content,
          citation_status: usage.citation_status,
          relationship: "explicit-local-alias-binding",
        }))
    }))
    const directCallSites = directSymbolCallSites.filter((item: JsonObject, index: number, rows: JsonObject[]) =>
      rows.findIndex((other) => other.repository_path === item.repository_path && other.line === item.line
        && other.queried_symbol === item.queried_symbol) === index,
    ).map((item: JsonObject) => {
      if (!item.alias) return item
      const aliasBinding = aliasBindings.find((binding: JsonObject) =>
        binding.alias === item.alias && binding.uri === item.uri,
      )
      return aliasBinding ? { ...item, alias_binding: aliasBinding } : item
    })
    const directCallInventory = conceptVerifiedDirectCallInventory(
      relationshipEvidenceComplete,
      directCallSites,
      recoveryRangeEvidence,
    )
    const directCallInventoriesBySymbol = conceptDirectCallInventoriesBySymbol(
      resolvedSymbols,
      directCallSites,
      recoveryRangeEvidence,
    )
    const directCallerContext = directCallInventory.lexical_call_candidates_complete && finalConceptTopicCoverage.request_closed
      ? conceptDirectCallerContext(directCallSites, expandedRangeSources)
      : []
    const compactClosedSymbols = resolvedSymbols.map((item: JsonObject) => ({
      symbol: item.symbol,
      resolution: item.resolution,
      definitions: item.definitions,
      exact_search_complete: item.exact_search_complete,
      usage_candidates_complete: item.usage_candidates_complete,
      alias_scans: item.alias_scans,
    }))
    const importReferences = resolvedSymbols.flatMap((item: JsonObject) => item.imports ?? [])
      .filter((item: JsonObject, index: number, rows: JsonObject[]) =>
        rows.findIndex((other) => other.repository_path === item.repository_path && other.line === item.line) === index,
      )
    const selectedResponseVerifiedWindows = finalConceptTopicCoverage.request_closed && exactInventory.search_complete
      ? verifiedWindows.filter((item: JsonObject) =>
          (exactInventory.production_paths ?? []).includes(String(item.repository_path ?? "")),
        )
      : finalConceptTopicCoverage.request_closed
        ? verifiedWindows
        : selectPartialConceptWindows(args.query, requestedTopics, verifiedWindows)
    const responseVerifiedWindows = coalesceVerifiedSourceWindows(selectedResponseVerifiedWindows, legacyAgentControlsEnabled())
    const compactClosedClauseEvidence = Object.fromEntries(
      conceptClauseEvidenceIndex(recoveryRangeEvidence).map((item) => [item.clause, item.range_ids]),
    )
    // Whitespace can be source data in any language, including literals.
    // Compact metadata, not the verified rows or their line correspondence.
    const compactNumberedSource = (value: unknown) => String(value ?? "").replace(/\r\n/g, "\n")
    const compactSourceExcerpt = (value: unknown) => String(value ?? "")
      .split(/\r?\n/)
      .map((line) => line.replace(/^\d+: ?/, ""))
      .join("\n")
    const compactClosedRangeEvidence = recoveryRangeEvidence.map((item: JsonObject) => ({
      repository_path: item.repository_path,
      line_range: item.line_range,
      candidate_only_topics: item.candidate_only_topics,
      source_excerpt: compactSourceExcerpt(item.numbered_content),
    }))
    const numberedClosedRangeEvidence = compactClosedRangeEvidence.map((item: JsonObject) => ({
      repository_path: item.repository_path,
      line_range: item.line_range,
      candidate_only_topics: item.candidate_only_topics,
      numbered_excerpt: String(item.source_excerpt ?? "").split("\n")
        .map((line, offset) => `${Number(item.line_range?.start ?? 1) + offset}: ${line}`).join("\n"),
    }))
    const calleeBodyGaps = conceptSameFileCalleeBodyGaps(
      recoveryRangeEvidence.map((item: JsonObject) => ({
        repository_path: String(item.repository_path ?? ""),
        line_range: { start: Number(item.line_range?.start), end: Number(item.line_range?.end) },
      })),
      expandedRangeSources.map((item: JsonObject) => ({
        repository_path: String(item.repository_path ?? ""),
        content: String(item.content ?? ""),
      })),
    )
    const compactClosedDependencies = [
      ...localDependencyDefinitions,
      ...rangeLocalDependencyDefinitions,
      ...crossFileDependencyDefinitions.filter((item: JsonObject) =>
        inventoryAnchors.includes(String(item.symbol ?? ""))
          || recoveryRangeEvidence.some((evidence: JsonObject) => evidence.repository_path === item.repository_path),
      ),
    ]
      .filter((item: JsonObject, index: number, rows: JsonObject[]) => rows.findIndex((other) =>
        other.repository_path === item.repository_path
          && other.symbol === item.symbol
          && other.line === item.line,
      ) === index)
      .filter((item: JsonObject) => !recoveryRangeEvidence.some((evidence: JsonObject) =>
        evidence.repository_path === item.repository_path
          && Number(evidence.line_range?.start ?? 0) <= Number(item.line_range?.start ?? item.line ?? 0)
          && Number(evidence.line_range?.end ?? 0) >= Number(item.line_range?.end ?? item.line ?? 0),
      ))
      .map((item: JsonObject) => ({
        symbol: item.symbol,
        relation: item.relation,
        repository_path: item.repository_path,
        line: item.line,
        line_range: item.line_range,
        declaration_complete: item.declaration_complete === false ? false : undefined,
        content: compactNumberedSource(item.content),
      }))
    const compactDependencySymbols = new Set(compactClosedDependencies.map((item: JsonObject) => String(item.symbol ?? "")))
    const compactClosedDefinitions = compactClosedSymbols
      .flatMap((item: JsonObject) => (item.definitions ?? []).map((definition: JsonObject) => ({
        definition,
        symbol: String(item.symbol ?? ""),
      })))
      .filter((item) => !compactDependencySymbols.has(item.symbol))
      .filter((item) => !recoveryRangeEvidence.some((evidence: JsonObject) =>
        evidence.repository_path === item.definition.repository_path
          && Number(evidence.line_range?.start ?? 0) <= Number(item.definition.line ?? 0)
          && Number(evidence.line_range?.end ?? 0) >= Number(item.definition.line ?? 0),
      ))
      .map((item) => ({
        repository_path: item.definition.repository_path,
        line: item.definition.line,
        content: item.definition.content,
      }))
    const answerSupportIndex = conceptAnswerSupportIndex(
      requestedTopics,
      compactClosedRangeEvidence.map((item: JsonObject, index: number) => ({ ...item, topics: recoveryRangeEvidence[index]?.topics })),
      compactClosedDependencies,
    )
    const citationPaths = [...new Set([
      ...compactClosedRangeEvidence.map((item: JsonObject) => String(item.repository_path ?? "")),
      ...compactClosedDependencies.map((item: JsonObject) => String(item.repository_path ?? "")),
      ...compactClosedDefinitions.map((item: JsonObject) => String(item.repository_path ?? "")),
    ])].filter(Boolean)
    const explicitRelationshipInventory = requestedTopics.some((topic) =>
      /\b(?:all|every|complete|production)\b.*\b(?:callers?|call\s*sites?|usages?|references?)\b|全部调用|所有引用/i.test(topic),
    )
    const compactClosedExactInventory = exactInventory.attempted ? {
      claim_boundary: exactInventory.claim_boundary,
      anchors: exactInventory.anchors,
      search_complete: exactInventory.search_complete,
      construction_occurrences: exactInventory.construction_occurrences,
      verified_topics: exactInventory.verified_topics,
      exhaustive_candidate_range_count: exactInventory.exhaustive_candidate_range_count,
      exhaustive_candidate_ranges_covered: exactInventory.exhaustive_candidate_ranges_covered,
    } : undefined
    const partialRetrievalDiagnostics = finalConceptTopicCoverage.request_closed ? undefined : {
      preflight_ms: preflightElapsedMs,
      semantic_ms: semanticElapsedMs,
      enrichment_ms: enrichmentElapsedMs,
      symbol_resolution_ms: symbolResolutionElapsedMs,
      post_resolution_ms: Math.round(performance.now() - postResolutionStarted),
      semantic_status: semanticFallback ? "bounded-local-lexical-fallback" : semanticError ? "backend-failed" : "ok",
      source_paths: enriched.map((item) => item.path).filter(Boolean).slice(0, 3),
    }
    const response: JsonObject = deduplicateConceptRecoveryMetadata({
      status: finalConceptTopicCoverage.request_closed ? "CONTEXT_READY" : "PARTIAL_FINAL",
      discovery_locked: !legacyAgentControlsEnabled() ? getState(context).discoveryLocked : undefined,
      retrieval_diagnostics: partialRetrievalDiagnostics,
      embedded_tools: finalConceptTopicCoverage.request_closed ? undefined : [
        "internal-semantic-search",
        "internal-source-definition-scan",
        ...(crossFileCandidateRows.length ? ["internal-batched-dependency-search"] : []),
        ...(exactInventory.attempted ? ["internal-production-exact-inventory"] : []),
        ...priorEmbedded,
      ],
      external_round_trips_saved: finalConceptTopicCoverage.request_closed
        ? undefined
        : Number(resolved.external_round_trips_saved ?? 0) + 2,
      concept_discovery: finalConceptTopicCoverage.request_closed ? undefined : {
        query: args.query,
        semantic_searches: 1,
        semantic_status: semanticFallback ? "bounded-local-lexical-fallback" : "ok",
        semantic_error: semanticFallback ? semanticError?.split("\n")[0] : undefined,
        sources: (finalConceptTopicCoverage.request_closed ? enriched.slice(0, 1) : enriched)
          .map(({ uri, path: repositoryPath, score }) => ({ uri, repository_path: repositoryPath, score })),
        candidate_symbols: selected.map(({ symbol, path: repositoryPath, origin }) => ({ symbol, repository_path: repositoryPath, origin })),
      },
      graph_onboarding: finalConceptTopicCoverage.request_closed ? undefined : graphOnboarding
        ? { status: graphOnboarding.status, graph_path: graphOnboarding.graph_path, fallback_graph_mode: graphOnboarding.fallback_graph_mode }
        : { status: "SKIPPED", fallback_graph_mode: "off" },
      startup: finalConceptTopicCoverage.request_closed ? undefined : {
        source_root: (resolved.startup as JsonObject | undefined)?.source_root,
        freshness: (resolved.startup as JsonObject | undefined)?.freshness,
      },
      route: finalConceptTopicCoverage.request_closed ? undefined : resolved.route,
      symbols: finalConceptTopicCoverage.request_closed ? undefined : resolved.symbols,
      dependency_definitions: finalConceptTopicCoverage.request_closed ? undefined : dependencyDefinitions,
      behavior_evidence: finalConceptTopicCoverage.request_closed ? undefined : behaviorEvidence.filter((item) => item.supported),
      graph_verification: finalConceptTopicCoverage.request_closed ? undefined : remapConceptGraphVerification(
        resolved.graph_verification, resolvedWindows, responseVerifiedWindows, legacyAgentControlsEnabled(),
      ),
      language_support: finalConceptTopicCoverage.request_closed ? undefined : {
        detected: detectedLanguages,
        definition_resolution: "exact-symbol-plus-verified-window",
        signature_dependency_resolution: "bounded-same-file-structural",
        cross_file_signature_dependencies: crossFileDependencyStatus,
        completeness: detectedLanguages.includes("unknown") ? "partial" : "bounded",
      },
      exact_inventory: finalConceptTopicCoverage.request_closed
        ? compactClosedExactInventory
        : exactInventory.attempted ? exactInventory : undefined,
      verified_context: finalConceptTopicCoverage.request_closed ? undefined : {
        windows: responseVerifiedWindows,
        count: responseVerifiedWindows.length,
        omitted_windows: Math.max(0, resolvedWindows.length - selectedResponseVerifiedWindows.length),
      },
      retrieval_metrics: finalConceptTopicCoverage.request_closed ? undefined : resolved.retrieval_metrics,
      answer_packet: finalConceptTopicCoverage.request_closed
        ? {
            definitions: compactClosedDefinitions,
            signature_dependencies: compactClosedDependencies,
            alias_bindings: aliasBindings.length ? aliasBindings : undefined,
            import_references: importReferences.length ? importReferences : undefined,
            call_candidates: explicitRelationshipInventory
              ? directCallSites.filter((site: JsonObject) => isCodeSourcePath(String(site.repository_path ?? "")))
              : undefined,
            support_index: Object.values(answerSupportIndex).some((items) => items.length) ? answerSupportIndex : undefined,
            citation_paths: citationPaths,
            evidence_by_clause: compactClosedClauseEvidence,
            evidence_by_clause_role: "navigation-only",
            claim_proof_status: "agent-verification-required",
            verified_range_evidence: numberedClosedRangeEvidence,
            same_file_callee_body_gaps: calleeBodyGaps.length ? calleeBodyGaps : undefined,
            completeness: explicitRelationshipInventory ? directCallInventoriesBySymbol.length > 1 ? {
              scope: "per-resolved-symbol; no aggregate target-caller claim",
              by_symbol: directCallInventoriesBySymbol,
              claim_boundary: directCallInventory.claim_boundary,
              dynamic_or_reflective_calls: "not claimed",
            } : {
              ...directCallInventory,
              dynamic_or_reflective_calls: "not claimed",
            } : undefined,
          }
        : undefined,
      quality_floor: finalConceptTopicCoverage.request_closed
        ? undefined
        : {
            baseline_recovery_required: true,
            recovery_scope: recoveryScope,
            topic_coverage: finalConceptTopicCoverage.topic_coverage,
            recovery_budget: recoveryBudget,
            recovery_plan: {
              relationship_candidates_complete: relationshipEvidenceComplete,
              evidence_contract: recoveryContract,
              candidate_paths: recoveryContract.candidate_paths,
              range_hints: recoveryRangeEvidence.length ? undefined : recoveryRangeHints,
              verified_range_evidence: recoveryRangeEvidence,
              exact_inventory: exactInventory.attempted ? exactInventory : undefined,
              action: !legacyAgentControlsEnabled()
                ? "Reuse supplied source and candidate paths as navigation leads. Inspect additional repository source for original requested facts still unproven, including unshown callee effects; candidate paths are not a complete inventory."
                : relationshipEvidenceComplete
                ? "Do not repeat a repository-wide caller search. Reuse verified_range_evidence; inspect only original requested facts still unproven, including required callee effects whose bodies are unshown."
                : recoveryRangeHints.length
                  ? "Reuse verified_range_evidence; use range_hints only for unshown lines needed to prove original requested facts. Covered labels locate evidence, not prove callee effects."
                  : "Use one repository-relative batched exact search, then read only missing ranges.",
            },
          },
      required_next_tool: finalConceptTopicCoverage.request_closed ? undefined : resolved.required_next_tool,
      required_next_input: !finalConceptTopicCoverage.request_closed && resolved.required_next_tool ? resolved.required_next_input : undefined,
      completion: {
        request_closed: finalConceptTopicCoverage.request_closed,
        closure_semantics: "retrieval-coverage-only",
        claim_proof_status: "agent-verification-required",
        scope: finalConceptTopicCoverage.dynamic_requested ? "static-only; dynamic excluded" : "static evidence",
      },
      directive: finalConceptTopicCoverage.request_closed
        ? legacyAgentControlsEnabled()
          ? "CONTEXT_READY means retrieval coverage, not claim proof. Cite full path:line per evidence group; :line needs an unambiguous local path. source_excerpt row n = line_range.start + n - 1. same_file_callee_body_gaps lists omitted same-file bodies: read one only if its effect is required, otherwise state only the call. A release/reset proves one holder released; destruction or join needs last-owner or explicit destructor evidence. Bound negative/exhaustive claims by exact_inventory.claim_boundary. Answer requested facts once; no ov_*."
          : retrievalEvidenceDirective("CONTEXT_READY", "Inventory closure applies only to exact_inventory.claim_boundary; a call site does not prove unshown callee effects.")
      : conceptPartialRecoveryDirective(`PARTIAL_FINAL: reuse verified source and occurrence rows. Recover only original requested facts still unproven; missing/covered labels describe retrieval, not claim proof. The ${recoveryBudget?.ordinary_repository_call_target}-call recovery target is soft. ${recoveryRangeEvidence.length ? "Use supplied excerpts; read unshown ranges only for required facts or callee effects" : recoveryRangeHints.length ? "Use range_hints for needed unshown lines" : "Locate missing bounds with scoped ordinary search"}. Native read: filePath, offset=start, limit=end-start+1. Never restart ov_*; disclose unresolved facts.`),
      operation_elapsed_ms: finalConceptTopicCoverage.request_closed
        ? undefined
        : Math.round((performance.now() - operationStarted) * 10) / 10,
    }, legacyAgentControlsEnabled())
    if (response.answer_packet && directCallerContext.length) {
      response.answer_packet.call_candidate_context = directCallerContext
      // This optional navigation may never displace the answer's source ranges.
      if (JSON.stringify(response).length + 512 > requestedBudget) {
        delete response.answer_packet.call_candidate_context
      }
    }
    if (JSON.stringify(response).length > requestedBudget && response.answer_packet?.support_index) {
      delete response.answer_packet.support_index
    }
    if (JSON.stringify(response).length > requestedBudget && response.answer_packet?.citation_paths) {
      delete response.answer_packet.citation_paths
      response.directive = String(response.directive).replace("answer_packet.citation_paths", "verified repository_path fields")
    }
    if (JSON.stringify(response).length > requestedBudget && response.answer_packet?.verified_range_evidence) {
      response.answer_packet.verified_range_evidence = compactClosedRangeEvidence
    }
    if (JSON.stringify(response).length > requestedBudget && finalConceptTopicCoverage.request_closed) {
      response.directive = legacyAgentControlsEnabled()
        ? "CONTEXT_READY is retrieval coverage, not claim proof. Cite full path:line per evidence group; :line needs an unambiguous local path. same_file_callee_body_gaps lists omitted same-file bodies: read only if its effect is required, else state only the call. A release/reset proves one holder released; destruction or join needs last-owner or explicit destructor evidence. Bound negative/exhaustive claims by exact_inventory.claim_boundary. Answer once; no ov_*."
        : retrievalEvidenceDirective("CONTEXT_READY", "Inventory closure applies only to exact_inventory.claim_boundary; a call site does not prove unshown callee effects.")
    }
    const originalChars = JSON.stringify(response).length
    response.status = finalConceptTopicCoverage.request_closed ? "CONTEXT_READY" : "PARTIAL_FINAL"
    response.output_budget = {
      requested_chars: requestedBudget,
      original_chars: originalChars,
      returned_chars: 0,
      compacted: true,
      strategies: finalConceptTopicCoverage.request_closed ? ["terminal-answer-packet"] : [
        "single-semantic-search",
        "preserve-verified-source-windows",
        ...(exactInventory.attempted ? ["internal-production-exact-inventory"] : []),
        ...(recoveryRangeEvidence.length ? ["inline-verified-recovery-ranges"] : []),
      ],
      source_windows_preserved: finalConceptTopicCoverage.request_closed ? undefined : true,
      within_budget: false,
    }
    response.output_budget.returned_chars = JSON.stringify(response).length
    response.output_budget.within_budget = response.output_budget.returned_chars <= requestedBudget
    if (!response.output_budget.within_budget && !finalConceptTopicCoverage.request_closed) response.output_budget.overflow_reason = "verified source windows are never text-truncated"
    response.output_budget.returned_chars = JSON.stringify(response).length
    if (finalConceptTopicCoverage.request_closed && response.output_budget.returned_chars > requestedBudget && response.answer_packet) {
      const refreshBudget = () => {
        for (let pass = 0; pass < 3; pass += 1) {
          response.output_budget.returned_chars = JSON.stringify(response).length
          response.output_budget.within_budget = response.output_budget.returned_chars <= requestedBudget
        }
      }
      for (const optionalKey of ["citation_paths", "support_index"]) {
        if (response.output_budget.returned_chars <= requestedBudget) break
        if (!response.answer_packet[optionalKey]) continue
        delete response.answer_packet[optionalKey]
        refreshBudget()
      }
      if (response.output_budget.returned_chars > requestedBudget) {
        response.answer_packet.verified_range_evidence = compactClosedRangeEvidence
        refreshBudget()
      }
    }
    if (finalConceptTopicCoverage.request_closed && response.output_budget.returned_chars > requestedBudget) {
      const cursorId = randomBytes(16).toString("hex")
      const terminalAnswerMetadata = Object.fromEntries(Object.entries(response.answer_packet ?? {})
        .filter(([key]) => !["verified_range_evidence", "evidence_by_clause", "evidence_by_clause_role", "claim_proof_status"].includes(key)))
      const pages = buildConceptEvidencePages({
        compactRanges: compactClosedRangeEvidence,
        numberedRanges: numberedClosedRangeEvidence,
        evidenceByClause: compactClosedClauseEvidence,
        terminalMetadata: {
          root: args.root,
          scope: response.completion.scope,
          exact_inventory: response.exact_inventory,
          answer_packet: terminalAnswerMetadata,
        },
        requestedChars: requestedBudget,
        cursorId,
      })
      if (pages?.length === 1) return compact(pages[0])
      if (pages && await saveConceptPages(args.root, context, cursorId, pages)) return compact(pages[0])
      const retained = fitConceptEvidenceOverflow({
        numberedRanges: numberedClosedRangeEvidence,
        compactRanges: compactClosedRangeEvidence,
        evidenceByClause: compactClosedClauseEvidence,
        topicCoverage: finalConceptTopicCoverage.topic_coverage,
        requestedTopics,
        requestedChars: requestedBudget,
        originalChars,
        scope: response.completion.scope,
        discoveryLocked: response.discovery_locked,
      })
      if (retained) return conceptReply(orderConceptSourceEvidence(retained, legacyAgentControlsEnabled()))
      const fallback: JsonObject = {
        status: "PARTIAL_FINAL",
        discovery_locked: response.discovery_locked,
        quality_floor: {
          baseline_recovery_required: true,
          recovery_scope: requestedTopics,
          recovery_budget: conceptRecoveryBudget(requestedTopics, requestedTopics),
          recovery_plan: {
            evidence_contract: {
              clauses: requestedTopics.map((topic: string) => ({ topic, clause: topic, status: "missing" })),
              summary: { covered: 0, missing: requestedTopics.length, ambiguous: 0 },
            },
            candidate_paths: [...new Set(recoveryRangeEvidence.map((item: JsonObject) => String(item.repository_path ?? "")))].filter(Boolean).slice(0, 12),
            action: "The complete verified packet exceeded the requested output budget. Recover every requested topic with ordinary repository search and bounded reads; do not infer facts from omitted excerpts.",
          },
        },
        completion: { request_closed: false, closure_semantics: "retrieval-coverage-only", claim_proof_status: "agent-verification-required", scope: response.completion.scope },
        directive: conceptPartialRecoveryDirective("PARTIAL_FINAL: complete evidence was omitted whole to respect the output budget. Use ordinary repository tools for every requested topic; do not call more ov_* discovery tools or claim omitted ranges were inspected."),
        output_budget: {
          requested_chars: requestedBudget,
          original_chars: originalChars,
          returned_chars: 0,
          compacted: true,
          strategies: ["budget-safe-ordinary-recovery"],
          source_windows_preserved: false,
          within_budget: false,
        },
      }
      fallback.output_budget.returned_chars = JSON.stringify(fallback).length
      fallback.output_budget.within_budget = fallback.output_budget.returned_chars <= requestedBudget
      fallback.output_budget.returned_chars = JSON.stringify(fallback).length
      return conceptReply(fallback)
    }
    if (!finalConceptTopicCoverage.request_closed && response.output_budget.returned_chars > requestedBudget) {
      const missingClauses = (recoveryContract.clauses ?? []).filter((item: JsonObject) => item.status !== "covered")
      const partialBase: JsonObject = {
        status: "PARTIAL_FINAL",
        discovery_locked: response.discovery_locked,
        retrieval_diagnostics: partialRetrievalDiagnostics,
        exact_inventory: compactClosedExactInventory,
        answer_packet: {
          evidence_by_clause: compactClosedClauseEvidence,
          evidence_by_clause_role: "navigation-only",
          claim_proof_status: "agent-verification-required",
          verified_range_evidence: numberedClosedRangeEvidence,
        },
        quality_floor: {
          baseline_recovery_required: true,
          recovery_scope: recoveryScope,
          recovery_budget: recoveryBudget,
          recovery_plan: {
            evidence_contract: { clauses: missingClauses, summary: recoveryContract.summary },
            candidate_paths: recoveryContract.candidate_paths,
            action: "Reuse supplied verified source. Recover only original requested facts still unproven, including required callee effects with unshown bodies; missing/covered labels describe retrieval only.",
          },
        },
        completion: { request_closed: false, closure_semantics: "retrieval-coverage-only", claim_proof_status: "agent-verification-required", scope: response.completion.scope },
        directive: conceptPartialRecoveryDirective("PARTIAL_FINAL: reuse supplied excerpts. Recover only original facts still unproven, including required unshown callee effects; covered labels are not proof. For needed unshown ranges, native read: filePath, offset=start, limit=end-start+1; locate unknown bounds with scoped native search. No ov_* or rereads. Cite repository_path:start-end per fact group; shorthand needs a full-path anchor in that same paragraph/list. Do not infer syntactic extents."),
        output_budget: {
          requested_chars: requestedBudget,
          original_chars: originalChars,
          returned_chars: 0,
          compacted: true,
          strategies: ["compact-partial-source-packet"],
          source_windows_preserved: true,
          within_budget: false,
        },
      }
      if (JSON.stringify(partialBase).length + 128 > requestedBudget) {
        partialBase.answer_packet.verified_range_evidence = compactClosedRangeEvidence
      }
      const partial: JsonObject = fitPartialVerifiedWindows(partialBase, responseVerifiedWindows, requestedBudget)
      const hasPartialSource = compactClosedRangeEvidence.length > 0 || Number(partial.verified_context?.count ?? 0) > 0
      // Fit using the final handoff text. A later longer directive could evict
      // an otherwise fitting source packet and trigger the no-evidence fallback.
      if (!hasPartialSource) {
        partial.quality_floor.recovery_plan.action = "No verified source excerpt fits this packet; recover listed clauses with bounded ordinary repository tools."
        partial.directive = conceptPartialRecoveryDirective("PARTIAL_FINAL: no source excerpts are supplied. Recover listed clauses with bounded ordinary tools; do not repeat OpenViking discovery.")
      }
      partial.output_budget.source_windows_preserved = hasPartialSource
      partial.output_budget.returned_chars = JSON.stringify(partial).length
      partial.output_budget.within_budget = partial.output_budget.returned_chars <= requestedBudget
      partial.output_budget.returned_chars = JSON.stringify(partial).length
      if (partial.output_budget.returned_chars <= requestedBudget) return conceptReply(orderConceptSourceEvidence(attachConceptRangeSourceIdentities(
        attachPartialCalleeBodyGaps(partial, calleeBodyGaps, requestedBudget), recoveryRangeEvidence, requestedBudget,
      ), legacyAgentControlsEnabled()))

      const fallback: JsonObject = {
        status: "PARTIAL_FINAL",
        discovery_locked: response.discovery_locked,
        quality_floor: {
          baseline_recovery_required: true,
          recovery_scope: requestedTopics,
          recovery_plan: {
            evidence_contract: {
              clauses: requestedTopics.map((topic: string) => ({ topic, clause: topic, status: "missing" })),
              summary: { covered: 0, missing: requestedTopics.length, ambiguous: 0 },
            },
            candidate_paths: recoveryContract.candidate_paths,
            action: "The verified excerpts could not fit the requested output budget. Use ordinary repository search and bounded reads for every requested topic; do not infer facts from omitted evidence.",
          },
        },
        completion: { request_closed: false, closure_semantics: "retrieval-coverage-only", claim_proof_status: "agent-verification-required", scope: response.completion.scope },
        directive: conceptPartialRecoveryDirective("PARTIAL_FINAL: evidence was omitted whole to respect the output budget. Recover every requested topic with ordinary repository tools; do not repeat OpenViking discovery or claim the omitted ranges were inspected."),
        output_budget: {
          requested_chars: requestedBudget,
          original_chars: originalChars,
          returned_chars: 0,
          compacted: true,
          strategies: ["budget-safe-ordinary-recovery"],
          source_windows_preserved: false,
          within_budget: false,
        },
      }
      fallback.output_budget.returned_chars = JSON.stringify(fallback).length
      fallback.output_budget.within_budget = fallback.output_budget.returned_chars <= requestedBudget
      fallback.output_budget.returned_chars = JSON.stringify(fallback).length
      return conceptReply(fallback)
    }
    if (finalConceptTopicCoverage.request_closed) {
      promoteNumberedClosedEvidence(response, numberedClosedRangeEvidence, requestedBudget)
      const primarySymbol = String(selected[0]?.symbol ?? "")
      const primaryResolved = resolvedSymbols.find((item: JsonObject) =>
        String(item.symbol ?? "") === primarySymbol && Number(item.exact_definition_count ?? 0) === 1,
      )
      const primaryDefinition = (primaryResolved?.definitions ?? []).find((definition: JsonObject) =>
        String(definition.repository_path ?? "") === String(selected[0]?.path ?? ""),
      ) ?? primaryResolved?.definitions?.[0]
      const roleHints = conceptEvidenceRoleHints(
        recoveryRangeEvidence.map((item: JsonObject) => ({
          repository_path: String(item.repository_path ?? ""),
          line_range: { start: Number(item.line_range?.start), end: Number(item.line_range?.end) },
        })),
        primaryDefinition ? {
          repository_path: String(primaryDefinition.repository_path ?? ""),
          line: Number(primaryDefinition.line ?? 0),
        } : undefined,
        directCallSites.filter((site: JsonObject) => isCodeSourcePath(String(site.repository_path ?? "")))
          .map((site: JsonObject) => ({ repository_path: String(site.repository_path), line: Number(site.line ?? 0),
            queried_symbol: String(site.queried_symbol ?? "") })),
        dependencyDefinitions.map((definition: JsonObject) => ({
          repository_path: String(definition.repository_path ?? ""), line: Number(definition.line ?? 0),
        })),
      )
      if (roleHints.length && response.answer_packet) {
        const optionalRoles = {
          anchors: roleHints,
          scope: "Location anchors only; not behavioral proof. Unlisted ranges remain source-verified without an asserted relation.",
        }
        if (JSON.stringify(response).length + JSON.stringify(optionalRoles).length + 64 <= requestedBudget) {
          response.answer_packet.evidence_role_hints = optionalRoles
          for (let pass = 0; pass < 3; pass += 1) {
            response.output_budget.returned_chars = JSON.stringify(response).length
            response.output_budget.within_budget = response.output_budget.returned_chars <= requestedBudget
          }
          if (!response.output_budget.within_budget) {
            delete response.answer_packet.evidence_role_hints
            for (let pass = 0; pass < 3; pass += 1) {
              response.output_budget.returned_chars = JSON.stringify(response).length
              response.output_budget.within_budget = response.output_budget.returned_chars <= requestedBudget
            }
          }
        }
      }
    }
    return conceptReply(orderConceptSourceEvidence(attachConceptRangeSourceIdentities(
      attachPartialCalleeBodyGaps(response, calleeBodyGaps, requestedBudget), recoveryRangeEvidence, requestedBudget,
    ), legacyAgentControlsEnabled()))
  },
})

export const continue_concept_evidence = tool({
  description: "Continue immutable concept evidence with exact EVIDENCE_PAGE required_next_input; no discovery rerun.",
  args: {
    root: tool.schema.string().describe(`${sourceRootDescription}; same root as the concept request`),
    cursor: tool.schema.string().regex(/^[0-9a-f]{32}:[1-9][0-9]*$/),
  },
  async execute(args, context) {
    bindRoot(context, args.root)
    const [id, pageText] = args.cursor.split(":")
    const pageNumber = Number(pageText)
    const cached = CONCEPT_PAGE_CACHE
      ? await optionalJsonFile(path.join(CONCEPT_PAGE_CACHE, `${id}.json`), 8 * 1024 * 1024)
      : undefined
    if (!cached || cached.version !== 1 || cached.root !== args.root
      || cached.worktree !== path.resolve(context.worktree)
      || !Array.isArray(cached.pages) || pageNumber < 2 || pageNumber > cached.pages.length
      || Date.now() > Number(cached.expires_at ?? 0)) {
      return compact({
        status: "PAGE_UNAVAILABLE",
        directive: "The saved evidence page is unavailable or expired. Do not infer omitted evidence. Use bounded ordinary repository reads for unresolved clauses; do not reuse the old completion claim.",
      })
    }
    const snapshot = await conceptPageSnapshot(args.root, context.worktree)
    if (!snapshot || snapshot !== cached.snapshot) {
      return compact({
        status: "PAGE_INVALIDATED",
        directive: "Repository or source-index state changed after the first evidence page. Do not combine pages from different snapshots. Reverify retained claims against current source or restart the retrieval task.",
      })
    }
    return compact(cached.pages[pageNumber - 1])
  },
})

const architectureComponentSchema = tool.schema.object({
  symbol: tool.schema.string().trim().optional().describe("Exact source identifier. Omit when only the file is known."),
  focus: tool.schema.string().min(2).optional().describe("One implementation concern for this component in short source-search terms"),
  path: tool.schema.string().trim().optional().describe("Known repository-relative file. Omit when unknown; do not pass empty string unless omitted."),
})

type ArchitectureComponent = { symbol?: string; focus: string; path?: string }

function componentSearchTerms(value: string): Set<string> {
  return new Set(topicTokens(value.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2"))
    .filter(term => !["how", "via", "through", "from", "into", "with", "for", "when", "to"].includes(term))
    .map(term => term.length > 4 ? term.replace(/s$/, "") : term))
}

function rankComponentSourceRows(rows: string[], focus: string, symbol: string, firstLine: number, lastLine: number) {
  const terms = componentSearchTerms(focus)
  for (const name of componentSearchTerms(symbol)) terms.delete(name)
  const matches = rows.slice(firstLine - 1, lastLine).map(row => {
    const trimmed = row.trimStart()
    if (!trimmed || /^(?:\/\/|\/\*|\*|#|"""|''')/.test(trimmed)
      || /^\w+\s+\([^)]*\)\s*[:.]/.test(trimmed)) return []
    return [...componentSearchTerms(trimmed)].filter(term => terms.has(term))
  })
  return matches.flatMap((rowTerms, index) => {
    if (rowTerms.length === 0) return []
    const nearby = new Set(matches.slice(Math.max(0, index - 6), index + 7).flat())
    const line = firstLine + index
    const row = rows[line - 1]
    const invoked = new Set([...row.matchAll(/([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/gu)]
      .flatMap(match => [...componentSearchTerms(match[1])]))
    const actionTerms = rowTerms.filter(term => invoked.has(term))
    return [{ line, actionTerms, nearbyTerms: nearby.size, score: rowTerms.length * 3 + nearby.size * 2 + actionTerms.length * 2 }]
  }).sort((left, right) => right.score - left.score || left.line - right.line)
}

function componentCallLine(edge: GraphEdge, file: string, rows: string[], callee: string) {
  const position = graphEdgeSource(edge)
  if (!["call", "calls"].includes(graphRelation(edge).toLowerCase()) || graphEdgeIsInferred(edge)
    || !completeGraphPosition(position) || safeRelativeSourcePath(position.file) !== file) return undefined
  const row = rows[position.line - 1] ?? ""
  const calls = [...row.matchAll(/([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/gu)].map(match => match[1])
  if (!calls.includes(callee) || sourceDefinitionName(row) === callee
    || /^\s*(?:\/\/|#|\/\*|\*)/.test(row)) return undefined
  return { line: position.line, row }
}

function componentGraphCalls(graph: GraphIndex, nodeId: string, file: string, rows: string[], declarationLine: number) {
  return (graph.outgoing.get(nodeId) ?? []).flatMap(edge => {
    const target = graphNodeSummary(graph.nodes.get(edge.target))
    const callee = String(target?.name ?? "")
      .trim().replace(/\(\)$/, "").split(/::|[.#/]/).at(-1)
    if (!target || !callee || !graphLookupMember.test(callee)) return []
    const call = componentCallLine(edge, file, rows, callee)
    return call && call.line > declarationLine ? [{ ...call, callee, target }] : []
  })
}

function componentCallerSite(graph: GraphIndex, nodeId: string, file: string, rows: string[], symbol: string,
  focus: string, localStart: number, localEnd: number) {
  const terms = componentSearchTerms(focus)
  for (const name of componentSearchTerms(symbol)) terms.delete(name)
  const matchedFocus = (start: number, end: number) =>
    [...componentSearchTerms(rows.slice(start - 1, end).join("\n"))].filter(term => terms.has(term))
  const currentCoverage = new Set(matchedFocus(localStart, localEnd))
  const callee = symbol.split(/::|[.#/]/).at(-1) ?? ""
  const candidates = (graph.incoming.get(nodeId) ?? []).flatMap(edge => {
    if (edge.source === nodeId) return []
    const call = componentCallLine(edge, file, rows, callee)
    if (!call) return []
    const caller = graphEntityLocator(graphNodeSummary(graph.nodes.get(edge.source)))
    if (!caller?.line || caller.repository_path !== file || caller.line >= call.line) return []
    const name = caller.name?.replace(/\(\)$/, "").split(/::|[.#/]/).at(-1)
    if (!name || sourceDeclarationName(rows[caller.line - 1] ?? "", file) !== name) return []
    const endLine = boundedDeclarationEndLine(rows, caller.line, file)
    if (!endLine || call.line > endLine) return []
    const start = Math.max(caller.line, call.line - 10)
    const end = Math.min(endLine, call.line + 17)
    const matched = matchedFocus(start, end)
    // A matching incoming call can supply a requested connection the callee's
    // implementation window cannot show.
    return matched.length >= currentCoverage.size && matched.some(term => term.length >= 4 && !currentCoverage.has(term))
      ? [{ line: call.line, start, end, matchedTerms: matched.length }] : []
  })
  return candidates.sort((left, right) => right.matchedTerms - left.matchedTerms || left.line - right.line)[0]
}

function componentGraphCallSite(calls: ReturnType<typeof componentGraphCalls>, focus: string) {
  const terms = componentSearchTerms(focus)
  const candidates = calls.flatMap(({ line, row, callee }) => {
    const calleeTerms = componentSearchTerms(callee)
    const matches = [...componentSearchTerms(row)].filter(term => term.length >= 3 && terms.has(term))
    // The focus must describe both the call and something about its use.
    // An isolated name match is too weak to replace a lexical source window.
    const calleeMatches = matches.filter(term => calleeTerms.has(term)).length
    if (!calleeMatches || calleeMatches === matches.length) return []
    return [{ line, calleeMatches, calleeCoverage: calleeMatches / calleeTerms.size, matchedTerms: matches.length }]
  })
  return candidates.sort((left, right) => right.calleeMatches - left.calleeMatches
    || right.calleeCoverage - left.calleeCoverage
    || right.matchedTerms - left.matchedTerms
    || left.line - right.line)[0]
}

function componentCalleeLocator(calls: ReturnType<typeof componentGraphCalls>, file: string, rows: string[],
  line: number, start: number, end: number) {
  const targets = new Map(calls.filter(call => call.line === line).map(call => [call.target.id, call]))
  if (targets.size !== 1) return undefined
  const [{ callee, target }] = targets.values()
  const locator = graphEntityLocator(target)
  if (!locator || locator.repository_path !== file || !locator.line || (locator.line >= start && locator.line <= end)) {
    return undefined
  }
  const declaration = rows[locator.line - 1] ?? ""
  const declared = sourceDeclarationName(declaration, file) ?? definitionName(declaration, file)
  if (declared !== callee) return undefined
  return {
    symbol: callee, repository_path: file, call_line: line, declaration_line: locator.line,
    evidence_class: "graph-only-navigation",
  }
}

function componentDelegatedCall(locator: NonNullable<ReturnType<typeof componentCalleeLocator>>, rows: string[], focus: string) {
  const { repository_path: file, declaration_line: declarationLine } = locator
  const endLine = boundedDeclarationEndLine(rows, declarationLine, file, rows.length - declarationLine + 1)
  if (!endLine) return undefined
  // The graph locates the delegate. Search only its current body for a call
  // whose spelling and nearby arguments address the requested focus.
  const candidates = rankComponentSourceRows(rows, focus, "", declarationLine + 1, endLine)
    .filter(({ line, actionTerms, nearbyTerms }) => actionTerms.length > 0 && nearbyTerms > 1
      && !sourceDeclarationName(rows[line - 1], file))
  const delegateTerms = componentSearchTerms(locator.symbol)
  const call = candidates.find(candidate => candidate.actionTerms.some(term => delegateTerms.has(term))) ?? candidates[0]
  if (!call) return undefined
  const start = Math.max(declarationLine, call.line - 4)
  const end = Math.min(endLine, call.line + 4)
  return {
    line: call.line,
    window: {
      repository_path: file, citation_status: "verified-worktree-file",
      returned_range: { start, end },
      caller_locator_source_row: declarationLine + ": " + rows[declarationLine - 1],
      content: rows.slice(start - 1, end).map((row, index) => (start + index) + ": " + row).join("\n"),
    },
  }
}

async function componentArchitectureWindows(graph: GraphIndex, components: ArchitectureComponent[], context: any) {
  const sources = new Map<string, Promise<Awaited<ReturnType<typeof readWorktreeSource>>>>()
  const locators = await Promise.all(components.map(async ({ symbol, focus, path: fileHint }) => {
    const trimmedHint = fileHint?.trim()
    const requestedPath = safeRelativeSourcePath(trimmedHint)
    if (trimmedHint && !requestedPath) return { symbol, focus, status: "invalid-component-path" }
    let file = requestedPath
    let nodeId: string | undefined
    let declarationLine: number | undefined
    const canFallbackToRequestedFile = Boolean(
      requestedPath && graph.sourceFiles.has(requestedPath) && isImplementationSourcePath(requestedPath),
    )
    if (symbol) {
      const normalized = normalizedGraphName(symbol)
      const allIds = graph.aliases.get(normalized) ?? []
      const scopedIds = requestedPath ? allIds.filter(id =>
        graphEntityLocator(graphNodeSummary(graph.nodes.get(id)))?.repository_path === requestedPath,
      ) : allIds
      const exactIds = scopedIds.filter(id => {
        const summary = graphNodeSummary(graph.nodes.get(id))
        return [summary?.name, summary?.qualified_name].some(name => normalizedGraphName(name) === normalized)
      })
      const ids = exactIds.length > 0 ? exactIds : scopedIds
      if (ids.length === 1) {
        const locator = graphEntityLocator(graphNodeSummary(graph.nodes.get(ids[0])))
        nodeId = ids[0]
        file = locator?.repository_path
        declarationLine = locator?.line
      } else if (canFallbackToRequestedFile) {
        file = requestedPath
      } else if (requestedPath && allIds.length > 0 && scopedIds.length === 0) {
        return { symbol, focus, requested_path: requestedPath, status: "graph-symbol-not-in-requested-file" }
      } else {
        return { symbol, focus, status: ids.length === 0 ? "graph-symbol-missing" : "graph-symbol-ambiguous" }
      }
    } else if (!file || !graph.sourceFiles.has(file)) {
      return { focus, path: file, status: "graph-file-missing" }
    }
    if (!file || !isImplementationSourcePath(file)) {
      return { symbol, focus, status: "no-implementation-locator" }
    }
    if (!sources.has(file)) sources.set(file, readWorktreeSource(file, context.worktree, 1024 * 1024))
    const source = await sources.get(file)
    if (!source || source.content.includes("\x00")) return { symbol, focus, path: file, status: "source-unavailable" }
    const rows = splitSourceLines(source.content)
    if (symbol && declarationLine) {
      const declaration = rows[declarationLine - 1] ?? ""
      const declared = sourceDeclarationName(declaration, file) ?? definitionName(declaration, file)
      const expected = symbol.split(/::|[.#/]/).at(-1)
      if (declared !== expected) {
        if (canFallbackToRequestedFile) {
          nodeId = undefined
          declarationLine = undefined
          file = requestedPath
        } else {
          return { symbol, focus, path: file, status: "declaration-unverified" }
        }
      }
    }

    const firstLine = declarationLine ?? 1
    const graphName = nodeId ? graphNodeSummary(graph.nodes.get(nodeId))?.name : undefined
    const lastLine = declarationLine && /\(\)$/.test(String(graphName ?? ""))
      ? boundedDeclarationEndLine(rows, declarationLine, file) ?? rows.length
      : rows.length
    const effectiveFocus = nodeId ? focus : [symbol, focus].filter(Boolean).join(" ")
    const lexical = rankComponentSourceRows(rows, effectiveFocus, symbol ?? "", firstLine, lastLine)[0]
    const calls = nodeId && declarationLine
      ? componentGraphCalls(graph, nodeId, file, rows, declarationLine).filter(call => call.line <= lastLine)
      : []
    const callSite = componentGraphCallSite(calls, focus)
    const useCallSite = callSite && (!lexical || callSite.line < lexical.line - 10 || callSite.line > lexical.line + 17)
    const selectedLine = useCallSite ? callSite.line : lexical?.line
    const localStart = Math.max(firstLine, (selectedLine ?? firstLine) - 10)
    const localEnd = selectedLine ? Math.min(lastLine, selectedLine + 17) : localStart - 1
    const caller = !useCallSite && nodeId && symbol
      ? componentCallerSite(graph, nodeId, file, rows, symbol, focus, localStart, localEnd)
      : undefined
    const line = caller?.line ?? selectedLine
    if (!line) return { symbol, focus, path: file, status: "focus-not-located" }
    const start = caller?.start ?? localStart
    const end = caller?.end ?? localEnd
    // A path-qualified component can be ambiguous without its declaration.
    // The declaration has already been checked against the current file above.
    const declarationWindow = requestedPath && declarationLine && (declarationLine < start || declarationLine > end) ? {
      repository_path: file, citation_status: "verified-worktree-file",
      returned_range: { start: declarationLine, end: declarationLine },
      content: declarationLine + ": " + rows[declarationLine - 1],
    } : undefined
    const calleeLocator = requestedPath ? componentCalleeLocator(calls, file, rows, line, start, end) : undefined
    const delegatedCall = calleeLocator ? componentDelegatedCall(calleeLocator, rows, focus) : undefined
    return {
      symbol, focus, path: file, declaration_line: declarationLine, focus_line: line,
      focus_basis: !symbol ? "graph-file-scope" : caller ? "graph-caller-location" : useCallSite ? "graph-call-location" : undefined,
      status: "source-location",
      declarationWindow,
      calleeLocator,
      delegatedCall,
      window: {
        repository_path: file, citation_status: "verified-worktree-file", returned_range: { start, end },
        content: rows.slice(start - 1, end).map((row, index) => (start + index) + ": " + row).join("\n"),
      },
    }
  }))
  const windows = new Map<string, NonNullable<(typeof locators)[number]["window"]>>()
  for (const locator of locators) {
    const window = locator.window
    if (window) {
      const { start, end } = window.returned_range
      windows.set([window.repository_path, start, end].join(":"), window)
    }
  }
  const focusWindows = [...windows.values()]
  for (const { delegatedCall } of locators) {
    if (!delegatedCall) continue
    const { window, line } = delegatedCall
    const { start, end } = window.returned_range
    if (!focusWindows.some(source => source.repository_path === window.repository_path
      && source.returned_range.start <= line && source.returned_range.end >= line)) {
      windows.set([window.repository_path, start, end].join(":"), window)
    }
  }
  // Keep focus windows first so declaration evidence cannot displace them
  // when the caller applies the remaining source-window allowance.
  for (const { declarationWindow } of locators) {
    if (!declarationWindow) continue
    const { repository_path, returned_range: { start } } = declarationWindow
    const covered = focusWindows.some(window => window.repository_path === repository_path
      && window.returned_range.start <= start && window.returned_range.end >= start)
    if (!covered) windows.set([repository_path, start, start].join(":"), declarationWindow)
  }
  return { locators, windows: [...windows.values()] }
}

export async function buildRepositoryLayout(worktree: string) {
  const manifestCandidates = [
    "package.json", "pyproject.toml", "Cargo.toml", "CMakeLists.txt", "go.mod",
    "Dockerfile", "docker-compose.yml", "docker-compose.yaml", "prisma/schema.prisma",
    "next.config.ts", "next.config.mjs", "next.config.js", "vite.config.ts", "tsconfig.json",
  ]
  const skipDirs = new Set([
    "node_modules", ".git", "dist", "build", "target", "graphify-out",
    "__pycache__", ".next", "venv", ".venv", ".opencode", ".openviking",
  ])
  const skipLayoutNoiseDirs = new Set([
    "docs", "doc", "test", "tests", "unit_tests", "mock", "mocks",
    "example", "examples", "samples", "demos", "bench", "benches", "benchmarks",
    "third_party", "vendor", "fixtures",
  ])
  const skipSubprojectDirs = new Set([
    ...skipDirs,
    ...skipLayoutNoiseDirs,
    "skills", "resources", "assets", "imgs", "logos", "public", "locales",
  ])
  const subprojectManifestPriority = [
    "package.json", "pyproject.toml", "Cargo.toml", "go.mod", "CMakeLists.txt",
    "build.gradle.kts", "build.gradle", "pom.xml", "docker-compose.yml",
    "docker-compose.yaml", "Dockerfile",
  ]
  const manifests = manifestCandidates
    .filter((rel) => existsSync(path.join(worktree, rel)))
    .slice(0, 10)
  const directories: string[] = []
  const subprojectManifests: string[] = []
  const standaloneEntryFiles: string[] = []
  const repoBase = path.basename(worktree).toLowerCase()
  try {
    const rootEntries = await readdir(worktree, { withFileTypes: true })
    const topDirs = rootEntries
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !skipDirs.has(e.name))
      .map((e) => e.name)
      .sort()
    const visibleTopDirs = topDirs.filter((dir) => !skipLayoutNoiseDirs.has(dir.toLowerCase()))
    for (const dir of visibleTopDirs) {
      if (directories.length >= 28) break
      directories.push(dir)
      if (
        dir === "src" || dir === "include" || dir === "packages"
        || dir === "apps" || dir === "services" || dir === "channels"
        || dir.toLowerCase() === repoBase
      ) {
        try {
          const subEntries = await readdir(path.join(worktree, dir), { withFileTypes: true })
          for (const sub of subEntries
            .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !skipDirs.has(e.name) && !skipLayoutNoiseDirs.has(e.name.toLowerCase()))
            .map((e) => `${dir}/${e.name}`)
            .sort()) {
            if (directories.length >= 28) break
            directories.push(sub)
          }
        } catch {
          // ignore unreadable subdir
        }
      }
    }

    for (const entryDir of ["bin", "cmd", "cli", "tools"]) {
      if (!visibleTopDirs.includes(entryDir)) continue
      try {
        const children = await readdir(path.join(worktree, entryDir), { withFileTypes: true })
        for (const f of children
          .filter((e) => e.isFile()
            && /\.(?:m?js|cjs|ts|tsx|py|go|rs|sh)$/i.test(e.name)
            && !/(?:^|[_-])(?:test|spec|bench|profile|stress|make_|gen_|generate_|mock|fixture|debug)/i.test(e.name))
          .map((e) => `${entryDir}/${e.name}`)
          .sort()) {
          if (standaloneEntryFiles.length >= 4) break
          standaloneEntryFiles.push(f)
        }
      } catch {
        // ignore unreadable entry dir
      }
    }

    const queue: Array<{ rel: string; depth: number }> = topDirs
      .filter((dir) => !skipSubprojectDirs.has(dir.toLowerCase()))
      .map((dir) => ({ rel: dir, depth: 1 }))
    let visited = 0
    while (queue.length > 0 && visited < 250) {
      const current = queue.shift()!
      visited += 1
      let entries
      try {
        entries = await readdir(path.join(worktree, current.rel), { withFileTypes: true })
      } catch {
        continue
      }
      const fileNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name))
      const matched = subprojectManifestPriority.find((name) => fileNames.has(name))
      if (matched) subprojectManifests.push(`${current.rel}/${matched}`)
      if (current.depth < 4) {
        const childDirs = entries
          .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !skipSubprojectDirs.has(e.name.toLowerCase()))
          .map((e) => `${current.rel}/${e.name}`)
          .sort()
        for (const child of childDirs) queue.push({ rel: child, depth: current.depth + 1 })
      }
    }
  } catch {
    // ignore unreadable worktree
  }
  const frameworkEntryCandidates = [
    "src/main.rs", "src/main.ts", "src/main.tsx", "src/index.ts",
    "src/instrumentation.ts", "src/instrumentation-node.ts",
    "src/app/layout.tsx", "src/app/page.tsx",
    "src/app/(main)/layout.tsx", "src/app/(main)/page.tsx",
    "app/layout.tsx", "app/page.tsx",
  ].filter((rel) => existsSync(path.join(worktree, rel)))
  const entryFiles = [...new Set([...standaloneEntryFiles, ...frameworkEntryCandidates])].slice(0, 10)
  return {
    manifests,
    subproject_manifests: subprojectManifests.sort().slice(0, 12),
    entry_files: entryFiles,
    directories,
  }
}

export const architecture_context = tool({
  description: "Survey topology/subsystems/independent components without supplied symbols. A single unknown execution entry uses concept retrieval, even across subsystems. Rank/ground graph or semantic seeds and read source; seeds do not prove a connected flow.",
  args: {
    root: tool.schema.string().default("").describe(sourceRootDescription + "; omit for read-only index inspection"),
    query: tool.schema
      .string()
      .min(2)
      .default("repository architecture entry points subsystems boundaries")
      .describe("Seed-ranking scope only; selected names are exact-grounded before graph navigation"),
    profile: tool.schema.enum(["auto", "compact", "balanced", "broad"]).default("auto"),
    architecture_domain: tool.schema.enum(["generic", "telemetry"]).default("generic")
      .describe("generic uses requested topics, no assumed topology. telemetry is explicit legacy stage/handoff opt-in, never inferred from repository/keywords."),
    graph_mode: tool.schema.enum(["auto", "off", "required"]).default("auto"),
    routing_objective: tool.schema.enum(["balanced", "speed", "token", "accuracy"]).default("balanced"),
    startup_mode: tool.schema.enum(["fast", "manual"]).default("fast"),
    artifact_mode: tool.schema.boolean().default(false),
    required_topics: tool.schema
      .array(tool.schema.string().min(2))
      .max(24)
      .default([])
      .describe("Separate atomic requested concerns/stages/downstream facts; no silent truncation"),
    components: tool.schema.array(architectureComponentSchema).max(16).default([])
      .describe("Optional source leads (values beyond 8 are clamped to the first 8). Pair each focus with an exact symbol or a known repository-relative path. Use both for same-named symbols."),
    required_handoffs: tool.schema
      .array(tool.schema.object({
        from: tool.schema.enum(["ingress", "transport", "consumer", "adapter", "persistence", "observation", "evaluation", "diagnosis", "optimization"]),
        to: tool.schema.enum(["ingress", "transport", "consumer", "adapter", "persistence", "observation", "evaluation", "diagnosis", "optimization"]),
      }))
      .max(12)
      .default([])
      .describe("Only with architecture_domain=telemetry: both endpoints must be requested; legacy acquisition-spine normalization applies. Generic relations use topics/grounded symbols, not these roles."),
    required_inventories: tool.schema.array(tool.schema.string().min(2)).max(6).default([]),
    max_anchors: tool.schema.number().int().min(2).max(9).default(6),
    semantic_rescue: tool.schema.boolean().default(true),
    semantic_min_term_coverage: tool.schema.number().min(0).max(1).default(0.5),
    context_budget_chars: tool.schema.number().int().min(12000).max(50000).default(12000)
      .describe("Output target in characters; verified source windows are not truncated"),
    diagnostics: tool.schema.boolean().default(false).describe("Internal candidate/routing diagnostics; normally false"),
  },
  async execute(args, context) {
    // OpenCode can pass raw optional arguments without materializing defaults.
    // Parse from the declared schema before startup can consume session state.
    const parsedQuery = architecture_context.args.query.safeParse(args.query)
    if (!parsedQuery.success) return compact({
      status: "INVALID_ARCHITECTURE_QUERY",
      reason: "query must be a string of at least two characters, or omitted for the declared default",
      side_effects: "none",
    })
    const parsedComponents = architecture_context.args.components.safeParse(args.components)
    if (!parsedComponents.success) return compact({
      status: "INVALID_ARCHITECTURE_COMPONENTS",
      reason: "Supply a focus and an exact symbol or known file path for each component.",
      side_effects: "none",
    })
    const normalizedComponents = parsedComponents.data
      .map((component) => ({
        symbol: component.symbol?.trim() || undefined,
        path: component.path?.trim() || undefined,
        focus: component.focus?.trim() || parsedQuery.data.slice(0, 120) || component.symbol?.trim() || component.path?.trim() || "implementation",
      }))
      .filter((component) => Boolean(component.symbol || component.path))
      .slice(0, 8)
    args = { ...args, query: parsedQuery.data, components: normalizedComponents }
    const totalStarted = performance.now()
    const callerRequiredTopics = [...new Set((args.required_topics ?? []).map((item) => item.trim()).filter(Boolean))]
    if ((args.required_handoffs?.length ?? 0) > 0 && args.architecture_domain !== "telemetry") {
      return compact({
        status: "ARCHITECTURE_DOMAIN_REQUIRED",
        requested_handoffs: args.required_handoffs,
        directive: "Fixed-role required_handoffs need explicit architecture_domain=telemetry. For a generic relationship, use requested topics or grounded-symbol retrieval instead. No retrieval or repository writes were performed.",
      })
    }
    const coverageContract = architectureCoverageContract(args.query, callerRequiredTopics, 24,
      args.required_handoffs, args.architecture_domain ?? "generic")
    const effectiveRequiredTopics = coverageContract.effective_required_topics
    if (coverageContract.capacity_exceeded) {
      return compact({
        status: "TOPIC_CAPACITY_EXCEEDED",
        topic_capacity: coverageContract.topic_capacity,
        requested_topic_count: callerRequiredTopics.length,
        effective_topic_count: effectiveRequiredTopics.length,
        overflow_topics: coverageContract.overflow_topics,
        directive: "Split optional architecture concerns into another request. Mandatory flow stages were not dropped or silently truncated.",
      })
    }
    const existingState = sessions.get(sessionID(context))
    if (!args.root) {
      if (existingState?.sourceRoot) args.root = existingState.sourceRoot
      else {
        const inspected = parseToolOutput(await index_repository.execute({
          action: "inspect", root: DEFAULT_ROOT, wait_timeout_seconds: 600, confirm_external_processing: false,
        }, context))
        if (inspected.status !== "INDEX_PRESENT") return compact({ ...inspected, route_stage: "index-inspection" })
        args.root = String(inspected.root)
      }
    }
    const broadSurveyQuery = /\b(overall|architecture|end[- ]to[- ]end|pipeline|subsystems?|boundaries|extension|risks?|limits?|tech\s*stack|deployment|inference|workflow|lifecycle)\b|总体架构|整体架构|端到端|技术栈|子系统|推理|流程|链路/i.test(args.query)
    const sessionUnused = !existingState
      || (!existingState.discoveryLocked && Object.values(existingState.usage).every((value) => value === 0))
    const focusedLocalEligible = sessionUnused
      && !broadSurveyQuery
      && args.architecture_domain !== "telemetry"
      && !args.artifact_mode
      && !legacyAgentControlsEnabled()
      && callerRequiredTopics.length === 0
      && (args.required_handoffs?.length ?? 0) === 0
      && (args.required_inventories?.length ?? 0) === 0
    if (focusedLocalEligible) {
      let focusedSymbol: string | undefined
      let focusedHint = args.query
      if (normalizedComponents.length === 1 && normalizedComponents[0].symbol) {
        focusedSymbol = normalizedComponents[0].symbol
        focusedHint = `${args.query} ${normalizedComponents[0].focus ?? ""}`.trim()
      } else if (
        normalizedComponents.length === 0
        && context?.worktree
        && (forcedGraphMode() ?? args.graph_mode ?? "auto") !== "off"
      ) {
        try {
          const candidateGraphPath = await resolveGraphPath(context)
          if (await existingRegularFile(candidateGraphPath)) {
            const candidateGraph = await loadGraph(candidateGraphPath)
            const derived = deriveComponentsFromQuery(args.query, candidateGraph)
            if (derived.components.length === 1 && derived.components[0].symbol) {
              focusedSymbol = derived.components[0].symbol
            }
          }
        } catch {
          focusedSymbol = undefined
        }
      }
      if (focusedSymbol) {
        const incomingHint = /\b(callers?|who\s+calls?|api\s+handler|route|endpoint|incoming|invoked\s+by|used\s+by|where\s+.*called)\b|调用方|谁调用|入口|路由/i.test(focusedHint)
        const delegated = parseToolOutput(await retrieve_symbol_context.execute({
          root: args.root,
          symbols: [focusedSymbol],
          query: args.query,
          query_shape: "auto",
          task: "code-retrieval",
          profile: "balanced",
          graph_mode: args.graph_mode ?? "auto",
          routing_objective: args.routing_objective ?? "balanced",
          startup_mode: args.startup_mode ?? "fast",
          required_topics: [],
          relationship_scope: "all",
          direction: incomingHint ? "incoming" : "both",
          caller_inventory: true,
          relations: ["calls"],
          per_symbol_limit: 2,
          max_total_per_symbol: 8,
          context_char_budget: 12000,
        }, context))
        return compact({
          ...delegated,
          routed_from: "ov_architecture_context",
          route_reason: "focused-single-symbol-local-query",
        })
      }
    }
    const canAdoptReadiness = Boolean(
      existingState
      && existingState.task === "code-retrieval"
      && existingState.startupScope === "full"
      && existingState.startupMode === "fast"
      && existingState.startupStatus?.healthy === true
      && existingState.startupFreshness?.fresh === true
      && !existingState.discoveryLocked
      && !existingState.activeSymbolRetrieval
      && !existingState.artifactMode
      && !args.artifact_mode
      && !existingState.requiredTopics.length
      && !existingState.requiredInventories.length
      && !args.required_inventories?.length
      && existingState.graphMode === (forcedGraphMode() ?? args.graph_mode ?? "auto")
      && existingState.routingObjective === (forcedRoutingObjective() ?? args.routing_objective ?? "balanced")
      && existingState.startupMode === (forcedStartupMode() ?? args.startup_mode ?? "fast")
      && (!args.profile || args.profile === "auto" || args.profile === existingState.profile)
    )
    const canReuseStartedArchitecture = Boolean(
      existingState
      && (existingState.task === "architecture" || canAdoptReadiness)
      && existingState.sourceRoot === args.root.replace(/\/$/, "")
      && existingState.graphRouteDecision === "UNDECIDED"
      && Object.entries(existingState.usage).every(([key, value]) => value === 0 || (key === "map" && value === 1)),
    )
    const layoutPromise = broadSurveyQuery && context?.worktree
      ? buildRepositoryLayout(context.worktree)
      : Promise.resolve(undefined)
    layoutPromise.catch(() => undefined)
    const hasRepositoryLayoutFor = (layout: Awaited<ReturnType<typeof buildRepositoryLayout>> | undefined) => Boolean(
      layout
      && (layout.manifests.length > 0 || layout.subproject_manifests.length > 0 || layout.entry_files.length > 0 || layout.directories.length > 0),
    )

    const started = canReuseStartedArchitecture
      ? {
          started: true,
          reused_existing_session: true,
          source_root: existingState!.sourceRoot,
          startup: {
            completed: Boolean(existingState!.startupFreshness),
            index_ready: Boolean(existingState!.startupFreshness),
            next_tool: existingState!.startupFreshness ? "ov_resolve_symbol_context" : "ov_index_repository",
            required_next_input: existingState!.startupFreshness ? undefined : { root: args.root, action: "inspect" },
          },
        }
      : parseToolOutput(await begin.execute({
          task: "architecture",
          profile: args.profile ?? "auto",
          graph_mode: args.graph_mode ?? "auto",
          routing_objective: args.routing_objective ?? "balanced",
          startup_mode: args.startup_mode ?? "fast",
          artifact_mode: args.artifact_mode ?? false,
          required_topics: effectiveRequiredTopics,
          required_inventories: args.required_inventories ?? [],
          root: args.root,
        }, context))
    if (canReuseStartedArchitecture && existingState) {
      if (canAdoptReadiness) existingState.task = "architecture"
      existingState.requiredTopics = effectiveRequiredTopics.map((item) => item.toLowerCase())
    }
    if (started.started !== true) {
      return compact({
        status: "ARCHITECTURE_CONTEXT_START_FAILED",
        reason: started.reason,
        directive: "Use the existing session state; an atomic architecture session cannot reset consumed budget.",
      })
    }
    const onboardingGate = repositoryOnboardingGate(started)
    if (onboardingGate) return onboardingGate

    const state = getState(context)
    const earlyRecoveryScope = effectiveRequiredTopics.length ? effectiveRequiredTopics : [args.query]
    if (state.graphMode === "off") {
      const repositoryLayout = await layoutPromise
      const hasRepositoryLayout = hasRepositoryLayoutFor(repositoryLayout)
      state.discoveryLocked = true
      return compact({
        status: "PARTIAL_FINAL",
        discovery_locked: true,
        completion: { request_closed: false },
        quality_floor: {
          mode: "baseline-recovery-required",
          baseline_recovery_required: true,
          recovery_scope: earlyRecoveryScope,
          reuse_verified_skill_evidence: true,
        },
        anchor_selection: { selected: [], grounded: 0 },
        answer_packet: {
          source_windows: [],
          ...(hasRepositoryLayout ? { repository_layout: repositoryLayout } : {}),
          unresolved_topics: earlyRecoveryScope,
          graph_status: { available: false, reason: "graph_mode=off" },
          limits: { missing_stages: coverageContract.mandatory_stages, unproven_handoffs: coverageContract.mandatory_handoffs.map((item) => item.id) },
        },
        directive: "PARTIAL_FINAL: automatic repository-wide anchors require Graphify. Restart with graph_mode=auto after generating a graph, or use known-symbol retrieval for a bounded native question. Do not continue discovery in this session.",
        _budget: budgetSnapshot(state),
      })
    }

    const [repositoryLayout, preflight, graphPath] = await Promise.all([
      layoutPromise,
      graphPreflight(context),
      resolveGraphPath(context),
    ])
    state.graphPreflight = preflight
    const hasRepositoryLayout = hasRepositoryLayoutFor(repositoryLayout)
    const graphify = graphifyAvailability()
    if (!isGraphUsableForNavigation(preflight)) {
      if (state.graphMode !== "required") state.discoveryLocked = true
      return compact({
        status: state.graphMode === "required" ? "GRAPH_REQUIRED_UNSATISFIED" : "PARTIAL_FINAL",
        discovery_locked: state.graphMode !== "required",
        ...(state.graphMode === "required" ? {} : {
          completion: { request_closed: false },
          quality_floor: {
            mode: "baseline-recovery-required",
            baseline_recovery_required: true,
            recovery_scope: earlyRecoveryScope,
            reuse_verified_skill_evidence: true,
          },
        }),
        graph_preflight: preflight,
        answer_packet: state.graphMode === "required" ? undefined : {
          source_windows: [],
          ...(hasRepositoryLayout ? { repository_layout: repositoryLayout } : {}),
          unresolved_topics: earlyRecoveryScope,
          graph_status: preflight,
          limits: { missing_stages: coverageContract.mandatory_stages, unproven_handoffs: coverageContract.mandatory_handoffs.map((item) => item.id) },
        },
        directive: state.graphMode === "required"
          ? graphify.installed === true
            ? "The requested graph route is unavailable. Creating or updating repository graph artifacts requires explicit user authorization; otherwise restart with graph_mode=off."
            : "The graph is required but Graphify is not installed. Install it outside this SKILL route or restart with graph_mode=off."
          : graphify.installed === true && preflight.available !== true
            ? "PARTIAL_FINAL: the repository graph is missing. Continue this request through bounded ordinary repository recovery with graph_mode=off; do not create repository artifacts unless the user explicitly requested or authorized them."
            : graphify.installed === true
              ? "PARTIAL_FINAL: the existing graph is stale or unsafe. Continue through bounded ordinary repository recovery; update it only when the user explicitly authorizes repository graph writes."
            : "PARTIAL_FINAL: Graphify is not installed. Continue the same request through bounded ordinary repository recovery; do not install Graphify from this SKILL route.",
        graphify,
        fallback_graph_mode: state.graphMode === "required" ? undefined : "off",
        _budget: budgetSnapshot(state),
      })
    }

    const selectionStarted = performance.now()
    const graph = await loadGraph(graphPath)
    const rawSubprojectRoots = (repositoryLayout?.subproject_manifests ?? [])
      .map((m: string) => path.posix.dirname(String(m).replace(/\\/g, "/")))
      .filter((d: string) => d && d !== ".")
    const subprojectRoots = filterSecondarySubprojectRoots(graph, rawSubprojectRoots)
    const derivedFromQuery = !args.components?.length && args.architecture_domain !== "telemetry" && !state.artifactMode
      && !legacyAgentControlsEnabled()
      ? deriveComponentsFromQuery(args.query, graph)
      : { components: [] as ArchitectureComponent[], unmatchedClauses: [] as string[] }
    const explicitAnchoredComponents = (args.components ?? [])
      .filter((c) => Boolean(String(c.path ?? "").trim() || String(c.symbol ?? "").trim()))
    const effectiveComponents = explicitAnchoredComponents.length
      ? [...explicitAnchoredComponents]
      : derivedFromQuery.components.length >= 2
        ? [...derivedFromQuery.components]
        : []
    const largeArchitectureRepo = graph.sourceFiles.size >= 400
      && (broadSurveyQuery || callerRequiredTopics.length > 0 || effectiveComponents.length >= 3)
    const effectiveArchBudget = largeArchitectureRepo && (args.context_budget_chars ?? 12000) === 12000
      ? 18000
      : (args.context_budget_chars ?? 12000)
    const archWindowLimit = largeArchitectureRepo ? 12 : 8
    const archMaxLines = largeArchitectureRepo ? 28 : 40
    if (effectiveComponents.length > 0 && effectiveComponents.length < 8
      && /\b(?:cli|command[- ]?line|main\b|entrypoint|entry point)\b|命令行|普通命令行|主入口/i.test(args.query)
      && !effectiveComponents.some((component) => /(?:^|\/)(?:main|cli)\.[^/]+$/i.test(String(component.path ?? "").replace(/\\/g, "/")))) {
      const candidateMains = [...graph.sourceFiles]
        .filter((file) => /^(?:src\/)?(?:main|cli)\.(?:rs|py|ts|js|go|cpp|cc|c|java)$/i.test(file)
          && !/(?:^|\/)(?:bench|bin|examples?|tests?)(?:\/|$)/i.test(file))
        .sort()
      if (candidateMains.length > 0) {
        const componentStems = new Set(effectiveComponents.flatMap((component) => {
          const items: string[] = []
          if (component.symbol) items.push(normalizedGraphName(component.symbol))
          if (component.path) items.push(path.posix.basename(component.path, path.posix.extname(component.path)).toLowerCase())
          return items
        }))
        const mainFile = candidateMains.find((file) => {
          for (const node of graph.nodes.values()) {
            const summary = graphNodeSummary(node)
            if (String(summary?.file ?? "").replace(/\\/g, "/") !== file) continue
            for (const edge of graph.outgoing.get(node.id) ?? []) {
              const targetSummary = graphNodeSummary(graph.nodes.get(edge.target))
              const tName = normalizedGraphName(targetSummary?.name)
              const tFile = String(targetSummary?.file ?? "").replace(/\\/g, "/").toLowerCase()
              if (componentStems.has(tName) || [...componentStems].some((stem) => stem.length >= 4 && tFile.includes(stem))) return true
            }
          }
          return false
        }) ?? (candidateMains.length === 1 ? candidateMains[0] : candidateMains.find((file) => /^src\/main\./i.test(file)))
        if (mainFile) {
          const mainNodeIds = (graph.aliases.get("main") ?? []).filter((id) => graphNodeMatchesPath(graph.nodes.get(id), mainFile))
          effectiveComponents.push({
            path: mainFile,
            ...(mainNodeIds.length === 1 ? { symbol: "main" } : {}),
            focus: args.query.slice(0, 140),
          })
        }
      }
    }
    const derivedComponentRoute = !args.components?.length && effectiveComponents.length >= 2
    if (effectiveComponents.length && args.architecture_domain !== "telemetry" && !state.artifactMode
      && !legacyAgentControlsEnabled()) {
      const scoped = await componentArchitectureWindows(graph, effectiveComponents, context)
      const remaining = Math.max(0, limitsForState(state).read_window - state.usage.read_window)
      const windows = scoped.windows.slice(0, remaining)
      if (windows.length > 0 || (effectiveComponents.some(component => !component.symbol) && !broadSurveyQuery)) {
        reserveBudget(context, "read_window", windows.length)
        for (const source of windows) {
          recordEvidence(context, [{ path: source.repository_path, ...source.returned_range }], source.content)
        }
        state.discoveryLocked = true
        const componentLocators = scoped.locators.map(({ window, declarationWindow, calleeLocator, delegatedCall, ...locator }) => {
          const sourceDelivered = Boolean(window && windows.some(source => source.repository_path === locator.path
            && source.returned_range.start <= locator.focus_line! && source.returned_range.end >= locator.focus_line!))
          const delegatedWindow = delegatedCall && windows.find(source => source.repository_path === locator.path
            && source.returned_range.start <= delegatedCall.line && source.returned_range.end >= delegatedCall.line)
          return {
            ...locator, source_delivered: sourceDelivered,
            callee_locator: sourceDelivered ? calleeLocator : undefined,
            delegated_call_line: sourceDelivered && delegatedWindow ? delegatedCall?.line : undefined,
          }
        })
        const componentGaps: string[] = []
        for (const locator of componentLocators) {
          if (!locator.source_delivered) {
            componentGaps.push(`${locator.path ?? locator.requested_path ?? "unknown"}${locator.symbol ? `:${locator.symbol}` : ""} (${locator.focus})`)
            continue
          }
          const callee = locator.callee_locator as JsonObject | undefined
          const calleePath = (callee?.repository_path ?? callee?.path) as string | undefined
          const calleeLine = (callee?.declaration_line ?? callee?.line) as number | undefined
          const calleeSymbol = (callee?.symbol) as string | undefined
          if (calleePath && typeof calleeLine === "number") {
            const covered = windows.some((source) =>
              source.repository_path === calleePath
              && source.returned_range.start <= calleeLine
              && source.returned_range.end >= calleeLine,
            )
            if (!covered) {
              componentGaps.push(`callee ${calleeSymbol ?? "target"} at ${calleePath}:${calleeLine} for ${locator.focus}`)
            }
          }
        }
        if (derivedComponentRoute) {
          for (const unmatched of derivedFromQuery.unmatchedClauses) {
            componentGaps.push(`unanchored clause: ${unmatched}`)
          }
        }
        if (componentGaps.length === 0) {
          for (const locator of componentLocators.slice(0, 6)) {
            componentGaps.push(`${locator.path ?? locator.requested_path ?? locator.symbol ?? "component"}: ${locator.focus}`)
          }
        }
        const mergedComponentGaps = [...new Set([...effectiveRequiredTopics, ...componentGaps])].slice(0, 12)
        const componentUnresolvedTopics = !derivedComponentRoute && effectiveRequiredTopics.length
          ? effectiveRequiredTopics
          : mergedComponentGaps
        const componentStaleSet = getStaleOverlayFileSet(preflight)
        const annotatedComponentWindows = componentStaleSet.size > 0
          ? windows.map((w: JsonObject) => {
              const rel = safeRelativeSourcePath(w?.repository_path)
              return rel && componentStaleSet.has(rel)
                ? { ...w, worktree_overlay: "live-disk-dirty-file" }
                : w
            })
          : windows
        const componentFileMethodOutlines = graph && annotatedComponentWindows.length > 0
          ? buildArchitectureFileOutlines(graph, annotatedComponentWindows, { excludePaths: componentStaleSet })
          : []
        return compact(architectureOutputBudget({
          status: "PARTIAL_FINAL",
          discovery_locked: true,
          completion: { request_closed: false },
          component_locators: componentLocators,
          quality_floor: {
            mode: "baseline-recovery-required",
            baseline_recovery_required: true,
            recovery_scope: componentUnresolvedTopics,
            reuse_verified_skill_evidence: true,
          },
          answer_packet: {
            source_windows: annotatedComponentWindows,
            ...(hasRepositoryLayout ? { repository_layout: repositoryLayout } : {}),
            ...(componentFileMethodOutlines.length > 0 ? { file_method_outlines: componentFileMethodOutlines } : {}),
            unresolved_topics: componentUnresolvedTopics,
            verified_claims: [],
            graph_status: {
              available: true, commit_match: preflight.commit_match, current_commit: preflight.current_commit,
              freshness: preflight.freshness,
              ...(componentStaleSet.size > 0 ? { partial_overlay: preflight.partial_overlay } : {}),
              use: windows.length === 0 ? "checked-component-scope"
                : derivedComponentRoute ? "query-derived-component-navigation"
                : componentLocators.some(locator => locator.source_delivered && locator.focus_basis === "graph-file-scope")
                  ? "file-scoped-component-navigation" : "named-component-navigation",
            },
          },
          directive: retrievalEvidenceDirective("PARTIAL_FINAL", `Check each requested call or branch against the rows. Look up gaps in the component paths with parallel native read/grep calls in the same turn, or ov_verify for a known range.${componentFileMethodOutlines.length > 0 ? " Check answer_packet.file_method_outlines for unread core methods deeper inside long delivered files (read or ov_verify those lines directly instead of stopping at file headers)." : ""}${componentStaleSet.size > 0 ? ` Graph runs in partial_overlay over committed topology; dirty worktree files (${[...componentStaleSet].slice(0, 5).join(", ")}) are overlaid with live disk reads.` : ""} Do not start ov_retrieve_symbol_context in this closed discovery pass.`),
        }, effectiveArchBudget, false))
      }
    }
    const baseMaxAnchors = largeArchitectureRepo && (args.max_anchors ?? 6) === 6 ? 8 : (args.max_anchors ?? 6)
    const maxAnchors = coverageContract.mandatory_stages.length
      ? Math.max(baseMaxAnchors, Math.min(9, coverageContract.mandatory_stages.length, effectiveRequiredTopics.length))
      : baseMaxAnchors
    let selection: JsonObject = coverageContract.mandatory_stages.length
      ? {
          selected: [],
          considered: 0,
          query_terms: [],
          covered_terms: [],
          term_coverage: 1,
          graphify_artifacts: {},
          cache: { hit: false, layer: "stage-partitioned" },
        }
      : await cachedArchitectureSeedCandidates(
          state,
          graph,
          graphPath,
          String(preflight.current_commit ?? ""),
          args.query,
          maxAnchors,
          true,
          subprojectRoots,
        )
    const stageCandidatePools: JsonObject[] = []
    const stageSelections: JsonObject[] = []
    const stageResults = await Promise.all(coverageContract.mandatory_stages.map(async (stage) => {
      const hint = coverageContract.stage_search_hints[stage]
      const staged = await cachedArchitectureSeedCandidates(
        state,
        graph,
        graphPath,
        String(preflight.current_commit ?? ""),
        hint,
        4,
        false,
        subprojectRoots,
      )
      return { stage, hint, staged }
    }))
    for (const { stage, hint, staged } of stageResults) {
      const positiveCandidates = (staged.selected ?? []).filter((candidate: JsonObject) =>
        Array.isArray(candidate.matched_terms) && candidate.matched_terms.length > 0,
      )
      stageCandidatePools.push({ stage, candidates: positiveCandidates })
      stageSelections.push({
        stage,
        hint,
        considered: staged.considered,
        positive_candidates: positiveCandidates.map((candidate: JsonObject) => ({
          name: candidate.name,
          path: candidate.path,
          subsystem: candidate.subsystem,
          matched_terms: candidate.matched_terms,
        })),
        cache: staged.cache,
      })
      selection = {
        ...selection,
        considered: Number(selection.considered ?? 0) + Number(staged.considered ?? 0),
      }
    }
    const stagePlan = coverageContract.mandatory_stages.length
      ? selectArchitectureStageCandidates(stageCandidatePools as any, maxAnchors)
      : undefined
    if (stagePlan) selection = { ...selection, selected: stagePlan.selected }
    const selectionElapsed = Math.round((performance.now() - selectionStarted) * 10) / 10
    const semanticThreshold = args.semantic_min_term_coverage ?? 0.5
    const semanticReason = stagePlan?.uncovered_stages.length
      ? "stage-candidate-coverage-gap"
      : selection.selected.length < 2
      ? "fewer-than-two-graphify-candidates"
      : Number(selection.term_coverage ?? 0) < semanticThreshold
        ? "graphify-query-term-coverage-below-threshold"
        : undefined
    let semanticResult: JsonObject | undefined
    let semanticCandidates: JsonObject[] = []
    let semanticElapsed = 0
    if (args.semantic_rescue !== false && semanticReason) {
      const semanticStarted = performance.now()
      state.architectureBootstrapActive = true
      try {
        semanticResult = parseToolOutput(await find.execute({
          root: args.root,
          query: stagePlan?.uncovered_stages.length
            ? stagePlan.uncovered_stages.map((stage: string) => coverageContract.stage_search_hints[stage]).join(" ")
            : args.query,
          limit: 6,
          min_score: 0.25,
          include_overviews: true,
        }, context))
      } finally {
        state.architectureBootstrapActive = false
      }
      semanticElapsed = Math.round((performance.now() - semanticStarted) * 10) / 10
      semanticCandidates = architectureSemanticCandidates(
        graph,
        semanticResult.resources ?? [],
        new Set(selection.selected.map((item: JsonObject) => normalizedGraphName(item.name))),
        maxAnchors,
      )
      selection = {
        ...selection,
        selected: addSemanticArchitectureCandidates(selection.selected, semanticCandidates, maxAnchors),
      }
    }
    if (selection.selected.length < 2) {
      state.graphRouteDecision = state.graphMode === "required" ? "GRAPH_REQUIRED_UNSATISFIED" : "USE_NATIVE_INDEX"
      state.graphRouteReason = "Graphify plus bounded semantic rescue produced fewer than two unique cross-subsystem anchors"
      if (state.graphMode !== "required") state.discoveryLocked = true
      return compact({
        status: state.graphMode === "required" ? "GRAPH_REQUIRED_UNSATISFIED" : "PARTIAL_FINAL",
        discovery_locked: state.graphMode !== "required",
        ...(state.graphMode === "required" ? {} : {
          completion: { request_closed: false },
          quality_floor: {
            mode: "baseline-recovery-required",
            baseline_recovery_required: true,
            recovery_scope: earlyRecoveryScope,
            reuse_verified_skill_evidence: true,
          },
        }),
        graph_preflight: preflight,
        anchor_selection: {
          ...selection,
          elapsed_ms: selectionElapsed,
          semantic_rescue: {
            triggered: Boolean(semanticReason && args.semantic_rescue !== false),
            reason: semanticReason,
            backend_status: semanticResult?.status,
            resources: semanticResult?.count ?? 0,
            candidates: semanticCandidates.length,
            elapsed_ms: semanticElapsed,
          },
        },
        answer_packet: state.graphMode === "required" ? undefined : {
          source_windows: [],
          ...(hasRepositoryLayout ? { repository_layout: repositoryLayout } : {}),
          unresolved_topics: earlyRecoveryScope,
          graph_status: preflight,
          limits: { missing_stages: coverageContract.mandatory_stages, unproven_handoffs: coverageContract.mandatory_handoffs.map((item) => item.id) },
        },
        directive: semanticResult
          ? "PARTIAL_FINAL: Graphify plus one bounded internal semantic rescue produced fewer than two cross-subsystem candidates. Report the unresolved scope without further discovery."
          : "PARTIAL_FINAL: Graphify produced fewer than two unique cross-subsystem symbol candidates. Report the unresolved scope without further discovery.",
        _budget: budgetSnapshot(state),
      })
    }

    state.architectureBootstrapActive = true
    let resolved: JsonObject
    let anchorDefinitionSupplement: JsonObject | undefined
    try {
      const anchorDefinitionSources: ConceptDefinitionSource[] = selection.selected
        .filter((item: JsonObject) => typeof item.path === "string" && item.path.trim())
        .map((item: JsonObject) => ({
          symbol: String(item.name),
          uri: `${args.root.replace(/\/$/, "")}/${String(item.path).replace(/\\/g, "/").replace(/^\.\//, "")}`,
          origin: "definition" as const,
        }))
      resolved = parseToolOutput(await resolve_symbol_context.execute({
        root: args.root,
        symbols: selection.selected.map((item: JsonObject) => item.name),
        per_symbol_limit: 3,
        max_total_per_symbol: 8,
      }, context, anchorDefinitionSources))
      const existingWindows = resolved.source_result?.windows ?? []
      const existingUris = new Set(existingWindows.map((window: JsonObject) => String(window.uri ?? "")))
      const reservedArchitectureReads = 2
      const supplementLimit = Math.min(
        5,
        Math.max(0, limitsForState(state).read_window - state.usage.read_window - reservedArchitectureReads),
      )
      const supplementItems = (resolved.symbol_result?.results ?? [])
        .filter((item: JsonObject) => item.resolved_definition_count === 1 && item.definitions?.[0]?.uri)
        .map((item: JsonObject) => symbolVerificationWindow(item.definitions[0], "definition"))
        .filter((item: JsonObject, index: number, rows: JsonObject[]) =>
          !existingUris.has(String(item.uri ?? ""))
          && rows.findIndex((other) => other.uri === item.uri && other.start === item.start && other.end === item.end) === index)
        .slice(0, supplementLimit)
      if (supplementItems.length > 0) {
        anchorDefinitionSupplement = parseToolOutput(await read_windows.execute({ items: supplementItems }, context))
        const supplementalWindows = anchorDefinitionSupplement.windows ?? []
        if (supplementalWindows.length > 0) {
          resolved = {
            ...resolved,
            executed_tools: [...new Set([...(resolved.executed_tools ?? []), "ov_read_windows"])],
            source_result: {
              ...(resolved.source_result ?? {}),
              windows: [...supplementalWindows, ...existingWindows],
              errors: [...(resolved.source_result?.errors ?? []), ...(anchorDefinitionSupplement.errors ?? [])],
              skipped: [...(resolved.source_result?.skipped ?? []), ...(anchorDefinitionSupplement.skipped ?? [])],
              count: supplementalWindows.length + existingWindows.length,
              unique_backend_reads: Number(resolved.source_result?.unique_backend_reads ?? 0)
                + Number(anchorDefinitionSupplement.unique_backend_reads ?? 0),
            },
          }
        }
      }
      if (!/\b(?:bench|benchmark|example|sample|demo|doc|docs|mock|fixture)\b|基准|压测|示例/i.test(args.query)) {
        const allWins = resolved.source_result?.windows ?? []
        const nonAux = allWins.filter((w: JsonObject) => !isAuxiliaryArchitectureWindowPath(String(w.repository_path ?? w.uri ?? "")))
        const aux = allWins.filter((w: JsonObject) => isAuxiliaryArchitectureWindowPath(String(w.repository_path ?? w.uri ?? "")))
        if (aux.length > 0) {
          const filtered = nonAux.length >= 1 ? nonAux : [...nonAux, ...aux]
          resolved = {
            ...resolved,
            source_result: {
              ...(resolved.source_result ?? {}),
              windows: filtered,
              count: filtered.length,
            },
          }
        }
      }
    } finally {
      state.architectureBootstrapActive = false
    }
    let architectureCoverage = evaluateArchitectureCoverage(
      coverageContract,
      resolved.source_result?.windows ?? [],
    )
    const gapClosureStarted = performance.now()
    const gapClosureInitialUnproven = [...architectureCoverage.unproven_handoffs]
    const gapSearchPlan = coverageContract.end_to_end_closure_required
      ? planArchitectureGapSearches(
          coverageContract,
          architectureCoverage,
          resolved.source_result?.windows ?? [],
          2,
        )
      : []
    const gapSearches: JsonObject[] = []
    let gapReadResult: JsonObject | undefined
    if (gapSearchPlan.length > 0) {
      const gapReadItems: JsonObject[] = []
      const existingWindowKeys = new Set((resolved.source_result?.windows ?? []).map((window: JsonObject) =>
        `${window.uri}:${window.returned_range?.start ?? window.start}-${window.returned_range?.end ?? window.end}`,
      ))
      state.architectureBootstrapActive = true
      try {
        for (const planned of gapSearchPlan) {
          const liveState = getState(context)
          if (liveState.usage.grep >= PROFILE_LIMITS[liveState.profile].grep) {
            gapSearches.push({ ...planned, status: "skipped", reason: "grep budget exhausted" })
            continue
          }
          const searchStarted = performance.now()
          const search = parseToolOutput(await grep.execute({
            root: args.root,
            scope_uri: planned.scope_uri,
            pattern: planned.pattern,
            limit: 12,
            force_literal: true,
          }, context))
          const currentWindows = resolved.source_result?.windows ?? []
          const rankedMatches = (search.matches ?? [])
            .filter((match: JsonObject) => Boolean(match.repository_path))
            .map((match: JsonObject, index: number) => {
            const line = Math.max(1, Number(match.line ?? 1))
            const provisional = evaluateArchitectureCoverage(coverageContract, [
              ...currentWindows,
              {
                ...match,
                start: line,
                end: line,
                content: `${line}: ${String(match.content ?? "")}`,
              },
            ])
            return {
              match,
              index,
              closes_handoff: !provisional.unproven_handoffs.includes(planned.handoff),
              definition: classifySourceMatch(String(match.repository_path ?? match.uri ?? ""), String(match.content ?? "")) === "definition",
              production: classifySourceMatch(String(match.repository_path ?? match.uri ?? ""), String(match.content ?? "")) !== "test",
            }
          }).sort((left: JsonObject, right: JsonObject) =>
            Number(right.closes_handoff) - Number(left.closes_handoff)
              || Number(right.production) - Number(left.production)
              || Number(right.definition) - Number(left.definition)
              || left.index - right.index,
          )
          const selectedMatch = rankedMatches[0]?.match
          if (selectedMatch?.uri) {
            const item = symbolVerificationWindow(selectedMatch, rankedMatches[0].definition ? "definition" : "usage")
            const key = `${item.uri}:${item.start}-${item.end}`
            if (!existingWindowKeys.has(key) && !gapReadItems.some((other) =>
              other.uri === item.uri && other.start === item.start && other.end === item.end,
            )) gapReadItems.push(item)
          }
          gapSearches.push({
            ...planned,
            status: selectedMatch?.uri ? "candidate-selected" : "no-candidate",
            matches: search.matches?.length ?? 0,
            selected_path: selectedMatch?.repository_path,
            selected_line: selectedMatch?.line,
            provisional_closure: rankedMatches[0]?.closes_handoff === true,
            elapsed_ms: Math.round((performance.now() - searchStarted) * 10) / 10,
            output_chars: JSON.stringify(search).length,
          })
        }
        if (gapReadItems.length > 0) {
          gapReadResult = parseToolOutput(await read_windows.execute({ items: gapReadItems.slice(0, 5) }, context))
          const gapWindows = gapReadResult.windows ?? []
          if (gapWindows.length > 0) {
            const existingWindows = resolved.source_result?.windows ?? []
            resolved = {
              ...resolved,
              executed_tools: [...new Set([...(resolved.executed_tools ?? []), "ov_grep", "ov_read_windows"])],
              source_result: {
                ...(resolved.source_result ?? {}),
                windows: [...gapWindows, ...existingWindows],
                errors: [...(resolved.source_result?.errors ?? []), ...(gapReadResult.errors ?? [])],
                skipped: [...(resolved.source_result?.skipped ?? []), ...(gapReadResult.skipped ?? [])],
                count: gapWindows.length + existingWindows.length,
                unique_backend_reads: Number(resolved.source_result?.unique_backend_reads ?? 0)
                  + Number(gapReadResult.unique_backend_reads ?? 0),
              },
            }
            architectureCoverage = evaluateArchitectureCoverage(
              coverageContract,
              resolved.source_result?.windows ?? [],
            )
          }
        }
      } finally {
        state.architectureBootstrapActive = false
      }
    }
    const gapClosure = {
      attempted: gapSearches.length > 0,
      bounded_search_limit: 2,
      searches: gapSearches,
      windows_added: gapReadResult?.windows?.length ?? 0,
      closed_handoffs: gapClosureInitialUnproven.filter((handoff) =>
        !architectureCoverage.unproven_handoffs.includes(handoff),
      ),
      remaining_unproven_handoffs: architectureCoverage.unproven_handoffs,
      elapsed_ms: Math.round((performance.now() - gapClosureStarted) * 10) / 10,
    }
    for (const stage of architectureCoverage.stages.filter((item: JsonObject) => item.status === "observed")) {
      const provenanceTerm = `${stage.stage} subsystem boundary ${coverageContract.stage_search_hints[stage.stage] ?? ""}`.trim()
      for (const location of stage.evidence ?? []) recordEvidence(context, [location], provenanceTerm)
    }
    const riskWindows = (resolved.source_result?.windows ?? []).filter((window: JsonObject) =>
      /\b(?:warn|error|throw|retry|lock|fallback)\b|return\s+null|as\s+unknown/i.test(String(window.content ?? "")),
    )
    if (riskWindows.length >= 2) {
      for (const window of riskWindows) recordEvidence(context, [window], "architecture risk limitation")
    }
    const topicRescueStarted = performance.now()
    const topicRescueSearches: JsonObject[] = []
    const topicRescueReallocations: JsonObject[] = []
    let topicRescueReadResult: JsonObject | undefined
    const preRescueBudget = budgetSnapshot(state)
    const topicRescuePlans = planArchitectureTopicRescueSearches(
      preRescueBudget.topic_clauses_without_observed_provenance ?? [],
      Math.min(2, Math.max(0, Number(preRescueBudget.remaining?.find ?? 0))),
      [
        ...architectureCoverage.missing_stages,
        ...nearClosureTopicRescuePriorities(preRescueBudget.topic_coverage ?? []),
      ],
    )
    const topicReadCapacity = Math.min(4, Math.max(0, Number(preRescueBudget.remaining?.read_window ?? 0)))
    if (topicRescuePlans.length > 0 && topicReadCapacity > 0) {
      const topicReadItems: JsonObject[] = []
      const seenTopicWindows = (resolved.source_result?.windows ?? []).map((window: JsonObject) => ({
        uri: String(window.uri ?? ""),
        start: Number(window.start ?? window.returned_range?.start ?? 1),
        end: Number(window.end ?? window.returned_range?.end ?? window.start ?? 1),
      }))
      const overlapsTopicWindow = (window: JsonObject, pool = seenTopicWindows) =>
        pool.some((seen: JsonObject) => architectureWindowOverlaps(seen, window))
      const graphCandidateWindow = (candidate: JsonObject) => {
        const node = graphAnchorNode(graph, String(candidate.name ?? ""))
        const summary = graphNodeSummary(node)
        const line = Math.max(1, Number(summary?.line ?? 1))
        return {
          uri: `${args.root}/${candidate.path}`,
          start: Math.max(1, line - 8),
          end: line + 21,
        }
      }
      state.architectureBootstrapActive = true
      try {
        for (const plan of topicRescuePlans) {
          const searchStarted = performance.now()
          const search = parseToolOutput(await find.execute({
            root: args.root,
            query: plan.query,
            limit: 6,
            min_score: 0.25,
            include_overviews: false,
            source_only: true,
          }, context))
          const perPlanLimit = Math.max(1, Math.floor(topicReadCapacity / topicRescuePlans.length))
          const semanticPreviews: Record<string, { content?: string; complete?: boolean }> = {}
          for (const resource of search.resources ?? []) {
            const uri = String(resource.uri ?? "")
            const repositoryPath = String(resource.citation?.repository_path ?? "")
            if (!uri || resource.citation?.citation_status !== "verified-worktree-file" || !repositoryPath) continue
            const absolute = path.resolve(context.worktree, repositoryPath)
            const worktree = path.resolve(context.worktree)
            if (absolute === worktree || !absolute.startsWith(`${worktree}${path.sep}`)) continue
            try {
              const stat = await lstat(absolute)
              if (stat.isFile() && stat.size <= 65_536) {
                semanticPreviews[uri] = { content: await readFile(absolute, "utf8"), complete: true }
              }
            } catch {
              // Preview affects routing utility only; OpenViking remains the evidence source.
            }
          }
          const semanticRanking = rankArchitectureSemanticCandidates(
            String(plan.clauses[0] ?? plan.query),
            search.resources ?? [],
            semanticPreviews,
          )
          const semanticPool = semanticRanking
            .filter((item) => item.usable)
            .map((item) => item.resource)
            .filter((resource: JsonObject) => resource.uri && !overlapsTopicWindow({ uri: resource.uri, start: 1, end: 60 }))
          const canonicalPool = architectureTopicCanonicalWindows(String(plan.clauses[0] ?? ""), args.root)
            .filter((window: JsonObject) => !overlapsTopicWindow(window))
          const slotPlan = allocateArchitectureTopicRescueSlots(
            perPlanLimit,
            canonicalPool.length,
            semanticPool.length,
          )
          const canonicalWindows = canonicalPool.slice(0, slotPlan.canonical)
          const selected = semanticPool.slice(0, slotPlan.semantic_initial)
          const occupiedSlots = selected.length + canonicalWindows.length
          const plannedWindows = [
            ...selected.map((resource: JsonObject) => ({ uri: resource.uri, start: 1, end: 60 })),
            ...canonicalWindows,
          ]
          const graphFallback = occupiedSlots >= perPlanLimit
            ? []
            : (await cachedArchitectureSeedCandidates(
                state,
                graph,
                graphPath,
                String(preflight.current_commit ?? ""),
                String(plan.clauses[0] ?? plan.query),
                perPlanLimit * 3,
                false,
              )).selected
                .filter((candidate: JsonObject) => {
                  const file = String(candidate.path ?? "").toLowerCase()
                  return (candidate.matched_terms?.length ?? 0) > 0
                    && !file.startsWith("docs/")
                    && !/\.(?:md|mdx|rst|txt)$/i.test(file)
                    && !overlapsTopicWindow(graphCandidateWindow(candidate))
                    && !overlapsTopicWindow(graphCandidateWindow(candidate), plannedWindows)
                })
                .slice(0, perPlanLimit - occupiedSlots)
          const graphFallbackWindows = graphFallback.map(graphCandidateWindow)
          const semanticBackfill = semanticPool
            .slice(selected.length)
            .filter((resource: JsonObject) => !overlapsTopicWindow(
              { uri: resource.uri, start: 1, end: 60 },
              graphFallbackWindows,
            ))
            .slice(0, Math.max(0, perPlanLimit - occupiedSlots - graphFallback.length))
          selected.push(...semanticBackfill)
          for (const canonicalWindow of canonicalWindows) {
            if (overlapsTopicWindow(canonicalWindow)) continue
            seenTopicWindows.push(canonicalWindow)
            topicReadItems.push(canonicalWindow)
          }
          for (const resource of selected) {
            const window = { uri: resource.uri, start: 1, end: 60 }
            if (overlapsTopicWindow(window)) continue
            seenTopicWindows.push(window)
            topicReadItems.push(window)
          }
          for (const candidate of graphFallback) {
            const window = graphCandidateWindow(candidate)
            if (overlapsTopicWindow(window)) continue
            seenTopicWindows.push(window)
            topicReadItems.push(window)
          }
          topicRescueSearches.push({
            id: plan.id,
            clauses: plan.clauses,
            query: plan.query,
            resources: search.count ?? 0,
            selected_uris: selected.map((resource: JsonObject) => resource.uri),
            canonical_window: canonicalWindows[0],
            canonical_windows: canonicalWindows,
            slot_plan: slotPlan,
            semantic_ranking: semanticRanking.slice(0, 3).map((item) => ({
              uri: item.resource.uri,
              utility: item.utility,
              token_coverage: item.token_coverage,
              facade_like: item.facade_like,
              usable: item.usable,
            })),
            graph_fallback_anchors: graphFallback.map((candidate: JsonObject) => ({ name: candidate.name, path: candidate.path })),
            elapsed_ms: Math.round((performance.now() - searchStarted) * 10) / 10,
            output_chars: JSON.stringify(search).length,
          })
        }
        const unusedTopicWindows = Math.max(0, topicReadCapacity - topicReadItems.length)
        const topicReallocationPlans = planArchitectureTopicReallocations(
          preRescueBudget.topic_clauses_without_observed_provenance ?? [],
          topicRescuePlans.flatMap((plan) => plan.clauses),
          Math.min(
            (preRescueBudget.topic_clauses_without_observed_provenance ?? []).length,
            unusedTopicWindows * 3,
          ),
          [
            ...architectureCoverage.missing_stages,
            ...nearClosureTopicRescuePriorities(preRescueBudget.topic_coverage ?? []),
          ],
        )
        for (const plan of topicReallocationPlans) {
          if (topicReadItems.length >= topicReadCapacity) break
          const reallocationStarted = performance.now()
          const canonicalWindow = architectureTopicCanonicalWindows(String(plan.clauses[0] ?? ""), args.root)
            .find((window: JsonObject) => !overlapsTopicWindow(window))
          let graphCandidate: JsonObject | undefined
          if (!canonicalWindow) {
            graphCandidate = (await cachedArchitectureSeedCandidates(
              state,
              graph,
              graphPath,
              String(preflight.current_commit ?? ""),
              String(plan.clauses[0] ?? plan.query),
              4,
              false,
            )).selected.find((candidate: JsonObject) => {
              const file = String(candidate.path ?? "").toLowerCase()
              return graphCandidateMatchesAtomicClause(
                  String(plan.clauses[0] ?? plan.query),
                  candidate.matched_terms ?? [],
                )
                && !file.startsWith("docs/")
                && !/\.(?:md|mdx|rst|txt)$/i.test(file)
                && !overlapsTopicWindow(graphCandidateWindow(candidate))
            })
          }
          const reallocatedWindow = canonicalWindow ?? (graphCandidate ? graphCandidateWindow(graphCandidate) : undefined)
          if (reallocatedWindow) {
            seenTopicWindows.push(reallocatedWindow)
            topicReadItems.push(reallocatedWindow)
          }
          topicRescueReallocations.push({
            id: plan.id,
            clauses: plan.clauses,
            query: plan.query,
            channel: plan.channel,
            reallocated_from_unused_capacity: true,
            selected_uris: [],
            canonical_windows: canonicalWindow ? [canonicalWindow] : [],
            graph_fallback_anchors: graphCandidate
              ? [{ name: graphCandidate.name, path: graphCandidate.path }]
              : [],
            window_allocated: Boolean(reallocatedWindow),
            elapsed_ms: Math.round((performance.now() - reallocationStarted) * 10) / 10,
          })
        }
        if (topicReadItems.length > 0) {
          topicRescueReadResult = parseToolOutput(await read_windows.execute({ items: topicReadItems.slice(0, topicReadCapacity) }, context))
          const topicWindows = topicRescueReadResult.windows ?? []
          if (topicWindows.length > 0) {
            const existingWindows = resolved.source_result?.windows ?? []
            resolved = {
              ...resolved,
              executed_tools: [...new Set([...(resolved.executed_tools ?? []), "ov_find", "ov_read_windows"])],
              source_result: {
                ...(resolved.source_result ?? {}),
                windows: [...topicWindows, ...existingWindows],
                errors: [...(resolved.source_result?.errors ?? []), ...(topicRescueReadResult.errors ?? [])],
                skipped: [...(resolved.source_result?.skipped ?? []), ...(topicRescueReadResult.skipped ?? [])],
                count: topicWindows.length + existingWindows.length,
                unique_backend_reads: Number(resolved.source_result?.unique_backend_reads ?? 0)
                  + Number(topicRescueReadResult.unique_backend_reads ?? 0),
              },
            }
            architectureCoverage = evaluateArchitectureCoverage(coverageContract, resolved.source_result?.windows ?? [])
          }
        }
      } finally {
        state.architectureBootstrapActive = false
      }
    }
    const postRescueBudget = budgetSnapshot(state)
    const topicRescue = {
      attempted: topicRescueSearches.length > 0 || topicRescueReallocations.length > 0,
      bounded_search_limit: 2,
      bounded_window_limit: 4,
      searches: topicRescueSearches,
      reallocations: topicRescueReallocations,
      windows_added: topicRescueReadResult?.windows?.length ?? 0,
      initial_unresolved_clauses: preRescueBudget.topic_clauses_without_observed_provenance ?? [],
      remaining_unresolved_clauses: postRescueBudget.topic_clauses_without_observed_provenance ?? [],
      clauses_closed: (preRescueBudget.topic_clauses_without_observed_provenance ?? []).filter((clause: string) =>
        !(postRescueBudget.topic_clauses_without_observed_provenance ?? []).includes(clause),
      ),
      elapsed_ms: Math.round((performance.now() - topicRescueStarted) * 10) / 10,
    }
    const finalBudget = budgetSnapshot(state)
    const canonicalPacketUris = effectiveRequiredTopics
      .flatMap((topic: string) => architectureTopicCanonicalWindows(topic, args.root))
      .map((window: JsonObject) => String(window.uri ?? ""))
      .filter(Boolean)
    const preferredTopicUris = [...new Set([
      ...(topicRescueReadResult?.windows ?? [])
      .map((window: JsonObject) => String(window.uri ?? window.repository_path ?? ""))
      .filter(Boolean),
      ...canonicalPacketUris,
    ])]
    const anchorDefinitionUris = [...new Set((anchorDefinitionSupplement?.windows ?? [])
      .map((window: JsonObject) => String(window.uri ?? window.repository_path ?? ""))
      .filter(Boolean))]
    const answerWindows = compactArchitectureEvidenceWindows(
      prioritizeArchitectureEvidenceWindows(
        coverageContract,
        resolved.source_result?.windows ?? [],
        archWindowLimit,
        preferredTopicUris,
        anchorDefinitionUris,
        effectiveRequiredTopics,
      ),
      archWindowLimit,
      archMaxLines,
      effectiveArchBudget,
    )
    const retainedWindowUris = new Set(answerWindows
      .map((window: JsonObject) => String(window.uri ?? window.repository_path ?? "").replace(/\\/g, "/").toLowerCase()))
    const retainedAnchorDefinitionWindows = anchorDefinitionUris.filter((uri: string) =>
      retainedWindowUris.has(uri.replace(/\\/g, "/").toLowerCase()),
    ).length
    const packetArchitectureCoverage = evaluateArchitectureCoverage(coverageContract, answerWindows)
    const packetTopicCoverage = evaluatePacketTopicCoverage(
      (finalBudget.topic_coverage ?? []).map((item: JsonObject) => String(item.topic ?? "")).filter(Boolean),
      answerWindows,
      packetArchitectureCoverage,
    )
    const unresolvedTopics = packetTopicCoverage.unresolved_topics
    const packetProvenHandoffs = new Set(
      (packetArchitectureCoverage.handoffs ?? [])
        .filter((handoff: JsonObject) => handoff.status === "proven")
        .map((handoff: JsonObject) => String(handoff.id)),
    )
    const packetGapClosure = {
      ...gapClosure,
      searches: gapClosure.searches.map((search: JsonObject) => ({
        ...search,
        provisional_closure: search.provisional_closure === true
          && packetProvenHandoffs.has(String(search.handoff)),
      })),
      closed_handoffs: gapClosure.closed_handoffs.filter((handoff: string) => packetProvenHandoffs.has(handoff)),
      remaining_unproven_handoffs: packetArchitectureCoverage.unproven_handoffs,
    }
    const windowHaystack = answerWindows
      .map((w: JsonObject) => `${w.repository_path ?? ""} ${w.content ?? ""}`.toLowerCase())
      .join("\n")
    const packetUnresolvedTopics = new Set(unresolvedTopics)
    const queryOnlyUnresolvedTopics = (() => {
      const componentFallthroughGaps = (args.components ?? [])
        .filter((c) => {
          const p = String(c.path ?? "").trim().toLowerCase()
          const s = String(c.symbol ?? "").trim().toLowerCase()
          return (!p || !windowHaystack.includes(p)) && (!s || !windowHaystack.includes(s))
        })
        .map((c) => `component ${c.path ?? c.symbol}`)
      if (
        unresolvedTopics.length > 0
        || callerRequiredTopics.length > 0
        || coverageContract.architecture_domain !== "generic"
      ) return [...new Set([...unresolvedTopics, ...componentFallthroughGaps])]
      if ((args.components?.length ?? 0) > 0 && componentFallthroughGaps.length > 0) {
        return componentFallthroughGaps
      }
      if ((args.components?.length ?? 0) > 0) return unresolvedTopics
      const uncoveredQuerySymbols = (Array.isArray(selection.query_explicit_symbols) ? selection.query_explicit_symbols : [])
        .map((sym: unknown) => String(sym))
        .filter((sym: string) => !windowHaystack.includes(sym.toLowerCase()))
      const coveredTerms = new Set(Array.isArray(selection.covered_terms) ? selection.covered_terms.map(String) : [])
      const uncoveredTerms = (Array.isArray(selection.query_terms) ? selection.query_terms : [])
        .map((term: unknown) => String(term))
        .filter((term: string) => !coveredTerms.has(term))
        .slice(0, 6)
      if (
        uncoveredQuerySymbols.length > 0
        || Number(selection.term_coverage ?? 1) < 0.6
        || broadSurveyQuery
      ) {
        const gaps = [
          ...uncoveredQuerySymbols.map((sym: string) => `symbol ${sym}`),
          ...uncoveredTerms.map((term: string) => `topic ${term}`),
        ]
        return gaps.length > 0
          ? gaps
          : ["verify remaining requested architectural flows, manifests/tech stack, and cross-file handoffs outside delivered windows"]
      }
      return unresolvedTopics
    })()
    const missingManifests = (repositoryLayout?.manifests ?? [])
      .filter((rel) => !windowHaystack.includes(rel.toLowerCase()))
    const missingSubprojects = (repositoryLayout?.subproject_manifests ?? [])
      .filter((rel) => !windowHaystack.includes(rel.toLowerCase()))
      .sort((left, right) => {
        const uiScore = (rel: string) => /(?:frontend|web|ui|client|tui|tools?|integrations?)/i.test(rel) ? 0 : 1
        return uiScore(left) - uiScore(right) || left.localeCompare(right)
      })
    const missingEntries = (repositoryLayout?.entry_files ?? [])
      .filter((rel) => !windowHaystack.includes(rel.toLowerCase()))
    const effectiveUnresolvedTopicsForDecision = [
      ...queryOnlyUnresolvedTopics,
      ...(missingManifests.length > 0 ? [`verify manifests/config (${missingManifests.slice(0, 5).join(", ")})`] : []),
      ...(missingSubprojects.length > 0 ? [`verify subprojects (${missingSubprojects.slice(0, 5).join(", ")})`] : []),
      ...(missingEntries.length > 0 ? [`verify entrypoints/UI boundaries (${missingEntries.slice(0, 5).join(", ")})`] : []),
    ].filter((item, idx, arr) => arr.indexOf(item) === idx)
    const packetTopicRescue = {
      ...topicRescue,
      remaining_unresolved_clauses: effectiveUnresolvedTopicsForDecision,
      clauses_closed: topicRescue.initial_unresolved_clauses.filter((clause: string) => !packetUnresolvedTopics.has(clause)),
    }
    const flowPartial = coverageContract.end_to_end_closure_required && !packetArchitectureCoverage.closed
    const terminalDecision = architectureTerminalDecision({
      artifactMode: args.artifact_mode === true,
      coverageClosed: !flowPartial,
      unresolvedTopics: effectiveUnresolvedTopicsForDecision,
      routeStatus: resolved.status,
    })
    const architecturePartial = terminalDecision.partial
    const ordinaryTerminal = terminalDecision.ordinary_terminal
    const qualityFloor = architectureQualityFloorDecision({
      requestClosed: !architecturePartial,
      unresolvedTopics: effectiveUnresolvedTopicsForDecision,
      topicCoverage: packetTopicCoverage.topic_coverage,
      unprovenHandoffs: packetArchitectureCoverage.unproven_handoffs,
      verifiedWindowCount: answerWindows.length,
      legacyAgentControls: legacyAgentControlsEnabled(),
    })
    if (ordinaryTerminal) state.discoveryLocked = true
    const terminalStatus = ordinaryTerminal
      ? terminalDecision.status
      : flowPartial ? "ARCHITECTURE_FLOW_PARTIAL" : resolved.status
    const normalizedResolved = ordinaryTerminal
      ? {
          status: terminalStatus,
          original_status: resolved.status,
          discovery_locked: true,
          source_result: {
            windows: answerWindows,
            errors: resolved.source_result?.errors ?? [],
            skipped: resolved.source_result?.skipped ?? [],
            count: answerWindows.length,
          },
          directive: legacyAgentControlsEnabled()
            ? architecturePartial
              ? "PARTIAL_FINAL: return verified evidence and explicit gaps. Do not call another discovery or report tool."
              : "CONTEXT_READY: return the verified architecture context. Do not call another discovery or report tool."
            : retrievalEvidenceDirective(architecturePartial ? "PARTIAL_FINAL" : "CONTEXT_READY"),
        }
      : flowPartial
        ? {
            ...resolved,
            status: "ARCHITECTURE_FLOW_PARTIAL",
            discovery_locked: false,
            context_packet: undefined,
            directive: "The bounded architecture pass did not prove every required stage handoff. Continue only for architecture_coverage missing_stages or unproven_handoffs.",
          }
        : resolved
    const grounded = (resolved.symbol_result?.results ?? [])
      .filter((item: JsonObject) => item.resolved_definition_count === 1)
      .map((item: JsonObject) => item.symbol)
    const groundingRate = selection.selected.length
      ? Math.round((grounded.length / selection.selected.length) * 1000) / 1000
      : 0
    const semanticOutputChars = semanticResult ? JSON.stringify(semanticResult).length : 0
    const gapOutputChars = gapSearches.reduce((total, item) => total + Number(item.output_chars ?? 0), 0)
      + (gapReadResult ? JSON.stringify(gapReadResult).length : 0)
    const resolvedMetrics = selectRetrievalMetrics(resolved, normalizedResolved)
    const remainingFind = Number(finalBudget.remaining?.find ?? resolved._budget?.remaining?.find ?? 0)
    const coverageNextTool = !ordinaryTerminal && flowPartial && !resolved.required_next_tool && remainingFind > 0
      ? "ov_find"
      : ordinaryTerminal ? undefined : resolved.required_next_tool
    const coverageNextInput = coverageNextTool === "ov_find"
      ? {
          root: args.root,
          query: `implementation evidence for ${[
            ...packetArchitectureCoverage.missing_stages,
            ...packetArchitectureCoverage.unproven_handoffs,
          ].join(" ")} concrete read write call handoff`,
          limit: 6,
          min_score: 0.25,
          include_overviews: false,
        }
      : ordinaryTerminal ? undefined : resolved.required_next_input
    const compactSelected = selection.selected.map((candidate: JsonObject) => ({
      name: candidate.name,
      path: candidate.path,
      subsystem: candidate.subsystem,
      covered_stages: candidate.covered_stages,
      origin: candidate.origin,
    }))
    const compactStagePlan = stagePlan
      ? {
          required_stages: stagePlan.required_stages,
          covered_stages: stagePlan.covered_stages,
          uncovered_stages: stagePlan.uncovered_stages,
          candidate_count: stagePlan.candidate_count,
          limit: stagePlan.limit,
        }
      : undefined
    const compactBudget = {
      profile: finalBudget.profile,
      usage: finalBudget.usage,
      topics_without_observed_provenance: packetTopicCoverage.topic_coverage
        .filter((item: JsonObject) => !item.supported)
        .map((item: JsonObject) => item.topic),
      topic_clauses_without_observed_provenance: unresolvedTopics,
      partially_supported_topics: packetTopicCoverage.partially_supported_topics,
      graph_plan_status: finalBudget.graph_plan_status,
      freshness: finalBudget.freshness,
      discovery_locked: ordinaryTerminal,
    }
    const compactTopicCoverage = packetTopicCoverage.topic_coverage.map((item: JsonObject) => ({
      topic: item.topic,
      supported: item.supported,
      partial: item.partial,
      supported_clauses: item.supported_clauses,
      missing_clauses: item.missing_clauses,
    }))
    const staleOverlaySet = getStaleOverlayFileSet(preflight)
    const annotatedAnswerWindows = staleOverlaySet.size > 0
      ? answerWindows.map((w: JsonObject) => {
          const rel = safeRelativeSourcePath(w?.repository_path)
          return rel && staleOverlaySet.has(rel)
            ? { ...w, worktree_overlay: "live-disk-dirty-file" }
            : w
        })
      : answerWindows
    const fileMethodOutlines = graph && annotatedAnswerWindows.length > 0
      ? buildArchitectureFileOutlines(graph, annotatedAnswerWindows, { excludePaths: staleOverlaySet })
      : []
    const coreBackboneMap = largeArchitectureRepo && terminalStatus === "PARTIAL_FINAL"
      ? buildCoreBackboneMap(
          graph,
          new Set(annotatedAnswerWindows.map((w: JsonObject) => String(w.repository_path ?? ""))),
          subprojectRoots,
          10,
        )
      : []
    const secondarySubsystemsSummary = largeArchitectureRepo && terminalStatus === "PARTIAL_FINAL"
      ? buildSecondarySubsystemsSummary(repositoryLayout, graph, subprojectRoots, 10)
      : []
    const answerPacket = {
      source_windows: annotatedAnswerWindows,
      ...(hasRepositoryLayout
        ? { repository_layout: repositoryLayout }
        : {}),
      ...(fileMethodOutlines.length > 0 ? { file_method_outlines: fileMethodOutlines } : {}),
      ...(coreBackboneMap.length > 0 ? { core_backbone_map: coreBackboneMap } : {}),
      ...(secondarySubsystemsSummary.length > 0 ? { secondary_subsystems_summary: secondarySubsystemsSummary } : {}),
      ...architectureClaimBoundary(packetArchitectureCoverage),
      unresolved_topics: effectiveUnresolvedTopicsForDecision,
      partially_supported_topics: packetTopicCoverage.partially_supported_topics,
      topic_coverage: compactTopicCoverage,
      graph_status: {
        available: preflight.available,
        commit_match: preflight.commit_match,
        graph_commit: preflight.graph_commit,
        current_commit: preflight.current_commit,
        freshness: preflight.freshness,
        ...(staleOverlaySet.size > 0 ? { partial_overlay: preflight.partial_overlay } : {}),
        ...(selection.selected.some((item: JsonObject) => item.origin !== "openviking-semantic-rescue")
          && (resolved.graph_selection?.commit_match === true || staleOverlaySet.size > 0)
          ? { use: staleOverlaySet.size > 0 ? "graph-seed-navigation-partial-overlay" : "graph-seed-navigation" }
          : {}),
      },
      limits: {
        missing_stages: packetArchitectureCoverage.missing_stages,
        unproven_handoffs: packetArchitectureCoverage.unproven_handoffs,
        source_errors: resolved.source_result?.errors ?? [],
        source_skipped: resolved.source_result?.skipped ?? [],
      },
    }
    const packet = {
      status: terminalStatus,
      discovery_locked: ordinaryTerminal ? true : normalizedResolved.discovery_locked,
      embedded_tools: ["ov_begin", ...(semanticResult ? ["ov_find"] : []), ...(resolved.executed_tools ?? [])],
      model_round_trips_saved: Number(resolved.model_round_trips_saved ?? 0) + 2,
      anchor_selection: {
        query: args.query,
        candidates_considered: selection.considered,
        selected: compactSelected,
        selected_count: selection.selected.length,
        grounded,
        grounded_count: grounded.length,
        grounding_rate: groundingRate,
        graphify_artifacts: selection.graphify_artifacts,
        cache: selection.cache,
        stage_selections: args.diagnostics ? stageSelections : undefined,
        stage_plan: args.diagnostics ? stagePlan : compactStagePlan,
        query_terms: args.diagnostics ? selection.query_terms : undefined,
        covered_terms: args.diagnostics ? selection.covered_terms : undefined,
        term_coverage: args.diagnostics ? selection.term_coverage : undefined,
        semantic_rescue: {
          triggered: Boolean(semanticResult),
          reason: semanticReason,
          backend_status: semanticResult?.status ?? (semanticResult ? "available" : undefined),
          resources: semanticResult?.count ?? 0,
          candidates: semanticCandidates.length,
          elapsed_ms: semanticElapsed,
        },
        elapsed_ms: selectionElapsed,
        evidence_boundary: "Selected Graphify nodes are routing leads. Only names with one exact OpenViking definition can anchor graph navigation.",
      },
      architecture_coverage_contract: args.diagnostics
        ? {
            ...coverageContract,
            caller_required_topics: callerRequiredTopics,
            effective_required_topics: effectiveRequiredTopics,
          }
        : {
            flow_requested: coverageContract.flow_requested,
            end_to_end_closure_required: coverageContract.end_to_end_closure_required,
            mandatory_stages: coverageContract.mandatory_stages,
            mandatory_handoffs: coverageContract.mandatory_handoffs,
            ignored_requested_handoffs: coverageContract.ignored_requested_handoffs,
            normalized_path_requests: coverageContract.normalized_path_requests,
            caller_required_topics: callerRequiredTopics,
            effective_required_topics: effectiveRequiredTopics,
            added_topics: coverageContract.added_topics,
            capacity_exceeded: coverageContract.capacity_exceeded,
            overflow_topics: coverageContract.overflow_topics,
            evidence_rule: coverageContract.evidence_rule,
          },
      architecture_coverage: packetArchitectureCoverage,
      retrieval_coverage: args.diagnostics ? architectureCoverage : undefined,
      architecture_gap_closure: packetGapClosure.attempted ? packetGapClosure : undefined,
      topic_rescue: packetTopicRescue.attempted ? packetTopicRescue : undefined,
      completion: {
        flow_closed: packetArchitectureCoverage.closed,
        request_closed: !architecturePartial,
      },
      quality_floor: qualityFloor,
      answer_packet: answerPacket,
      context: args.diagnostics ? resolved : undefined,
      retrieval_metrics: {
        stages: args.diagnostics && semanticResult
          ? [{ tool: "ov_find", batch: 0, elapsed_ms: semanticElapsed, output_chars: semanticOutputChars }, ...(resolvedMetrics.stages ?? [])]
          : args.diagnostics ? resolvedMetrics.stages : undefined,
        total_tool_elapsed_ms: Math.round((Number(resolvedMetrics.total_tool_elapsed_ms ?? 0) + semanticElapsed + gapClosure.elapsed_ms) * 10) / 10,
        total_tool_output_chars: Number(resolvedMetrics.total_tool_output_chars ?? 0) + semanticOutputChars + gapOutputChars,
        auto_anchor_candidates_considered: selection.considered,
        auto_anchor_selected: selection.selected.length,
        auto_anchor_grounded: grounded.length,
        auto_anchor_grounding_rate: groundingRate,
        auto_anchor_elapsed_ms: selectionElapsed,
        auto_anchor_cache_hit: selection.cache?.hit === true,
        auto_anchor_cache_layer: selection.cache?.layer,
        semantic_rescue_triggered: Boolean(semanticResult),
        semantic_rescue_candidates: semanticCandidates.length,
        anchor_definition_supplement_windows: anchorDefinitionSupplement?.windows?.length ?? 0,
        retained_anchor_definition_windows: retainedAnchorDefinitionWindows,
        architecture_gap_searches: gapSearches.length,
        architecture_gap_windows: gapReadResult?.windows?.length ?? 0,
        architecture_gap_handoffs_closed: packetGapClosure.closed_handoffs.length,
        architecture_gap_elapsed_ms: gapClosure.elapsed_ms,
        topic_rescue_searches: topicRescueSearches.length,
        topic_rescue_reallocations: topicRescueReallocations.length,
        topic_rescue_windows: topicRescueReadResult?.windows?.length ?? 0,
        topic_rescue_clauses_closed: packetTopicRescue.clauses_closed.length,
        topic_rescue_elapsed_ms: topicRescue.elapsed_ms,
        total_composite_elapsed_ms: Math.round((performance.now() - totalStarted) * 10) / 10,
      },
      required_next_tool: coverageNextTool,
      required_next_input: coverageNextInput,
      directive: ordinaryTerminal && architecturePartial
        ? legacyAgentControlsEnabled()
          ? `PARTIAL_FINAL: stop OpenViking/Graphify discovery. Preserve verified packet evidence, then use ordinary repository tools only for these unresolved required topics before answering: ${unresolvedTopics.join(", ") || "none"}. For stage or flow assertions use only answer_packet.verified_claims; disclose gaps that baseline recovery cannot close.`
          : retrievalEvidenceDirective("PARTIAL_FINAL", `Reuse the source windows. For unresolved relationships search for and read the call or declaration in the current source. Verify runtime flows and subsystem boundaries in source files (do not substitute docs/*.md for source line citations).${fileMethodOutlines.length > 0 ? " Check answer_packet.file_method_outlines for unread core methods deeper inside long delivered files (read or ov_verify those lines directly instead of stopping at file headers)." : ""}${coreBackboneMap.length > 0 ? " Use answer_packet.core_backbone_map for direct parallel native read calls instead of broad glob/grep scans." : ""}${secondarySubsystemsSummary.length > 0 ? " Cover relevant frontend/edge/subproject boundaries in answer_packet.secondary_subsystems_summary when describing repository subsystems." : ""}${staleOverlaySet.size > 0 ? ` Graph runs in partial_overlay over committed topology; dirty worktree files (${[...staleOverlaySet].slice(0, 5).join(", ")}) are overlaid with live disk reads.` : ""} Issue multiple independent native read/grep calls in parallel in the same turn, or ov_verify for a known range. Do not start ov_retrieve_symbol_context in this closed discovery pass.`)
        : ordinaryTerminal
          ? legacyAgentControlsEnabled()
            ? "CONTEXT_READY: for stage or flow assertions use only answer_packet.verified_claims; ground other architecture claims in answer_packet.source_windows, label inference_only_claims, and never state forbidden_flow_claims as established flow. Do not call another discovery or report tool."
            : retrievalEvidenceDirective("CONTEXT_READY", `verified_claims, inference_only_claims, and forbidden_flow_claims describe this packet's evidence boundary, not restrictions on independently verified source.${fileMethodOutlines.length > 0 ? " Check answer_packet.file_method_outlines for unread core methods deeper inside long delivered files (read or ov_verify those lines directly instead of stopping at file headers)." : ""}${staleOverlaySet.size > 0 ? ` Graph runs in partial_overlay over committed topology; dirty worktree files (${[...staleOverlaySet].slice(0, 5).join(", ")}) are overlaid with live disk reads.` : ""}`)
          : flowPartial
            ? `FLOW_CLOSURE_REQUIRED: missing stages ${packetArchitectureCoverage.missing_stages.join(", ") || "none"}; unproven handoffs ${packetArchitectureCoverage.unproven_handoffs.join(", ") || "none"}. Follow only required_next_tool, or report these explicit limits when no next tool is available.`
        : coverageContract.added_topics.length
          ? `FLOW_CLOSURE_PROVEN: added and verified atomic stages ${coverageContract.added_topics.join(", ")}. ${normalizedResolved.directive ?? "Return the verified architecture context."}`
          : normalizedResolved.directive,
      _budget: args.diagnostics ? finalBudget : compactBudget,
    }
    const agentPacket = args.diagnostics ? packet : {
      status: packet.status,
      discovery_locked: packet.discovery_locked,
      completion: packet.completion,
      quality_floor: packet.quality_floor,
      answer_packet: {
        source_windows: answerPacket.source_windows,
        ...(answerPacket.repository_layout ? { repository_layout: answerPacket.repository_layout } : {}),
        ...(answerPacket.file_method_outlines ? { file_method_outlines: answerPacket.file_method_outlines } : {}),
        ...(answerPacket.core_backbone_map ? { core_backbone_map: answerPacket.core_backbone_map } : {}),
        ...(answerPacket.secondary_subsystems_summary ? { secondary_subsystems_summary: answerPacket.secondary_subsystems_summary } : {}),
        verified_claims: answerPacket.verified_claims,
        inference_only_claims: answerPacket.inference_only_claims,
        forbidden_flow_claims: answerPacket.forbidden_flow_claims,
        unresolved_topics: qualityFloor.recovery_scope,
        unresolved_clauses: qualityFloor.unresolved_clauses,
        partially_supported_topics: answerPacket.partially_supported_topics,
        graph_status: answerPacket.graph_status,
        limits: answerPacket.limits,
      },
      required_next_tool: packet.required_next_tool,
      required_next_input: packet.required_next_input,
      directive: packet.directive,
    }
    const requestedBudget = effectiveArchBudget
    return compact(architectureOutputBudget(agentPacket, requestedBudget))
  },
})

export const prepare_change_impact = tool({
  description: "Start a focused change-impact session, resolve known symbols, run the selected graph/native plan, and return verified evidence IDs in one Agent call.",
  args: {
    root: tool.schema.string().describe(sourceRootDescription),
    symbols: tool.schema.array(tool.schema.string().min(1)).min(1).max(4),
    profile: tool.schema.enum(["auto", "compact", "balanced", "broad"]).default("auto"),
    graph_mode: tool.schema.enum(["auto", "off", "required"]).default("auto"),
    routing_objective: tool.schema.enum(["balanced", "speed", "token", "accuracy"]).default("balanced"),
    startup_mode: tool.schema.enum(["fast", "manual"]).default("fast"),
    required_topics: tool.schema.array(tool.schema.string().min(2)).min(1).max(12),
    per_symbol_limit: tool.schema.number().int().min(1).max(6).default(2),
    max_total_per_symbol: tool.schema.number().int().min(4).max(12).default(8),
  },
  async execute(args, context) {
    const started = parseToolOutput(await begin.execute({
      task: "change-impact",
      profile: args.profile ?? "auto",
      graph_mode: args.graph_mode ?? "auto",
      routing_objective: args.routing_objective ?? "balanced",
      startup_mode: args.startup_mode ?? "fast",
      required_topics: args.required_topics,
      required_inventories: [],
      root: args.root,
    }, context))
    if (started.started !== true) {
      return compact({
        status: "PREPARE_FAILED",
        started: false,
        reason: started.reason,
        directive: "Use the existing session state; do not attempt to reset consumed budget.",
      })
    }
    const onboardingGate = repositoryOnboardingGate(started)
    if (onboardingGate) return onboardingGate

    const resolved = parseToolOutput(await resolve_symbol_context.execute({
      root: args.root,
      symbols: args.symbols,
      per_symbol_limit: args.per_symbol_limit ?? 2,
      max_total_per_symbol: args.max_total_per_symbol ?? 8,
    }, context))
    const state = getState(context)
    const evidence = evidenceIdLedger(state, 24)
    const ready = resolved.status === "FINALIZE_NOW" && state.requiredInventories.length === 0
    const finalizationPacket = ready
      ? {
          coverage: ["definition", "relationship", "test"],
          required_topics: state.requiredTopics,
          evidence,
          directive: "Use evidence IDs in claim locations, topic_evidence locations, and draft citations; call ov_submit_report next.",
        }
      : resolved.finalization_packet
    return compact({
      status: ready ? "READY_FOR_REPORT_SUBMIT" : resolved.status,
      embedded_tools: ["ov_begin", ...(resolved.executed_tools ?? [])],
      model_round_trips_saved: Number(resolved.model_round_trips_saved ?? 0) + 1,
      session: {
        task: "change-impact",
        profile: state.profile,
        graph_mode: state.graphMode,
        routing_objective: state.routingObjective,
        startup_mode: state.startupMode,
        startup_completed: started.startup?.completed === true,
        startup_elapsed_ms: started.startup?.parallel_elapsed_ms,
      },
      context: {
        ...resolved,
        finalization_packet: finalizationPacket,
        required_next_tool: ready ? "ov_submit_report" : resolved.required_next_tool,
        directive: ready
          ? "Verified source covers the declared topics. Draft once with evidence IDs and call ov_submit_report; do not call another discovery tool."
          : resolved.directive,
      },
      required_next_tool: ready ? "ov_submit_report" : resolved.required_next_tool,
      evidence,
      directive: ready
        ? "READY_FOR_REPORT_SUBMIT: create at least four grounded claims and one complete draft, cite [E1]-style IDs, then call ov_submit_report once."
        : "The atomic path did not reach closure. Follow context.required_next_tool using the existing diagnostic tools.",
    })
  },
})

export const submit_report = tool({
  description: "Atomically finalize focused change-impact evidence and validate one report draft. Evidence IDs expand only to observed source citations.",
  args: {
    claims: tool.schema
      .array(
        tool.schema.object({
          claim: tool.schema.string().min(3),
          evidence_types: tool.schema.array(tool.schema.enum(EVIDENCE_TYPES)).min(1).max(5),
          locations: tool.schema.array(tool.schema.string()).min(1).max(5),
        }),
      )
      .min(4)
      .max(20),
    topic_evidence: tool.schema
      .array(
        tool.schema.object({
          topic: tool.schema.string().min(2),
          locations: tool.schema.array(tool.schema.string()).min(1).max(5),
        }),
      )
      .max(12)
      .default([]),
    draft: tool.schema.string().min(1).describe("Complete report using [E1]-style evidence IDs or full observed citations"),
  },
  async execute(args, context) {
    const state = getState(context)
    if (state.task !== "change-impact" || state.requiredInventories.length > 0 || !state.discoveryLocked) {
      return compact({
        passed: false,
        evidence_finalized: false,
        status: "ATOMIC_SUBMIT_UNAVAILABLE",
        reason: state.task !== "change-impact"
          ? "atomic submit supports change-impact only"
          : state.requiredInventories.length
            ? "declared exact inventories require the standard finalization path"
            : "source discovery has not reached FINALIZE_NOW",
        directive: "Use ov_finalize_evidence and ov_validate_report separately.",
      })
    }
    const evidence = evidenceIdLedger(state, 24)
    const draftExpansion = expandEvidenceIdsInDraft(String(args.draft), evidence)
    const expandedClaims = args.claims.map((claim) => {
      const expanded = expandEvidenceLocations(claim.locations, evidence)
      return { ...claim, locations: expanded.locations, unknown_ids: expanded.unknown_ids }
    })
    const expandedTopics = (args.topic_evidence ?? []).map((topic) => {
      const expanded = expandEvidenceLocations(topic.locations, evidence)
      return { ...topic, locations: expanded.locations, unknown_ids: expanded.unknown_ids }
    })
    const unknownEvidenceIds = [...new Set([
      ...draftExpansion.unknown_ids,
      ...expandedClaims.flatMap((claim) => claim.unknown_ids),
      ...expandedTopics.flatMap((topic) => topic.unknown_ids),
    ])]
    if (unknownEvidenceIds.length) {
      return compact({
        passed: false,
        evidence_finalized: false,
        status: "UNKNOWN_EVIDENCE_IDS",
        unknown_evidence_ids: unknownEvidenceIds,
        available_evidence_ids: evidence.map((item) => item.id),
        directive: "Replace only the unknown IDs with IDs returned by ov_prepare_change_impact, then retry ov_submit_report.",
      })
    }
    const finalization = parseToolOutput(await finalize_evidence.execute({
      claims: expandedClaims.map(({ unknown_ids: _unknownIds, ...claim }) => claim),
      coverage: ["definition", "relationship", "test"],
      topic_evidence: expandedTopics.map(({ unknown_ids: _unknownIds, ...topic }) => topic),
      gaps: [],
      gap_details: [],
      inventories: [],
    }, context))
    if (finalization.passed !== true) {
      return compact({
        passed: false,
        evidence_finalized: false,
        status: "EVIDENCE_REJECTED",
        internal_tools: ["ov_finalize_evidence"],
        failures: finalization.failures,
        missing_topics: finalization.missing_topics,
        unsupported_coverage: finalization.coverage_evidence_counts,
        directive: "Resolve only the returned evidence failures, then retry the standard closure path.",
      })
    }
    const report = parseToolOutput(await validate_report.execute({ draft: draftExpansion.draft }, context))
    return compact({
      ...report,
      evidence_finalized: true,
      internal_tools: ["ov_finalize_evidence", "ov_validate_report"],
      model_round_trips_saved: 1,
      evidence_id_rewrites: draftExpansion.rewrites.length ? draftExpansion.rewrites : undefined,
    })
  },
})

export const freshness = tool({
  description: "Compare the current Git commit with SOURCE_CONTEXT_META.json in an OpenViking native source index.",
  args: {
    root: tool.schema.string().default("").describe(sourceRootDescription + "; omit to reuse session root or inspect the repository"),
  },
  async execute(args, context) {
    let resolvedRoot = args.root ?? ""
    if (!resolvedRoot) {
      const existingState = sessions.get(sessionID(context))
      if (existingState?.sourceRoot) {
        resolvedRoot = existingState.sourceRoot
      } else {
        const inspected = parseToolOutput(await index_repository.execute({
          action: "inspect", root: DEFAULT_ROOT, wait_timeout_seconds: 600, confirm_external_processing: false,
        }, context))
        if (inspected.status !== "INDEX_PRESENT") return compact({ ...inspected, route_stage: "index-inspection" })
        resolvedRoot = String(inspected.root)
      }
    }
    bindRoot(context, resolvedRoot)
    const state = getState(context)
    if (state.startupFreshness?.root === resolvedRoot) {
      return compact({ ...state.startupFreshness, cached_from: "ov_begin", charged: 0, directive: "Continue to ov_symbols; do not repeat freshness checks." })
    }
    const snapshot = await freshnessSnapshot(resolvedRoot, context)
    state.startupFreshness = snapshot
    state.fresh = snapshot.fresh === true
    return compact(snapshot)
  },
})

export const verify = tool({
  description: "Read bounded current source by line range or literal within a known file, regardless of index freshness. Batch related ranges or literals in items.",
  args: {
    context_lines: tool.schema.number().int().min(0).max(200).optional()
      .describe("Optional top-level compatibility field ignored when items specify explicit start/end ranges or per-item context_lines"),
    items: tool.schema
      .array(
        tool.schema.union([
          tool.schema.object({
            path: tool.schema.string().describe("Repository-relative file path"),
            start: tool.schema.number().int().min(1).default(1).describe("First one-based line (defaults to 1)"),
            end: tool.schema.number().int().min(1).optional().describe("Last one-based line (defaults to start + 79)"),
            context_lines: tool.schema.number().int().min(0).max(200).optional().describe("Optional compatibility field ignored for explicit start/end ranges"),
          }).strict(),
          tool.schema.object({
            path: tool.schema.string().describe("Known repository-relative file path"),
            literal: tool.schema.string().min(1).max(240).describe("Case-sensitive substring on one source line"),
            context_lines: tool.schema.number().int().min(0).max(200).default(3).describe("Lines around literal match (values >12 are clamped to 12)"),
            limit: tool.schema.number().int().min(1).max(20).default(3),
          }).strict(),
          tool.schema.object({
            path: tool.schema.string().describe("Repository-relative file path"),
            start: tool.schema.number().int().min(1).describe("First one-based line for explicit range (takes precedence over optional literal)"),
            end: tool.schema.number().int().min(1).optional().describe("Last one-based line (defaults to start + 79)"),
            literal: tool.schema.string().min(1).max(240).describe("Optional compatibility literal ignored when explicit start/end range is provided"),
            context_lines: tool.schema.number().int().min(0).max(200).optional().describe("Optional compatibility field ignored for explicit start/end ranges"),
            limit: tool.schema.number().int().min(1).max(20).optional().describe("Optional compatibility field ignored for explicit start/end ranges"),
          }).strict(),
        ]),
      )
      .min(1)
      .max(12),
  },
  async execute(args, context) {
    const routingGate = discoveryRoutingGate(context, "ov_verify")
    if (routingGate) return routingGate
    const worktree = path.resolve(context.worktree)
    // Freshness and observed ranges describe an earlier read, not the file at
    // this verification request. Edits/deletions may occur within a session.
    const skipped = []
    const literalSources = new Map<string, Promise<string[] | undefined>>()
    const literalResults = []
    const stateBefore = getState(context)
    const verifyLimit = limitsForState(stateBefore).verify
    if (
      !stateBefore.artifactMode
      && !legacyAgentControlsEnabled()
      && !stateBefore.finalized
      && stateBefore.usage.verify >= verifyLimit
    ) {
      return compact({
        status: "VERIFY_BUDGET_EXHAUSTED",
        executed: false,
        next_action: "switch_to_native_read",
        files: [],
        errors: [],
        requested_items: args.items.slice(0, 8),
        directive: `OpenViking verify budget (${stateBefore.usage.verify}/${verifyLimit}, profile=${stateBefore.profile}) is exhausted for this session. Immediately switch to parallel native read/grep calls on requested_items in the next turn; do not call ov_verify again.`,
        _budget: noChargeBudget(stateBefore, "verify"),
      })
    }
    const budget = consumeBudget(context, "verify")
    let remainingLines = 400
    const files = []
    const errors = []
    const executableItems = []
    const acceptedItems = args.items.slice(0, 8)
    for (const overflow of args.items.slice(8)) {
      skipped.push({ path: overflow.path, reason: "8-item batch limit clamped" })
    }
    for (const item of acceptedItems) {
      if (!("literal" in item) || ("start" in item && typeof item.start === "number")) {
        const start = ("start" in item && typeof item.start === "number") ? item.start : 1
        const end = ("end" in item && typeof item.end === "number") ? item.end : (start + 79)
        executableItems.push({ path: item.path, start, end })
        continue
      }
      if (!literalSources.has(item.path)) {
        literalSources.set(item.path, readWorktreeSource(item.path, worktree, 1024 * 1024)
          .then(source => source && !source.content.includes("\x00") ? splitSourceLines(source.content) : undefined))
      }
      const lines = await literalSources.get(item.path)
      if (!lines) {
        errors.push({ path: item.path, literal: item.literal, error: "current source unavailable within the file scope" })
        continue
      }
      const effectiveLimit = Math.min(6, Math.max(1, item.limit ?? 3))
      const effectiveContextLines = Math.min(12, Math.max(0, item.context_lines ?? 3))
      const matches = []
      for (let index = 0; index < lines.length && matches.length <= effectiveLimit; index++) {
        if (lines[index].includes(item.literal)) matches.push(index + 1)
      }
      const result = { path: item.path, literal: item.literal, match_limit_reached: matches.length > effectiveLimit, returned_matches: [] as number[] }
      literalResults.push(result)
      for (const line of matches.slice(0, effectiveLimit)) {
        executableItems.push({
          path: item.path, start: Math.max(1, line - effectiveContextLines), end: Math.min(lines.length, line + effectiveContextLines),
          lines, match_line: line, literalResult: result,
        })
      }
    }
    for (const item of executableItems) {
      if (item.end < item.start) {
        errors.push({ path: item.path, error: "end is before start" })
        continue
      }
      if (remainingLines <= 0) {
        skipped.push({ path: item.path, reason: "400-line total limit reached" })
        continue
      }
      const requested = item.end - item.start + 1
      const granted = Math.min(requested, 220, remainingLines)

      const resolved = path.resolve(worktree, item.path)
      if (resolved !== worktree && !resolved.startsWith(`${worktree}${path.sep}`)) {
        errors.push({ path: item.path, error: "path escapes worktree" })
        continue
      }
      let lines: string[]
      if ("lines" in item && item.lines) {
        lines = item.lines
      } else {
        const file = Bun.file(resolved)
        if (!(await file.exists())) {
          errors.push({ path: item.path, error: "file not found" })
          continue
        }
        lines = splitSourceLines(await file.text())
      }
      if (item.start > lines.length) {
        errors.push({ path: item.path, error: "start is beyond end of file", total_lines: lines.length })
        continue
      }
      const start = item.start
      const end = Math.min(item.start + granted - 1, lines.length)
      if ("match_line" in item && item.match_line && item.match_line > end) {
        skipped.push({ path: item.path, line: item.match_line, reason: "remaining line limit cannot include the match" })
        continue
      }
      remainingLines -= Math.max(0, end - start + 1)
      files.push({
        path: item.path,
        requested_range: { start: item.start, end: item.end },
        returned_range: { start, end },
        start,
        end,
        total_lines: lines.length,
        evidence_type: "local-verification",
        eof: end >= lines.length,
        ...("match_line" in item && item.match_line ? { match_line: item.match_line, literal: item.literalResult.literal } : {}),
        truncated: end < Math.min(item.end, lines.length),
        remaining_requested_lines: Math.max(0, Math.min(item.end, lines.length) - end),
        next_window: end < Math.min(item.end, lines.length)
          ? { start: end + 1, end: Math.min(item.end, end + 220) }
          : null,
        content: lines
          .slice(start - 1, end)
          .map((line: string, index: number) => `${start + index}: ${line}`)
          .join("\n"),
      })
      if ("literalResult" in item && item.literalResult) item.literalResult.returned_matches.push(item.match_line)
      recordEvidence(context, [{ path: item.path, start, end }], files[files.length - 1].content)
    }
    if (!files.length) refundBudget(context, "verify")
    const state = getState(context)
    const truncatedRanges = files
      .filter((f) => f.truncated && f.next_window)
      .map((f) => ({
        path: f.path,
        unread_range: `${f.next_window.start}-${Math.min(f.requested_range.end, f.total_lines)}`,
        remaining_lines: f.remaining_requested_lines,
      }))
    return compact({
      files,
      errors,
      skipped,
      count: files.length,
      ...(literalResults.length ? { literal_results: literalResults } : {}),
      ...(truncatedRanges.length ? {
        truncated_ranges: truncatedRanges,
        directive: `VERIFY_TRUNCATED: ${truncatedRanges.map((t) => `${t.path}:${t.unread_range} (${t.remaining_lines} lines unread)`).join(", ")}. Read or ov_verify the unread tail before drawing conclusions on truncated sections.`,
      } : {}),
      _budget: files.length
        ? budget
        : { ...budget, charged: 0, used: state.usage.verify, remaining: PROFILE_LIMITS[state.profile].verify - state.usage.verify },
    })
  },
})

export const local_search = tool({
  description: "Bounded literal search of tracked/non-ignored untracked files for negative-claim checks after OpenViking search.",
  args: {
    patterns: tool.schema.array(tool.schema.string().min(1)).min(1).max(4),
    paths: tool.schema.array(tool.schema.string()).min(1).max(8).default(["."]),
    limit: tool.schema.number().int().min(1).max(20).default(20),
  },
  async execute(args, context) {
    const routingGate = discoveryRoutingGate(context, "ov_local_search")
    if (routingGate) return routingGate
    const budget = consumeBudget(context, "local_search")
    for (const pattern of args.patterns) recordSearch(context, pattern)
    const searchPaths = args.paths?.length ? args.paths : ["."]
    const limit = Math.min(args.limit ?? 20, 20)
    const matches: JsonObject[] = []
    const skippedUntracked: JsonObject[] = []
    const maxUntrackedFiles = 100
    const maxUntrackedFileBytes = 1_000_000
    const maxUntrackedTotalBytes = 4_000_000
    try {
      const untrackedProc = Bun.spawn(
        ["git", "-C", context.worktree, "ls-files", "--others", "--exclude-standard", "-z", "--", ...searchPaths],
        { stdout: "pipe", stderr: "pipe" },
      )
      const [untrackedOutput, untrackedError, untrackedExit] = await Promise.all([
        new Response(untrackedProc.stdout).text(),
        new Response(untrackedProc.stderr).text(),
        untrackedProc.exited,
      ])
      if (untrackedExit !== 0) throw new Error(`git ls-files failed: ${untrackedError.trim()}`)
      const allUntracked = untrackedOutput
        .split("\0")
        .filter(Boolean)
        .filter((file) => !FRESHNESS_IGNORE.some((prefix) => file === prefix.replace(/\/$/, "") || file.startsWith(prefix)))
      const selectedUntracked = allUntracked.slice(0, maxUntrackedFiles)
      for (const file of allUntracked.slice(maxUntrackedFiles)) {
        skippedUntracked.push({ path: file, reason: `${maxUntrackedFiles}-file untracked scan limit reached` })
      }

      const untrackedContents = new Map<string, string>()
      let untrackedBytes = 0
      const worktree = path.resolve(context.worktree)
      for (const relative of selectedUntracked) {
        const resolved = path.resolve(worktree, relative)
        if (resolved !== worktree && !resolved.startsWith(`${worktree}${path.sep}`)) {
          skippedUntracked.push({ path: relative, reason: "path escapes worktree" })
          continue
        }
        const stat = await lstat(resolved)
        if (!stat.isFile()) {
          skippedUntracked.push({ path: relative, reason: "not a regular file" })
          continue
        }
        if (stat.size > maxUntrackedFileBytes) {
          skippedUntracked.push({ path: relative, reason: `${maxUntrackedFileBytes}-byte file limit exceeded` })
          continue
        }
        if (untrackedBytes + stat.size > maxUntrackedTotalBytes) {
          skippedUntracked.push({ path: relative, reason: `${maxUntrackedTotalBytes}-byte total limit exceeded` })
          continue
        }
        untrackedBytes += stat.size
        untrackedContents.set(relative, await Bun.file(resolved).text())
      }

      for (const pattern of args.patterns) {
        const proc = Bun.spawn(
          ["git", "-C", context.worktree, "grep", "-n", "-F", "-e", pattern, "--", ...searchPaths],
          { stdout: "pipe", stderr: "pipe" },
        )
        const [stdout, stderr, exitCode] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ])
        if (exitCode !== 0 && exitCode !== 1) throw new Error(`git grep failed: ${stderr.trim()}`)
        for (const line of stdout.split(/\r?\n/)) {
          if (!line) continue
          const match = line.match(/^(.+?):(\d+):(.*)$/)
          matches.push(
            match
              ? { pattern, path: match[1], line: Number(match[2]), content: match[3].slice(0, 240), source: "tracked" }
              : { pattern, content: line.slice(0, 240), source: "tracked" },
          )
          if (matches.length >= limit) break
        }
        if (matches.length >= limit) break
        for (const [relative, content] of untrackedContents) {
          const lines = splitSourceLines(content)
          for (let index = 0; index < lines.length; index += 1) {
            if (!lines[index].includes(pattern)) continue
            matches.push({
              pattern,
              path: relative,
              line: index + 1,
              content: lines[index].slice(0, 240),
              source: "untracked",
            })
            if (matches.length >= limit) break
          }
          if (matches.length >= limit) break
        }
        if (matches.length >= limit) break
      }
      for (const match of matches) {
        recordEvidence(context, [{ path: match.path, line: match.line }], match.pattern)
      }
      return compact({
        patterns: args.patterns,
        paths: searchPaths,
        matches,
        count: matches.length,
        search_scope: "tracked-and-nonignored-untracked-files",
        untracked_files_discovered: allUntracked.length,
        untracked_files_searched: untrackedContents.size,
        untracked_bytes_searched: untrackedBytes,
        skipped_untracked: skippedUntracked.slice(0, 20),
        scope_complete: skippedUntracked.length === 0,
        directive: skippedUntracked.length
          ? "The untracked-file scope was bounded. Report skipped_untracked and do not claim repository-wide absence."
          : "The requested tracked and non-ignored untracked path scope was searched.",
        _budget: budget,
      })
    } catch (error) {
      refundBudget(context, "local_search")
      throw error
    }
  },
})
