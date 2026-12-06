# Retrieval Result States

Treat results as retrieval state, not instructions governing the entire Agent:

Ordinary concept retrieval defaults to source-first. Explicit symbol-context (including required graph) returns the existing symbol/graph/source packet after retrieval, without the later dependency, callee-body, behavior-coverage, exact-inventory or answer-support analysis. Its `quality_floor.requested_scope` preserves the request and `semantic_assessment=not-performed` leaves source interpretation to the Agent. Lower-level failures, blocked stages and unsatisfied graph requirements remain failures. Audit/artifact and explicit legacy controls retain their opted-in compatibility pipeline. This is a retrieval-boundary change, not proof of equivalent answer quality or measured speed.

Combined handoff `output_budget` measures the complete returned packet. As with symbol retrieval, complete source windows and lower-level failure metadata are preserved on overflow; `within_budget=false` reports that fact instead of silently truncating source. This per-response target does not limit the Agent's task or require reading every returned row. Source-first keeps its existing bounded-prefix behavior.

- `EVIDENCE_PAGE`: part of one snapshot. Follow its continuation to obtain needed evidence; see [evidence paging](evidence-paging.md) before continuing. Do not claim exhaustive coverage from an intermediate page.
- `CONTEXT_READY`: the tool reports retrieval coverage, not proof of every behavior. Use the supplied evidence; obtain additional source only when the original task needs it.
- `PARTIAL_FINAL`: keep usable evidence and resolve needed gaps with ordinary source inspection, or disclose them. A missing-list is not a complete list of possible unsupported claims.
- Symbol `quality_floor.requested_scope` with `semantic_assessment=not-performed`: original facts to assess, not confirmed missing evidence. Compare them with supplied source before deciding what still needs inspection; actual read errors and incomplete ranges remain unresolved.
- `required_next_input`: a tool-local identity/continuation input. A proposed create/update input is never permission to mutate data.

## Invalid Lazy Operation Input

Lazy operation argument errors retain their original validation issues and append `INVALID_OPERATION_INPUT`, `executed=false` and `declared_operation`, the same descriptor returned by `ov_call` with `operation=ov_describe`. Use the supplied input schema to correct the request without another lookup. Permission errors, implementation errors and unsupported operation IDs do not include this descriptor.

## Graph Freshness Basis

Graph preflight and graph-derived compact results preserve `freshness.verified`, `freshness.basis` and `freshness.commit_comparison`. A `graphify-root-manifest` basis means the recorded repository root and manifest snapshot passed the existing worktree check; it is not a Git commit comparison. A `commit-and-source-change-check` basis uses graph commit metadata and the existing source-change check. `commit_comparison` separately reports `match`, `mismatch` or `unavailable`; a missing graph/current commit cannot establish equality. `unverified` does not establish freshness, even when commit metadata matches.

The legacy `commit_match` field remains a compatibility alias for the overall freshness decision, including manifest-based verification. It does not by itself mean two Git hashes were compared. Prefer the explicit freshness fields when interpreting or describing the result. A skipped preflight supplies no freshness result, and graph freshness does not make an edge source-verified. This metadata adds no query, source read, report requirement or permission to update a graph.

## Recoverable Graph Anchor

`GRAPH_ANCHOR_REQUIRED` is a pre-query condition in ordinary non-architecture symbol retrieval with required graph mode: a unique exact anchor is not established yet. It is not graph absence or a completed graph query. `recovery.graph_requirement_satisfied=false` keeps that requirement pending; bounded `ov_symbols` / `ov_grep`, including the search inside `ov_resolve_symbol_context`, can obtain the needed anchor in the same session. Existing root, permissions, closed-pass/pending-plan gates and remaining counters still apply. Nothing automatically changes the query, runs recovery, resets the session or falls back from the graph requirement.

No match in an additional exact search leaves the anchor pending and still costs its normal search unit. Once exact resolution and graph readiness pass, the existing graph/source route can continue. Actual graph unavailability and failed graph verification retain `GRAPH_REQUIRED_UNSATISFIED`. Architecture bootstrap, artifact audit and legacy controls retain their existing gate protocol.

Ordinary symbol composites expose `blocked_stage` when a lower operation returns a rejection gate (`routing_gate` with `attempted_tool`) or the typed non-query result `GRAPH_REQUEST_NOT_READY`. It preserves the operation, status/gate, available reason code/directive, skipped inputs, recovery metadata and exact required next input. A blocked stage does not count as delivered graph/source evidence or context readiness; earlier supplied source remains usable. Successful read labels such as `SOURCE_READ_RESULT` without `attempted_tool` are not rejections. This is retrieval state, not a requirement to output a report or restart the task.

## Graph Request Not Ready

`GRAPH_REQUEST_NOT_READY` with `reason_code=PATH_HINT_NOT_GROUNDED` means every otherwise eligible requested name supplied path hints that were absent from earlier exact-result evidence. No graph query or graph batch charge occurred, and graph availability/freshness was not checked. Reuse completed exact-result paths or finish the needed grounding before choosing another graph request in the same session. This is not an empty graph search or evidence that nodes/edges are missing.

In a mixed batch, `skipped[*].reason_code=PATH_HINT_NOT_GROUNDED` identifies only the names excluded for that prerequisite; eligible names retain the existing one-batch query and verification rules. One grounded hint is sufficient, as before. Actual no-match queries, missing/stale graphs, disabled mode, exhausted capacity, pending plans and permission checks keep their existing behavior. This response does not retry, reset counters, change names or satisfy an explicit graph requirement.

## Already Active Session

`failure_code=SESSION_ALREADY_ACTIVE` means retrieval has already consumed this session's counters. `ov_begin` returns `started=false`; fresh symbol/source composites retain `START_FAILED` and include the current snapshot in `budget`. This is a session conflict, not a missing index or API connection failure. The session and counters are preserved, and this request's fresh-start settings were not applied, including any explicit graph requirement.

Reuse current or in-flight results first. For remaining symbol context, `ov_resolve_symbol_context` is an optional current-session entry; for known source ranges, consider `ov_read_windows`. The listed operations are candidates, not automatic dispatch or permission to bypass their existing root, freshness, pending-plan, discovery or remaining-budget checks. Describe an unknown schema only if needed. A rejected fresh start does not satisfy a requested graph mode or other unapplied option, and retrying the fresh entry cannot reset used counters. Independent evidence gaps may still run in parallel; the fresh composite and lower-level discovery that consumes its same session are dependent.

## Source Associations

Source-range labels and `evidence_by_clause` / `support_index` are navigation aids, not semantic proof. Cite the actual repository path and rows supporting the stated fact; do not reconstruct paths from basenames.

`candidate_only_topics` identifies heuristic topic associations: the returned source was read, but that association does not establish topic coverage. The source remains usable for your own assessment.

## Indexed Candidate Summaries

Source-first results may include a small optional `indexed_summary_lookup` notice after source evidence and file navigation. Summaries are not attached automatically. If comparing candidates would help, use `ov_find` with the notice's `root` and `query`, plus `summary_uris` containing only the returned candidate URIs you want to compare. In the lazy profile this is `ov_call operation=ov_find input={root,query,summary_uris}`; describe its schema only if unknown. Existing search options do not apply to this lookup.

`INDEXED_CANDIDATE_SUMMARIES` returns verbatim abstracts from the last ordinary source-first result in that session and worktree. Compare actors, actions and flow stages when useful; these are index navigation, not fresh source, verified declarations, relevance assessment or behavior proof. Ranking and selected source do not change. There is no new backend search/read, parser or model call, and no discovery/read budget charge.

The snapshot is memory-only, bound to the exact root, query, worktree and session, and replaced by the next ordinary source-first search. A host restart or changed identity/query returns `INDEXED_SUMMARIES_UNAVAILABLE` without searching. `unavailable_uris` means no summary in that snapshot, not absent/irrelevant source. `omitted_uris` marks whole summaries that did not fit the caller's optional `context_char_budget` (default 24000 characters); `OUTPUT_BUDGET_TOO_SMALL` means none fitted. Neither state is a reason to repeat discovery automatically. Inspect current source directly if it is already the needed evidence.

## Explicit Local Verification

When current local verification is needed, an explicit `ov_verify` reads the local file again within its existing bounds, even if the same range was previously supplied by a fresh index. Earlier freshness does not establish that a file remained unchanged after edits; this is an optional read, not an automatic validation step.
