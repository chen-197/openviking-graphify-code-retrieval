# Platform Support

The retrieval contract and evidence rules are identical on native Windows and Linux. Platform selection affects only installation, process startup, executable names, and path syntax.

## Repository Onboarding

- OpenCode is assumed configured. If `ov_index_repository` returns `OPENVIKING_NOT_INSTALLED`, report that terminal setup error and stop the SKILL route; do not disguise it as an empty index or ordinary fallback.
- Exact-file/line and bounded known-symbol native routes without an explicit graph request do not inspect an index. For concept or fresh symbol retrieval with an unknown root, omit `root`: `ov_retrieve_concept_context` and `ov_retrieve_symbol_context` include read-only inspection in the same call. For architecture retrieval, call `ov_index_repository action=inspect` first; architecture composites perform their own session start after that gate.
- A missing index returns `INDEX_CREATION_CONFIRMATION_REQUIRED`. Initial indexing may send repository source to the configured embedding provider and incur cost. Ask the user once, then pass `confirm_external_processing=true` only after explicit authorization. `OPENVIKING_AUTO_INDEX=1` is an administrator-level preauthorization; it is off by default. `resume` only continues a previously recorded build and does not require a new confirmation.
- On `INDEX_MISSING`, follow the exact `create` input. The repository import starts asynchronously with `processing_mode=vectors_only` and stores a local ownership record outside the worktree.
- If the unconfigured legacy root already belongs to another worktree, `ov_index_repository` deterministically maps the current absolute worktree identity to `viking://resources/code-sources/<safe-basename>-<12-hex-sha256>`. Follow only the returned input. The hash distinguishes same-named repositories and worktrees; a pre-existing conflicting namespace is never overwritten. An explicit `OPENVIKING_SOURCE_ROOT` disables automatic namespace selection.
- On `INDEX_BUILDING` or `INDEX_READY_TO_FINALIZE`, follow the exact `resume` input. `resume` never starts a second import; it waits for the recorded root to unlock and then writes `SOURCE_CONTEXT_META.json`.
- If a create request times out after the destination appears, treat it as `INDEX_BUILDING`, not as a failed or missing index. Retry `resume` rather than `create`.
- Never overwrite `INDEX_PRESENT_UNMANAGED` or `INDEX_IDENTITY_MISMATCH`. Choose a different `viking://` root or repair ownership metadata explicitly.
- After `INDEX_PRESENT` or `INDEX_CREATED`, restart the original retrieval with that exact root.

## Graph Onboarding

- After source-index onboarding, call `ov_graph_repository` with `action=inspect` only when the query is eligible for graph routing.
- `inspect` and `status` never mutate the repository. If Graphify is missing, the result selects `fallback_graph_mode=off`; do not install it automatically.
- When Graphify is installed and the canonical `graphify-out/graph.json` is missing, the tool probes `graphify --help` for `extract`, `--code-only`, and `--out`/`--output`. Missing graphs select `graph_mode=off` during ordinary analysis, and inspect does not return a mandatory or executable create handoff. Creation uses `graphify extract <worktree> --code-only --out <worktree>` and requires `confirm_repository_write=true`, which may be supplied only when the current user request explicitly authorizes creating repository-local graph artifacts. Graph eligibility and `graph_mode=required` are not authorization. `GRAPHIFY_INCOMPATIBLE` selects `graph_mode=off` without installing or upgrading anything. Creation does not choose or require an LLM provider.
- Creation never overwrites an existing graph and never writes to an explicit custom `OPENVIKING_GRAPH_PATH`. A custom, failed, or unverifiable graph selects the no-graph path. Only a stale canonical graph with a safe changed-path set is eligible for the incremental update protocol below.
- A stale canonical graph may report `eligible_changed_paths`. Ordinary analysis continues with `graph_mode=off`; call `action=update` with those paths and `confirm_repository_write=true` only after explicit user authorization. The adapter calls Graphify's changed-path rebuild rather than public full-corpus `graphify update`, rejects unsafe/empty path sets, checks unchanged node-ID stability, removes syntax-failed files from the query graph, and appends `graphify-out/update-errors.jsonl`. Set `GRAPHIFY_PYTHON` only when the Graphify package is installed in a nonstandard Python environment; an unavailable compatible adapter selects `graph_mode=off`.
- Set `GRAPHIFY_CLI` only when the configured executable is not discoverable as `$HOME/.local/bin/graphify[.exe]` or on `PATH`.

## Graph Route Options

`graph_mode=off` makes zero graph calls; `auto` chooses from query shape and freshness. In ordinary standalone tools, its `recommended_next_tool/input` is optional navigation: exact searches and needed source reads remain available, and already supplied source need not be reread as a fixed graph batch. Requested composites still execute their internal retrieval plan. `required` reports failure if usable graph evidence is unavailable rather than silently claiming a graph result. `routing_objective=balanced|speed|token|accuracy` changes routing, not evidence standards. Artifact/report tools are optional audit facilities, not steps in ordinary code retrieval.

## Windows

- Install SKILL tools with `scripts/install-opencode-tools.ps1`.
- Use `scripts/ov-code-context.ps1` only when native OpenCode tool registration is unavailable.
- The default CLI is `%USERPROFILE%\.local\share\openviking-venv\Scripts\ov.exe` and the parser command is `python`.
- Set `OPENVIKING_CLI` or `OPENVIKING_PYTHON` when using another virtual environment or launcher.
- `OPENVIKING_GRAPH_PATH` accepts an absolute drive path such as `C:\repo\graphify-out\graph.json`. Without it, the runtime discovers `graphify-out\graph.json`, then the legacy `.knowledge-graph\graph.json`.
- The native launcher starts OpenViking on demand using the provider already selected in `ov.conf`. An explicitly selected optional Ark preset may use a current-user DPAPI credential, but Ark is not required.

## Linux

- Install SKILL tools with `scripts/install-opencode-tools.sh`.
- The installer follows OpenCode's configuration precedence: `OPENCODE_CONFIG_DIR`, then `$XDG_CONFIG_HOME/opencode`, then `$HOME/.config/opencode`. The tool resolves its parser helpers from the same directory, so isolated and XDG-based OpenCode profiles remain self-contained.
- Use `scripts/ov-code-context.sh` only when native OpenCode tool registration is unavailable.
- CLI resolution is `OPENVIKING_CLI`, then an active `$VIRTUAL_ENV/bin/ov`, then `$HOME/.local/bin/ov`, then `ov` from `PATH`. The parser command is `python3` unless `OPENVIKING_PYTHON` is set.
- Activate the intended virtual environment before launching OpenCode, or set `OPENVIKING_CLI` and `OPENVIKING_PYTHON` explicitly in the environment that starts OpenCode. A systemd user service does not inherit later shell activation; configure the variables in that unit instead.
- `OPENVIKING_GRAPH_PATH` accepts an absolute POSIX path. Without it, the runtime discovers `graphify-out/graph.json`, then the legacy `.knowledge-graph/graph.json`.
- On WSL, `openviking-code-runtime start` starts the OpenViking systemd unit and
  reusable OpenCode server while the distribution remains active. Windows may
  shut down WSL after its last host process exits even when user units are active.
  To keep both services available after terminals close, explicitly start
  `runtime/openviking-code-runtime.ps1` from Windows. The controller owns one
  hidden `wsl.exe` process until `stop`; it registers no boot-start mechanism.

## Tool Exposure Profiles

The default installation registers 23 retrieval tools. The four optional audit tools (`ov_finalize_evidence`, `ov_validate_report`, `ov_prepare_change_impact`, `ov_submit_report`) are not registered. Tool names, retrieval implementation, source evidence, and safety checks are unchanged. The installed `tools/ov.ts` is an explicit export entrypoint importing the skill's implementation; internal helper exports are not public tools.

To register all 27 tools, run the Windows installer with `-EnableAuditTools`, or set `OPENVIKING_AUDIT_TOOLS=1` while running either platform's installer. This is an installation profile, not a per-task tool quota or a startup toggle. Reinstall without that option/variable to restore the retrieval-only entrypoint, then restart OpenCode. Existing skill copies are backed up by the installer. The optional Agent controller's report workflow requires the audit profile; audit tools alone do not enable the controller.

## Experimental Lazy Tool Profile

Explicitly select `-ToolProfile lazy` on Windows or `OPENVIKING_TOOL_PROFILE=lazy` with the Linux installer. Both installers also accept that environment setting. The lazy profile registers `ov_call`. The default is the full 23-tool retrieval profile with direct operation entries. Audit tools and legacy Agent guards require the full profile.

Use `ov_call operation=<ID> input=<original argument object>` to validate arguments and execute the operation in the same session. For unfamiliar arguments, use `ov_call operation=ov_describe input={"operation":"<ID>"}` to read the description and declared input schema without backend work. Pass required continuation inputs unchanged. Supported IDs are the 23 retrieval operations and schema lookup.

Lazy calls reject top-level `input` fields not declared by the selected operation, before operation permission checks or execution. The error identifies unsupported keys and the selected operation's schema lookup; correct the arguments or choose the intended operation explicitly. This intentionally differs from earlier lazy versions that silently discarded extra fields. Declared fields, defaults, bounds and nested-object parsing are unchanged; full tool registration keeps its existing validation. Parameter validation cannot detect an unintended operation when all supplied fields are valid for it, and does not automatically reroute a call.

The host-visible `input` is a generic object, so upfront provider-side parameter guidance is weaker than full registration; precise types/defaults/bounds are delivered by describe and enforced before invocation. A first unfamiliar operation may add a model round trip. This is a declaration-size experiment, not a proven quality or latency improvement, and does not dynamically register new host tools. Native source tools and answer format remain unchanged.

Each call also asks the host for the original operation permission, so allowing `ov_call` cannot bypass an explicit denial such as `ov_graph_repository=deny`. A host without `ToolContext.ask` is rejected rather than silently bypassed. Original source/index/graph mutation confirmations, root checks, freshness, budgets and errors still apply; there are no adapter retries, budget resets or automatic reports. Explicit `artifact_mode=true` and legacy Agent guards require the full audit/compatibility profile. Reinstall without the lazy option/environment value to return to full retrieval, then restart OpenCode.

## Optional Agent Controller

The installed `openviking-budget.ts` plugin registers no workflow hooks by default. Retrieval tools, source verification, graph freshness, and index/graph authorization do not depend on it. Set `OPENVIKING_AGENT_GUARDS=1` in the environment that starts OpenCode only when explicitly choosing the legacy controller. It can block native search/read, enforce terminal workflow states, append call-target reminders, and replace finalized answers with validated drafts. It is a compatibility/audit option, not an ordinary retrieval requirement. Unset the variable and restart OpenCode to disable it.

The controller is installed under the skill's `scripts/agent-guards.ts`, not registered as a second plugin. Windows and Linux use the same opt-in setting. Installers preserve it for compatibility without enabling it.

## Runtime Boundaries And Compatibility

Default concept/architecture recovery preserves requested gaps without native-call targets or forced-answer directives. Symbol and source-window packets describe evidence scope without forcing an answer or prohibiting independent source inspection. A terminal retrieval pass does not terminate the user's task; additional source verification remains the caller's decision. Legacy recovery quotas and concern-family remapping require the explicit `OPENVIKING_AGENT_GUARDS=1` compatibility switch described above.

Tool-local output bounds, page consistency, repository identity, and mutation authorization remain enforced by the retrieval tools. Budget exhaustion applies only to the OpenViking session, not native tools; default budget snapshots do not trigger report finalization or the legacy automatic workflow checkpoint. Explicit artifact audit and compatibility mode retain that checkpoint. Current defaults include a 24K-character concept response ceiling and a 12K-character architecture output target (up to 50K normally); these are response bounds, not a preassigned task budget.

Architecture defaults to `architecture_domain=generic`: no inferred domain stages, topology, or added topics. The legacy telemetry contract and its fixed-role `required_handoffs` require explicit `architecture_domain=telemetry`; use that only for an explicitly requested domain-template analysis, not because the repository or query contains telemetry/queue words. Generic directional relationships still require source evidence.

## Optional Read Transport (Experimental)

`OPENVIKING_READ_TRANSPORT=http` enables a dependency-free HTTP fast path for the exact `status`, `stat`, `read`, `grep`, and resource `find` requests emitted by the tools. The default remains CLI. This setting is identical on Windows and Linux and changes neither retrieval routing nor evidence standards. It does not remove the OpenViking installation requirement.

The fast path rereads `OPENVIKING_CLI_CONFIG_FILE`, or `$HOME/.openviking/ovcli.conf`, on every call, using its endpoint, API key, account/user/actor headers, extra headers and timeout. It never changes configuration or caches source results. Missing/malformed configuration, unsupported fields, alternate authentication, gateway tokens and profiling select CLI before any HTTP request; directory-list defaults, task operations and all writes/imports also remain CLI. After an HTTP request starts, errors/timeouts propagate without CLI replay or retries. Redirects are rejected, and remote error text or credentials are not included in error output. Disable the variable or select `cli` to return to the existing transport.

The mapping follows the [official API envelope and identity headers](https://docs.openviking.ai/en/api/01-overview), with local compatibility probes required before deployment. An HTTP speedup in a tool replay is not an end-to-end model quality or release claim.

## Shared Path Rules

Use repository-relative forward-slash paths in tool arguments and evidence, even on Windows. OpenViking resource identifiers always use `viking://` and forward slashes. Local absolute paths are limited to configuration values such as the graph file and worktree supplied by OpenCode.

Do not translate `viking://` identifiers into drive paths or WSL `/mnt/<drive>` paths. Run the Windows scripts against native Windows repositories and Linux scripts against Linux-visible repositories; a graph commit and its source worktree must refer to the same checkout.
