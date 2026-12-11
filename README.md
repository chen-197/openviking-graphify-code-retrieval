# OpenViking-Graphify Knowledge-Graph Code Retrieval

[English](README.md) | [简体中文](README_zh_CN.md)

Version: v5.4.5 universal

Release status: formal general-purpose OpenCode SKILL for partial symbol lookup, relationship tracing, subsystem exploration, code-backed questions, and repository architecture. Report audit and validation are optional artifact features.

This package installs a repository-independent OpenCode SKILL for graph-guided code retrieval. Graphify supplies persisted relationship topology; OpenViking verifies selected paths in source. The resulting context answers targeted code questions or supports subsystem and repository architecture analyses without fabricating unverified edges.

> **Evaluation Scope**: Core retrieval benchmarks (`60`-run 3-way blind A/B across 5 repositories + `AC-01` + `AC-02`) were collected on v5.4.4 and apply to the unchanged v5.4.5 retrieval engine (`ov.ts`, `lazy-tool-runtime.ts`, and `SKILL.md`'s `5,035`-char body). The universal release archive contains `46` files; version release notes are maintained separately in [RELEASE-NOTES-V5.4.5.zh-CN.md](RELEASE-NOTES-V5.4.5.zh-CN.md).

## Key Capabilities

- **Lazy & Direct Tool Profiles**: Lightweight `lazy` profile (`ov_call`, with `ov_describe` as an operation) minimizes prompt and tool-catalog footprint while routing across all underlying operations; `retrieval` profile exposes individual `ov_*` tools directly for legacy probes or `artifact_mode` report audits.
- **Graph-Guided Retrieval & Convergence Bridges**: HTTP-first read transport (`ov_cli_spawns = 0`), `(mtimeMs, size)` + in-flight `graph.json` caching (`935.65 ms -> 0.264 ms`), 2-hop incoming caller bridge (`secondHopIncomingCallersBridge`, full `<= 100`-line priority entry handler expansion), cross-file entry caller bridge, and imported sibling `<= 35`-line thin-wrapper penetration with `65+35` head+tail dual-slicing (`computeDelegateHeadTailPlan`, exact middle `unread_range`), zero-I/O peer method indexing (`buildDelegatePeerMethods`), and `220`-line `ov_verify` verification caps.
- **Large-Repo Architecture & Dirty-Worktree `partial_overlay`**: Expands `>= 400`-file architecture surveys to `12` windows × `28` lines / `18,000` chars, filters DTO/util noise via `core_backbone_map` and `secondary_subsystems_summary`, attaches zero-I/O `file_method_outlines` on both main and early component return branches (suppressing pure `*Options/*Dimensions/*Capture` data containers via `OUTLINE_DATA_CONTAINER_SUFFIX`), and enables bounded live-disk `partial_overlay` reads for dirty worktrees (`1..10` dirty code files, stale ratio `<= 25%`) while keeping strict `commit_match` on `ov_graph_repository`.
- **Multi-Language Parsing & Read-Only Safeguards**: Supports Python `ast` + 13 Tree-sitter grammar families + `.vue`/`.svelte` SFC masking + CUDA `.cu`/`.cuh` preflight in `graphify_incremental.py`, Tree-sitter-first `structural_map.py` with zero-dependency lexical fallback, deterministic per-repo isolated namespaces, explicit consent gates (`INDEX_MISSING`, `confirm_repository_write`), API-key isolation, and hard discovery stops (`CONTEXT_READY` / `PARTIAL_FINAL`).
- **Cross-Platform Deployment & Safe Tiered Uninstall**: Universal Windows (`x64`, PowerShell 5.1 & 7+) and Linux/WSL (`x86_64`) deployment and SKILL installers with collision-safe `skill-backups/`, cold-start health probing, zero-token deployment smoke verifiers, and hash-verified tiered uninstallers preserving user-edited files, `.knowledge-graph`, and repositories.

## Why Combine OpenViking + Graphify

| Approach | Best Use Case | Core Strengths | Standalone Limitations |
|---|---|---|---|
| **Native `rg` / `grep` / `read`** | Known file path, exact line range, scoped literal, tiny-repo lookups | Zero warm-up, fast local reads, what-you-see-is-what-you-get | No cross-module relationship topology; broad multi-file questions in large repos cause multi-turn blind searching |
| **LSP Language Servers** | Single-language editor jump-to-definition and type inference | Compiler/type-checker precision | Limited across polyglot repositories, stopped daemons, or global architecture discovery |
| **OpenViking** | Cross-language resource indexing, behavioral vector search, bounded reading | Finds unfamiliar files directly by concept description (`ov_retrieve_concept_context`) | Does not maintain persisted call edges or community clustering graphs |
| **Graphify (Optional)** | Cross-file call chains, subsystem communities, central hub ranking | Supplies cross-file jump paths and architecture candidates via persisted `graph.json` | Static edges are not compiler proofs (`INFERRED` edges are heuristic); syntax errors can corrupt raw extractor runs |
| **This SKILL Control & Parser Layer** | Lazy schema facade, read-only authorization gates, polyglot AST + convergence | Cuts large-repo tokens by half while beating Native accuracy with `0/60` `ov_call` errors | Does not replace runtime unit execution or dynamic reflection/dispatch tracing |

> **Understanding Graphify `INFERRED` edges**: Static analysis encounters polymorphic calls, same-named methods, and dynamic patterns that cannot be strictly resolved like imports; Graphify marks those heuristic connections as `INFERRED`. Graph edges serve strictly as **navigation clues**—never as evidence—until confirmed by reading actual source lines.

## Runtime Architecture & Lazy Profile Design

```mermaid
flowchart LR
    Q["User Code Question"] --> R["SKILL Router<br/>SKILL.md / ov_call"]
    R -->|"Exact path, line range, or narrow local literal"| N["Native Search & Read<br/>grep / glob / read"]
    R -->|"Architecture, cross-file call chain, or unknown concept"| OV["OpenViking Evidence Layer<br/>Semantic Index & Bounded Windows"]
    R -->|"Optional fresh graph snapshot"| GF["Graphify Topology<br/>AC-02 Multi-Lang Preflight & Isolation"]
    R -->|"Structure & AST hints"| AST["Local Structural Parsers<br/>Python AST / 13-Family Tree-sitter / Lexical Fallback"]
    GF --> PLAN["Minimal Source Read Plan<br/>2-Hop Bridge / Thin-Wrapper Head+Tail / File Outlines"]
    AST --> PLAN
    PLAN --> OV
    OV --> WT["Current Worktree & Gates<br/>Git HEAD / ov_verify / partial_overlay"]
    WT --> OUT["Verified Response<br/>CONTEXT_READY or PARTIAL_FINAL + Exact Repo Paths & Lines"]
```

### How `lazy` vs `retrieval` Profiles Work
- **`lazy` profile (recommended: `-ToolProfile lazy` / `OPENVIKING_TOOL_PROFILE=lazy`)**:
  - **What is lazy-loaded?** Tool **JSON Schema documentation**, not retrieval code. Traditional `retrieval` mode injects all individual `ov_*` tool names, descriptions, and schemas into every prompt turn, inflating input tokens and diluting routing focus.
  - **Execution & self-healing**: `opencode-lazy-tools.ts` + `lazy-tool-runtime.ts` register only **`ov_call`**, routing `ov_call({ operation: "ov_xxx", input: { ... } })` across all underlying operations. Unfamiliar arguments are fetched on demand via `ov_describe`; malformed arguments fail `.strict()` validation with `INVALID_OPERATION_INPUT` plus the full `declared_operation` schema for single-turn self-correction.
  - **Permissions & deduplication**: Every `ov_call` still triggers OpenCode's per-operation `context.ask` permission check, `ov_retrieve_symbol_context` applies `deduplicateVerifiedRelationshipPacket` to compress duplicate source slices, and `lazy` stays mutually exclusive with audit tools and `OPENVIKING_AGENT_GUARDS=1`.
- **`retrieval` profile (installer default) & optional guard (`openviking-budget.ts`)**: Exposes individual `ov_*` tools directly for legacy probes or `artifact_mode` report audits. `agent-guards` remain off unless explicitly enabled via `OPENVIKING_AGENT_GUARDS=1` on non-lazy profiles.

## Core Workflow & Control Contracts

### Routing Decision Boundaries & Convergence Bridges
1. **Explicit graph requests take priority**: Whenever a prompt mentions using a code graph (including "when available"), route first through `ov_call` so graph freshness and availability are evaluated cleanly.
2. **Native shortcut**: Exact paths, line ranges, scoped single-file literals, or narrow local traces in small repos bypass OpenViking startup and graph checks via native `grep`/`glob`/`read`.
3. **Unknown entrypoints (`ov_retrieve_concept_context`)**: Chains semantic search, `concept-pages.ts` pagination, read-only `ov_graph_repository`, and initial source windows for prompts containing zero file or symbol names.
4. **Known symbol tracing (`ov_retrieve_symbol_context`)**:
   - Separates `direction: "incoming"` (`caller_inventory: true`) from `direction: "both"` (`relationship_scope: "cross-file"`), plus cross-file entry-caller bridging (`buildCrossFileEntryCallers`).
   - **Controlled 2-hop incoming bridge (`secondHopIncomingCallersBridge`)**: When 1-hop callers stop at a shared library helper (e.g., `parseCallStats -> aggregateFleetReliability`), traverses a 2nd hop along fresh graph edges to the priority entrypoint (`api`/`routes`/`handlers`/`controllers`/`cli`/`main`/`/route.*`) and delivers the complete handler body when `<= 100` lines (`full_enclosing_handler: true`, e.g., `agent-insight` `route.ts:11-60`).
   - **Imported sibling thin-wrapper penetration (`resolveSiblingThinWrapperDelegate`) & 65+35 head+tail dual-slicing (`computeDelegateHeadTailPlan`)**: Ranks same-directory imported helpers by non-structural `out_degree` (`buildImportedSiblingCallees`); when an entrypoint delegates via a `<= 35`-line thin wrapper into a `> 100`-line implementation (`boundedDeclarationEndLine(..., 400)`), delivers **65 head lines + 35 tail lines** with exact `unread_range` plus zero-I/O peer method index (`buildDelegatePeerMethods`, e.g., `SymphonyGraphBuilder.status@168`).
5. **Architecture topology (`ov_architecture_context`)**:
   - Supports optional `focus` with file fallback, mounts canonical `src/main.*` over `*_bench.*` on standard CLI surveys, derives multi-component queries (`deriveComponentsFromQuery`) and `repository_layout` (`subproject_manifests`, `entry_files`), separates noise (`bench/`, `tests/`, `docs/`) from secondary layers (`frontend/`, `tui/`, `tools/`, `deploy/`), deduplicates same-file windows via `prioritizeArchitectureEvidenceWindows`, expands huge repos (`>= 400` source files) to **`12` windows × `28` lines / `18,000` chars (`max_anchors = 8`)**, attaches zero-I/O `core_backbone_map` + `secondary_subsystems_summary` + `file_method_outlines` (on both main and early component return branches, suppressing pure `*Options/*Dimensions/*Capture` data containers), and enables bounded `partial_overlay` live disk reads for dirty worktrees (`1..10` dirty files, stale ratio `<= 25%`).

### Authorization, Soft Closure & Source Evidence Rules
- **Per-repo isolated namespaces**: `ov_index_repository` checks legacy `viking://resources/code-source` for backward compatibility, then resolves deterministic per-repository `viking://resources/code-sources/<slug>-<hash>` roots (`INDEX_PRESENT` / `DEFAULT_ROOT_REDIRECTED`) and never overwrites unowned roots without explicit consent (`INDEX_MISSING` / `OPENVIKING_AUTO_INDEX=1`).
- **Read-only graph contract (`confirm_repository_write`)**: `ov_graph_repository inspect|status` are strictly read-only; `create|update` refuse execution without explicit `confirm_repository_write=true` (`GRAPH_CREATE_CONFIRMATION_REQUIRED` / `GRAPH_UPDATE_CONFIRMATION_REQUIRED`) and fall back safely to `graph_mode=off`.
- **`PARTIAL_FINAL`, `recovery_scope`, import following & post-lock waits**: When evidence is partially grounded, tools emit `PARTIAL_FINAL` to stop broad re-discovery and provide `recovery_scope` for targeted `ov_verify` (`<= 8` items, `220` lines/item, `400` total) or scoped native `read`. Tracing async locks requires reading past `async with` / `try...finally` exit boundaries to verify whether awaits occur inside or outside the lock.

## Multi-Language Parsing & AC-02 Incremental Isolation

```mermaid
flowchart TD
    S["Repository Source Files"] --> PY{"Python (.py / .pyw)"}
    S --> TSG{"13 Tree-Sitter Families + .vue / .svelte"}
    S --> CPP{"C / C++ / CUDA"}
    S --> LEX{".proto / .sql / .graphql / .sh / .ps1 / .tf"}

    PY -->|"python_ast_map.py"| PYAST["Python ast.parse Exact AST & Test Inventories"]
    PY -->|"graphify_incremental.py"| PYERR["ast.parse Syntax Preflight"]

    TSG -->|"structural_map.py (AST-First)"| TSAST["Unified AST: Exact line..end_line, container, Comment/String Stripping"]
    TSG -->|"graphify_incremental.py"| TSERR["root_node.has_error + ERROR/is_missing Node Isolation"]

    CPP -->|"structural_map.py"| CPPAST["tree_sitter_cpp AST + Macro Fallback"]
    CPP -->|"graphify_incremental.py"| CPPBAL["Bracket Balance Ignoring Comments/Strings/R-strings"]

    LEX -->|"structural_map.py"| LEXOUT["Zero-Dependency Lexical Candidates"]
    TSG -.->|"Fallback if tree_sitter absent"| LEXOUT
```

- **`scripts/structural_map.py`**: Tree-sitter-first AST boundaries (`JS/TS/JSX/TSX/MTS/CTS`, `Rust`, `Go`, `Java`, `Kotlin`, `C#`, `PHP`, `Ruby`, `Swift`, `Scala`, `Lua`, `C/C++/CUDA`, plus `.vue`/`.svelte` via `_mask_sfc_to_script()` which replaces HTML templates/CSS with blank lines so `<script>` line numbers stay 100% aligned) with automatic zero-dependency lexical fallback.
- **`scripts/graphify_incremental.py` (AC-02 Isolation)**: Neutralizes `\x00`, catches Python AST errors, intercepts real Tree-sitter `ERROR`/`is_missing` recovery nodes (preventing editor error-recovery from injecting broken graph nodes), checks balanced brackets outside comments/strings/C++ raw strings for C/C++/CUDA (avoiding macro false positives like `SPDLOG_API`), atomically evicts broken/deleted nodes, logs details to `graphify-out/update-errors.jsonl`, prunes `dangling_links_pruned`, and preserves 100% unchanged node IDs.

## SKILL Composition (29 SKILL Files / 46 Release Archive Files)

The standalone SKILL directory (`openviking-graphify-code-retrieval/`) contains **`29` files**, and the full universal distribution ZIP adds `10` root scripts/docs and `7` `runtime/` controllers (**`46` files total**):

| Group | Count | Included Paths | Responsibility |
|---|---:|---|---|
| **SKILL Core Spec & Reference Manuals** | `10` | `openviking-graphify-code-retrieval/SKILL.md` (`5,035` chars)<br>`references/{routing-boundary,platform-support,language-support,native-search,result-states,evidence-paging,retrieval-details,budget-calibration,validation-strategy}.md` | Defines native vs `ov_call` routing boundaries, 4 inline templates, platform/language tiers, state contracts (`CONTEXT_READY` / `PARTIAL_FINAL`), paging, calibration, and blind validation protocol. |
| **Core Runtime, Transports & Multi-Language Parsers** | `15` | `scripts/{ov,query-shape,lazy-tool-runtime,opencode-lazy-tools,opencode-retrieval-tools,opencode-audit-tools,ov-read-transport,concept-pages,agent-guards,openviking-budget}.ts`<br>`scripts/{python_ast_map,structural_map,graphify_incremental}.py`<br>`scripts/ov-code-context.{ps1,sh}` | Implements all 27 operations/facades, isolated per-repo namespaces, `(mtimeMs, size)` graph cache, HTTP-first read transport, Python/Tree-sitter/lexical AST navigation, AC-02 preflight isolation, and optional guards. |
| **SKILL Installers & Uninstallers** | `4` | `scripts/{install,uninstall}-opencode-tools.{ps1,sh}` | Backs up prior SKILL directories (`skill-backups/` with collision-safe suffixes), registers `lazy` or `retrieval` profiles into OpenCode, and safely removes owned tools via SHA-256/`cmp` checks. |
| **Universal Root Docs, Deploy & Verifiers** | `10` | `LICENSE`, `README.md`, `README_zh_CN.md`, `RELEASE-NOTES-V5.4.5.zh-CN.md`, `deploy-{windows.ps1,linux.sh}`, `verify-{windows-deployment.ps1,linux-deployment.sh}`, `uninstall-{windows.ps1,linux.sh}` | End-to-end host deployment, zero-token smoke tests, tiered runtime/data uninstallation, release notes, and bilingual docs. |
| **Background Runtime Controllers** | `7` | `runtime/{openviking-ready,opencode-openviking,openviking-code-runtime}.{ps1,no-ext}` + `runtime/openviking-code-keepalive` | Cross-platform health probing, credential-isolated OpenCode launch, and optional WSL2 background keepalive management. |

## Full Tool Reference (27 Tools & Facades)

In the recommended `lazy` profile (`-ToolProfile lazy`), OpenCode registers **`ov_call`** with `operation=ov_describe` available for parameter lookup while routing across all underlying operations; `retrieval` (`retrieval+audit` with `-EnableAuditTools`) exposes the individual `ov_*` tools directly.

| Tool / Operation | Category | Backend / Data Source | Responsibility | Implementation File |
|---|---|---|---|---|
| `ov_call` | Lazy Facade | `lazy-tool-runtime.ts` + `opencode-lazy-tools.ts` | Unified lazy entrypoint dispatching 23 operations by name with Zod `.strict()` validation and double-nested unwrap protection. | `scripts/lazy-tool-runtime.ts` |
| `ov_describe` | Lazy operation | `lazy-tool-runtime.ts` | Returns exact parameter schema and description for a single operation on demand without bloating every turn. | `scripts/lazy-tool-runtime.ts` |
| `ov_index_repository` | OpenViking | OpenViking CLI + `SOURCE_CONTEXT_META.json` | Inspects index ownership or creates/redirects isolated per-repository namespaces (`INDEX_MISSING` consent gate). | `scripts/ov.ts` |
| `ov_graph_repository` | Graphify | `graph.json` + `graphify_incremental.py` | Always read-only for `inspect`/`status`; `create`/`update` requires `confirm_repository_write=true` with AC-02 preflight. | `scripts/ov.ts` |
| `ov_retrieve_concept_context` | Composite | `concept-pages.ts` + OpenViking + Graphify | One-step fuzzy behavioral discovery combining semantic hits, concept page cache, graph hints, and first source windows. | `scripts/ov.ts` |
| `ov_continue_concept_evidence` | Orchestration | `concept-pages.ts` + `ov-read-transport.ts` | Pages through cached concept-retrieval candidate matches cleanly using opaque cursor tokens. | `scripts/ov.ts` |
| `ov_begin` | Orchestration | OpenViking + Git/worktree + Graphify metadata | Initializes low-level session state, source root, budget profile, graph mode, and fast startup map/freshness checks. | `scripts/ov.ts` |
| `ov_budget` | Orchestration | Session budget ledger | Reports remaining and consumed tool-category and character budgets for the active session. | `scripts/ov.ts` |
| `ov_finalize_evidence` | Orchestration | Session evidence ledger | Validates topic, claim, inventory coverage, and open gaps to close `artifact_mode` discovery. | `scripts/ov.ts` |
| `ov_validate_report` | Orchestration (`audit`) | Closed session evidence | Verifies cited repository paths, line numbers, lengths, and grounded evidence coverage in report artifacts. | `scripts/ov.ts` |
| `ov_submit_report` | Orchestration (`audit`) | `finalize` + `validate` | Atomically finalizes evidence and validates reports in explicit `artifact_mode` workflows. | `scripts/ov.ts` |
| `ov_status` | OpenViking | OpenViking HTTP / CLI `/health` | Reads service health and background task queue status for session diagnostics. | `scripts/ov.ts` |
| `ov_map` | OpenViking | OpenViking HTTP / CLI `ls` | Lists directory and resource trees under configured root and discovery-budget constraints. | `scripts/ov.ts` |
| `ov_grep` | OpenViking | OpenViking literal `grep` | Scoped exact literal search supporting `path`, `include` (`glob` alias), path-traversal guards, and omitted-root reuse. | `scripts/ov.ts` |
| `ov_symbols` | OpenViking + Orchestration | OpenViking exact search | Batch-classifies symbol definitions, imports, usages, and tests for downstream graph or native routing. | `scripts/ov.ts` |
| `ov_graph_neighbors` | Graphify | `graph.json` / `meta.json` | Ranks 1-hop/cross-file graph neighbor candidates for anchored symbols under commit and verification gates. | `scripts/ov.ts` |
| `ov_python_ast` | Local Parser | `python_ast_map.py` (`ast.parse`) | Extracts exact Python declarations, imports, inheritance, call candidates, and complete unit-test inventories. | `scripts/python_ast_map.py` |
| `ov_structural` | Local Parser | `structural_map.py` (Tree-sitter + Lexical) | Tree-sitter-first structural navigation (13 grammar families + `.vue`/`.svelte` SFC) with zero-dependency lexical fallback. | `scripts/structural_map.py` |
| `ov_find` | OpenViking | OpenViking vector search | Recalls semantic resource candidates from behavioral descriptions prior to source-window verification. | `scripts/ov.ts` |
| `ov_read_window` | OpenViking | `ov-read-transport.ts` (HTTP / CLI) | Reads a single bounded canonical source window (up to 120 lines) with range clamping. | `scripts/ov-read-transport.ts` |
| `ov_read_windows` | OpenViking | `ov-read-transport.ts` (HTTP / CLI) | Batch-reads up to 8 source windows, applying live-disk `partial_overlay` reads for dirty worktree files when active. | `scripts/ov-read-transport.ts` |
| `ov_resolve_symbol_context` | Composite | `symbols` + graph/native + `read` | Atomically resolves open symbol sets, selects graph/native plan, and delivers verified windows within an active session. | `scripts/ov.ts` |
| `ov_retrieve_source_window` | Composite | OpenViking `read` + Git freshness | Fast path for known paths/ranges running parallel freshness and window reads; requires `ov_verify` if stale. | `scripts/ov.ts` |
| `ov_retrieve_symbol_context` | Composite | OpenViking + optional Graphify | Traces `incoming`/`both`, `caller_inventory`, 2-hop entry bridges, imported sibling delegates, 65+35 head+tail dual-slices, and zero-I/O peer method indexes. | `scripts/ov.ts` |
| `ov_architecture_context` | Composite | Graphify hubs + repo layout + `query-shape.ts` | Combines subsystem layout, large-repo `18k`-char first-hop expansion, `core_backbone_map`, `secondary_subsystems_summary`, and zero-I/O `file_method_outlines`. | `scripts/ov.ts` |
| `ov_prepare_change_impact` | Composite | OpenViking + optional Graphify | Focuses caller/callee impact analysis around changed symbols and returns verified evidence IDs. | `scripts/ov.ts` |
| `ov_freshness` | Git / Index | Git + `SOURCE_CONTEXT_META.json` | Compares HEAD vs indexed commit and dirty paths, automatically reusing active session root when omitted. | `scripts/ov.ts` |
| `ov_verify` | Local Verification | Current disk worktree | Batch-verifies source ranges on disk (up to `8` items, `220` lines/item, `400` total, `{path, start, end, literal}` compat) and emits `VERIFY_TRUNCATED` / `VERIFY_BUDGET_EXHAUSTED` cleanly. | `scripts/ov.ts` |

*(Count note: `ov_call`, its `ov_describe` operation, and `25` retrieval/diagnostic operations [`ov_index_repository` .. `ov_verify`]; `ov_continue_concept_evidence` is the pagination companion to `ov_retrieve_concept_context`.)*

## Empirical Evaluation

All benchmarks ran in strictly serial, read-only sandboxes (`bash`/`edit`/`write` denied) on `aliyun-token-plan/deepseek-v4.1-flash-1017` across five repositories (`Lumen`, `rich`, `spdlog`, `agent-insight`, `jiuwenswarm`, `46` oracle facts / `177` source anchors per round). Because `v5.4.5` updates only deployment/install/uninstall/startup scripts and documentation (`ov.ts`, `lazy-tool-runtime.ts`, and `SKILL.md`'s `5,035`-char body are identical to `v5.4.4`), it inherits the full verified `v5.4.4` core benchmark results.

### 1. Five-Repo 10-Task × 3-Round 3-Way Blind A/B (`v5.4.4` Core, `-ToolProfile lazy`, `90`-Answer Blind Pool)

```mermaid
xychart-beta
    title "Input Tokens Comparison (k tokens, lower is better)"
    x-axis ["All-10 Native", "All-10 ondemand", "All-10 preload", "Arch-5 Native", "Arch-5 ondemand", "Arch-5 preload"]
    y-axis "Input Tokens (k)" 0 --> 950
    bar [505.1, 254.7, 234.9, 908.5, 427.6, 395.3]
```

| Scope (3-Round Means) | Variant | Blind Score (Mean / Spread) | Input Tokens (Mean / Delta) | Tool Calls (Mean) | Wall Time (Mean / Delta) | True Anchors | `ov_call` Errors |
|---|---|---:|---:|---:|---:|---:|---:|
| **All 10 Tasks** (`46` max) | `No SKILL (Native)` | `42.00` (`91.30%`, `spread 4.0`) | `505,138` | `28.00` | `39.51s` | `487/531` (`91.71%`) | — |
| | **`v5.4.4 ondemand`** | **`43.33`** (`94.20%`, **`+1.33 > Native`**, **`spread 0.5`**) | **`254,698` (`-49.6%`)** | `16.93` (`-39.5%`) | **`39.39s` (`-0.3%`)** | `476/531` (`89.64%`) | **`0 / 30`** |
| | **`v5.4.4 preload`** | **`42.67`** (`92.75%`, **`+0.67 > Native`**, **`spread 0.5`**) | **`234,861` (`-53.5%`)** | `17.70` (`-36.8%`) | **`36.06s` (`-8.7%`)** | `480/531` (`90.40%`) | **`0 / 30`** |
| **Architecture 5** (`25` max) | `No SKILL (Native)` | `24.00` (`96.00%`, `spread 0.0`) | `908,496` | `46.00` | `56.99s` | `237/261` (`90.80%`) | — |
| | **`v5.4.4 ondemand`** | `23.83` (`95.33%`, `spread 0.5`) | **`427,583` (`-52.9%`)** | `27.00` | **`51.61s` (`-9.4%`)** | `212/261` (`81.23%`) | **`0 / 15`** |
| | **`v5.4.4 preload`** | **`24.33`** (`97.33%`, **`+0.33 > Native`**, `spread 0.5`) | **`395,344` (`-56.5%`)** | `29.00` | **`49.81s` (`-12.6%`)** | `216/261` (`82.76%`) | **`0 / 15`** |
| **Local 5** (`21` max) | `No SKILL (Native)` | `18.00` (`85.71%`, `spread 4.0`) | `101,780` | `10.00` | **`22.04s`** | `250/270` (`92.59%`) | — |
| | **`v5.4.4 ondemand`** | **`19.50` (`92.86%`, `+1.50 > Native`, beats Native on all 5 tasks)** | **`81,813` (`-19.6%`)** | `6.87` | `27.17s` | **`264/270` (`97.78% > Native`)** | **`0 / 15`** |
| | **`v5.4.4 preload`** | **`18.33` (`87.30%`, `+0.33 > Native`, `spread 1.0`)** | **`74,377` (`-26.9%`)** | **`6.40`** | `22.32s` (`+1.3%`) | **`264/270` (`97.78% > Native`)** | **`0 / 15`** |

- **Key takeaways (`60 / 60` new runs complete, `0` upstream failures, `0 / 60` `ov_call` errors, `Arch-5` `0` `arch_aux_windows`)**:
  - **Both `ondemand` and `preload` beat `Native` on All-10 blind score with 8× tighter variance**: `ondemand` leads overall at **`43.33 / 46` (`94.20%`)** (`-49.6%` tokens, `39.39s`) and beats Native on **all 5 Local tasks individually** (`19.50` vs `18.00`, `264/270 = 97.78%` anchors, `0/15` tool errors); `preload` leads in speed (**`36.06s` `-8.7%`** All-10, **`49.81s` `-12.6%`** Arch-5) and token savings (**`-53.5%`** All-10, **`-56.5%`** Arch-5) while beating Native on both **`Arch-5` (`24.33` vs `24.00`)** and **`All-10` (`42.67` vs `42.00`)** (`30/30` req-1 `SKILL.md` injection).
  - **Perfect `5.00 [5, 5, 5]` triples & zero errors**: `rich-architecture preload` (`44.01s -27.2%`, `-66.3%` tokens), `agent-insight-architecture ondemand` (`42.93s -34.9%`, `-86.0%` tokens), and `jiuwenswarm-architecture preload` (`75.08s`, `-50.5%` tokens) all achieved `5.00 [5, 5, 5]` across 3 replicates; `jiuwenswarm-local ondemand` scored **`4.67 [4.5, 5, 4.5] > Native 4.50`** (`-43.5%` tokens).

#### Blind Grading Protocol (`46` Oracle Facts)
1. **Score Composition (`46` max)**: Evaluated against frozen per-task `oracle.json` facts (`1` pt each): Local 5 = `21` pts (`Lumen-local` `3`, `rich-local` `3`, `spdlog-local` `5`, `agent-insight-local` `5`, `jiuwenswarm-local` `5`); Arch 5 = `25` pts (`5` each).
2. **3-Tier Fact Grading (`1.0` / `0.5` / `0.0`)**: `1.0` = mechanism/chain, symbols, and verified line numbers match source; `0.5` = partial path or missing condition/wrapper boundary/lines; `0.0` = missing, incorrect, or misattributed path/lines.
3. **9-Answer Shared Blind Pool (`C1..C9`)**: For every task, all 9 outputs (`Native`, `ondemand`, `preload` × 3 rounds) have model/version/tool metadata stripped and are deterministically shuffled (`blind-key.json` isolated) before read-only blind judges inspect real repository source and score each fact.
4. **Read-Only Metering**: `bash`/`edit`/`write` disabled; Input Tokens = sum of `input + cache.read` across turns; Wall Time = full end-to-end execution duration.

### 2. AC-01 Fuzzy Semantic Benchmark (`6` Pairs / `12` Runs, Zero File or Symbol Names in Prompt)

```mermaid
xychart-beta
    title "AC-01 Per-Task Input Tokens: Native vs SKILL (k tokens)"
    x-axis ["rich 213p", "spdlog 152c", "Lumen 48r", "ai OTel 1320t", "ai SSE 1320t", "jiuwen A2UI 1593p"]
    y-axis "Input Tokens (k)" 0 --> 190
    bar [20.3, 63.9, 54.4, 109.0, 138.9, 176.3]
    bar [78.2, 56.2, 130.8, 76.0, 59.7, 49.4]
```

| Task (Repo Size) | Native Tokens | SKILL Tokens | Token Delta | Recall & Citation Precision |
|---|---:|---:|---:|---:|
| `rich` · wide-char folding (`213` py) | `20.3k` | `78.2k` | Small-repo overhead | `4/4` (0 hallucinations) |
| `spdlog` · ringbuffer backtrace (`152` c++) | `63.9k` | `56.2k` | **`-12.0%`** | `5/5` (0 hallucinations) |
| `Lumen` · RAII precision guard (`48` rs) | `54.4k` | `130.8k` | Small-repo overhead | `4/4` (0 hallucinations) |
| `agent-insight` · OTel spool cleanup (`1,320` ts) | `109.0k` | `76.0k` | **`-30.3%`** | `2/2` (0 hallucinations) |
| `agent-insight` · SSE stream dedup (`1,320` ts) | `138.9k` | `59.7k` | **`-57.0%`** | `5/5` (0 hallucinations) |
| `jiuwenswarm` · A2UI block guard (`1,593` py) | `176.3k` | `49.4k` | **`-72.0%`** | `4/4` (0 hallucinations) |
| **Total (6 pairs / 12 runs)** | **`562,796`** (`59` calls) | **`450,313`** (`44` calls) | **`-20.0%` (`-25.4%` calls)** | **`24/24 (100%, 0 hallucinations)`** |

### 3. Multi-Language Parsing & Concurrent Window Microbenchmark

- **AC-02 Multi-Language Parsing & Isolation**: `19/19` valid/broken language syntax preflight checks passed cleanly, **`0/3,326` real-repo false positives** across all 5 repositories, 4-language (`python`, `typescript`, `rust`, `cpp`) + `.vue/.ts` incremental isolation preserved 100% unchanged node IDs with `0` dangling links, and `structural_map.py` measured **`138.1 ms`** Tree-sitter hybrid vs **`112.3 ms`** zero-dependency lexical fallback.
- **Concurrent Window Microbenchmark** (isolated tool-only timing): parallel freshness + window reading reduced 1 / 2 / 5 window median latency from `87.4 / 93.9 / 106.7 ms` to `49.4 / 58.1 / 70.8 ms` (`-43.5%` / `-38.1%` / `-33.6%`).
- **Offline & Regression Test Suite**: `test-v544-release.mjs` **`49/49 PASS`**, `8/8` PowerShell AST parse checks PASS, and `10/10` Linux pure-LF + `bash -n` syntax checks PASS.

## Current Limitations & Future Outlook

### Current Limitations
1. **Tiny-Repository Fixed Workflow Overhead**: On small repositories (`Lumen`, `48` files), native `grep`/`read` completes narrow local lookups in `~14.3s`, whereas loading SKILL and running structured orchestration adds fixed initial latency and prompt overhead (as seen in `Lumen-local` and small-repo `AC-01` runs). Narrow single-file/exact-symbol queries in tiny repositories should stay on the native shortcut.
2. **Static Graph & Dynamic Dispatch Boundaries**: Graphify relationships—especially heuristic `INFERRED` edges—cannot resolve dynamic reflection, dependency injection containers, runtime plugins, monkey-patching, or cross-service HTTP/RPC payloads without inspecting actual source and tests.
3. **Dirty-Worktree `partial_overlay` Scope Ceiling**: `partial_overlay` intentionally caps live worktree overlay to `1..10` modified/untracked code files and `<= 25%` stale ratio. Large branch switches, massive refactors, or stale subtrees exceeding those thresholds still fall back safely to source-only discovery until an authorized incremental update runs.
4. **Architecture Source-Anchor Trade-Off & Single-Model Calibration**: While `v5.4.4` leads `Native` on `All-10` blind score (`43.33` / `42.67` vs `42.00`) and dominates `Local-5` anchors (`97.78%` vs `92.59%`), `Arch-5` exact source-anchor coverage (`81.23%` / `82.76%`) still trails Native's exhaustive whole-file scanning (`90.80%`) as the cost of cutting input tokens by more than half (`-52.9%` / `-56.5%`). Full 60-run empirical tuning is also calibrated primarily on `deepseek-v4.1-flash-1017`.
5. **Host Environment Constraints**: The pinned Linux deployment script (`deploy-linux.sh`) currently targets `x86_64` hosts with an active `systemd --user` session; older Windows PowerShell 5.1 hosts are supported cleanly via hardened `Continue`/$`LASTEXITCODE` wrappers, though PowerShell `7.6 LTS` / `7.7` is cleaner for interactive development.

### Future Outlook
1. **Opt-In Incremental Graph & Index Auto-Refresh**: Provide an opt-in Git hook or background watcher that triggers `graphify_incremental.py` and targeted OpenViking re-indexing after large commits while preserving explicit repository-write consent.
2. **Multi-Model & Cross-Platform Expansion**: Calibrate tool-profile budgets across additional frontier coding models (Claude, GPT, Gemini, Qwen) and extend pinned host deployers to Linux `arm64` and macOS.
3. **Optional Compiler / LSP Bridge**: Add optional opt-in adapters for `rust-analyzer`, `tsserver`, `pyright`, and `clangd` so generics, trait dispatch, and polymorphic call graphs can upgrade static `INFERRED` hints with compiler-grade precision.
4. **Adaptive Tiny-Repo Bypass**: Automatically fast-track tiny repositories (`< ~100` files) into minimal single-shot verification or direct native read plans to eliminate workflow latency overhead.
5. **Diff-to-Test Impact Intelligence**: Expand `ov_python_ast` and `structural_map.py` call graphs into precise diff-to-test-target impact recommendations for Python, TypeScript, Rust, Go, and C++ workflows.

## Plain-Language Glossary (16 Core Terms)

| Term / Mechanism | Plain Explanation | What It Solves / Example |
|---|---|---|
| **`lazy` / `ov_call` / `ov_describe`** | Registers only a single `ov_call` entrypoint; fetches individual tool parameter schemas on demand via `ov_describe` | Eliminates repeating 23 tool schemas every turn; `.strict()` returns `declared_operation` schema for 1-turn self-repair |
| **Graphify & `INFERRED` edges** | Offline static code relationship graph (`graph.json`); `INFERRED` marks heuristic call guesses | Points navigation across files and subsystems; must be verified in source before stating conclusions |
| **OpenViking / Bounded Windows** | `viking://` semantic index + `start..end` sliced reads (`<= 120` lines normal / `<= 220` verify) | Prevents multi-thousand-line files from flooding context while letting semantic search find unnamed features |
| **`worktree` / `HEAD` / `partial_overlay`** | Compares indexed commit with on-disk checkout and `HEAD`; overlays `1..10` dirty files (`<= 25%`) from live disk | Stops stale index line offsets from misleading answers after local edits |
| **`PARTIAL_FINAL` / `CONTEXT_READY`** | `CONTEXT_READY` = complete evidence; `PARTIAL_FINAL` = stop broad search and fill only listed gaps | Prevents infinite re-searching on partial hits and blocks ungrounded guessing |
| **`recovery_scope`** | Explicit gap list returned alongside `PARTIAL_FINAL` | Names missing subsystems or semantic clauses so targeted `read`/`ov_verify` can finish cleanly |
| **2-Hop Incoming Bridge** | Traces 1st-hop library helper callers up a 2nd hop to the HTTP/API/CLI entrypoint | `parseCallStats -> aggregateFleetReliability -> reliability/route.ts:11-60` (full `<= 100`-line handler) |
| **Thin-Wrapper Delegate & 65+35 Slice** | Detects `<= 35`-line forwarding wrappers and delivers 65 head + 35 tail lines of `> 100`-line delegates | `build_graph@553 -> SymphonyGraphBuilder.build` (`259-323` & `500-534`, middle `324-499`, plus `status@168`) |
| **Zero-I/O Method Outlines** | Builds top-5 high-degree core method line outlines from in-memory `graph.json` for long files (`> 120` lines) | Guides follow-up verification on `rich/console.py` / `table.py` / `progress.py` without extra disk reads |
| **Auxiliary Path Downweighting** | Penalizes `bench/`, `tests/`, `docs/` and binds canonical `src/main.*` on CLI queries | Prevents `*_bench.rs` from hijacking `Lumen-architecture` CLI architecture |
| **Read-Only Graph Contract** | `inspect`/`status` never write; `create`/`update` require explicit `confirm_repository_write=true` | Guarantees normal code Q&A never writes `graphify-out/` files uninvited |
| **Tree-Sitter vs Lexical Fallback** | Uses 13-family Tree-sitter AST when installed; falls back cleanly to regex lexical scan if absent | Delivers exact `line..end_line` even in minimal system Python environments |
| **Vue/Svelte SFC Line Masking** | Replaces HTML template & CSS with blank lines in `_mask_sfc_to_script()` before TS/JS AST parsing | Keeps `<script>` error/symbol line numbers 100% aligned with original `.vue`/`.svelte` files |
| **AC-02 Multi-Lang Preflight & Eviction** | Catches Python AST, Tree-sitter `ERROR`/`is_missing`, and C++ bracket errors before updating `graph.json` | Quarantines broken files to `update-errors.jsonl` (`0/3,326` real-repo false positives) |
| **Dangling Link Pruning** | Removes graph edges pointing to deleted or broken quarantined files (`dangling_links_pruned`) | Keeps `graph.json` traversable while leaving unchanged node IDs 100% stable |
| **Oracle Facts / Source Anchors** | Frozen `46` human-verified facts and `177` `path:line` evidence locations scored under `C1..C9` blind pool | Ensures answers are graded objectively on correctness and verified line citations |

## Safe Onboarding, Installation & Configuration

### Installation Mode Selection

| Scenario | Recommended Command | Behavior & Safety Boundary |
|---|---|---|
| Existing OpenViking & OpenCode | SKILL installer with `-ToolProfile lazy` / `OPENVIKING_TOOL_PROFILE=lazy` | Installs SKILL, multi-language scripts, and `ov_call` facade; backs up existing SKILL to `<config>/skill-backups/` |
| Fresh Linux / WSL (`x86_64`) | `bash deploy-linux.sh` + `openviking-server init` | Installs runtime, OpenCode, user systemd units (`autostart disabled`), preserves `ov.conf` and Agent model |
| Fresh Native Windows (`x64`) | `.\deploy-windows.ps1` + `openviking-server.exe init` | Installs venv, OpenCode, and DPAPI-safe scripts without touching user `opencode.jsonc` |

### SKILL-Only Install or Upgrade (`lazy` recommended)

```bash
chmod +x ./openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh
OPENVIKING_TOOL_PROFILE=lazy bash ./openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh
```

```powershell
& .\openviking-graphify-code-retrieval\scripts\install-opencode-tools.ps1 `
  -SkillSource .\openviking-graphify-code-retrieval -ToolProfile lazy
```

Installed structure under `<OPENCODE_CONFIG_DIR>` (`~/.config/opencode/`):

```text
<config>/skills/openviking-graphify-code-retrieval/   # SKILL.md (5,035 chars), references/ (9), scripts/ (19)
<config>/tools/ov.ts                                 # ov_call (lazy) or full direct tools (retrieval)
<config>/tools/ov-read-transport.ts
<config>/tools/concept-pages.ts
<config>/tools/query-shape.ts
<config>/tools/openviking-python-ast.py
<config>/tools/openviking-structural-map.py
<config>/tools/graphify-incremental.py
<config>/plugins/openviking-budget.ts                # inactive unless OPENVIKING_AGENT_GUARDS=1 (non-lazy only)
```

### Optional: Preload `SKILL.md` via OpenCode `instructions`

```jsonc
{
  "instructions": [
    "~/.config/opencode/skills/openviking-graphify-code-retrieval/SKILL.md"
  ]
}
```

- **Recommended default (`ondemand`)**: Highest All-10 blind score (`43.33` vs `42.00`), beats Native on all 5 `Local-5` tasks (`19.50` vs `18.00`, `97.78%` true anchors), `-49.6%` input tokens, `0/30` `ov_errors`, and zero baseline prompt overhead for casual chat.
- **Optional speedup (`preload`)**: Fastest overall (`36.06s` `-8.7%`) and lowest tokens (`-53.5%` All-10, `-56.5%` Arch-5), beating Native on `Arch-5` (`24.33` vs `24.00`) and `All-10` (`42.67` vs `42.00`). Do **not** combine with `permission.skill.<name>: "deny"`.

### Uninstall (Tiered & Reversible)

Default uninstall removes only the SKILL integration and preserves repositories, `.knowledge-graph`, OpenViking indexes/credentials, `skill-backups/`, and user-modified files (`PRESERVED_MODIFIED_OR_SHARED`):

```bash
bash ./uninstall-linux.sh --dry-run
bash ./uninstall-linux.sh
```

```powershell
& .\uninstall-windows.ps1 -WhatIf
& .\uninstall-windows.ps1
```

Add `--remove-runtime` / `-RemoveRuntime` to stop OpenViking and remove `~/.local/share/openviking-venv` and launchers. Destructive index/credential cleanup requires `--purge-data --yes` (Linux) or `-PurgeData -Yes` (Windows).

### Configuration & Budget Profiles

```bash
export OPENVIKING_CLI="$HOME/.local/bin/ov"
export OPENVIKING_SOURCE_ROOT="viking://resources/code-source"
export OPENVIKING_GRAPH_PATH="/absolute/path/graphify-out/graph.json"  # optional override
export OPENVIKING_GRAPH_MODE="auto"                 # auto | off | required
export OPENVIKING_ROUTING_OBJECTIVE="balanced"      # balanced | speed | token | accuracy
export OPENVIKING_STARTUP_MODE="fast"               # fast | manual
```

| profile | map | grep | find | graph | AST | structural | source windows | local verify | local search |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `compact` | 1 | 6 | 1 | 1 | 1 | 1 | 6 | 1 | 1 |
| `balanced` | 1 | 9 | 2 | 1 | 1 | 1 | 9 | 2 | 2 |
| `broad` | 1 | 12 | 3 | 1 | 1 | 1 | 12 | 2 | 2 |

## Evidence Boundary

- OpenViking source windows, parser-backed Python relations, and verified local windows can support claims; Graphify edges, semantic hits, and non-Python structural rows remain navigation candidates until verified in source.
- With `artifact_mode=false`, `CONTEXT_READY`, `FINALIZE_NOW`, or `discovery_locked=true` is a hard discovery stop. Set `artifact_mode=true` only for explicitly requested audited artifacts.

## License

Released under the [MIT License](LICENSE).
