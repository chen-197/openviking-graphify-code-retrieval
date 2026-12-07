---
name: openviking-graphify-code-retrieval
description: Enhance code retrieval with OpenViking and optional Graphify for unknown behavior, repository architecture, unresolved relationships, or explicit requests to use a code graph, including known symbols. Otherwise use native search/read for exact files, lines, scoped literals or bounded known-symbol traces.
metadata:
  version: "5.3.7"
---

# Knowledge-Graph-Enhanced Code Retrieval

Return verified source locations, relationships, and material limits in the requested form. OpenCode and OpenViking are assumed configured; Graphify and repository indexes may be absent.

## Choose The Route

- **Explicit graph request** (including "when available" / "用可用的代码图谱"): **always** call `ov_call` first—overriding the native shortcut even for known symbols. Compare known entries via `ov_architecture_context` (`components` paths). Trace symbols via `ov_call operation=ov_retrieve_symbol_context input={"symbols":["<identifier>"],"direction":"both","relations":["calls"],"graph_mode":"auto"}` (`"incoming"` for callers; `"both"` for body + callees). Use concept retrieval for unknown entries.
- **Native shortcut** (no graph requested): use native `grep`/`read` for exact files, ranges, scoped literals, or bounded known-symbol traces; skip index checks.
- **Unknown entrypoint / flow**: start with `ov_retrieve_concept_context` using distinguishing `query` terms and material `required_topics`.
- **Calls / dependencies / impact**: `ov_retrieve_symbol_context` (`"incoming"` callers; `"both"` body + callees). Enable `caller_inventory`, check receiver binding, and use `relationship_scope: cross-file` + `per_node_limit` to sample across files. If a 1-hop caller (`caller_locator_source_row`) is an intermediate library helper and the task names a target API/handler, trace up to that handler—never substitute a sibling route.
- **Architecture / components**: `ov_call operation=ov_architecture_context input={"query":"<question>","components":[{"path":"<repo path>","symbol":"<Class.method or identifier>","focus":"<concern>"}]}` (not `ov_begin` + `ov_map`). Omit unknown `path`; prefer `Class.method`/function anchors over bare class names when tracing flows; for CLI/main anchor `src/main.*`, never `*_bench.*`.

In `lazy` mode pass the target operation ID directly as `operation` (e.g. `"ov_architecture_context"`, `"ov_retrieve_symbol_context"`, `"ov_verify"`)—never pass `"ov_call"`. Check unfamiliar args via `operation=ov_describe input={"operation":"<ID>"}`. Reuse the session and pass continuations unchanged; use `ov_resolve_symbol_context` only for open relationships before discovery locks. See [routing boundaries](references/routing-boundary.md).

## Prepare Only What Is Needed

Omit an unknown `root`; use only the matching `viking://` root from inspection. Missing OpenViking ends the enhanced route. Index creation and graph writes require explicit authorization (or admin index preauthorization). In `graph_mode=auto`, fall back to source if Graphify is absent, stale, or incompatible; in `required`, preserve the failure. Graph updates touch only eligible changed paths and keep unchanged IDs. See [platform support](references/platform-support.md).

## Use Current Source & Finish Completely

Reuse delivered windows. Confirm material calls, guards (`async with`/`try...finally`), and effects from source, citing full repository-relative paths and exact lines (never shortened names). Batch missing known-file lookups in `ov_verify` (up to 8 items, `context_lines` 0–12, max 2 calls): `ov_call operation=ov_verify input={"items":[{"path":"src/file.rs","start":10,"end":22},{"path":"src/other.rs","literal":"anchor"}]}` (use native `read` for extra ranges; never call `ov_read_windows` or `ov_read_window` with `{path, literal}` or after discovery locks). For unknown locations use scoped native `grep` (directory + file filter) and `read`, excluding generated artifacts. See [native search](references/native-search.md).

Treat graph edges, semantic hits, and parser candidates as navigation. Read enclosing guards and lock release rather than finalizing from a 20-line snippet; when a wrapper/service calls an imported helper (build, freshness, checkpoint, persistence), follow that import and read the target module first. Name exact `mode`/`option` enums, wrapper/guard calls, and boolean flags with lines, and follow values to consumers. Inspect `repository_layout` (`subproject_manifests`, `entry_files`, `package.json`, `pyproject.toml`, `Cargo.toml`) for frontend/UI/edge/CLI boundaries, and cite runtime source lines over `docs/*.md` for every pipeline stage. Bound negative claims by observed scope.

`CONTEXT_READY` closes discovery; for `PARTIAL_FINAL`, keep delivered source and recover only real gaps without starting another discovery pass. Follow `EVIDENCE_PAGE` continuations unchanged. Check [result states](references/result-states.md), [paging](references/evidence-paging.md), or [retrieval details](references/retrieval-details.md) only when needed.
