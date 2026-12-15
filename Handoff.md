# Current state — 2026-12-15

**The goal:** Codex hands a task to a worker (Vibe 3.1.5 or later from 2.2.3, 3.1.2 or later before it; agy 1.5.8 or later, experimental), the worker reviews or implements it, and it works well every time: stable, fault tolerant, resilient, flexible and efficient. This page holds only what works, what does not, and what is next; the reasons and the order of work are in the [development strategy](planning/development-strategy.md).

## Where things are

- **Released:** v2.2.1 (2026-11-15) ([changelog](CHANGELOG.md)). `agy` remains opt-in and experimental.
- **2.2.2 is the branch `release/2.2.2`, not yet tagged:** the release commit `3c95a61` plus the Vibe 3.1.5 fix (owner, 2026-12-02). Without the fix it fails preparation on every Vibe after 3.1.3, as the released 2.2.1 does. CI passed on Node 20 and 24 at `45a0a07`. The archive built from that commit passed installed preparation and has a completed hosted trial on Vibe 3.2.0. The archive is retained pending the owner’s decision on tagging and publication. `main` is 2.2.3 work, so 2.2.2 is never built from it.
- **2.2.3: all seven steps are written** and on `main`, where CI passes on Node 20 and 24 (`ba9a466`). Vibe 3.1.5 is its minimum. The installed archive built at `cd44043` passed live readiness, the hosted quality pack and native Codex CLI delegation on Vibe 3.2.0.
- **Latest confirmed hosted Supervisor trials:** both installed archives auto-refreshed to Vibe 3.2.0. The exact 2.2.2 release candidate passed three pack tasks on the first pass, and its timed-out total review passed a controlled follow-up. Installed 2.2.3 passed its full hosted pack and a native Codex CLI review and edit. See Evidence.

## Vibe 3.2.3 upgrade and GLM selection — 2026-12-14–15

- The local Vibe CLI reported 3.2.3 after updating from 3.2.0. The connected Supervisor still reported 2.2.1 with a 3.1.0 pin manifest and preparation PASS for that older identity. Readiness had resolved the executable without verifying the updated files. No start tested that mismatch.
- The original 2.2.3 archive was unavailable locally. A temporary build from commit `cd44043` had candidate identity `e7774f99ae9ff98bb5eb74091a435c9e564f0374bcb48d82ddf5316d78c7b00f`. Manifest generation for 3.2.3 succeeded. In both review and edit initialization, the default `mistral-medium-3.5` setting failed with an empty `config.active_model` read-back and a reported model of `mistral-large-4-0`. Explicitly selecting Large 4 passed preparation with zero findings (report SHA-256 `894f67fd4dd2f29d122a693289bfe094a7f8a03b21f6efab4ae7957f0940a571`).
- The requested model is **GLM 5.3 Flash (Mistral Hosted, Free)**, alias `zai-glm-5-3-flash-vibe-free`, confirmed in the interactive config. Selecting that exact alias in the isolated preparation config failed in both modes with the same empty read-back and Large 4 reported (report SHA-256 `ed7d8e3095ef8884b155edf2c34a84eea781fde5b88c6bf7cb053353216bf38b`). This check used a placeholder key and sent no model turn. The Large 4 pass covers only that model and temporary build.
- A separate user-supplied session report describes three initial blockers: workspace admission, a privacy review that refused the proposed external data transfer, and a session-log write failure. The user authorized anonymized context for that session. The report says a separate log directory cleared the logging blocker and two Vibe tasks completed using GLM 5.3 Flash Free. The coordinator flagged errors in the returned analysis. No permanent workspace configuration change was reported. Supervisor run IDs, backend route and a qualifying GLM preparation receipt remain unverified. No task content is needed to verify those technical claims.

## What works

Shown on a worker:

- **Vibe passes the quality pack:** 12 of 12 on 3.1.2 (2026-11-14), 4 of 4 on 3.1.3 on 2026-11-18, 11-19 and 11-21, and 4 of 4 on 3.1.5 (2026-11-29). Every review read exactly its three named files, with thinking `high`.
- **A worker update repairs itself.** A downgrade and an upgrade between 3.1.2 and 3.1.3 each re-pinned and re-prepared in about 18 seconds with no manual step. A changed file under the same version blocked the start with `file-mismatch` and left the grant unspent; restoring the file let that grant start.
- **The supervisor names the Vibe model,** and a provider refusal is reported as itself: selecting a model outside the plan gave `provider_refused` with the model and the provider's message, before any file was read.
- **Vibe's provider waits and project context are the supervisor's** and are read back: 300 seconds for first output, 120 for a silent stream, 180 for retrying a call, project context off.
- **A finished edit is kept at the deadline, at the turn limit and after a late provider failure,** and judged by its contract and checks. On 2026-11-29 the provider stalled after the writes; the run completed as `provider_error` and the patch passed 14 of 14 tests. Token and price limit stops stay `incomplete`, as do agy turn-limit edits.
- **A delegation goes through Codex.** A review and an edit passed through the Codex command line with the skill and the agent file, and `doctor` confirmed the registration and the 600-second tool timeout (2026-11-29).
- **In a 2.2.3 source build, readiness prepares itself** (2026-11-30): from a pin with no receipt and from fresh state it went `VSUP_PREPARING` and then eligible; a pin removed while its receipt remained stayed blocked until `pin-manifest`; the Keychain key was found with `MISTRAL_API_KEY` unset.
- **One correction carrying the exact diagnostic** fixed a compile error (one run).
- **A record explains a run:** seconds, cached tokens, tool calls by kind, the error, warnings and retries. The provider caches: 71% and 82% of the two pack edits' prompt tokens, 49% and 59% of the reviews'.
- **agy 1.5.9 passed each of the four pack tasks once** with `antigravity_skip_permissions = true`, and `allowed_write_paths` is enforced in its `PreToolUse` hook. A manual preparation passed on 1.5.11, and the update to 1.5.15 re-prepared itself (2026-11-23).
- **The boundary holds.** Reviews stay read-only, edits stay in their worktrees, nothing reaches shell or network, and runs clean up after themselves.
- **Evidence comes back** as committed records ([by date](#evidence)).

Written and tested with the fake worker only, in the 2.2.2 build:

- a compaction no longer fails a run, provided the final history still holds every earlier entry (if Vibe trims its history, a run that compacts still fails closed);
- a refresh names the Vibe settings a new version added or removed;
- `vibe_edit_thinking`, `off` by default;
- the stock-export brief with exact spellings and bytes, passed by four stand-in workers ([answers](research/evidence/stock-export-brief-standin-20261120/README.md)).

Written and tested with the fake worker only, in 2.2.3 on `main`:

- the no-inference preparation fails on a missing hook or skill count, as a run does;
- `prepare check` no longer needs `--kit`, which now only confirms a release install;
- a missing Keychain key blocks readiness, a key added later is found with no restart, and a locked or slow Keychain does not block;
- a failed run that may be started again once carries `retry_after_seconds` beside `task_authorize`, and the skill retries it once with a new grant; the server gives that signal once per request, never when an edit's patch lists changed files, and never retries by itself;
- a preparation that fails gives Vibe's own issue text whole and names the settings the new version added or removed;
- one layout for every run, with the denylist in the run's private Vibe configuration, and no code that depends on the Vibe version;
- a bundled Vibe skill is accepted by its origin, and a name not seen before is listed in the refresh warning ([ADR 0006](docs/adr/0006-bundled-vibe-skills.md), amended).

## What does not work well yet

- **The hard edit passes 3 of 5 on its patch and 2 of 5 end to end.** Both rejected patches chose a spelling the brief had not given. The new brief has not run on Vibe.
- **A correction does not converge.** One from the original base and one that continued from the rejected patch were both rejected; the second used all 25 turns and 670,000 tokens in 61 seconds.
- **A stalled stream can still cost a run.** Vibe retries once after 120 silent seconds. A stall after an edit's writes now keeps the patch (seen on 2026-11-29); a stall in mid-work still fails the run, and until 2.2.3 nothing retries it.
- **A Vibe release can stop all work until the supervisor is fixed.** Two releases in a week did: preparation failed closed after each, and it took a person reading Vibe's source to find why. The released 2.2.1 cannot run on a current Vibe. 2.2.3 makes the blocker name the cause; it cannot make the fix.
- **The desktop app's approval prompts have not been seen.** The command-line delegation passed with Codex's automatic approval review; with the approval policy `never`, Codex blocked the start before dispatch.
- **A synthetic denylist check passed.** Vibe policy denied a read of a synthetic `.env`; zero reads executed and the supervisor handler recorded no denial. Other denylisted paths were outside that check.
- **Whether the account may use a model is known only at the first model call.** The run then fails within seconds with the true reason.
- **The worker does not always stop when told.** It still tries the shell after the work is done, which costs a turn.
- **Reviews with thinking off passed 8 of 10,** so `high` stays the default; the same review takes 18 to 62 seconds.
- **Until 2.2.3 is released,** a new supervisor build and a fresh install still need `pin-manifest` and `prepare check --kit` by hand, and a Vibe key missing from the Keychain is found only at a start (refused with the grant unspent).
- **Until 2.2.3 is released, a sixth bundled Vibe skill would fail every preparation and run,** and a failure the provider calls temporary ends the delegation.
- **Vibe's own worktree support does not fit.** The bundled `vibe:worktree` skill needs a shell, which the worker never gets, and Vibe never offers its `enter_worktree` tool to a supervised session. The supervisor keeps its own worktrees.
- **With no pin record at all, an install is taken as a first one.** If the manifest and its receipt are both gone, 2.2.3 pins what is installed once every file matches its `RECORD` hash; the same holds for agy, whose only record is its receipt.
- **The release build was not reproduced on a second machine:** one build of the same commit gave another build identity than the worker's notes, and the cause was not found. A release is therefore the archive the worker tested.
- **agy:** strict mode refuses the allowed read on 1.5.9 and 1.5.11, so the supervisor's hook is the only tool gate; preparation is easier to pass than a run; no Google key is on the worker machine, so 1.5.11 and 1.5.15 have run no task; agy chooses its own model; its remedy text is cut at 240 characters and its failures are not classified.
- **Copy-rules stays open in its own project:** carry forward the undefined digest reference, the missing snapshot parent and the stdout/stderr assertion, reproduce the documented command and run the focused tests before acceptance.

## Evidence

- 2026-12-02–03: [exact branch archive checksums, Vibe 3.2.0, billing, hard-edit comparison and native Codex qualification](research/evidence/dec02-archive-preflight-20261202/README.md).

- 2026-11-30: [readiness of a 2.2.3 source build on Vibe 3.1.5](research/evidence/vibe-315-readiness-223-20261130/README.md).
- 2026-11-29: [the 2.2.2 archive with the fix on Vibe 3.1.5, with its checksums](research/evidence/vibe-315-patched-222-20261129/README.md), [a review and an edit through the Codex command line](research/evidence/vibe-315-native-codex-20261129/README.md).
- 2026-11-23: [the Vibe and agy updates](research/evidence/worker-updates-20261123/README.md).
- 2026-11-21: [the 2.2.2 build on Vibe 3.1.3](research/evidence/vibe-313-main-70b2c16-20261121/README.md), [agy 1.5.11 preparation](research/evidence/agy-1511-preparation-20261121/README.md).
- 2026-11-20: [the stock-export brief with stand-in workers](research/evidence/stock-export-brief-standin-20261120/README.md).
- 2026-11-19: [the hard edit on Vibe 3.1.3](research/evidence/vibe-313-stock-export-20261119/README.md).
- 2026-11-18: [the model pin, recovery and the copy-rules replay](research/evidence/vibe-313-model-pin-20261118/README.md), [the first run after the Vibe update](research/evidence/vibe-313-worker-update-20261118/README.md).
- 2026-11-14: [the quality pack on Vibe 3.1.2 and agy's strict-mode diagnostics](research/evidence/vibe-312-quality-e429-20261114/README.md), [the review briefs with stand-in workers](research/evidence/review-brief-standin-20261114/README.md).

The 2.2.1 release candidate was built and verified on the worker machine on 2026-11-15 (`412d106`); its figures are in this page's history.

## Next

**Direction (owner, 2026-11-23 and 2026-12-02):** 2.2.2 ships now with the Vibe 3.1.5 fix; in 2.2.3 the supervisor repairs what it can prove safe, says why when it cannot, supports any Vibe from 3.1.5 with no code tied to a version, and takes Vibe's own bundled skills by their origin. The order of work and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on); [who repairs what](planning/development-strategy.md#who-repairs-what) lists each repair and whether a worker has shown it.

### On the worker machine

**Current priority:** Diagnose why isolated preparation on Vibe 3.2.3 selects Large 4 with the GLM Free alias configured. Verify exact model read-back, matched preparation and a bounded hosted task on the intended installed candidate. Use a synthetic task and confirm the Supervisor run ID, model and result. Check the session-log destination and report whether the observed workaround is needed on the intended connection. The manually invoked 3.2.3 preparation failure does not exercise the automatic refresh diagnostic.

Record every run with `quality-pack.mjs record` when it happens and commit the records under `research/evidence/`; a saved run is not there later. A new build needs its `prepare check --kit` once, until 2.2.3 prepares it by itself.

1. **Retain the tested 2.2.2 archive.** Built from `45a0a07`, candidate `31e53626ff85348b6bc0df25504e3817f55224dc5922fca1fa662a65bfa9549b` differed from the November build. Installed preparation passed. The full Vibe 3.2.0 pack first passed three of four, and the same-limit total-review follow-up passed 9/9. Retain the exact archive for the owner’s publication decision.
2. **The desktop app's approval prompts.** The command-line comparison passed with both instruction revisions, and `doctor` verified the registration and the tool timeout. One review and one edit through the desktop app, noting each prompt.
3. **Synthetic `.env` check completed.** Vibe policy denied one read. Zero reads executed and the supervisor handler recorded no denial.
4. **December billing and thinking-off batch completed.** The Free profile’s Vibe & Studio meter moved from €0 to €0.05 after the stock review, and two requests appeared under Vibe Code. Hard-edit patch acceptance was 1/5 with thinking off.
5. **Thinking-high batch completed.** Four of five hard-edit patches passed, and all five runs reached `end_turn`. The two settings used the same candidate, alias, brief and limits. Underlying model identity remains unverified.
6. **Whenever they happen:**
   - a failed run that carries `retry_after_seconds` (2.2.3): report the error, the wait and whether the one retry passed;
   - a Vibe update whose preparation fails (2.2.3): the readiness reply should give Vibe's issue text whole and a `settings_change` sentence; report whether the cause could be read from it alone;
   - a Vibe update that adds a bundled skill (2.2.3): preparation should pass and the refresh warning should name the skill;
   - a compaction, and how the run ended;
   - the refresh warning after a Vibe update that passes, which should name any setting the new version added or removed;
   - a readiness call while a Vibe update is still installing (`install_unsettled`);
   - a thinking-`high` review cut at the 120-second idle wait.
7. **Installed 2.2.3 qualification passed.** Fresh-state preparation, re-pinning, live Keychain discovery, all four hosted pack tasks, and a native CLI review and edit passed. Live Keychain removal and restoration remain open. Remove any `vibe_version` setting below 3.1.5.
8. **agy, once a Google key is on the machine:** preparation, the pack on 1.5.15 and one invalid-key run kept as the sample for classifying its failures.

Copy-rules stays open in the owning project: carry forward the undefined digest reference, the missing snapshot parent and the stdout/stderr assertion, reproduce the documented command and run the focused tests before acceptance.

### Development still to do

The order and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on).

1. **Release 2.2.2** from `release/2.2.2`. The exact branch archive was built and checked. On the owner’s word, tag the branch head and publish that same archive from the worker machine. Set the release date in its changelog heading then.
2. **Release 2.2.3.** All seven steps are written and on `main`: the counts, readiness that prepares itself, the Keychain key, the single retry, a failed preparation that names its cause, the Vibe 3.1.5 floor with one layout, and bundled skills by origin. The installed-archive trial passed on Vibe 3.2.0 (step 7 above). Publication remains open. For a rollout targeting 3.2.3 with GLM Free, first resolve model selection and qualify that exact installation. The retry, the named cause and a new bundled skill cannot be forced and stay "fake worker only" until they happen.
3. **A worker rule that spellings agree** where an option, key or field is defined, parsed and used, as its own five-run set after the brief's.
4. **The correction's turn budget,** once a record shows where its 25 turns went.
5. **The skill's templates and correction procedure as reference files.** The skill is at its size limit; the retry rule fitted only by cutting two sentences.
6. **agy preparation runs the run's own audit,** and agy's whole remedy line is kept; then strict mode, so two gates stand instead of one.
7. **Only the owner can:** confirm the 2.2.2 tag and publication; restart Codex after installing a build; put a Google key on the worker machine; ask GitHub Support to purge the pre-rewrite commits ([rewrite notes](research/history-rewrite-2026-11-04.md)).

## Build, install and prepare

On a Mac with Apple silicon, Node 20.19 or later and Git:

```bash
git clone https://github.com/crew-lab/codex-vibe.git vibe-supervisor && cd vibe-supervisor && npm ci && npm run verify:release
```

`verify:release` needs no Vibe and no network beyond `npm ci`. To package offline, fill a dedicated npm cache with the locked versions, then package; `package:rc` writes the archive, the SBOM and `release/preparation-kit-<version>/`, which belongs to that archive:

```bash
CACHE="$PWD/.npm-offline-cache" && node -e 'const l=require("./package-lock.json");const s=new Set();for(const[k,v]of Object.entries(l.packages)){if(!k||v.link||!v.version)continue;s.add((v.name||k.slice(k.lastIndexOf("node_modules/")+13))+"@"+v.version)}console.log([...s].join("\n"))' | xargs -P 8 -n 1 npm cache add --cache "$CACHE" && VIBE_SUPERVISOR_TEST_NPM_CACHE="$CACHE" npm run package:rc
```

Install the archive and configure it as in [local operation](docs/local-operation.md). Vibe runs only on the machine that has it installed. On 2.2.2, run `vibe-supervisor pin-manifest`, then `vibe-supervisor prepare check --kit <absolute path of the kit> --config "$CONFIG"` once, because readiness and every start need its pass. From 2.2.3 the first workspace readiness check pins and prepares by itself, `prepare check --kit` only confirms a release install, and the installed Vibe must be 3.1.5 or later. After a Vibe or agy update, readiness re-pins and re-prepares by itself ([preparation](docs/preparation.md#after-a-worker-update)); rerun the quality pack.

## Pointers

Shipped: [functionality](docs/functionality.md), [reference](docs/reference.md), [security](docs/security.md), [compatibility](docs/compatibility.md) (source basis and diagnostic reasons), [compatibility for 3.0.2](docs/compatibility-v3.md), [workflow acceptance](docs/workflow-acceptance.md), [preparation](docs/preparation.md), [validation workspaces](docs/validation-workspace.md), [local operation](docs/local-operation.md), [quality pack](docs/quality-pack.md), [errors](docs/errors.md) (generated), the ADRs under `docs/adr/` (past decisions), the coordinator skill `.agents/skills/vibe-supervisor` and the Codex agent `.codex/agents/vibe-reviewer.toml`.

Source repository only, not shipped: the quality pack's `scripts/quality-pack.mjs` and `scripts/quality-pack/`, the [development strategy](planning/development-strategy.md), the [search tool design](planning/review-search-tool.md), `marketing/`, `research/`.

| Area | Code |
|---|---|
| MCP server and tool schemas | `src/mcp/` |
| Run lifecycle, one active slot, deadline, watchdog, retention, owner lock, policy reread and readiness receipts, saved-run routing after `--isolated` reconnect | `src/core/`, `src/config/policy.ts` |
| App-server client: backend, JSON-RPC transport, protocol subset, the wire table, session configuration and read-back, managed-config endpoint, bundled skills, approval handler, event validator, usage and outcome mapping, pin check, credentials, workspace listing; the reaper | `src/backends/app-server.ts`, `src/backends/app-server/`, `src/process/reaper.ts` |
| Antigravity backend, its hook and probes (experimental) | `src/backends/antigravity.ts`, `src/backends/antigravity/`, `src/preparation/antigravity-*.ts` |
| Acceptance contracts, assessments and verification | `src/acceptance/` |
| Reports, private-file reads, model observations | `src/reporting/` |
| Preparation evidence and the dispatch gate | `src/preparation/`, `src/cli/prepare.ts` |
| Validation copies | `src/validation/`, `src/cli/validation.ts` |
| Worktrees, private-index export, verified cleanup | `src/git/worktree.ts` |
| Paths, child environment, redaction | `src/security/` |
| Configuration and `--isolated` session homes | `src/config/` |
| CLI: `setup`, `allow`, `doctor`, `pin-manifest`, `serve`, `prepare`, `validation`, `runs`, `task` | `src/cli.ts`, `src/cli/`, `src/diagnostics/doctor.ts` |
| Release, conformance and coordinator scripts (only the conformance script ships, for the kit) | `scripts/` |
