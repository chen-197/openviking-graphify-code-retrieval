# Low-Token Validation Strategy

Use the smallest validation stage that can detect the risk introduced by the change. Do not rerun every model arm after documentation, parser, query-guard, or report-validator changes.

## Stages

| Stage | Model runs | Use when |
|---|---:|---|
| Local | 0 | Every edit: unit tests, deterministic tool probes, saved-trace evaluation, credential scan, package validation |
| Smoke | 1 per affected path | A tool contract or Agent-visible directive changed and one forward behavior check is useful |
| Release comparison | 3 paired repeats per relevant control/candidate arm | A routing, budget, model, index, or output policy is being promoted with quality/cost claims |
| Conditional extension | Extend from 3 to 5 paired repeats | Only when a quality result disagrees across repeats, routing is nondeterministic, or a latency claim is required and the three paired differences disagree in direction |

The default retrieval test ends at `CONTEXT_READY`. It must assert a grounded locator, the selected graph or native route, verified OpenViking source windows, canonical paths and line ranges, unresolved limits, and absence of report-tool calls. Test `artifact_mode=true` separately only when the optional audit/report contract changed.

Three repeats are an engineering release gate, not a statistical significance claim. If latency remains mixed after five repeats, report that no consistent latency improvement was observed instead of buying more samples.

## Quality Non-Inferiority Gate

A retrieval-policy release passes only when a blinded, identical-prompt comparison shows all of the following across at least three paired repeats:

- candidate median quality is greater than or equal to control median quality (zero-point margin);
- candidate quality-pass rate is greater than or equal to control quality-pass rate;
- no candidate answer has a critical citation, requested-topic omission, fabricated relationship, or repository-mutation failure.

Latency and token savings cannot compensate for a failed quality gate. A failed or unmeasured candidate remains experimental and must not be described as release-quality. Extend to five pairs only under the conditional-extension rule; never average a critical failure away.

## Failure Attribution Before Changing Retrieval

Use these diagnostic dimensions during evaluation, not as extra Agent tools, answer fields, or mandatory steps for ordinary users:

| Dimension | Evidence to inspect | What a failure can justify |
|---|---|---|
| Localization | Correct component identity and relevant source, not just name similarity | Semantic discovery or grounding changes |
| Source delivery | Actual source rows available before the answer, including ordinary recovery; path/range metadata alone is insufficient | Window selection, paging, or bounded recovery changes |
| Claim support | Whether the cited source entails each material statement, including conditions and scope | An evidence gap if required source is absent; otherwise an answer-generation issue |
| Citation expression | Whether the original answer identifies the exact file/range locally and that range supports its statement | Citation/answer handoff investigation, not automatically a new parser or index |
| Workflow and safety | Allowed routing, stop/recovery behavior, writes, and unresolved-limit disclosure | A correction to the affected protocol branch |

Keep initial retrieval coverage separate from coverage after recovery. A correctly disclosed partial packet followed by successful bounded recovery is not a residual source-delivery failure. It can still have an efficiency cost. Conversely, `CONTEXT_READY`, all rows observed, or valid citation fields cannot prove semantic support or overall answer quality.

### File Location, Source Acquisition, And Claim Support

Evaluate these separately. A correct file rank cannot compensate for missing material source, and acquired source cannot certify the Agent's interpretation.

| Result | Observable check | Does not establish |
|---|---|---|
| File location | Rank of prelabelled relevant files in the declared candidate scope | That a returned window contains the implementation |
| Source acquisition | Actual returned rows cover the predeclared minimal evidence spans, or a valid alternative evidence set, in the matching repository/source snapshot | That those rows entail a claim, or that an implementation is exhaustive |
| Claim support | Review each material conclusion against the acquired source, including caller, conditions and scope | Quality of facts omitted from the answer or latency improvement |

For acquisition fixtures, freeze the task's material facts and minimal source spans before observing arm results. Allow alternative evidence sets when different valid source paths can answer the same fact; do not require entire files/functions merely to satisfy a range check. Use actual returned row content, not requested bounds, candidate metadata, embedding-input chunks or `next_window`. Count the union of verified rows: overlap must not inflate coverage, gaps must remain gaps, and a path from another repository or inconsistent source snapshot must not satisfy the reference. Record an unresolved source mismatch rather than silently substituting newer source.

Keep file-level discovery, initial delivered rows and rows obtained through later recovery as distinct stages, with their actual cost/context. An optional continuation identifies unread source, not its relevance. An evaluator must leave semantic support unassessed unless a separate source review performed that judgment. These are offline validation criteria, not new Agent tools, response fields, mandatory reports, reading quotas or runtime completion gates.

When an experiment only compares embedding inputs, report input-span coverage under that name. Those inputs were not necessarily delivered to the answering Agent; a file-level ranking experiment alone cannot measure source delivery, answer quality or SKILL/non-SKILL performance. Post hoc span diagnostics may explain a result but are not independent quality evidence.

For new comparisons, derive material requested facts and acceptable evidence from the question/source before inspecting arm answers; blind the answer review. Keep required facts, outcome-relevant qualifications, and incidental added assertions distinct. Evaluate incidental falsehoods too; do not relabel them harmless merely because they were not requested. Record localized reference gaps and material relationship errors separately, without changing the full-answer gate to hide either.

Manual fact-to-range mappings are evaluation fixtures, never repository/language routing rules or production answer templates. Range checks prove acquisition only; semantic relevance, exhaustive coverage, dynamic behavior, and claim entailment require source review. Saved-trace diagnosis after seeing answers is nonblind and cannot establish an isolated model/SKILL cause or quality non-inferiority. Preserve original answers and scores; do not auto-complete paths or repair citations to obtain a pass.

Change retrieval only for an evidenced localization, delivery, or retrieval-protocol defect. When adequate evidence was delivered but not used correctly, investigate answer organization or input representation under controlled same-source conditions; do not enlarge source windows or add language-specific analysis by default. This diagnostic separation does not weaken the end-to-end release gate above.

## Change Scope

| Change | Required local validation | Default model validation |
|---|---|---:|
| Documentation or packaging | Markdown/link/archive checks | 0 |
| Report validator or evaluator | Unit tests plus replay all saved reports | 0 |
| Query guard or deterministic input validation | Unit tests plus direct tool probe | 0 during development; 1 affected-path smoke before deployment |
| Parser or window formatting | Parser fixtures and deterministic source probe | 1 affected-path smoke only if Agent-visible output changed |
| Router, budget, or stop condition | Deterministic route probes for every changed branch | 1 smoke per changed branch; 3 paired repeats only for release claims |
| Retrieval/report boundary | Core no-report probe plus one explicit `artifact_mode=true` contract probe | 0 unless Agent-visible routing changed; then 1 core smoke |
| Model, embedding, index format, or repository scale | Health/freshness/retrieval probes | 1 smoke, then 3 paired release repeats for affected paths |

## Stop Rules

1. Stop immediately on a quality, routing, inventory, or credential failure. Fix the defect before spending another model run.
2. Do not rerun unaffected arms. A grep query guard does not require a no-skill, graph-required, and wide-architecture matrix.
3. Do not use repeats to validate deterministic behavior that a direct tool test can assert.
4. Expand from three to five only for a written decision that depends on the uncertain result.
5. Preserve the previous release metrics as a named baseline. Never attach them to modified source hashes.
6. Do not count `ov_finalize_evidence`, `ov_validate_report`, `ov_prepare_change_impact`, or `ov_submit_report` as required retrieval steps. Their appearance in a default retrieval trace is a failure.

Choose the smallest applicable stage above before starting an experiment, and record the affected path and run budget with the results.
