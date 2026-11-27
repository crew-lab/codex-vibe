# Current state — 2026-11-27

**The goal:** Codex hands a task to a worker (Vibe 3.1.2 or later; agy 1.5.8 or later, experimental), the worker reviews or implements it, and it works well every time: stable, fault tolerant, resilient, flexible and efficient. This page holds only what works, what does not, and what is next; the reasons and the order of work are in the [development strategy](planning/development-strategy.md).

## Where things are

- **Released:** v2.2.1 (2026-11-15) ([changelog](CHANGELOG.md)). `agy` remains opt-in and experimental.
- **2.2.2: the release commit is made and not yet tagged.** It is the commit `docs(release): prepare 2.2.2 changelog and handoff`, and CI passed on it on Node 20 and 24. The worker builds and tests the archive from that commit (step 1 under Next), and the tag goes on that commit, not on a later head of `main`.
- **2.2.3: three of its five steps are written** and tested with the fake worker only. Until 2.2.2 is tagged they stay off `main`, on the branch `work/2.2.3`, because the worker builds from `main`.
- **The last worker trial** was on 2026-11-21: the 2.2.2 build on Vibe 3.1.3, preparation passed and the pack passed 4 of 4. Nothing since has run on a worker, and no trial has gone through Codex itself.

## What works

Shown on a worker:

- **Vibe passes the quality pack:** 12 of 12 on 3.1.2 (2026-11-14), and 4 of 4 on 3.1.3 on 2026-11-18, 11-19 and 11-21. Every review read exactly its three named files, with thinking `high`.
- **A worker update repairs itself.** A downgrade and an upgrade between 3.1.2 and 3.1.3 each re-pinned and re-prepared in about 18 seconds with no manual step. A changed file under the same version blocked the start with `file-mismatch` and left the grant unspent; restoring the file let that grant start.
- **The supervisor names the Vibe model,** and a provider refusal is reported as itself: selecting a model outside the plan gave `provider_refused` with the model and the provider's message, before any file was read.
- **Vibe's provider waits and project context are the supervisor's** and are read back: 300 seconds for first output, 120 for a silent stream, 180 for retrying a call, project context off.
- **A finished edit is kept at the deadline and at the turn limit** and judged by its contract and checks. Token and price limit stops stay `incomplete`, as do agy turn-limit edits.
- **One correction carrying the exact diagnostic** fixed a compile error (one run).
- **A record explains a run:** seconds, cached tokens, tool calls by kind, the error, warnings and retries. The provider caches: 71% and 82% of the two pack edits' prompt tokens, 49% and 59% of the reviews'.
- **agy 1.5.9 passed each of the four pack tasks once** with `antigravity_skip_permissions = true`, and `allowed_write_paths` is enforced in its `PreToolUse` hook. A manual preparation passed on 1.5.11.
- **The boundary holds.** Reviews stay read-only, edits stay in their worktrees, nothing reaches shell or network, and runs clean up after themselves.
- **Evidence comes back** as committed records ([by date](#evidence)).

Written and tested with the fake worker only, in the 2.2.2 build:

- an edit keeps its audited writes after a late provider failure (`stop_reason: provider_error`), for `backend_error`, `incomplete_stream` and `rate_limit` with no HTTP status or a 5xx, 408, 409, 425 or 429;
- a compaction no longer fails a run, provided the final history still holds every earlier entry (if Vibe trims its history, a run that compacts still fails closed);
- a refresh names the Vibe settings a new version added or removed;
- `vibe_edit_thinking`, `off` by default;
- `doctor` checks the Codex registration;
- the coordinator skill and agent file hold each rule once;
- the stock-export brief with exact spellings and bytes, passed by four stand-in workers ([answers](research/evidence/stock-export-brief-standin-20261120/README.md)).

Written and tested with the fake worker only, on `work/2.2.3`:

- the no-inference preparation fails on a missing hook or skill count, as a run does;
- readiness prepares a new supervisor build and a fresh install by itself; `prepare check` no longer needs `--kit`, which now only confirms a release install;
- readiness finds the Vibe key in the macOS Keychain: a missing key blocks, a key added later is found with no restart, and a locked or slow Keychain does not block.

## What does not work well yet

- **The hard edit passes 3 of 5 on its patch and 2 of 5 end to end.** Both rejected patches chose a spelling the brief had not given. The new brief has not run on Vibe.
- **A correction does not converge.** One from the original base and one that continued from the rejected patch were both rejected; the second used all 25 turns and 670,000 tokens in 61 seconds.
- **A stalled stream can still cost a run.** Vibe retries once after 120 silent seconds. On 2026-11-19 a stall after the writes lost a patch that passed 20 of 20 independent tests; the fix is in 2.2.2 and no stall has shown it. A stall in mid-work still fails the run.
- **No delegation has gone through Codex itself,** so the skill, the agent file, the approval prompts and the tool timeout in force are untested by the client they are written for.
- **Whether the account may use a model is known only at the first model call.** The run then fails within seconds with the true reason.
- **The worker does not always stop when told.** It still tries the shell after the work is done, which costs a turn.
- **Reviews with thinking off passed 8 of 10,** so `high` stays the default; the same review takes 18 to 62 seconds.
- **Until 2.2.3 is released,** a new supervisor build and a fresh install still need `pin-manifest` and `prepare check --kit` by hand, and a Vibe key missing from the Keychain is found only at a start (refused with the grant unspent).
- **A sixth bundled Vibe skill would fail every preparation and run.** The read-back compares five names; accepting a skill by its origin waits for the owner's decision on ADR 0006.
- **With no pin record at all, an install is taken as a first one.** If the manifest and its receipt are both gone, 2.2.3 pins what is installed once every file matches its `RECORD` hash; the same holds for agy, whose only record is its receipt.
- **The release build was not reproduced on a second machine:** one build of the same commit gave another build identity than the worker's notes, and the cause was not found. A release is therefore the archive the worker tested.
- **agy:** strict mode refuses the allowed read on 1.5.9 and 1.5.11, so the supervisor's hook is the only tool gate; preparation is easier to pass than a run; no Google key is on the worker machine, so 1.5.11 has run no task; agy chooses its own model; its remedy text is cut at 240 characters and its failures are not classified.
- **Copy-rules stays open in its own project:** carry forward the undefined digest reference, the missing snapshot parent and the stdout/stderr assertion, reproduce the documented command and run the focused tests before acceptance.

## Evidence

- 2026-11-21: [the 2.2.2 build on Vibe 3.1.3](research/evidence/vibe-313-main-70b2c16-20261121/README.md), [agy 1.5.11 preparation](research/evidence/agy-1511-preparation-20261121/README.md).
- 2026-11-20: [the stock-export brief with stand-in workers](research/evidence/stock-export-brief-standin-20261120/README.md).
- 2026-11-19: [the hard edit on Vibe 3.1.3](research/evidence/vibe-313-stock-export-20261119/README.md).
- 2026-11-18: [the model pin, recovery and the copy-rules replay](research/evidence/vibe-313-model-pin-20261118/README.md), [the first run after the Vibe update](research/evidence/vibe-313-worker-update-20261118/README.md).
- 2026-11-14: [the quality pack on Vibe 3.1.2 and agy's strict-mode diagnostics](research/evidence/vibe-312-quality-e429-20261114/README.md), [the review briefs with stand-in workers](research/evidence/review-brief-standin-20261114/README.md).

The 2.2.1 release candidate was built and verified on the worker machine on 2026-11-15 (`412d106`); its figures are in this page's history.

## Next

**Direction (owner, 2026-11-23):** 2.2.2 ships now, and in 2.2.3 the supervisor repairs what it can prove safe. The order of work and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on); [who repairs what](planning/development-strategy.md#who-repairs-what) lists each repair and whether a worker has shown it.

### On the worker machine

Record every run with `quality-pack.mjs record` when it happens and commit the records under `research/evidence/`; a saved run is not there later. A new build needs its `prepare check --kit` once, until 2.2.3 prepares it by itself.

1. **The release archive.** Build 2.2.2 with `package:rc` from the release commit, install it, run `prepare check --kit` and the four pack tasks once each, and report the candidate hash and the checksums. The release commit changed only the changelog and this page, so the candidate hash should again be `35f2389097d816c633d9868973cf4b6706c1e121fe8aab74749b30802d7b2498`, as on 2026-11-21; if it differs, report that before anything else. Do this before the tag (owner, 2026-11-23): that archive is the one that is published, so keep `release/` as built.
2. **One delegation through Codex itself,** a review and an edit, before anything else: once with the skill and the agent file from `719e21c` and once with the released ones. Note whether the skill loads, the approval prompts and the tool timeout in force; `doctor` should report the registration items. This is the test for the skill changes and for the read-only mark on `vibe_status`.
3. **The hard edit with the new brief, five times.** Record the hidden-test result of each and give every rejection its cause. The earlier brief passed 3 of 5 on its patch and 2 of 5 end to end. Change nothing else in this set.
4. **Thinking for edits, its own five runs.** Set `vibe_edit_thinking = "high"`, restart, let readiness re-prepare, and run the hard edit five times. Compare the causes, the pass rate, tokens and seconds with step 3. Remove the setting afterwards.
5. **Whenever they happen:**
   - a stall after an edit's writes: the run must end `completed` with `stop_reason: provider_error`, a warning naming the provider code, and a verification that ran. Report the code and how long each stall lasted. The saved run of the 2026-11-19 sample is gone, so this is the first chance to see the code;
   - a compaction, and how the run ended;
   - the refresh warning after a Vibe update, which should name any setting the new version added or removed;
   - a readiness call while a Vibe update is still installing (`install_unsettled`);
   - a thinking-`high` review cut at the 120-second idle wait.
6. **On a 2.2.3 build, each repair once:** an install with no `prepare check` goes `VSUP_PREPARING` and then eligible; so does a fresh data directory with no manifest, receipt or pin history; a manifest deleted while its receipt remains stays blocked until `pin-manifest`; the Keychain key renamed and then restored goes blocked and then eligible with no restart (note any macOS dialog); then the pack.
7. **agy, once a Google key is on the machine:** preparation, the pack on 1.5.11, an agy update to show the refresh, and one invalid-key run kept as the sample for classifying its failures.

Copy-rules stays open in the owning project: carry forward the undefined digest reference, the missing snapshot parent and the stdout/stderr assertion, reproduce the documented command and run the focused tests before acceptance.

### Development still to do

The order and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on).

1. **Release 2.2.2** (owner, 2026-11-23), from the build tested on 2026-11-21. The release commit is made (2026-11-27) and dates the changelog. Still to do, in this order: the worker builds, prepares and runs the pack on that commit's archive (step 1 above) and reports its hash and checksums; then, on the owner's word, that same archive is tagged and published from the worker machine.
2. **2.2.3, the supervisor repairs what it can prove safe.** On the branch `work/2.2.3`, to be merged into `main` once 2.2.2 is tagged. Written on 2026-11-27 and tested with the fake worker only: preparation requires the hook and skill counts a run requires; readiness prepares a new build and a fresh install by itself (`--kit` is optional and confirms a release install); readiness finds the Vibe key in the Keychain. Not started: any bundled Vibe skill accepted by its origin (the owner's decision on ADR 0006), and a retryable failure that carries the wait and the authorize command so the coordinator retries it once (after the delegation through Codex).
3. **A worker rule that spellings agree** where an option, key or field is defined, parsed and used, as its own five-run set after the brief's.
4. **The correction's turn budget,** once a record shows where its 25 turns went.
5. **The skill's templates and correction procedure as reference files,** after the delegation through Codex.
6. **agy preparation runs the run's own audit,** and agy's whole remedy line is kept; then strict mode, so two gates stand instead of one.
7. **Only the owner can:** confirm the 2.2.2 tag and publication; restart Codex after installing a build; put a Google key on the worker machine; decide the bundled-skill change; ask GitHub Support to purge the pre-rewrite commits ([rewrite notes](research/history-rewrite-2026-11-04.md)).

## Build, install and prepare

On a Mac with Apple silicon, Node 20.19 or later and Git:

```bash
git clone https://github.com/crew-lab/codex-vibe.git vibe-supervisor && cd vibe-supervisor && npm ci && npm run verify:release
```

`verify:release` needs no Vibe and no network beyond `npm ci`. To package offline, fill a dedicated npm cache with the locked versions, then package; `package:rc` writes the archive, the SBOM and `release/preparation-kit-<version>/`, which belongs to that archive:

```bash
CACHE="$PWD/.npm-offline-cache" && node -e 'const l=require("./package-lock.json");const s=new Set();for(const[k,v]of Object.entries(l.packages)){if(!k||v.link||!v.version)continue;s.add((v.name||k.slice(k.lastIndexOf("node_modules/")+13))+"@"+v.version)}console.log([...s].join("\n"))' | xargs -P 8 -n 1 npm cache add --cache "$CACHE" && VIBE_SUPERVISOR_TEST_NPM_CACHE="$CACHE" npm run package:rc
```

Install the archive and configure it as in [local operation](docs/local-operation.md). Vibe runs only on the machine that has it installed. On 2.2.2, run `vibe-supervisor pin-manifest`, then `vibe-supervisor prepare check --kit <absolute path of the kit> --config "$CONFIG"` once, because readiness and every start need its pass. From 2.2.3 the first workspace readiness check pins and prepares by itself, and `prepare check --kit` only confirms a release install. After a Vibe or agy update, readiness re-pins and re-prepares by itself ([preparation](docs/preparation.md#after-a-worker-update)); rerun the quality pack.

## Pointers

Shipped: [functionality](docs/functionality.md), [reference](docs/reference.md), [security](docs/security.md), [compatibility](docs/compatibility.md) (source basis and diagnostic reasons), [compatibility for 3.0.2](docs/compatibility-v3.md), [workflow acceptance](docs/workflow-acceptance.md), [preparation](docs/preparation.md), [validation workspaces](docs/validation-workspace.md), [local operation](docs/local-operation.md), [quality pack](docs/quality-pack.md), [errors](docs/errors.md) (generated), the ADRs under `docs/adr/` (past decisions), the coordinator skill `.agents/skills/vibe-supervisor` and the Codex agent `.codex/agents/vibe-reviewer.toml`.

Source repository only, not shipped: the quality pack's `scripts/quality-pack.mjs` and `scripts/quality-pack/`, the [development strategy](planning/development-strategy.md), the [search tool design](planning/review-search-tool.md), `marketing/`, `research/`.

| Area | Code |
|---|---|
| MCP server and tool schemas | `src/mcp/` |
| Run lifecycle, one active slot, deadline, watchdog, retention, owner lock, policy reread and readiness receipts, saved-run routing after `--isolated` reconnect | `src/core/`, `src/config/policy.ts` |
| App-server client: backend, JSON-RPC transport, protocol subset, the per-version wire table, session configuration and read-back, managed-config endpoint, bundled skills, approval handler, event validator, usage and outcome mapping, pin check, credentials, workspace listing; the reaper | `src/backends/app-server.ts`, `src/backends/app-server/`, `src/process/reaper.ts` |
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
