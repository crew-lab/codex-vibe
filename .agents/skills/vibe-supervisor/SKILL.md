---
name: vibe-supervisor
description: "Use for one bounded Mistral Vibe review or isolated edit through the local Vibe Supervisor MCP tools. Do not use for deployment, credential handling, or automatic patch application."
license: MIT
---

# Vibe Supervisor

The supervisor exposes exactly five tools: `vibe_review_start`, `vibe_edit_start`, `vibe_status`, `vibe_result`, and `vibe_close`. It accepts stable Vibe releases at or above the configured minimum (default 3.1.5), without a per-release allowlist. The installed version is discovered automatically; the server version and installed files must match the installation manifest exactly. After a worker version update the next readiness check re-pins and re-prepares itself. Incompatible runtime behavior and file drift still fail closed. Match this skill to the selected installed candidate; updating skill text does not update a connected server. If the installation predates the artifact-intake repair described below, upgrade the candidate before relying on that behavior; see [current state](https://github.com/crew-lab/codex-vibe/blob/main/Handoff.md). Check the selected candidate’s hosted qualification against its recorded target-gate evidence; preparation alone does not establish it. Each owning server/storage instance accepts one active run; a competing start is rejected immediately. A run is one-shot: there are no follow-up prompts or restart recovery. If the supervisor restarts during work, the run is marked failed. The Antigravity backend is experimental and opt-in (`experimental.antigravity = true`); use it only when the configuration selects it, and see [security](https://github.com/crew-lab/codex-vibe/blob/main/docs/security.md#antigravity-backend-experimental).

Vibe's packaged plugin skills are accepted only when the runtime reports their required plugin provenance; user/project/registry skill entries are refused. Skill instructions never grant extra tool or path permissions. Shell and network tools are disabled. The supervisor's policy is not an OS sandbox. Reviews are read-only (`read_file`) over an allowlisted workspace; edits can read, write and edit inside the worktree, need a Git repository root and explicit `base_ref`, and run in a detached supervisor-owned worktree. The worker's patch is exported for review and is never applied, committed, merged, or pushed automatically.


Codex may have two of these servers: `vibe-supervisor` runs Vibe and a second one, usually `vibe-supervisor-agy`, runs the experimental agy worker. Use the Vibe server unless the task asks for agy. Call readiness, `task authorize` and the start on the same server; the readiness reply names its `backend` (`app-server` or `antigravity`).

## Prepared installation: short path

For an already prepared installation, start at [Check readiness on the connection](#check-readiness-on-the-connection), requiring the expected candidate, preparation PASS, eligibility and a free slot, then follow [Run one bounded task](#run-one-bounded-task) through [Check the result](#check-the-result).
For setup and blockers, start at [Prepare before connecting](#prepare-before-connecting) and [local operation](https://github.com/crew-lab/codex-vibe/blob/main/docs/local-operation.md).


## Coordinator, acceptance and fallback

The main chat coordinates and independently verifies. Vibe is the bounded implementer. A fallback implementer is used only after verified artifact rejection and within the user's authorized workflow; do not appoint it coordinator by default. Never infer failure from an abbreviated worker summary. Preserve the original patch/export hashes and inspect deterministic checks first. If the patch is correct, validate it unchanged. A mistaken rejection must be corrected in append-only assessment history, with the review error attributed to the coordinator. Keep Vibe and fallback changes/evidence separate; never claim fallback edits were applied when they were discarded.

The owner's implementation request already authorizes necessary task-scoped installation/switching, no-inference preparation and adding only the named task root while preserving settings and rollback. Do not ask again for these steps. It does not authorize extra hosted starts, broader access, commit/push/merge/deploy or publication. Keep the original budgets. A deterministic preparation failure stops that check: diagnose and repair, then verify the changed artifact. Preparation/infrastructure failure is not implementation rejection and does not automatically trigger fallback.

Before dispatch, map every required acceptance criterion to the user request, an applicable repository rule or an explicit task constraint. Keep coordinator preferences advisory. Use text/hash assertions only when the exact bytes are required; check behavior and equivalent implementations through named coordinator validations. For example, both `import assert from "node:assert/strict"` and `import { strict as assert } from "node:assert"` provide strict assertions. A requirement for named `node:test` cases still requires named callbacks; an import string or a passing `node --test` command alone does not prove that structure. Freeze an acceptance_contract with exact allowed/required paths, genuinely required text/hash assertions and coordinator validation IDs. For an edit, also pass `allowed_write_paths` naming the files or `dir/` prefixes the worker may write, so the handler refuses writes elsewhere during the run. Readiness enforces preparation; inspect workspace_eligible, preparation, candidate and optional expected_candidate on the native connection. These checks are separate from hosted acceptance. Caller-selected request/contract/patch/validation files use the tool's bounded input reader: normal owned, canonical, single-link `0644` or `0600` files are accepted without manual permission repair when group/other write access is absent. Internal grants, manifests, receipts and saved artifacts remain private and strictly validated. Do not chmod unknown files or parents; follow typed input/artifact diagnoses. See [artifact handling](https://github.com/crew-lab/codex-vibe/blob/main/docs/artifact-handling.md). Preflight the selected validation path on the actual baseline before any hosted start: establish required manifests, manager/cache availability and executable checks. Use `validation prepare` for owned baseline/candidate copies and explicit offline dependency preparation; blockers do not authorize scripts or network fetches. In a build supporting copy-only preparation, `--no-install` needs no package manifest, lockfile or manager and records no dependency readiness; older installations may still require these inputs. Diagnose that mismatch before dispatch, rather than discovering it after a hosted edit.

After the bounded run, compare exported bytes and hashes, then run the declared coordinator checks. Record execution outcome, automated verification and coordinator decision separately. `vibe_close` assessments bind patch/contract hashes and coordinator validation results; accepted requires automated PASS plus all required validations. Preserve failed/incomplete evidence. Use `runs export --out ...` for sanitized reporting, with optional patch/projected events only. Never collect raw transcripts, reasoning, credentials or private receipt histories for reports. New hosted attempts require remaining explicit allowance. See [acceptance](https://github.com/crew-lab/codex-vibe/blob/main/docs/workflow-acceptance.md), [preparation](https://github.com/crew-lab/codex-vibe/blob/main/docs/preparation.md) and [validation workspaces](https://github.com/crew-lab/codex-vibe/blob/main/docs/validation-workspace.md).

## Administrative permission and the current procedure

Follow [local operation](https://github.com/crew-lab/codex-vibe/blob/main/docs/local-operation.md) for the current path. Grant registration writes Supervisor-private state; a restricted project command environment needs the host-supported scoped administrative command permission for the selected CLI, runtime and configuration. Native readiness does not establish that command permission. An approval rejection is a host-policy blocker, not a worker failure or reason to rebuild. Do not bypass it through alternate storage or execution.

## Prepare before connecting

1. Select the intended installed artifact and configuration. If the explicit config does not exist, initialize it first with `vibe-supervisor allow --config <selected-config> <canonical-workspace>`; this creates a private config and adds only that workspace. Then use the same config for doctor and serve. An explicitly selected missing or invalid file on doctor/serve must fail with its path; do not fall back to another home configuration. The default data root is `~/Library/Application Support/VibeSupervisor-oneshot` on macOS, `%APPDATA%/VibeSupervisor-oneshot` on Windows, or `${XDG_DATA_HOME:-~/.local/share}/vibe-supervisor-oneshot` on Linux. `VIBE_SUPERVISOR_HOME` is an explicit override.
2. Run `vibe-supervisor doctor --config <selected-config> --json`. This checks local prerequisites and pinned Vibe compatibility, not provider authentication or hosted inference. Keep the reported selected config and data path as separate facts.
3. Choose a clean reviewed Git base: select its existing immutable commit and pass it as `base_ref`; preserve unrelated uncommitted changes. The supervisor never uses uncommitted source bytes as an edit base.
4. For Codex, use the default isolated setup registration; an existing registration needs `--isolated` and reconnection to prevent other chats from competing for its storage lock. This does not change allowed roots. Connect to the selected server; the readiness call below identifies it by `server_version` and proves the tools are callable, with or without a protocol handshake. A CLI version or doctor result does not establish the identity of an already-open desktop connection. Authentication is observed only during a real run.

## Check readiness on the connection

Every delegation starts with a native workspace readiness call on the connection that will run it: `vibe_status` with `workspace` (absolute canonical path), `operation` (`review` or `edit`) and, for an edit, `base_ref`. It starts nothing and costs no inference. Read `server_version`, `server_instance_id`, `policy_path`, `policy_revision`, `restart_required`, `eligible`, `blockers`, `effective_limits` (the turns and deadline an omitted field gets) and `worker.refreshed`; `supervisor_version` in run output describes a saved run, not this server. Compare `server_version` with the build the task expects, and pass `expected_candidate` when the task names one.

- If the Vibe tools are absent from the connected catalog, or the call cannot reach the server, classify the attempt as CONNECTION_FAILED.
- On `VSUP_PREPARING` the supervisor is writing its records after an install or update: call readiness again with `wait_seconds: 300`, at most three times, then classify it as PREPARATION_FAILED and report the blocker with its `stage` and `reason`.
- If `eligible` is false otherwise, classify it as PREPARATION_FAILED and report each blocker's code and remediation. An allowlist approval in the selected config is seen on the next check without a restart; on `VSUP_RESTART_REQUIRED` ask the owner to restart the server (or revert the boot-bound setting).
- A start refused before the grant is spent (`details.attempt_consumed: false`: a missing credential, a pin mismatch, stale preparation) created no run and used no attempt; fix the cause and start with the same grant, except after a Vibe re-pin, which the grant no longer matches: authorize again. A run whose execution state is `not_started` (`details.launch_failed: true`; the cause is in `details.reason`) was never sent to the worker: an infrastructure failure, not the task's attempt, but its grant is spent; follow its `next_action`.
- Neither is a Vibe run result, a failed inference run or a successful Vibe test. Route it to repair, and do not silently fall back to another implementer. Handing the work to another implementer despite an infrastructure failure is an explicit, separately reported decision that leaves the Vibe test blocked.
- When `eligible` is true, pass its `readiness_receipt` to the matching start before `receipt_expires_at`. A receipt rejection (`VSUP_READINESS_RECEIPT_INVALID`) created no run: check readiness again rather than retrying the start blindly. A receipt is not authorization for the task and does not prove provider authentication.

## Run one bounded task

Collect the desired outcome, concrete acceptance criteria, canonical allowed workspace, exact file scope, exclusions, and explicit Git base for edits. Never put credentials in task text. Check the real connected tool schemas and do not invoke fields or tools absent from that catalog. The sequence is fixed:

1. Readiness, as above. The eligible reply carries `task_authorize`: `argv` is the exact `task authorize` command bound to the connected server (its Node executable, its CLI entrypoint and its `--config`), `request_template` is `{ "operation", "request": { cwd, context_files | base_ref } }` for this workspace and operation, and `expires_at` is the grant expiry the command carries (30 minutes). No `--runtime-node` is needed with it.
2. Write the request file privately outside the repository (mode 0600): start with `request_template`, then add every intended field supported by that operation: `task`, `max_turns`, `timeout_seconds` and `wait_seconds`; for reviews, any `context_files` and `output`; for edits, `acceptance_contract`, `allowed_write_paths` and any `prepared_inputs`. Freeze omissions and values before authorization. The start must forward the complete `request` unchanged, not just the template and task.
3. Run `task_authorize.argv` with only `<private-request-file>` and `<owner-reference>` replaced. The host's command permission is the owner's per-start check: a refusal is a stop, not something to route around. The command prints `authorization_id` and `attempt_id`; keep them private. The grant authorizes one start of this exact request.
4. Start with exactly the same request plus `authorization_id`, `attempt_id` and the `readiness_receipt`, before `receipt_expires_at`, on the same connection. On `VSUP_AUTHORIZATION_INVALID`, inspect `details.differing_fields` and determine the cause; re-check readiness for runtime drift. Only after an identified correction and within the authorized attempt budget may a new grant be registered. Never retry blindly or reuse identifiers; stop if the cause or allowance is unclear.
5. Follow the run with cursor-based `vibe_status` calls, read `vibe_result`, then check and close it as described below.

The readiness receipt is admission evidence and does not replace the grant. One started run owns the instance's active slot until backend close verifies termination. If close reports termination unverified, keep the run inspectable and do not start another run on that slot. Do not queue, and never replay a task after a restart. A failed run's grant is spent: never resend it. When it carries `retry_after_seconds`, close it, wait that long, run its `task_authorize` again for the same request, check readiness and start once; the retry spends one hosted start from the user's allowance, and a second retryable failure is reported, not retried. Without it, do not retry; start again only after changing what `error.remediation` names. A failed edit with changed files is only reported. A correction after a failed check is a new task ([After a failed check](#after-a-failed-check)).

Files matched by the root's `excluded_globs` or the fixed secret denylist are refused to the worker; leave them out of the file scope. A root with a daily budget refuses a start with `VSUP_BUDGET_EXCEEDED` once its 24-hour spending reaches the ceiling; do not move the task to another root to get around it.

Keep turns, deadline, output limits and wait bounded. Do not raise limits or rotate accounts after a failure. Write the task text from a template below.

## Choose the review context

The Vibe worker cannot search: it has `read_file`, which also lists a directory below the workspace root (not the root itself), and nothing else. You can search, so do it before the grant is registered and hand the worker the result as `context_files`. A review with `context_files` carries no workspace listing, so the files you choose are what the worker starts from; a review without them gets a bounded listing instead.

1. Search the repository yourself (`rg`, or your own tools) for the symbols the question names, their call sites and the tests that cover them. Open what you find; a file that only mentions the symbol in a comment or an import is not context.
2. Choose at most 8 files: the definitions, the callers whose behaviour the question depends on, and the tests that pin the current contract. Fewer is better. The schema takes 50, but each file is one `read_file` turn before the worker can answer, so 8 files fit the default turn limit with room for the answer, and a longer list is a sign the question is too wide for one review; split it instead.
3. Put their repository-relative paths in `context_files` in the request file. The supervisor checks each at admission (it must exist, resolve inside the workspace and match no `excluded_globs`), lists each in the prompt as an approved context path, and binds its path and content digest into the grant.
4. Name the same files in the task text, in reading order, with one clause each on why they matter, so the worker reads them first and knows what to look for in each.
5. Never include a secret-named file (`.env*`, `.envrc*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`), an excluded file (`VSUP_WORKSPACE_INVALID` refuses the start) or a generated one (`dist/`, lockfiles, build output): a generated file spends a read on nothing and never answers a question about the source.

The list must be final before `task authorize`: adding, removing or reordering an entry, or a change to a listed file's content, after registration refuses the start with `VSUP_AUTHORIZATION_INVALID` and `differing_fields: ['context_files']`.

For each real review, log beside its usefulness entry how many context files were passed and how many `read_file` calls the run executed (`usage.tool_calls.executed` in the result, or the `tool_call:read_file:executed` count in `runs export`), with whether the answer was accepted. New review records and sanitized exports report `context_file_count` (including zero); older exports report `null` for unknown. Preserve the request-side count when available and never interpret unknown as zero.

## Write the task from a template

The tasks that produced accepted answers on the target were narrow and checkable; the one real-project review ran safely but its answer was not accepted. Fill one in: replace each `<...>` and keep every line. When a brief describes a command-line flag or an exact output, give the exact command line and the exact expected bytes as literals: the worker cannot run anything and otherwise guesses spellings, and two rejected patches used a wrong option key and a malformed expected string.

The supervisor already gives every worker a fixed rule text: what its tools are and their limits, that nothing can be run, how to report a finding, edit hygiene (exact `old_string`, smallest diff, no new comments, no trailing whitespace, no scratch files), and to stop once it has answered. Vibe receives it as its system prompt and agy at the head of its prompt. Do not repeat those rules; spend the task text on what only you know about this task.

Review. Before filling it in, do the three things that decided whether real reviews came back usable:

- **Run what you can run.** The worker cannot execute anything, and arithmetic or tracing in its head is where its answers went wrong. For every input you name, run the code yourself first and put what you observed in the task. The worker then explains a difference you measured instead of guessing at one.
- **Ask for the working before the answer.** A worker told to answer in a few lines skips the trace and gets it wrong. Ask for the steps first, with intermediate values, and let it be long.
- **Give the answer as a form to fill in.** Write out the exact lines you will read, with the fixed parts already in place and a placeholder for each value, and say that only the placeholders change. Ask for the wrong source line quoted exactly, not described. When you read the answer, take the values from the filled-in form and ignore the same labels in the working; never reject a review for its layout when its substance can be checked.

```text
Read only <file>, <file>[, <file>]. Do not open other files.
Question: <one question, e.g. whether parseLimit(value) rejects negative input as CONTRACT.md requires>.
Evaluate these inputs: <input>; <input>; <input>.
Failing evidence: <what you ran and what it returned for each input, e.g. `parseLimit("-1")` returns -1 | the failing command and its exact error | none>.
Work first, answer second. Under the heading "Working", take each input through the code step by step and write every intermediate value: once following <the requirement> and once following the code exactly as written. At each comparison use the operator the code really has. <If you gave observed values: your result must equal them; if it does not, trace again.>
Then return this form with each <...> replaced and nothing else changed:
<Input 1: the first input>
<Expected: ...>
<Actual: ...>
Then one line per finding: "Finding: <file>, <function>: <the source line that is wrong, quoted exactly> - <what it does wrong and which input shows it>".
"No defect found in the inspected scope" is a valid answer; do not invent a finding.
No style advice, refactors or recommendations outside the question.
Order of the final answer: the conclusion in one line, the working, the filled-in form, the findings.
```

Edit. Before filling it in, settle four facts from the repository yourself; each one answers a way real edits were rejected:

- **Project root.** Which directory holds the package or script, and how the code finds files at run time (an argument, the working directory, or a path relative to its own module). Name it; do not let the worker guess.
- **Test imports.** The test framework and the exact import specifier from the test file to the code under test (for example `../src/link.mjs`), copied from an existing test where one exists.
- **Conflicts and partial writes.** What the change must do when a destination exists, a parent is a symlink, or the second of several writes fails: usually check everything first and write nothing on failure. Put each case in the template and, where bytes can show it, in the acceptance contract; otherwise make it a coordinator validation.
- **Type checking.** If the project is checked by TypeScript or another checker, name the settings that bite, for example `strict` and `noUncheckedIndexedAccess`. The worker cannot run the compiler, so it must know that regex groups, array elements and `split` results may be `undefined` and must be narrowed before use.

```text
Read <file>, <file> first.
Project root: <directory>. The code finds files by <argument | working directory | path relative to its own module>.
Then create or change only: <path>, <path>. Do not touch any other file.
Change: <what to add or change, with the exact function names and semantics>.
Must reject or preserve: <each edge case, e.g. a trailing blank line, CRLF, an unsafe path>.
On a conflict or failure: <e.g. check every destination before writing; if any check fails, write nothing and report which>.
Tests: <test file> using <framework>, importing the code as <exact specifier>, covering <cases>. Match named or default imports to the declared exports.
Type checking: <e.g. TypeScript strict with noUncheckedIndexedAccess: regex groups and array elements may be undefined, so narrow them before use | none>.
Final answer: what changed, then the files changed.
```

Turn limits: `max_turns` 12 was measured on a review of two or three files; raise it only with the number of files to read. An edit, and a correction most of all, leaves `max_turns` unset so the configured default in `effective_limits` (25 unless the config changes it) applies; a correction given 12 ran out of turns after finishing its work. Record whether the answer was accepted, so the template can be improved; `vibe-supervisor runs usefulness` summarizes the recorded assessments of edits and counts reviews without assessing them.

## Check the result

**Before accepting an edit, run the task's focused tests and its documented reproduction on the exported patch in a validation copy, even when the acceptance contract passed.** A passed contract means the patch has the right shape, not that the code works: a rejected correction passed every contract check and still refused valid input. Likewise accept a fix a review proposes only after the failing command passes on it; a correct diagnosis is not a working fix. For a review, check the final answer, stop reason, warnings, integrity result, `usage.tool_calls` and `context_reads` (which named files it read, which it left unread, what else it read; a review that read nothing answered from nothing); `vibe-supervisor runs sarif <run-id>` exports its findings as SARIF. For an edit, inspect the result, fresh exported patch, changed and residual files, and hashes while the worktree remains available. Request a transcript only if needed to resolve a specific uncertainty; keep it private and out of reports. Verify the exact candidate in a separate disposable copy; do not run commands or tests inside the worker worktree or original source checkout. Accept only the reviewed delta. A `completed` edit is judged by its acceptance contract and your checks whatever `stop_reason` says (`provider_error`, or the turn limit or deadline after audited writes; `warnings` say which); do not require `end_turn`. Coordinator verification does not turn an unsuccessful Vibe run into a Vibe success.

Close the run after verification. Request cleanup only when the exported artifact is current. A pristine worktree can be removed after ownership checks; a dirty or uncertain one is retained with its path and reason for review. Keep the exported patch available and do not force-delete retained data. Report the server version, source/base, actual checks, stop reason, authentication outcome if observed, and any unresolved cleanup or acceptance gate. macOS Apple silicon is the supported platform; a clean-account installation is not yet verified. Completed means execution ended, not that the answer is correct; the coordinator still owns acceptance and cleanup.

## After a failed check

Check an exported edit in a validation copy in this order: the project's compiler or type checker, then its linter and whitespace check, then the tests and the reproduction. Stop at the first failure; a patch that does not compile has nothing else to tell you.

When a check fails on a patch that is otherwise on the right track, you may start one correction. It is a new task, not a replay, and it continues from the rejected patch rather than redoing it:

- **Close the first run first.** Export its patch, validate it, and close the run as rejected with the failing check. A started run holds the one slot until it is closed, so the correction cannot start before that.
- **Its base is the rejected patch as an unreferenced commit.** Build it in a private index, so the owner's branches, refs, index and working tree stay as they are; the run's worktree keeps the commit alive without a ref:

  ```sh
  idx="$(mktemp -d)/index"
  GIT_INDEX_FILE="$idx" git -C <repo> read-tree <base>
  GIT_INDEX_FILE="$idx" git -C <repo> apply --cached --binary <rejected-patch>
  tree="$(GIT_INDEX_FILE="$idx" git -C <repo> write-tree)"
  git -C <repo> -c user.name=coordinator -c user.email=coordinator@localhost commit-tree "$tree" -p <base> -m "rejected patch"
  ```

  Pass the printed full SHA as `base_ref` to readiness and the start, with no `prepared_inputs` (they bind the source `HEAD`). The correction has its own request file and grant and spends one hosted start from the user's allowance; if none remains, stop and report.
- **Its contract checks only the correction.** `$scope` and `$required_changes` compare with that base, so `allowed_changed_paths`, `required_changed_paths` and `allowed_write_paths` name only the files the correction must change. Keep the original text, hash and `node_test` checks: they read the whole tree, so they still check the finished change.
- **The task text is the original task plus the failure:** the exact command, its exact output for the first few failures (file, line, message), the lines they point at, and one sentence on what the previous attempt got wrong, for example "the parsed month and day may be undefined under `noUncheckedIndexedAccess`; narrow them before use". Say that the earlier change is already in the tree and name what of it must stay untouched.
- **Validate base plus both patches.** A validation copy cannot fetch the unreferenced commit, so combine the two patches in another private index, never the repository's own, and run `validation prepare` on the original base with the result:

  ```sh
  idx="$(mktemp -d)/index"
  GIT_INDEX_FILE="$idx" git -C <repo> read-tree <base>
  GIT_INDEX_FILE="$idx" git -C <repo> apply --cached --binary <rejected-patch>
  GIT_INDEX_FILE="$idx" git -C <repo> apply --cached --binary <correction-patch>
  GIT_INDEX_FILE="$idx" git -C <repo> diff --cached --binary <base> > <combined-patch>
  ```

  The assessment names the correction run's own patch hash; the combined patch is what the owner gets.
- **At most one correction per task.** If its patch fails a check too, close it as rejected as well and fix the change yourself or report it. Do not start a third.

## References

- [Tool and configuration reference](https://github.com/crew-lab/codex-vibe/blob/main/docs/reference.md)
- [Behavior](https://github.com/crew-lab/codex-vibe/blob/main/docs/functionality.md)
- [Security](https://github.com/crew-lab/codex-vibe/blob/main/docs/security.md)
- [Compatibility](https://github.com/crew-lab/codex-vibe/blob/main/docs/compatibility.md)
- [Errors](https://github.com/crew-lab/codex-vibe/blob/main/docs/errors.md)
- [Agent Skills specification](https://agentskills.io/specification)
