# Current state — 2026-11-30

**The goal:** Codex hands a task to a worker (Vibe 3.1.2 or later; agy 1.5.8 or later, experimental), the worker reviews or implements it, and it works well every time: stable, fault tolerant, resilient, flexible and efficient. This page holds only what works, what does not, and what is next; the reasons and the order of work are in the [development strategy](planning/development-strategy.md).

## Where things are

- **Released:** v2.2.1 (2026-11-15) ([changelog](CHANGELOG.md)). `agy` remains opt-in and experimental.
- **2.2.2 is the branch `release/2.2.2`, not yet tagged:** the release commit `3c95a61` plus the Vibe 3.1.5 fix (`d96f5e5`, owner, 2026-12-02). Without the fix, 2.2.2 fails preparation on Vibe 3.1.4 and later. The worker builds and tests the archive from that branch (step 1 under Next), and the tag goes on its head. The head of `main` is already 2.2.3 work, so 2.2.2 is never built from it.
- **2.2.3: three of its five steps are written** and on `main` (owner, 2026-11-27). They are tested with the fake worker only, and CI passes on Node 20 and 24.
- **The latest hosted trials** passed on Vibe 3.1.5 with a patched 2.2.2 archive, including review and edit through native Codex CLI. The patched 2.2.3 source build passed live no-inference readiness checks. See Evidence.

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

Written and tested with the fake worker only, in 2.2.3 on `main`:

- the no-inference preparation fails on a missing hook or skill count, as a run does;
- readiness prepares a new supervisor build and a fresh install by itself; `prepare check` no longer needs `--kit`, which now only confirms a release install;
- readiness finds the Vibe key in the macOS Keychain: a missing key blocks, a key added later is found with no restart, and a locked or slow Keychain does not block.

## What does not work well yet

- **The hard edit passes 3 of 5 on its patch and 2 of 5 end to end.** Both rejected patches chose a spelling the brief had not given. The new brief has not run on Vibe.
- **A correction does not converge.** One from the original base and one that continued from the rejected patch were both rejected; the second used all 25 turns and 670,000 tokens in 61 seconds.
- **A stalled stream can still cost a run.** Vibe retries once after 120 silent seconds. On 2026-11-19 a stall after the writes lost a patch that passed 20 of 20 independent tests; the November 29 shipping trial verified that the supervisor preserves audited writes after a late provider failure. A stall in mid-work still fails the run.
- **Interactive desktop approval prompts remain unverified.** Native Codex CLI delegation passed with automatic approval review and a configured 600-second tool timeout.
- **Whether the account may use a model is known only at the first model call.** The run then fails within seconds with the true reason.
- **The worker does not always stop when told.** It still tries the shell after the work is done, which costs a turn.
- **Reviews with thinking off passed 8 of 10,** so `high` stays the default; the same review takes 18 to 62 seconds.
- **Until 2.2.3 is released,** a new supervisor build and a fresh install still need `pin-manifest` and `prepare check --kit` by hand, and a Vibe key missing from the Keychain is found only at a start (refused with the grant unspent).
- **A sixth bundled Vibe skill would fail every preparation and run.** The read-back compares five names. The owner decided on 2026-12-02 that Vibe's own skills are used where they apply, so 2.2.3 accepts a skill by its origin.
- **With no pin record at all, an install is taken as a first one.** If the manifest and its receipt are both gone, 2.2.3 pins what is installed once every file matches its `RECORD` hash; the same holds for agy, whose only record is its receipt.
- **The release build was not reproduced on a second machine:** one build of the same commit gave another build identity than the worker's notes, and the cause was not found. A release is therefore the archive the worker tested.
- **agy:** strict mode refuses the allowed read on 1.5.9 and 1.5.11, so the supervisor's hook is the only tool gate; preparation is easier to pass than a run; no Google key is on the worker machine, so 1.5.11 has run no task; agy chooses its own model; its remedy text is cut at 240 characters and its failures are not classified.
- **Copy-rules stays open in its own project:** carry forward the undefined digest reference, the missing snapshot parent and the stdout/stderr assertion, reproduce the documented command and run the focused tests before acceptance.

## Evidence

**Worker updates (2026-11-23).** Vibe 3.1.4 re-pinned automatically but failed preparation: read-back reported runtime issues and missing tool denylists, so dispatch was blocked. Antigravity 1.5.15 automatically re-prepared successfully with skip-permissions; hosted readiness remains blocked by the missing Google key. Neither update has a hosted quality result. [Evidence](research/evidence/worker-updates-20261123/README.md)

**Vibe 3.1.5 (2026-11-29).** The unmodified 2.2.2 source build failed preparation on runtime issues and missing tool denylists and model-catalog settings. The compatibility fix writes denylists to the run’s private Vibe configuration and uses the renamed model-catalog setting on 3.1.5. The patched 2.2.2 archive passed installed preparation and all four hosted pack tasks. The shipping provider stalled after the writes, and the supervisor preserved the audited patch, which passed its contract and 14 tests. December billing allocation remains unverified. [Trial records and archive checksums](research/evidence/vibe-315-patched-222-20261129/README.md)

**Native Codex CLI (2026-11-29).** Both instruction revisions passed a review and an edit through native MCP on the patched 2.2.2 archive. Both revisions also passed through their named reviewer agents in stored CLI sessions. Interactive desktop prompts remain unverified. [Native trial evidence](research/evidence/vibe-315-native-codex-20261129/README.md)

**2.2.3 readiness (2026-11-30).** On source commit `1c33a50` plus the local Vibe compatibility patch, Vibe 3.1.5 auto-prepared from a valid pin without a receipt and from fresh state. Removing the pin while preserving the receipt blocked readiness until explicit re-pinning. Live Keychain discovery passed. Removal and restoration passed with a simulated Keychain only. [Readiness trial](research/evidence/vibe-315-readiness-223-20261130/README.md)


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

1. **The release archive.** Check out `release/2.2.2` (the head of `main` is 2.2.3) and build 2.2.2 there with `package:rc`. Its code is the patched archive that passed preparation and the pack on Vibe 3.1.5 on 2026-11-29, whose checksums are in [its SHA256SUMS](research/evidence/vibe-315-patched-222-20261129/SHA256SUMS) (candidate `fd829827…`). The branch adds only a changelog line, so the candidate hash should match. If it matches, install it, run `prepare check --kit` and one `review-stock` as a smoke check; if it differs, report that before anything else and run the four pack tasks. That archive is the one that is published, so keep `release/` as built.
2. **Interactive desktop approvals.** The CLI comparison passed with both instruction revisions, and `doctor` verified the registration and tool timeout. The desktop trial still needs to observe the approval prompts.
3. **Check December billing, then run the hard edit with the new brief five times.** Once the December 1 cycle starts, compare the API and dedicated Vibe balances before and after one `review-stock` run. Record the hidden-test result of each and give every rejection its cause. The earlier brief passed 3 of 5 on its patch and 2 of 5 end to end. Change nothing else in this set.
4. **Thinking for edits, its own five runs.** Set `vibe_edit_thinking = "high"`, restart, let readiness re-prepare, and run the hard edit five times. Compare the causes, the pass rate, tokens and seconds with step 3. Remove the setting afterwards.
5. **Whenever they happen:**
   - a stall after an edit's writes: the run must end `completed` with `stop_reason: provider_error`, a warning naming the provider code, and a verification that ran. Report the code and how long each stall lasted. The saved run of the 2026-11-19 sample is gone, so this is the first chance to see the code;
   - a compaction, and how the run ended;
   - the refresh warning after a Vibe update, which should name any setting the new version added or removed;
   - a readiness call while a Vibe update is still installing (`install_unsettled`);
   - a thinking-`high` review cut at the 120-second idle wait.
6. **On a 2.2.3 build, finish the readiness trial and run the pack.** The source trial above covered pinning and preparation. The full plan: an install with no `prepare check` goes `VSUP_PREPARING` and then eligible; so does a fresh data directory with no manifest, receipt or pin history; a manifest deleted while its receipt remains stays blocked until `pin-manifest`; the Keychain key renamed and then restored goes blocked and then eligible with no restart (note any macOS dialog); then the pack.
7. **agy, once a Google key is on the machine:** preparation, the pack on 1.5.11, an agy update to show the refresh, and one invalid-key run kept as the sample for classifying its failures.

Copy-rules stays open in the owning project: carry forward the undefined digest reference, the missing snapshot parent and the stdout/stderr assertion, reproduce the documented command and run the focused tests before acceptance.

### Development still to do

The order and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on).

1. **Release 2.2.2** (owner, 2026-11-23, with the Vibe 3.1.5 fix, owner, 2026-12-02) from `release/2.2.2`. Still to do, in this order: the worker builds and checks that branch's archive (step 1 above) and reports its hash and checksums; then, on the owner's word, that same archive is tagged on the branch head and published from the worker machine. Set the release date in its changelog heading then.
2. **2.2.3, the supervisor repairs what it can prove safe.** On `main`. Written on 2026-11-27 and tested with the fake worker only: preparation requires the hook and skill counts a run requires; readiness prepares a new build and a fresh install by itself (`--kit` is optional and confirms a release install); readiness finds the Vibe key in the Keychain. Not started: any bundled Vibe skill accepted by its origin (owner, 2026-12-02; amends ADR 0006), the floor raised to Vibe 3.1.5 with every per-version code path removed (owner, 2026-12-02: no behaviour tied to individual Vibe versions), and a retryable failure that carries the wait and the authorize command so the coordinator retries it once (after the delegation through Codex). Vibe's own worktree support does not fit the boundary: the bundled `vibe:worktree` skill runs `git worktree` through the shell, which Vibe never gets, and Vibe's `enter_worktree` tool moves the session into a worktree on a new branch outside the supervisor's audited worktree. The supervisor keeps its own worktrees, and 2.2.3 lists `enter_worktree` among the disabled tools so the model is not offered a tool that is always refused.
3. **A worker rule that spellings agree** where an option, key or field is defined, parsed and used, as its own five-run set after the brief's.
4. **The correction's turn budget,** once a record shows where its 25 turns went.
5. **The skill's templates and correction procedure as reference files,** after the delegation through Codex.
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
