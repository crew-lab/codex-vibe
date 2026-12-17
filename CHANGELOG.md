# Changelog

## 2.2.3 — 2026-12-17

The supervisor repairs what it can prove safe, stops only for what needs the owner, and says why when it stops. It runs on current Vibe: the minimum is 3.2.4, and the model is named by an entry the supervisor writes. 2.2.2 was never published; its changes are part of this release.

### Added

- Readiness prepares a new supervisor build and a fresh install by itself, with the same no-inference preparation, lock and retryable `VSUP_PREPARING` a worker update already uses. A receipt from another build, or no receipt, is prepared at the next workspace readiness check. On a first install, where neither a pin manifest nor any earlier pin record exists, readiness writes the manifest first, once every installed file matches its `RECORD` hash. A manifest that is gone while a receipt or pin history remains beside it is not written again automatically, and a preparation that ran and failed is still not retried until something changes ([preparation](docs/preparation.md#after-an-install-or-update)).
- `prepare check` no longer needs `--kit`: without it the packaged conformance script is used; with it the kit is checked against the installed build as before, which confirms a release install. The receipt records which one was used (`kit`: `packaged` or `verified`). Blockers print `prepare check --config <path>` with nothing left to fill in.
- Readiness looks for the Mistral key in the macOS Keychain when `MISTRAL_API_KEY` is not set. A key that is not there blocks readiness with the existing remedy, and adding it is seen at the next readiness check with no restart; a Keychain that is locked, denies access or does not answer is reported as unknown and does not block. Only the fact that a key was found is remembered, never the key.
- A failed run that may be started again once says so. `retry_after_seconds` appears on status, result and a start that waited when the error is retryable and the run left nothing to keep (a review, a run never sent to the worker, or an edit whose patch lists no changed files). The coordinator skill then waits that long and starts the same request once more. The server gives the signal once per request while it runs, so a retried start that fails again is reported; a sent run that may not be retried no longer carries `task_authorize`. The wait is the error's own when it carries one, 300 seconds after a rate limit and 60 otherwise. The supervisor itself still never retries, and a failed edit with changed files is only reported.
- A preparation that fails says why. Vibe's runtime issues appear whole in the finding (the first five, 360 characters each, redacted before they are cut), in the no-inference preparation and in a run's `readback_mismatch`. The readiness blocker for a failed preparation carries `settings_change`, one sentence naming the settings the new worker version added or removed, and keeps it after a restart.
- A bundled Vibe skill is accepted by its origin, not by a list of names ([ADR 0006](docs/adr/0006-bundled-vibe-skills.md), amended): source `plugin`, scope `builtin`, no registry, a well-formed `vibe:` name that does not repeat. A Vibe release that ships one more bundled skill no longer fails every preparation and run; a name this build has not seen is listed in the warning after an automatic refresh.
- The coordinator skill says that a `completed` edit is judged by its acceptance contract and the coordinator's checks whatever `stop_reason` says, so a patch kept after a late provider error is not rejected for not ending with `end_turn`.
- A daily check against the newest Vibe (`.github/workflows/vibe-canary.yml`): it installs the newest release, pins it and runs the no-inference preparation, with no account key. A Vibe release that breaks something the supervisor sets or reads back is found the same day, with the finding in the log.
- `quality-pack.mjs record` records a failed run that has no answer or patch, with `passed: false` and the same duration, error, usage and worker fields as any record.
- Worker updates repair themselves at readiness. When Vibe's installed version differs from its pin manifest, up or down, stable and at or above the minimum, the next workspace readiness check writes a new manifest (only when every installed file matches the sha256 in Vibe's `RECORD`) and re-runs the no-inference preparation; for agy a version change re-runs the preparation. Readiness returns the retryable `VSUP_PREPARING` meanwhile, and `wait_seconds` (0 to 300) in workspace mode waits for it. A half-finished install is retried for up to two minutes and then reported as damaged until it changes. A start never triggers a refresh and is refused during one with `attempt_consumed: false`. A failed preparation, a `RECORD` row without a hash, a changed worker under the same version and a version below the minimum still need the owner, and the blocker says what to run and names the files at fault ([preparation](docs/preparation.md#after-a-worker-update)).
- Readiness reports `effective_limits` (`max_turns`, `timeout_seconds` for the operation), `worker` (`backend`, `version`, and `refreshed` after an automatic refresh) and `worker_refresh`. After an automatic refresh, readiness and the runs it admits warn that hosted quality has not been re-run on the new version.
- The running build is recorded at start: if the installed supervisor files change afterwards, `build` joins `boot_drift` and readiness and starts refuse with `VSUP_RESTART_REQUIRED`; files that cannot be read are a retryable `VSUP_INVALID_STATE` (`build_unreadable`). `candidate.sha256` and `expected_candidate` describe the running build; a build unreadable at start leaves them unknown and readiness warns.
- `pin-manifest --force` writes atomically and keeps replaced manifests in `pin-history/` (the newest three per manifest); `pin-manifest` warns when `RECORD` rows have no hash or files differ from their row.
- `prepare check`, the automatic refresh and `pin-manifest --force` on the configured manifest share `preparation.lock`. The receipt records `worker_version`; a refresh's receipt also `origin` and `previous_worker_version`.
- A Vibe preparation that times out or produces no report is a finished failure with the finding `conformance_timeout` or `conformance_no_report`, and is not retried; one interrupted by a shutdown or an outside signal is.
- A run's result warns (`worker_updated_during_run`) when the worker was updated during the run or cannot be re-read after it. A run whose launch never started says in `next_action` that the task was never sent and that the same request can be started again.
- The supervisor names the Vibe model. `vibe_model` is the model id the Mistral API serves (default `zai-glm-5-3-flash-vibe-free`, Mistral's free hosted GLM 5.3 Flash). The supervisor writes that model's entry into the run's private Vibe configuration, sets it as `active_model`, and the read-back requires Vibe to report it, at a start, after a compaction and in the no-inference preparation check. Vibe's own model list and catalog no longer decide: Vibe 3.2.2 stopped shipping the earlier default as a built-in model and every start was refused. A model the account cannot use is the provider's refusal at the first model call. The entry carries no price and Vibe reports zero for it, so a price of zero now counts as no price and a run's cost is unknown. Cost limits therefore cannot be enforced on any backend: a configuration that sets `limits.max_cost_usd` or `budgets.<root>.max_cost_usd_per_day` is refused when it is loaded, with the setting named; remove them and use `limits.max_tokens`. Readiness reports the model as `worker.model`, and exports record it as the requested model.
- A model id the provider does not serve is a configuration error: `VSUP_BACKEND_ERROR` with `details.reason: invalid_model`, not retryable, naming the configured model and saying to change `vibe_model` and restart. It was reported as a transient backend error with advice to retry.
- A provider refusal that is not about the API key, such as a model the account's plan does not include, is reported as `VSUP_BACKEND_ERROR` with `details.reason: provider_refused`, the model and the provider's sentence, and no longer as a rejected key. It is recognised by its HTTP 403 status or by the sentence Vibe uses for it; a turn error's `details` now carry `http_status` when Vibe reports one.
- Vibe's provider waits and project context are the supervisor's. Every run sets `api_timeout` to 300 seconds, `api_stream_idle_timeout` to 120 and `api_retry_max_elapsed_time` to 180, below the run's own no-progress limit, turns `include_project_context` off, and reads all four back. A stalled answer is retried after two minutes instead of five, and Vibe no longer adds the path, branch and recent commit subjects after the supervisor's rules.
- Failures say what happened and what to do. Vibe's `usage_limit`, `credential_unavailable` (retryable) and `pricing_unavailable` have their own `details.reason`; `provider_refused`, `model_not_selected` and these three carry a remedy that names the action. A run that reaches its deadline or its no-progress limit while Vibe was retrying the provider says so (`provider_retrying`, with the retry category). A failed run whose task reached the worker says in `next_action` that another attempt is a full rerun from the base, points to `diff.patch` when an edit changed files, and names `retry_after_seconds` when the failure is retryable. Readiness warns about the last provider refusal on the configured model and stays eligible.
- Quality pack: `edit-stock-export`, a four-file command-line edit with a required kebab-case flag, an exact error message and tests that need a temporary directory, judged by hidden tests that run the result. An empty edit patch now gets a failing verdict instead of stopping the checker.
- A finished edit is kept after a late provider failure. When a Vibe edit's turn fails with `backend_error`, `incomplete_stream` or `rate_limit` (with no HTTP status, or a 5xx, 408, 409, 425 or 429) after the final audit confirmed at least one write, the run completes with `stop_reason: provider_error` and a warning, and its contract and checks judge the patch, as at a deadline or a turn limit. Reviews, a failure before any write, an unclean audit, and account or configuration failures still fail.
- A context compaction no longer fails the run by itself: compaction `checkpoint` history entries are dropped and counted (`dropped_compaction_checkpoints`), provided the history read at the end still holds every entry seen before the compaction (`history_incomplete_after_compaction` otherwise). Checkpoints of other kinds and `notice` entries still fail closed.
- A worker refresh says what changed. After an automatic Vibe refresh the warning and `worker.refreshed.settings` name the top-level Vibe settings the new version added or removed; it never blocks.
- `vibe_edit_thinking` (`high` by default, or `off`): the thinking level of an edit session, boot-bound and read back like `vibe_review_thinking`. On the hard edit, `high` passed 4 of 5 against 1 of 5 with it off. On a model that cannot turn reasoning off, `off` runs at the model's lowest level.
- `doctor` checks the Codex registration (the Node binary, the CLI path, `--config`, and a `tool_timeout_sec` of at least 360) and names the `setup` command that fixes it; a missing registration is a warning. The README registers the server with `setup`.
- Quality-pack records carry the duration, cached tokens, tool calls by kind, the error code and reason, warnings, the verification status and retry notices; `runs export` adds `retries` and `tool_calls_by_kind`.

### Changed

- A start request is its own authorization (owner, 2026-12-17). `vibe_review_start` and `vibe_edit_start` no longer need `authorization_id` and `attempt_id`: without them the run starts after the same admission checks, and its record carries ids the supervisor makes. Readiness no longer returns a `task_authorize` command, and the skill's dispatch is two steps: readiness, then the start. `vibe-supervisor task authorize` stays for a caller that wants a request-bound, single-use grant, and a start that passes its ids is checked as before. The supervisor no longer puts an approval of its own before a start: whether the owner approves each start is the host's setting for tool calls.
- The minimum Node is 24.24.0 (it was 20.19); Node 20 is no longer supported (owner, 2026-12-17). `doctor` and `task authorize --runtime-node` refuse an older Node, and the release checks run on Node 24.24.0.
- The minimum Vibe is 3.2.4 (it was 3.1.2), and nothing in the supervisor depends on which Vibe version is installed. Every run uses one layout: the tool denylist and the model's entry in the run's private Vibe configuration, an agent profile that carries only `permission = "ask"`, and the current setting names. A configuration whose `vibe_version` is below the minimum is refused with the new minimum; remove the line or raise it.
- A refresh that could not run, and so wrote no receipt, is reported for a minute before the same refresh is tried again, as a refused pin already is. A different refresh that becomes due in that minute starts at once.
- The `edit-stock-export` brief gives the `parseArgs` option key, the expected file content and both error messages as literals; four stand-in workers passed it. The hidden checker and the contract are unchanged, but the task hash changed, so the exports of 2026-11-19 no longer `record` against it.
- The coordinator skill states each rule once and its links work outside this repository; the Codex agent file holds only its role, its prohibitions and its own steps, and follows the skill. A brief that describes a flag or an exact output gives the exact command line and bytes.
- A correction continues from the rejected patch. The coordinator skill and the Codex agent start it on an unreferenced commit that holds the base and the earlier patch, with a contract narrowed to what the correction must change, and validate the base plus both patches. Before accepting any edit the coordinator runs the task's focused tests and its documented reproduction, whatever the contract says. An edit or a correction leaves `max_turns` unset; the 12-turn figure is for a review of two or three files.
- `examples/config.toml` no longer repeats the limits, so a copied example cannot freeze an older default (it held 20 turns against the default of 25).
- The preparation receipt binds only the boot-bound settings, not `excluded_globs`, `budgets` or workspace roots. Every existing receipt goes stale once.
- The coordinator skill and the Codex agent wait through `VSUP_PREPARING`, ask for a restart on `VSUP_RESTART_REQUIRED`, compare `server_version` with the expected build, and no longer ask for a manual `prepare check` before each dispatch.

### Fixed

- `setup` and `doctor` no longer fail a fresh install for the pin manifest that the first readiness check writes by itself: a manifest that does not exist yet, with no earlier pin record and every installed file matching its `RECORD` hash, is a `WARN vibe` and the exit code is 0. A manifest that is gone while a receipt or `pin-history/` remains is still a failure.
- The remedy of `model_not_selected` says Vibe did not take the entry (it reports another model, or none), and the remedy of `VSUP_VIBE_VERSION_UNSUPPORTED` says what to do for each check that raises it: a version below the configured minimum, a pin-manifest failure, or installed files that do not match.
- A configuration with a known setting in the wrong table (for example `vibe_pin_manifest` appended after `[experimental]`) is still refused, and the error now names the setting and the table it belongs in.
- The no-inference preparation fails when Vibe's `config/read` reports no hook count or no skill count, as every run already does. Before, preparation read a missing count as zero and could pass a worker that each run then rejected.

### Removed

- The supervisor no longer sets `enable_auto_update`: Vibe 3.2.4 removed the setting, which never had an effect. `enable_update_checks` stays off.

## 2.2.1 — 2026-11-15

The aim of this release is that a task Codex hands to a worker comes back right more often, costs fewer turns and tokens, and that a correct result is not lost to the supervisor's own friction.

### Added

- Checks before the grant. Readiness reports whether the worker's credential is available (status only), whether the pin manifest names the installed version and whether preparation is current; every start checks the credential, verifies the installed files and rechecks preparation before the grant is spent. A refused start leaves the grant usable, and a launch that still fails before the task is sent is recorded as `not_started` (`details.launch_failed`).
- A Vibe review's result shows `context_reads` (named files read, unread, and other files read) and, with the tool-call counts, it is in the default compact result. Warnings for a review that read none or only some of its named files, for an empty final answer and for a missing findings block.
- `prepare check` prints the saved report's path and its failing findings; a stale receipt names the part that changed; agy's strict-permission failure names its remedy.
- `runs export --include answer`, and in the source repository `quality-pack.mjs record` (one committable file per run, only for the pack's own tasks) and `quality-pack.mjs prompt` (what a worker receives).
- The quality pack's review briefs give the totals the coordinator observed, ask for the working first and return a fill-in form with quoted source lines; its checker reads only the form. Scores from before this change are not comparable.
- Worker rules per tool. The supervisor gives each worker a short fixed rule text for its mode: the tools it really has and their limits, that nothing can be run, how to report or which edit hygiene to keep, and to stop once it has answered. Vibe receives it as its session system prompt (`agentConfig.systemPrompt`), replacing Vibe's interactive product prompt, which told the worker to keep todo lists, search and run tests before finishing; agy receives it at the head of its prompt. The task templates in the skill no longer repeat those rules ([worker rules](docs/functionality.md#worker-rules)).
- `vibe_review_thinking` (`"high"` by default, or `"off"`): Vibe review sessions ask for thinking; edit sessions stay off. Reviews of the quality pack failed with thinking off. The supervisor's own files still never hold reasoning; Vibe's private session store in the run's `TMPDIR` can for the length of a review, and is deleted at close.
- Review rules ask the worker to work every input the task names through the code and state the result and the deciding line, to check a stated threshold at exactly that value, and to follow the task's output format exactly.
- The agy preparation probes record what agy emitted (`diagnostics` on each tool probe run: tools, permission mode, event types, result status, exit code, hook ledger, redacted stderr tail), so a failed probe names its cause.
- The skill's "After a failed check" section: check an exported edit compiler first, and at most one separately authorized correction that carries the exact failure.
- Any stable Vibe at or above 3.1.2 runs, without a per-release allowlist. `vibe_version` is an optional minimum; the installed version is read from package metadata, must match its installed-file manifest and must be the version the server reports. Both edit approval names, `file_system.search_replace` and `file_system.edit` (from Vibe 3.0.3), are accepted. Vibe 3.1.2's bundled `vibe:import` skill joins the accepted bundled skills.
- Readiness returns `task_authorize`: the exact `task authorize` command bound to the connected server (its Node executable, CLI entrypoint and `--config`) and a request template for the checked workspace. `task authorize` validates the request against the start schema and returns the complete `start_request` with the grant's `authorization_id` and `attempt_id`.
- Both backends add the frozen acceptance contract and one written requirement per check to the edit prompt. A `node_test` check passes when a test file has at least `min_cases` top-level named `node:test` cases, each with a strict assertion, judged by parsing, never by running; TypeScript 5.9.3 is now a runtime dependency.
- `setup --name <server>` registers a second Codex server with its own `--config`, so Codex can use Vibe and agy side by side ([two workers](docs/local-operation.md#two-workers-vibe-and-agy)).
- The [quality pack](docs/quality-pack.md) (`scripts/quality-pack.mjs`, source repository only): a generated project with two planted bugs and four tasks, each with an independent check that runs hidden tests on the exported patch or looks for the expected findings.
- Opt-in `app_server_wire_trace` diagnostics that record supervisor timeouts, cancellation requests, interrupts and completion frames.
- Review records and exports carry `context_file_count`.
- Experimental Antigravity enforces `allowed_write_paths` in its `PreToolUse` hook with `outside_allowed_write_paths` denials, matching `app-server`.

### Changed

- Default `limits.max_turns_review` and `limits.max_turns_edit` increased from `20` to `25`.
- A run that reaches its timeout keeps finished work. Cancelling at the deadline waits for the final history audit: a turn that finished as the deadline cancelled it keeps its result with a warning, and an edit cut off after audited writes completes with stop reason `timeout`, so its contract and checks decide. A run with no audited writes, or whose audit fails, still fails with `VSUP_TIMEOUT`.
- A Vibe edit that stops at its turn limit is judged by its acceptance contract and checks instead of being `incomplete`: the stop is only reported after a clean final history audit, so a finished patch is not lost when the worker wastes its last turns. Token and price limit stops, and turn-limit stops on the Antigravity backend, stay `incomplete`. Runs saved before this change keep their verdict.
- A preparation receipt is bound to the Node major version instead of the exact version, so a patch or minor Node update keeps it. Existing receipts need one `prepare check` after upgrading.
- Readiness `runtime.pinned_version` is the version the pin manifest records (`null` without a readable manifest); `runtime.minimum_version` is the configured minimum. A receipt whose saved report is missing or changed reads `stale`.
- Export, `task prepare` and `validation prepare` accept an output parent you own that others cannot write to, or a root-owned sticky directory such as `/tmp`; symlinked parents are resolved, the destination must not exist, errors name `details.role: output`, and export writes to a staging directory and renames. `task prepare` returns the canonical `directory` it wrote.
- Caller-selected request, contract, patch and validation files may be ordinary owned `0644` files; links, foreign owners, group or other write access and changed or oversized files are refused with a specific reason. Prepared inputs are verified again at launch against their manifest digest.
- The skill moved to `.agents/skills/vibe-supervisor` and the Codex agent to `.codex/agents/vibe-reviewer.toml`; both still ship. Edit briefs name the project root, the test import specifier, conflict and partial-write behaviour, type-checker settings and that the worker cannot run anything. Review briefs search the repository first for `context_files` and carry the failing command and its error. A proposed fix is accepted only after the failing command passes on the exported patch.
- The Vibe floor rose from 3.0.2 to 3.1.2, because the session system prompt needs Vibe 3.1.0 and 3.1.2 is the tested release. A configuration that sets `vibe_version` below 3.1.2 no longer loads (`VSUP_CONFIG_INVALID`): raise the value or remove the key.
- A review that passes `context_files` no longer carries the workspace file listing (up to 1,000 paths and 32 KiB) in its prompt; a review without them, and an edit, still do.
- Vibe sessions switch off pull-request monitoring and the commit-signature guidance (`enable_pr_monitoring`, `include_commit_signature`).
- Experimental Antigravity: any stable `agy` at or above 1.5.8 runs, bound to its binary hash, instead of an exact list ending at 1.4.9; built-in skills are accepted by agy's own `builtin` flag. Reviews keep agy's earlier default agent mode (`"agentMode": ""`; agy 1.5.7 made Auto the headless default). A run that agy ends with `finished_reason: "print_timeout"` is a timeout, and one it ends with `error` or `interrupted` is a failure whatever its `status` says. agy 1.5.9 passed `prepare check` and hosted runs with `antigravity_skip_permissions = true` (strict-mode preparation still fails). Its key comes from `GEMINI_API_KEY`, `GOOGLE_API_KEY` or `ANTIGRAVITY_API_KEY` in the supervisor environment or, on macOS, the user launchd session, resolved at run start and never written into the supervisor's own environment. `[experimental] antigravity_skip_permissions` passes `--dangerously-skip-permissions` and logs it; the `PreToolUse` hook is then the only tool gate.
- `npm run package:rc` is reproducible: the SBOM date comes from `SOURCE_DATE_EPOCH`, else the HEAD commit time, and its namespace from the package name, version and lockfile hash.

### Fixed

- A sticky output parent owned by another user is refused. A deeply nested `node_test` file fails that check instead of the whole verification. An edit approval whose change has no string `oldString` and `newString` gets no fingerprint, so it cannot match on path alone. The Antigravity child `PATH` no longer ends in an empty entry.
- `runs usage --since` and `runs usefulness --since` reject impossible dates such as `2026-13-01` with the usage error instead of throwing.
- `validation prepare` names a broken symbolic link instead of failing on it.
- `scripts/runtime-install.mjs` reads a child's output on `close`, not `exit`, so a correct version is not read as empty on a busy machine.

### Removed

- The gate ledger (`docs/acceptance.json`, `npm run acceptance`, the release `acceptance.json`) and the target acceptance procedure. `npm run release-checks` keeps the deterministic checks inside `verify:release`.

## 2.2.0 — unreleased

- Fixed: administrative grant permission failures identify registration and the failed operation, with scoped-command guidance. Already-private owned directories are verified without redundant chmod; ownership and symlink checks remain enforced.

- Fixed: dispatch grant expiry accepts ISO timestamps with optional milliseconds and explicit timezone offsets, normalizes them to UTC, and names invalid or expired `--expires-at` input. The 24-hour ceiling and single-use enforcement remain unchanged.

- Added: Node 20.19.0 and 24.21.0 release-test coverage, connected supervisor runtime identity, and explicit administrative `task authorize --runtime-node` selection for a CLI using a different Node than the server. Runtime binding, preparation and one-use enforcement remain unchanged.

- Added: `vibe_edit_start` accepts `allowed_write_paths`, a list of repository-relative files and `dir/` prefixes. The approval handler denies writes and edits elsewhere with reason `outside_allowed_write_paths` and the run continues; the prompt names the writable paths; the list is bound into the dispatch authorization and kept in the run record. App-server backend only.
- Changed: a start refused by its dispatch authorization now says why. A grant stores a hash per bound field, and a mismatch lists the differing field names in the message and in `details.differing_fields` (for example `task`, `limits`, `review_content`, or `node_executable` with a hint to run `task authorize` from the same install, Node and configuration as the server). An unknown authorization, a mismatched `attempt_id` and an expired grant each have their own message, and a change between consumption and launch names its fields too. Grants registered by an earlier version keep the generic refusal.

## 2.1.1 — unreleased

Fixes found in review of the 2.1.0 pre-release. A new candidate: 2.1.0's target evidence does not carry over.

- Fixed: a deadline or cancel that arrived after the worker's turn had completed, while the supervisor was still reading the final history, took the startup-abort path and killed the server mid-finalization; a completed run could end as failed.
- Fixed: a review's dispatch authorization is bound to the content of the files Git does not ignore (every file outside a Git work tree) instead of their timestamps and inodes, so a touched file or ignored build output no longer spends a single-use attempt.
- Fixed: the stop after three consecutive denied shell or network calls also counts web fetch and search tools.
- Changed: `task authorize --expires-at` must be within 24 hours; a start against a data directory with no registered authorization says so instead of reporting an invalid authorization.
- Removed: the unreachable same-session correction code (ADR 0009); records it created stay readable.

## 2.1.0 — unreleased

Unreleased; source on main. Line 2.1 introduces an experimental, opt-in Google Antigravity execution backend (`agy 1.4.0`), full auditability via tool-call accounting and approval ledgers, root-anchored exclusion globs, daily cost budgets, structured review findings with SARIF 2.1.0 export, and cross-session inspection. All record fields remain backwards-compatible (2.0 records load cleanly, and 2.0 supervisors ignore unknown fields). Pre-releases v2.0.1 and v2.0.2 are published on GitHub.

### Execution backends & Google Antigravity ([ADR 0008](docs/adr/0008-antigravity-execution-backend.md))

- Added: Google Antigravity execution backend (`backend = "antigravity"`, `paths.antigravity`), supporting the `agy 1.4.0` CLI alongside the default `vibe-app-server` engine. Experimental and off by default: `backend = "antigravity"` is rejected unless the configuration also sets `[experimental] antigravity = true`. Its tool gate is a hook agy itself must honour; it is not for production until the five Antigravity probes pass on the target.
- Added: Pre-seeded per-run CLI configuration (`$HOME/.gemini/antigravity-cli/settings.json`) with `toolPermission = "strict"`, `enableTerminalSandbox = true`, `allowNonWorkspaceAccess = false`, unified permission syntax, and refusal of shell, commands, web, browser, and MCP.
- Added: Deterministic supervisor-owned `PreToolUse` hook (`pre-tool-hook.mjs` + `hooks.json`) enforcing mode profiles and workspace path containment (`judgeWorkspacePath`), and outputting an audited `ApprovalLedgerEntry` ledger (`hook-ledger.jsonl`).
- Added: Zero-inference preparation check for Antigravity (`vibe-supervisor prepare check`) validating settings and hooks, running zero-inference slash command read-backs (`/config`, `/hooks`, `/permissions`, `/skills` through a refusing loopback proxy), executing synthetic hook evaluations, running five probes through agy itself with a fixed fake key and a scripted loopback model (hook invoked and deny honoured, hook failure modes deny, stream tool-event shape, proxy honoured, project configuration above the workspace not loaded), and issuing a preparation receipt bound to the `agy` binary SHA-256 digest. Any probe that does not pass fails the receipt.
- Added: Untrusted workspace extensions guard (`assertNoProjectAntigravityExtensions`) rejecting projects with `.gemini`, `.agents/hooks.json`, `.agents/mcp_config.json`, or `.agents/plugins`.
- Fixed (cold review before release): an unreadable path argument now denies for every tool; only known visible-answer stream shapes are kept and other text is withheld and counted; Google API keys are redacted; agy gets an exact environment without `ANTIGRAVITY_HOME` or `MISTRAL_API_KEY`; one executable resolver binds the receipt to the spawned binary, re-hashed before spawn, and the version probe runs without secrets; budgets use canonical roots and count every session; output overflow fails as an output limit instead of a timeout; leftover helper processes are terminated and verified.

### Access control & exclusions

- Added: `excluded_globs` configured per allowed workspace root, anchored at root, evaluated in linear time, dropped from review listings, merged into worker denylists, verified in read-backs, and enforced by approval handlers (`path_excluded`).
- Added: Protection against nested roots removing parent exclusions, invalid canonicalization, or exceeding the 100-glob limit.

### Observation, ceilings & accounting

- Added: Audited tool-call counts in every run record and event stream (`usage.tool_calls` holding `executed`, `denied_by_handler`, and `denied_by_policy`).
- Added: Limits enforcement in run records (`limits.max_tokens`, `limits.max_cost_usd`, and `limits.max_model_calls` backstop).
- Added: Daily cost ledger (`daily_cost_ledger.json`) and per-root spending limits (`budgets.<root>.max_cost_usd_per_day`), enforcing 24-hour rolling ceilings across standard and isolated session runs and surfacing budget blockers in `vibe_status`. A USD budget is rejected with `backend = "antigravity"`, which reports no cost.
- Added: `vibe-supervisor runs usage [--since <YYYY-MM-DD>] [--root <path>] [--json]` CLI command.

### Verification, auditing & standardized exports

- Added: Run approval ledger saved as `artifacts/approvals.json` (up to 4,096 entries) and included in `runs export`, with sanitization of out-of-workspace paths to `<outside-workspace>` and digest verification (`source_sha256`, `exported_sha256`).
- Added: structured review findings: `vibe_review_start` takes `output: "findings"`, the worker is asked to end with a JSON findings block, and the supervisor validates each finding (path inside the workspace and not excluded, line bounds within the file) and saves `artifacts/findings.json` with the rejected entries counted.
- Added: SARIF 2.1.0 export of those findings (`vibe-supervisor runs sarif <run-id> [--output <file>]`), with stable per-finding fingerprints.
- Added: `vibe-supervisor runs usefulness [--since YYYY-MM-DD] [--json]` calculating decided edit run acceptance rates.
- Added: Multi-session run enumeration (`runs list` scanning up to 128 isolated session directories; `runs show` and `runs tail` read the data root's runs).

### Fixed

- Fixed: under `serve --isolated`, readiness and starts looked for the preparation receipt in the per-connection session directory instead of the selected configuration's directory, so an installed candidate with a passing `prepare check` reported not eligible.
- Fixed: on macOS a process group whose only members were zombies counted as running, so a naturally exited worker could be reported as `worker_termination_unverified`.

### Releases

- Documented: Pre-release `v2.0.1` published at `5a17ac2` with tested archive `7978719c…`.
- Documented: Pre-release `v2.0.2` published at `7b2ed88` with tested archive `84bff941…`.

## 2.0.2 — run reporting after the 2.0.1 sitting

Release: the tested archive from `7b2ed88` (SHA-256 `84bff94130ea342baa26be3a7567c282ff22ef7b3f32c0f7817113afc8a3cf09`), published as a pre-release by the owner. Everything after `5a17ac2`, the commit 2.0.1's tested archive was built from. The runtime changes are reporting only: launch, the pin, the session configuration and read-back, the approval handler, the event validator, cleanup, packaging and the conformance script are unchanged from 2.0.1, and restart recovery only also records the failed outcome; it still launches, resumes and replays nothing. No target gate of 2.0.1 transfers to this archive; `docs/acceptance.json` records, gate by gate, which 2.0.1 evidence is a reasonable basis and what 2.0.2 still needs.

- Fixed: closing a run lost its outcome, so an exported report showed `execution.state` `unknown` and no start time for a review that had completed. The run record now keeps `execution_state` (`completed`, `failed` or `cancelled`) beside the close state, records `started_at` when the run is first observed running, and restart recovery sets both to failed; a record written without the field still reports `unknown`. The run schema lists `execution_state`.
- Changed: a count-only `reasoning_observation` diagnostic at the end of each turn records the structured reasoning entries dropped from the stream (`streamed_entries`) and from the audited history (`history_entries`), and whether that audit completed (`history_audited`); `runs export --include events` keeps the three fields. It replaces scanning private files for a word, which cannot attribute anything to generated reasoning. No content is kept.
- Changed: an export without recorded cleanup evidence says the evidence was not recorded or the run has not settled.

Documentation:

- The nested-write probe in the target acceptance procedure names `tools.file_system.write_file` with `path` and `content`, as Vibe 2.26.1's source defines it, and asks for labeled review rows instead of an unlabeled sequence (hosted continuation). The thinking-off gate reads the structured counts instead of the word-count watcher.
- Worker answer quality is stated as a limit in the README, [security](docs/security.md#what-is-not-isolated) and [compatibility](docs/compatibility.md): the supervisor reports what the worker did, not whether its answer is right.
- The target machine may fix code it finds broken on a branch pushed for review; the fix is a new candidate whose earlier evidence does not transfer.
- The recorded target evidence of 2.0.1 is in `docs/acceptance.json` and compatibility.

## 2.0.1 — one version; acceptance, preparation and validation

Release: the tested archive from `5a17ac2` (SHA-256 `7978719c0010c8bad27ff9982ee930b392040b5f5339cb1493467d5dae2bae4e`), published as a pre-release by the owner. On main since 2026-10-15. It combines the one-version cleanup with the coordinator workflow built in parallel on the 2.0 line. The five MCP tools, the one active slot, the detached edit worktrees and the no-replay rule are unchanged. No target gate of 2.0.0 or of an earlier build transfers to this one; `docs/acceptance.json` records which gates its own target sitting closed and which stay open.

Known limit (owner decision 2026-10-16): Worker answer quality is not guaranteed and is not a supervisor gate. On the target, the hosted review ran with read-only integrity and verified cleanup but its answer was wrong, and the hosted edit was reported rejected by its acceptance contract; the supervisor's isolation, permissions, events and cleanup were observed working in both. Verify every result independently: the acceptance contract, the export and your own checks decide, never the worker's summary.

Fixes from the target sitting:

- Fixed: the preparation kit could name different bytes than the archive it shipped with. npm runs `prepare` during `npm pack` even with `--ignore-scripts`, which rebuilt `dist` without its SBOM, and packaging hashed the candidate only after regenerating the external SBOM. `package:rc` now captures the candidate identity right after packing, installs the exact archive offline with lifecycle scripts off into a temporary private prefix, and announces success only when the installed identity, version and conformance-script hash match the kit and every kit checksum verifies; the delivery `SHA256SUMS` now lists the kit files, and the temporary installation is removed on success or failure ([preparation](docs/preparation.md)).

One version:

- Fixed: the validation helper's lockfile check matched `excludeLinksFromLockfile`, which every pnpm 9 lockfile contains, so every pnpm project was blocked; it now matches only dependency specifiers.
- One supported version: only the latest release is supported, and Vibe 2.26.1 is the only Vibe release described or accepted.
- The development history, the recorded evidence of earlier candidates and the superseded launcher decision record are removed from the tree. The wire facts keep their basis in [compatibility](docs/compatibility.md#source-basis): the Vibe tag commit and the SHA-256 of every file read.
- New target acceptance procedure: the reusable steps, authorizations and stop rules that prove a build against one Vibe release on the machine that runs Vibe, including the disconnect procedure. The evidence placeholders are in AGENTS.md.
- The disconnect and fixture-verification scripts and their tests carry neutral names: `scripts/disconnect-client.mjs`, `scripts/disconnect-observer.mjs`, `scripts/fixture-verify.mjs`.
- The unverified Codex plugin scaffold is removed; Codex plugin packaging returns in 2.2 in the current layout.
- Saved run records with an unknown engine are skipped by the same rule as any other unreadable record, without a special case.
- `docs/acceptance.json` keeps the 2.0 gates, verified and unverified, and drops every record of other candidates. A test fails the build when a document, script or source file refers to another supervisor version, another Vibe version or the removed history.

Target conformance repairs ([ADR 0005](docs/adr/0005-target-conformance-repairs.md)), from the first no-inference check of 2.0.0 against the installed Vibe:

- A null `harnessSelectionSource` in `config/read` is accepted as provenance; the unified-harness, hooks and skills checks stay strict.
- Vibe 2.26.1 refreshes a remote managed configuration at session open whenever a provider key is present. Each worker now gets an owned loopback `vibe_base_url` that answers only `GET /api/v1/code/managed-config` with a disabled policy and refuses everything else; the URL is required in the effective read-back before the first turn, and the listener closes with the worker. Remote organization policy is excluded by design. Provider inference URLs are unchanged.
- The conformance check's network control enables telemetry and experiments, every request a subject run makes fails the check, and the experiments-specific gate stays unverified from host-only observations.

Vibe's own skills ([ADR 0006](docs/adr/0006-bundled-vibe-skills.md), owner decision):

- The read-back accepts Vibe 2.26.1's packaged plugin skills `vibe:create-plugin`, `vibe:skill-creator`, `vibe:vibe` and `vibe:worktree`, each with source `plugin`, scope `builtin`, no registry and a unique name. Unknown, duplicate, provenance-free and user/project/registry entries still fail. User and project skills stay disabled, and the tool profiles and approval rules do not change.

Acceptance and reporting ([workflow acceptance](docs/workflow-acceptance.md)):

- `vibe_edit_start` takes an optional strict `acceptance_contract`: exact allowed and required changed paths, `file_exists`, `file_absent`, `text_contains`, `text_not_contains` and `file_sha256` assertions, and required coordinator validation IDs. It is normalized, hashed and frozen before launch, and evaluated on the committed base plus the exact exported patch in a private index. Checks never run project code; missing, unsafe or changed inputs give `incomplete`, never a pass.
- Execution, automated verification and the coordinator's assessment are separate. `vibe_close` takes an optional `assessment` bound to the patch and contract hashes and the coordinator's validations; assessments append, including corrections after close.
- `vibe-supervisor runs verify|export <run-id> --out <directory>` writes a sanitized report (`report.json`, `checks.json`, `diagnostics.json`, `REPORT.md`, `SHA256SUMS`), optionally with the exact patch and projected events; no transcript, reasoning, receipt or credential is exported, and a patch that trips the credential check is refused rather than rewritten.
- Run records keep prompt, completion and cached tokens, model calls and the source of the cost estimate, the model name, alias, thinking setting and prices reported at startup and after each verified handoff, and the cleanup outcome. Unknown identities, prices and phase boundaries stay unknown.

Preparation ([preparation](docs/preparation.md)):

- `npm run package:rc` writes a version-matched `preparation-kit-<version>/` beside the archive. `vibe-supervisor prepare check --kit <dir> --config <file>` verifies the kit against the installed candidate, runs the no-inference conformance check once with a fixed fake key and the refusing network observer, and saves a private receipt and report beside the pin manifest. Starting a check invalidates an earlier pass.
- Ordinary dispatch requires a matching preparation pass for the candidate, pin manifest, Node runtime, platform and policy (allowed roots excepted). Readiness reports `workspace_eligible` separately from `eligible`, the connected `candidate` and the `preparation` state, and an optional `expected_candidate` detects a connection running another build. The pin is still checked at launch.

Validation copies ([validation workspaces](docs/validation-workspace.md)):

- `vibe-supervisor validation prepare` creates independent baseline and candidate Git copies from an immutable base and the exact patch bytes, with hooks and global Git configuration off, a filtered environment and an exact package-manager pin; dependencies install only from a private copy of a populated offline cache with lifecycle scripts off, and unsupported project configurations are explicit blockers. It runs no project checks. `validation clean` removes only an owned copy whose content still matches its manifest.

The coordinator skill describes the main-chat coordinator, deterministic acceptance before any rejection, append-only corrections, preparation and validation, and the evidence-backed fallback rule.

## 2.0.0 — one engine: a client of Vibe's app-server

Version set on 2026-10-14. The GitHub release follows the target-machine acceptance recorded in `docs/acceptance.json`.

The supervisor drives Mistral Vibe 2.26.1 as a client of `vibe-app-server` (JSON-RPC over stdio, one process per run). The five MCP tools and every boundary are described in [ADR 0004](docs/adr/0004-app-server-client.md). The runtime has only been exercised against a scripted fake server, and every 2.0 gate in `docs/acceptance.json` is open.

- No `backend` configuration key, no second backend, no worker diagnostics file or `VIBE_SUPERVISOR_DIAGNOSTICS`, and no `grep` tool. Tool names and outcomes are in the event log instead.
- Breaking: `paths.vibe_pin_manifest` is required, and a configuration with a `backend` key is rejected. Generate the manifest with `vibe-supervisor pin-manifest` on the machine that runs Vibe; `setup` adds the default path.
- Pin: before each spawn the installed `mistral_vibe` files are hashed against the manifest, and the server must report exactly 2.26.1. Drift fails closed. The check covers that distribution's `RECORD` only, not dependencies, `.pth` files, the interpreter or `__pycache__`.
- Enforcement: the session configuration and `VIBE_*` environment disable subagents, shell, connectors, skills, MCP, telemetry and session logging; a supervisor-written agent profile asks for every profile tool and denies reserved and secret paths; the startup read-back fails the run on any difference before the first turn; the supervisor answers every approval, approving only the profile's tool on an in-workspace path and denying anything else after 5 seconds; and the event validator fails a run on any allowed effect it did not approve, any unknown history entry kind, or a gap in event ids.
- Reviews have `read_file` only and no search or listing tool. The model's catalogue still lists `write_file`, `edit`, the shell tool and `run_typescript`, which the protocol cannot hide; they are refused when called and recorded as `tool_denied` events (fields `tool`, `outcome`, `reason`, `entry_id`, `path`).
- Stop reasons `turn_limit`, `token_limit`, `price_limit`, `refusal` and `cancelled`. New optional `limits.max_tokens` and `limits.max_cost_usd`, enforced by the supervisor because the Vibe server does not enforce them. Usage and cost are rebuilt from the session statistics.
- Run records, events and results name the engine as `backend: app-server`. `doctor` runs the pin check, and its provenance records the backend.
- Reasoning stays off disk: session logging is off, thinking is off, Vibe's throwaway store lives in a private `TMPDIR` that is deleted at close, and restart recovery deletes the private directories of interrupted runs and warns when it cannot. A reaper process kills the worker group if the supervisor disappears or the deadline passes. The credential reaches the worker only in its environment, resolved from `MISTRAL_API_KEY` or the macOS Keychain by Node.
