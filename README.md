# vibe-supervisor

A local MCP server for one bounded Mistral Vibe review or isolated edit. It exposes exactly five tools: `vibe_review_start`, `vibe_edit_start`, `vibe_status`, `vibe_result`, and `vibe_close`. Edits run in a supervisor-created detached Git worktree and return a patch for review; the supervisor never applies, commits, merges, or pushes it automatically.

This is an application policy boundary, **not an operating-system sandbox**. A delegated run uses your account's permissions, and permitted workspace content is sent to Mistral. The default model is Mistral's free hosted GLM 5.3 Flash; your account's own terms apply to what is sent to it, and `vibe_model` changes it. Review [SECURITY.md](SECURITY.md) before use.

This is `vibe-supervisor`. v2.2.1 is the published, supported release; 2.2.2 is prepared and awaits its tag, and `main` carries unreleased 2.2.3 work. By default the supervisor is a client of Vibe's `vibe-app-server` protocol (one server process per run). Stable Vibe versions at or above 3.2.4 are eligible without a per-release allowlist; the installed version is detected from package metadata, and runtime compatibility is checked before the first turn. Google Antigravity (`agy` CLI) is an optional, **experimental** execution backend, off by default (`backend = "antigravity"` with `experimental.antigravity = true`) and accepts any stable agy at or above 1.5.8, bound to its binary hash. Its tool gate is a hook that agy itself must honour, and that has not been recorded through agy: it is not for production until the [Antigravity probes](docs/preparation.md#antigravity-probes) in `prepare check` are recorded for the candidate (see [security](docs/security.md#antigravity-backend-experimental)). The supervisor verifies installed Vibe against a pin manifest before each run, reads the effective configuration back before the model sees a prompt, answers every approval itself, and refuses any tool outside the profile. The model's tool catalogue still lists write tools that are refused when called, not hidden. Only the latest release is supported.

Around the five tools sit the coordinator's workflow pieces: an optional frozen [acceptance contract](docs/workflow-acceptance.md) checked against the exact exported patch, an append-only assessment on close, sanitized `runs verify` and `runs export` reports, a [version-matched preparation check](docs/preparation.md) that ordinary dispatch requires, and [owned validation copies](docs/validation-workspace.md) for the coordinator's own checks. Workspace eligibility and preparation are reported separately. Every start needs a single-use grant from `vibe-supervisor task authorize`, and a refused grant names the fields that differ. Each run record saves its token, model-call and tool-call counts and the ceilings in force; `excluded_globs` per allowed root keeps further paths away from the worker; an edit can be bounded with `allowed_write_paths`; `runs list` also covers isolated sessions; `runs usefulness` reports how often edit runs were accepted; `runs export` adds the run's approval ledger and pin identity; reviews can return structured findings with `runs sarif`; and per-root daily cost budgets feed `runs usage`. See [reference](docs/reference.md) and the [changelog](CHANGELOG.md).

Two claims, each with its own evidence. Supervision: deny by default, the read-back before any turn, effects matched to approvals, pin drift failing closed and no replay have held on every target sitting since 2.0.1 and in both 2.2.0 trials. Usefulness: whether Codex gets a better answer by delegating has no real-use data yet. The 2.0.1 hosted review and edit were rejected (a wrong answer, a missed contract); the 2.1.0 fixture edit and both 2.2.0 trials were accepted. That is a pattern, not a rate, and worker answer quality is not a supervisor gate. Verify every result independently: the acceptance contract, the export and your own checks decide, never the worker's summary.

The 2.2.0 archive (SHA-256 `6b0a120d…`, candidate `81df8140…`) passed release verification on Node 20.19.0 (109 files, 1,567 tests), the no-inference preparation check and native readiness, then one accepted native edit and one accepted native review under Node 24.21.0 with an isolated Vibe 3.0.2 (source repository: `research/evidence/v2.2.0-local-workflow-20261027/`). 2.0.1, 2.0.2 and 2.1.0 are earlier pre-releases, historical and unsupported; their Vibe 2.26.1 evidence applies only to the named archives.

## Requirements

- Node.js 20.19 or newer, npm, and Git. Release checks cover Node 20.19.0 and Node 24.21.0. Preparation remains specific to the actual server runtime.
- Mistral Vibe 3.2.4 or a newer stable release, driven through its `vibe-app-server`. The installed files must match a pin manifest you generate on the machine that runs Vibe. Older, malformed and prerelease versions are rejected:

  ```sh
  uv tool install 'mistral-vibe>=3.2.4'
  vibe
  ```

  Complete Vibe sign-in in the browser before a real run, or provide `MISTRAL_API_KEY` in the supervisor's environment. Doctor checks local prerequisites and the pin, not provider authentication.

## Source setup

For local source work:

```sh
npm ci
npm run build
```

This builds the checkout for local inspection; it does not install the package. Install the exact tarball from the matching GitHub release into a private local prefix, using a populated offline npm cache and `--ignore-scripts`. Review its checksums and the exact executable/config paths before updating Codex registration; retain the previous prefix and a configuration backup for rollback. Source setup does not update an existing installation.

## Configuration and connection

The starter workspace allowlist is empty. On a fresh source checkout, initialize the explicit private config by allowing the canonical repository first. `allow` creates a missing config and adds only the requested root; `setup` registers the server with Codex, previewing the change before it writes it:

```sh
CONFIG="$HOME/Library/Application Support/VibeSupervisor-oneshot/config.toml"
node dist/cli.js allow --config "$CONFIG" "$PWD"
node dist/cli.js setup --workspace "$PWD" --config "$CONFIG"
node dist/cli.js doctor --config "$CONFIG" --json
```

`setup` writes a `[mcp_servers.vibe-supervisor]` table to `~/.codex/config.toml` (`--codex project` for the project's `.codex/config.toml`) with this Node and CLI as absolute paths, `serve --stdio --isolated --config "$CONFIG"`, `startup_timeout_sec = 30` and `tool_timeout_sec = 600`; restart Codex to load it. `doctor` then checks that registration. Another MCP client, or a hand-written Codex entry, runs `node dist/cli.js serve --stdio --isolated --config "$CONFIG"` directly; give it the same two timeouts, because a tool call can wait up to 300 seconds. Codex's default tool timeout is 300 seconds.

Replace `$PWD` with the intended canonical repository path if it is not the current directory. To keep paths such as fixtures with real data, dumps or `*.tfvars` away from every run under a root, list them under `[excluded_globs]` in that config, keyed by the root exactly as written in `allowed_workspace_roots` (see [reference](docs/reference.md#excluded-paths); write `dir/**`, not `dir`, to cover a directory's contents). `paths.vibe_pin_manifest` is required in the config; `allow` on a new config sets it beside the config file, and on a first install (no manifest, no preparation receipt, no `pin-history/`) the first readiness check writes that file from the installed Vibe once every file matches its `RECORD` hash; a manifest lost after that stops readiness until the owner writes it again (`pin-manifest` writes it by hand; review what it recorded, since it records whatever is installed). Until then `doctor` reports the manifest as not written yet. The `backend` key defaults to `"app-server"` (Mistral Vibe). An optional `vibe_version` sets a higher minimum; it does not force an exact release. After `vibe update` to another eligible version, the next readiness check re-pins and re-runs the no-inference preparation itself, once every installed file matches its `RECORD` hash; changed files under the same version still fail closed ([preparation](docs/preparation.md#after-an-install-or-update)). The experimental `"antigravity"` backend (with optional `paths.antigravity`) also needs `experimental.antigravity = true`; running agy headless under a consumer Google sign-in may be outside Antigravity's consumer terms, so prefer an API key or enterprise authentication. An explicit missing or invalid config fails for doctor/serve and never falls back. Without an override, it uses `~/Library/Application Support/VibeSupervisor-oneshot` on macOS, `%APPDATA%/VibeSupervisor-oneshot` on Windows, or `${XDG_DATA_HOME:-~/.local/share}/vibe-supervisor-oneshot` on Linux. `VIBE_SUPERVISOR_HOME` explicitly selects another root.
Codex `setup` generates `--isolated` registrations by default. Each connection owns a separate private storage directory, so another chat can connect without competing for the same owner lock. Existing registrations need the flag added and the connection reloaded; setup previews that change before writing it. Each instance still permits one active run. Direct `serve` without `--isolated` remains available for a deliberately shared storage owner.

Bind preparation, doctor, allow, and serve to the same explicit config. For a separately installed artifact, use its exact executable path and config for every command. Identify the connection that will own the run with a `vibe_status` readiness call and its `server_version`, which does not depend on an MCP initialization handshake; an installed CLI or doctor result cannot identify a previously open desktop connection.

## One-shot workflow

1. Review the config and choose a clean Git base: select an existing immutable commit and pass it as `base_ref`, preserving unrelated uncommitted changes. Uncommitted bytes are never an edit base.
2. The first readiness check on a new install or a new supervisor build runs the no-inference conformance check once with a fixed fake key and no model turn, and saves private evidence; without a matching PASS, readiness is not eligible and starts are refused. Changing allowed roots, `excluded_globs` or `budgets` keeps the evidence; after a worker version update, a Node major change or a restart with changed boot-bound settings, the server re-runs the check itself at the next readiness call. To confirm a release install, run `vibe-supervisor prepare check --kit <preparation-kit-VERSION> --config "$CONFIG"` with the kit shipped beside the archive.
3. Check readiness on the owning connection with `vibe_status` in workspace mode (`workspace`, `operation`, and `base_ref` for an edit). It starts nothing; it reports `workspace_eligible`, the connected `candidate`, the `preparation` state and, when you pass `expected_candidate`, whether the connection runs the build you meant. A blocker is a preparation failure, not a Vibe result. Allowlist changes in the selected config are picked up without a restart. The reply's `task_authorize` holds the exact `vibe-supervisor task authorize` command for that server (its Node, its CLI and its `--config`) and a request template: add the task text, write the private request file, run the command, then pass its `authorization_id` and `attempt_id`, the exact authorized request, and the returned `readiness_receipt` to the matching start tool. Assembling the command by hand instead, pass `supervisor_runtime.executable` as `--runtime-node` when the CLI may use a different Node installation. A second start on the same server/storage instance is rejected while the first run is active. Grants are local and single-use; there are no interactive Vibe permission grants, continuation tools, or restart recovery. A run interrupted by server restart is marked failed; its task is never replayed. An edit may carry an `acceptance_contract` (exact allowed and required paths, text and hash assertions, required validation IDs), frozen before launch.
4. Wait with `vibe_status`, inspect `vibe_result`, and verify the result independently. `completed` means execution ended, not that the work was accepted; read the stop reason (`turn_limit`, `token_limit`, `price_limit` and `refusal` are incomplete or non-answers; a Vibe edit that stopped at its turn limit, at its deadline after audited writes, or on a provider failure after audited writes (`provider_error`) is still judged by its acceptance contract and checks). For edits, inspect the fresh patch and exact changed files while the worktree is available. For your own checks, `vibe-supervisor validation prepare` builds independent baseline and candidate copies from the base and the exact patch, with dependencies installed only from a populated offline cache and lifecycle scripts off.
5. Call `vibe_close` after review, optionally with an `assessment` bound to the patch and contract hashes and your validations. Assessments append, so a mistaken decision is corrected without erasing it. Cleanup is reported only after current-export and ownership checks; inspect any retained-worktree reason. `vibe-supervisor runs verify|export <run-id> --out <new directory>` re-checks the saved patch against the contract and writes a sanitized report.

Patches are never applied automatically. The worker has no shell or network tools, and a review has a read tool but no search tool, so name the files that matter in `context_files`; a review that names none gets a bounded listing of the workspace's files (without reserved, secret and `excluded_globs` files) in its prompt. The worker's fixed rules (its tools and their limits, that nothing can be run, how to answer) come from the supervisor rather than from the worker's own product prompt. Run checks in a separate verification copy. It cannot guarantee that a prompt will finish within the declared turn or time limit.

## Skills and references

The package ships one coordinator skill at `.agents/skills/vibe-supervisor`, where Codex and Antigravity load it from this repository; `.claude/skills/vibe-supervisor` links to it for Claude Code. It describes the explicit config workflow, five-tool catalog, one-shot limits, verification, and close procedure. `.codex/agents/vibe-reviewer.toml` is a Codex custom agent that loads the skill and follows it for one bounded review or edit; to use it outside this repository copy it and the skill folder into Codex's user directories yourself (see [the reference](docs/reference.md#codex-custom-agent)); the supervisor never writes there.

- [Tool, config, and CLI reference](docs/reference.md)
- [Behavior and lifecycle](docs/functionality.md)
- [Local operating procedure](docs/local-operation.md) for the qualified installation
- [Acceptance contracts, assessments and reports](docs/workflow-acceptance.md), [preparation](docs/preparation.md) and [validation workspaces](docs/validation-workspace.md)
- [Security](docs/security.md) and [error codes](docs/errors.md)
- [Vibe compatibility](docs/compatibility.md)

Contract delivery, structured Node test checks and complete authorization payloads are described in [contract workflow](docs/workflow-acceptance.md).
