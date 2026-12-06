# Budget Calibration Protocol

Use this protocol before reducing an automatic task profile.

1. Freeze repository commit, source index, model, prompt, tool implementation, host, and execution order.
2. Force candidate profiles through environment parameters while keeping the Agent prompt identical.
3. Run profiles in a crossed order. Screen only affected paths once, then use three paired repeats per relevant control/candidate arm for an engineering release decision. Extend to five only when quality or routing disagrees across repeats, or when a required latency claim has mixed paired directions.
4. Define quality gates before comparing cost: freshness, required sections, evidence finalization, repository paths, known facts, exact inventory validation, and unsupported-claim review.
5. Reject any profile that fails quality. Compare passing profiles using duration, Token, tool attempts, tool output, and rejected calls.
6. Record every run, including failures and slow runs. Never select a policy from its single fastest run.
7. Calibrate per task type. Do not transfer an architecture result to bug diagnosis, change impact, or test analysis without a new experiment.
8. Recalibrate after changing the model, repository scale, prompt scope, index format, output limits, or evidence rules.

Read [validation-strategy.md](validation-strategy.md) before scheduling runs. Documentation, report-validator, packaging, and deterministic query-guard changes do not require a full model matrix.

## Latest JiuwenSwarm calibration

The release calibration uses only the 2026-07-23 rerun at commit `ea480aba1af4eb05c1f47b2056f8c9ebc713d904`. The same task, model, host, prompt, and SKILL build were used for five crossed repeats of each path.

| Path | Quality | Median seconds | Median Token | Median tools | Faster than no skill |
|---|---:|---:|---:|---:|---:|
| no skill | 5/5 | 108.4 | 56,399 | 28 | baseline |
| `auto+balanced` | 5/5 | 106.7 | 28,379 | 6 | 2/5 runs |
| `auto+speed` | 5/5 | 110.8 | 27,700 | 5 | 2/5 runs |
| `off+balanced` | 5/5 | 95.1 | 27,927 | 5 | 3/5 runs |
| `required+balanced` | 5/5 | 97.6 | 28,999 | 6 | 3/5 runs |

All four SKILL paths passed every quality check. Each cut Token by about half and tool calls by about four fifths. None was faster than no skill in more than three of five matched runs, so do not promise that a path will make every run faster. Keep `auto+balanced` as the default for its automatic relationship routing, not because it guarantees the lowest duration.

The latest wide-architecture check ran `graph_mode=off` and `graph_mode=required` twice each. Both passed 17/17 facts. Required graph had a 220.2-second median versus 234.2 seconds without graph, but two runs per path are not enough to make graph mandatory for future architecture tasks. Keep architecture routing on `auto`; use `required` only for an explicit graph experiment or a named relationship question.

Exact inventory claims must pass the repository AST validator. The old run that reported an incorrect test total is excluded from calibration and is not a supported result.
