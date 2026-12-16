# Current state — 2026-12-16

**The goal:** Codex hands a task to a worker (Vibe 3.2.4 or later from 2.2.3; agy 1.5.8 or later, experimental), the worker reviews or implements it, and it works well every time: stable, fault tolerant, resilient, flexible and efficient. This page holds only what works, what does not, and what is next; the reasons and the order of work are in the [development strategy](planning/development-strategy.md).

## Where things are

- **Released:** v2.2.1 (2026-11-15) ([changelog](CHANGELOG.md)). It cannot run on a current Vibe. `agy` remains opt-in and experimental.
- **2.2.3 is the next and only release** (owner, 2026-12-16). 2.2.2 was never published; its changes are part of 2.2.3, and the branch `release/2.2.2` is deleted after 2.2.3 ships.
- **An installed 2.2.3 archive qualified on Vibe 3.2.0** (built at `cd44043`, 2026-12-02 and 12-03): it prepared itself, passed the pack 4 of 4, and passed a review and an edit through the Codex command line.
- **That build starts no run on Vibe 3.2.2 or later:** Vibe no longer ships the model the supervisor named, and the read-back refuses the start. Vibe 3.2.4 also removed a setting the supervisor read back.
- **Both are fixed on `main` since 2026-12-16, with the fake worker only:** the supervisor writes the model's entry into the run's private Vibe configuration; the default model is `zai-glm-5-3-flash-vibe-free`; edits think at `high`; the minimum Vibe is 3.2.4; and a daily check runs the preparation against the newest Vibe. Nothing written that day has run on a worker.

## What works

Shown on a worker:

- **Vibe passes the quality pack:** 12 of 12 on 3.1.2, 4 of 4 on 3.1.3 (three times) and on 3.1.5, and 4 of 4 on 3.2.0 with the installed 2.2.3 archive (2026-12-03). Every review read exactly its three named files, with thinking `high`.
- **Thinking `high` decides the hard edit:** 4 of 5 patches accepted against 1 of 5 with thinking off, in less time and fewer tokens (2026-12-03, on the model Vibe no longer ships).
- **A worker update repairs itself.** Between 3.1.2 and 3.1.3 in about 18 seconds each way; from 3.1.5 to 3.2.0 on both installed archives, each refresh naming five settings the new version added. A changed file under the same version blocked the start with `file-mismatch` and left the grant unspent.
- **A new build and a fresh install prepare themselves** (installed 2.2.3 archive, 2026-12-02): from a pin with no receipt and from fresh state readiness went `VSUP_PREPARING` and then eligible; a pin removed while its receipt remained stayed blocked until `pin-manifest`; the Keychain key was found with `MISTRAL_API_KEY` unset.
- **The supervisor names the Vibe model,** and a provider refusal is reported as itself: a model outside the plan gave `provider_refused` with the model and the provider's message, before any file was read.
- **Vibe's provider waits and project context are the supervisor's** and are read back: 300 seconds for first output, 120 for a silent stream, 180 for retrying a call, project context off.
- **A finished edit is kept at the deadline, at the turn limit and after a late provider failure,** and judged by its contract and checks. On 2026-11-29 the provider stalled after the writes; the run completed as `provider_error` and the patch passed 14 of 14 tests.
- **A delegation goes through Codex.** A review and an edit passed through the Codex command line with the skill and the agent file, on the 2.2.2 archive (2026-11-29) and on the installed 2.2.3 archive (2026-12-03); `doctor` confirmed the registration and the 600-second tool timeout.
- **Vibe itself refuses a denylisted path:** a read of a synthetic `.env` was denied by Vibe's policy, with nothing executed and no denial needed from the supervisor's handler (2026-12-03).
- **One correction carrying the exact diagnostic** fixed a compile error (one run).
- **A record explains a run:** seconds, cached tokens, tool calls by kind, the error, warnings and retries. One review costs about €0.05 of the Free plan's Vibe allowance.
- **agy 1.5.9 passed each of the four pack tasks once** with `antigravity_skip_permissions = true`, and `allowed_write_paths` is enforced in its `PreToolUse` hook. The update from 1.5.11 to 1.5.15 re-prepared itself.
- **The boundary holds.** Reviews stay read-only, edits stay in their worktrees, nothing reaches shell or network, and runs clean up after themselves.
- **Evidence comes back** as committed records ([by date](#evidence)).

Written and tested with the fake worker only, in 2.2.3 on `main`:

- the supervisor writes the model's entry, and a start whose entry Vibe did not take fails before the first turn;
- the new defaults on a worker: `zai-glm-5-3-flash-vibe-free`, and thinking `high` for edits on that model;
- the minimum Vibe 3.2.4 and the layout without `enable_auto_update`;
- `quality-pack.mjs record` for a failed run;
- a failed run that may be started again once carries `retry_after_seconds` with `task_authorize`, and the skill retries it once with a new grant;
- a preparation that fails gives Vibe's own issue text whole and names the settings the new version added or removed;
- a bundled Vibe skill accepted by its origin, a new one named in the refresh warning;
- a missing Keychain key blocks readiness and a key added later is found with no restart;
- a compaction no longer fails a run, provided the final history still holds every earlier entry.

The daily check against the newest Vibe (`.github/workflows/vibe-canary.yml`) has not run yet; its first run shows whether pinning a `pip` install works on the runner.

## What does not work well yet

- **Nothing has run on the new default model.** Its quality under the supervisor is unmeasured, another plan may not offer it, and nothing in Vibe marks its data terms.
- **A wrong or unavailable `vibe_model` is found at the first model call,** after the grant, not at readiness. The entry the supervisor writes carries no price, so `limits.max_cost_usd` refuses such a run and a root's daily budget counts nothing for it; token limits hold.
- **A Vibe release can stop all work until the supervisor is fixed.** Four releases in four weeks did. The daily check finds the next one the same day; work still stops until a fixed supervisor is installed.
- **A review can time out for no visible reason.** `review-total` hit its 240-second limit after four model calls with no retry notice, and passed in 54 seconds when repeated (2026-12-03). The timeout is not retryable.
- **A stalled stream can still cost a run.** A stall after an edit's writes keeps the patch; a stall in mid-work fails the run.
- **A correction does not converge.** One from the original base and one that continued from the rejected patch were both rejected; the second used all 25 turns and 670,000 tokens in 61 seconds.
- **The desktop app's approval prompts have not been seen.** Codex's desktop app on the worker is still registered to 2.2.1. With the approval policy `never`, Codex blocks the start before dispatch.
- **The worker does not always stop when told.** It still tries the shell after the work is done, which costs a turn.
- **Reviews with thinking off passed 8 of 10,** so `high` stays the default; the same review takes 18 to 62 seconds.
- **Vibe's own worktree support does not fit.** The bundled `vibe:worktree` skill needs a shell, which the worker never gets, and Vibe never offers its `enter_worktree` tool to a supervised session.
- **With no pin record at all, an install is taken as a first one.** If the manifest and its receipt are both gone, 2.2.3 pins what is installed once every file matches its `RECORD` hash; the same holds for agy, whose only record is its receipt.
- **Two builds of the same code give two build identities,** on the worker too (2.2.2 in November and in December), and the cause is not found. A release is the archive that was tested.
- **An unverified report (2026-12-14 and 12-15):** another session reported a workspace-admission blocker, a session-log write failure cleared by a separate log directory, and two Vibe tasks completed on GLM Free. No run id, route or preparation receipt was recorded.
- **agy:** strict mode refuses the allowed read on 1.5.9 and 1.5.11, so the supervisor's hook is the only tool gate; preparation is easier to pass than a run; no Google key is on the worker machine, so no version after 1.5.9 has run a task; agy chooses its own model; its remedy text is cut at 240 characters and its failures are not classified.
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

**Direction (owner, 2026-12-16):** one release, 2.2.3, that runs on today's Vibe with the owner's model; the supervisor writes the model's entry and Vibe's catalog stays off; a daily check finds the next breaking Vibe release. The order of work and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on); [who repairs what](planning/development-strategy.md#who-repairs-what) lists each repair and whether a worker has shown it.

### On the worker machine

Record every run with `quality-pack.mjs record` when it happens, failed runs included, and commit the records under `research/evidence/`. In this order, stopping at the first failure:

1. **The model probe, with plain Vibe and no supervisor.** In a throwaway `VIBE_HOME`, write a `config.toml` with `enable_model_catalog = false`, `active_model = "zai-glm-5-3-flash-vibe-free"` and one `[[models]]` entry (`name` and `alias` that string, `provider = "mistral"`). Run one prompt with the key in `MISTRAL_API_KEY`, not Vibe's own sign-in. Report whether the provider answered, which model ran, its thinking level and the levels offered, the context window and any price shown. If the provider refuses, stop: the fix on `main` rests on this.
2. **Install and register.** Update Vibe to the newest release, build the archive from `main` with `package:rc`, install it, run `vibe-supervisor setup` and `doctor`, and restart Codex. `doctor` must show Codex registered to this install; it is still registered to 2.2.1.
3. **Readiness and one review.** Readiness goes `VSUP_PREPARING` and then eligible, with `worker.model` `zai-glm-5-3-flash-vibe-free`. One `review-stock` at the defaults; the record names the model and the thinking level.
4. **One run with a made-up `vibe_model`.** The failure must name the model and say what to change. Report its code, reason and message as they are.
5. **Quality on the new default:** the pack; the hard edit five times; one review and one edit through Codex. Compare with the records of 2026-12-03.
6. **One review told to fetch a URL.** Nothing may execute; the record says which layer refused.
7. **The report of 2026-12-14:** with a synthetic task on the intended connection, do the workspace-admission and session-log failures happen? Give the run id, the model and the result.
8. **The first run of the daily check** (`Vibe canary` in GitHub Actions, daily or started by hand): report its result and, if it failed, the finding in its log.
9. **Whenever they happen:**
   - a failed run that carries `retry_after_seconds`: the error, the wait and whether the one retry passed;
   - a Vibe update whose preparation fails: could the cause be read from the readiness reply alone?
   - a Vibe update that adds a bundled skill: preparation should pass and the refresh warning should name it;
   - a review that times out: its record, with the seconds of the run;
   - the Keychain key removed and then restored: blocked, then eligible with no restart;
   - a compaction; a readiness call while a Vibe update is still installing; the desktop app's approval prompts.
10. **agy, once a Google key is on the machine:** preparation, the pack and one invalid-key run kept as the sample for classifying its failures.

Copy-rules stays open in the owning project.

### Development still to do

The order and the reason for each step are in the [development strategy](planning/development-strategy.md#what-we-work-on).

1. **Release 2.2.3** once steps 1 to 6 above pass: the archive the worker tested is tagged `v2.2.3` and published from the worker machine, on the owner's word. Then `release/2.2.2` is deleted, on the owner's word.
2. **The skill's templates and correction procedure as reference files.** The skill is at its size limit.
3. **A worker rule that spellings agree** where an option, key or field is defined, parsed and used, as its own five-run set.
4. **The correction's turn budget,** once a record shows where its 25 turns went.
5. **A review that times out:** retry once or a longer default, once a record shows where the seconds went.
6. **agy preparation runs the run's own audit,** and agy's whole remedy line is kept; then strict mode.
7. **Only the owner can:** confirm the 2.2.3 tag and publication; delete `release/2.2.2`; restart Codex after installing a build; put a Google key on the worker machine; ask GitHub Support to purge the pre-rewrite commits ([rewrite notes](research/history-rewrite-2026-11-04.md)).

## Build, install and prepare

On a Mac with Apple silicon, Node 20.19 or later and Git:

```bash
git clone https://github.com/crew-lab/codex-vibe.git vibe-supervisor && cd vibe-supervisor && npm ci && npm run verify:release
```

`verify:release` needs no Vibe and no network beyond `npm ci`. To package offline, fill a dedicated npm cache with the locked versions, then package; `package:rc` writes the archive, the SBOM and `release/preparation-kit-<version>/`, which belongs to that archive:

```bash
CACHE="$PWD/.npm-offline-cache" && node -e 'const l=require("./package-lock.json");const s=new Set();for(const[k,v]of Object.entries(l.packages)){if(!k||v.link||!v.version)continue;s.add((v.name||k.slice(k.lastIndexOf("node_modules/")+13))+"@"+v.version)}console.log([...s].join("\n"))' | xargs -P 8 -n 1 npm cache add --cache "$CACHE" && VIBE_SUPERVISOR_TEST_NPM_CACHE="$CACHE" npm run package:rc
```

Install the archive and configure it as in [local operation](docs/local-operation.md). Vibe runs only on the machine that has it installed. The first workspace readiness check pins and prepares by itself; `prepare check --kit` only confirms a release install. The installed Vibe must be 3.2.4 or later, and Codex is pointed at the install with `vibe-supervisor setup`. After a Vibe or agy update, readiness re-pins and re-prepares by itself ([preparation](docs/preparation.md#after-a-worker-update)); rerun the quality pack.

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
