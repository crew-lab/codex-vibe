# Development strategy

## The goal

Codex hands a task to a worker, the worker reviews or implements it, and it works well every time. Five things decide every choice; each has a check that can be run.

- **Stable.** A correct result is never lost and a wrong one is never accepted. *Check:* the quality pack passes every trial, and no run whose patch passes its checks is closed as rejected.
- **Fault tolerant.** Anything that can go wrong is caught as early as it can be known, costs as little as possible, and says what happened and what to do, where the person who can act sees it. *Check:* nothing fails after the grant that was knowable before it, and nothing fails after inference that preparation could have caught.
- **Resilient.** A new worker release, or a worker that does something it was told not to, ends in a named, cheap failure or a result that can still be used, never in a lost run. *Check:* after each Vibe or agy release, readiness re-pins and re-prepares without a manual step, and the quality pack is rerun and recorded; a refused tool or a spent turn budget does not discard finished work.
- **Flexible.** The same delegation works with both workers and across projects and task shapes, and its choices are configuration that has been measured. *Check:* the quality pack passes on Vibe and on agy; thinking, limits and the permission mode can each be changed without code and have a recorded result for each setting.
- **Efficient.** No start, turn, token or minute is spent on something the worker cannot use or the coordinator could have done itself. *Check:* model calls and tokens per task are recorded and do not rise without a pass that needed them.

The implementation stays simple: one prompt builder, one rule text per worker, version floors instead of lists. No process, gates or decision records.

Two workers are supported: Mistral Vibe at or above 3.2.4 (default) and Google's `agy` CLI at or above 1.5.8 (experimental).

## Who repairs what

One rule (owner, 2026-11-23): **readiness brings the supervisor and the worker to a prepared state by itself whenever that can be proven safe, and stops only for what needs the owner.** A blocker then gives the command to run, with nothing left to fill in. Each repair has one home: the supervisor repairs its own state at readiness, the coordinator retries a failed start once, and nothing starts a task again by itself.

| What goes stale or fails | Caught | Repaired by | Today |
|---|---|---|---|
| The worker was updated, up or down | Readiness | The supervisor: a re-pin (Vibe) and a re-preparation | Seen on Vibe 3.1.2 ⇄ 3.1.3, on agy 1.5.11 to 1.5.15, and on both installed archives from Vibe 3.1.5 to 3.2.0 (2026-12-03) |
| A Vibe release changes something the supervisor sets or reads back: a setting renamed or removed, a profile field ignored, a built-in model dropped | Preparation, at the first readiness check after the update; it fails closed and no run starts. From 2026-12-16 also a daily check against the newest Vibe, before the owner updates | A supervisor change, and nobody else: the blocker gives Vibe's own issue text whole and names the settings the new version added or removed | Seen four times in four weeks (3.1.4, 3.1.5, 3.2.2, 3.2.4). Each time work stopped until a fixed supervisor was installed; the daily check shortens the notice, not the outage |
| A new supervisor build, after the restart | Readiness | The supervisor, from 2.2.3 | Seen on an installed 2.2.3 archive (2026-12-02): a valid pin with no receipt went `VSUP_PREPARING`, then eligible |
| A fresh install with no manifest, receipt or pin history | Readiness | The supervisor, from 2.2.3 | Seen on the same archive (2026-12-02): pinned and prepared from fresh state |
| The manifest is gone while a receipt or pin history remains | Readiness | The owner, with `pin-manifest`: nothing shows the installed Vibe is still the one that was pinned | Seen (2026-11-30): blocked until `pin-manifest`, then eligible on the same connection |
| Vibe ships a new bundled skill | Preparation | Accepted by its origin and named in the refresh warning, from 2.2.3 (owner, 2026-12-02); until then every preparation and run fails | Written; fake worker only. It cannot be forced on a worker |
| Vibe adds or removes a setting the supervisor does not use | The refresh | Nobody: the warning names it and work goes on | Seen (2026-12-03): the refresh to Vibe 3.2.0 named five added settings |
| Vibe no longer ships the model the supervisor names | The read-back before the first turn (`model_not_selected`) | From 2.2.3 the supervisor writes the model's entry into the run's private Vibe configuration, so Vibe's own list no longer decides | Seen on Vibe 3.2.3 (2026-12-15): every start refused. The written entry was taken on Vibe 3.2.4 (2026-12-16): readiness eligible and one review on the owner's model |
| The model id is wrong or not served to the account | The first model call, after the start (`invalid_model`, not retryable) | The owner changes `vibe_model` and restarts | Seen (2026-12-16) as a generic retryable error; classified since 2026-12-16, rerun pending |
| A known setting sits in the wrong table of the configuration | Configuration load | The owner moves it, as the message says | Seen (2026-12-16): the worker's install step appended `vibe_pin_manifest` under `[experimental]`. The message names the table from 2026-12-17, fake worker only |
| The Vibe key is missing from the macOS Keychain | Readiness, from 2.2.3 | The owner adds the key; the next readiness call finds it, with no restart | The key was found live (2026-11-30 and 12-02); a missing and a restored key only with a simulated Keychain |
| A retryable failure before any write is kept: a rate limit, a transient provider error, a key store that did not answer, an install still settling | The run | The coordinator, once: it waits and starts the same request again | Written (2026-12-02); fake worker only. It cannot be forced on a worker |
| The provider fails after an edit's audited writes | The run | Nobody retries: the run completes as `provider_error` and its checks judge the patch | Seen (2026-11-29): the provider went silent for 120 seconds, was retried and failed with `backend_error` after the writes; the patch was kept and passed 14 of 14 tests |
| A model stream goes silent | Vibe, after 120 seconds | Vibe, one retry | Seen |
| An edit reaches its turn limit or deadline after audited writes | The run | Nobody: the patch is kept and judged by its checks | Seen on Vibe 3.1.3 |
| Vibe compacts its context | The run | Nobody: accepted when the final history still holds every earlier entry, failed otherwise | Written; never seen on a worker |

Never repaired without the owner: a changed worker file under the same version; a manifest that is gone while its earlier records remain; a `RECORD` row that is missing, has no hash or does not match; supervisor files replaced under a running server, which needs a restart; a missing key, or a model the account cannot use. And the supervisor never starts a task again by itself.

## How we delegate

These rules came from failures, each named under [What we know](#what-we-know).

1. **Split the work by what each side can do.** The coordinator can run code; the worker can only read, reason and write. So the coordinator runs every input it names and gives the worker what it observed, and the worker explains the difference and finds the lines. Never ask the worker for arithmetic or a trace the coordinator could have measured.
2. **Give each worker context that fits the tool.** Its real tools and limits, what it cannot do, and nothing it has no use for. The supervisor owns this text, not the worker's product prompt.
3. **Ask for the working first and the answer as a form.** A worker told to be brief skips the trace. A free-form answer fails on layout. The form has the fixed parts in place and one placeholder per value, and the wrong source line is quoted, not described.
4. **Check substance by running, not by reading prose.** The coordinator takes values from the form, ignores the same labels in the working, and verifies by execution. A format slip is never a rejection when the substance can be checked.
5. **Nothing knowable before a start may fail after it.** Credentials, the pin and preparation are checked at readiness and again before the grant is spent. A launch that never reached inference is not a worker failure.
6. **Every failure names its cause and remedy where the operator sees it.** A hash, "stale" or "failed" on its own is a defect.
7. **Evidence comes back as one command, when it happens.** If reporting a failed run takes copying from four places, it will not be reported. A saved run is not there later, so the record carries what a later decision will need.
8. **Measure before shipping.** A change to what a worker sees is run through stand-in workers and the unchanged checker here first, then on the real worker five times per configuration. A change to what the coordinator reads is delegated once through Codex itself, before and after. One run attributes nothing, and several changes at once attribute nothing.
9. **Prepare with the run's own checks.** Whatever a live run will require of the worker's output, preparation requires first. A probe that is easier to pass than the run it stands for moves the failure to after inference.
10. **Set limits for the task in hand.** A turn or time figure measured on one kind of task is not carried to another; when in doubt, the configured default.

## What we know

**Source review (2026-11-13).** Vibe ran our tasks under its own interactive prompt (todo lists, searches, "done when tests pass"); Vibe 3.1.0 added a `systemPrompt` session option that replaces it. `read_file` returns at most 2,000 lines or 64,000 bytes and lists a directory below the workspace root; there is no search tool. agy 1.5.7 made Auto the headless default; exit code 3 marks both a print timeout and a model error.

**First real runs, Vibe 3.1.2.** The supervisor's worker rules and settings were accepted. Both edits pass (`edit-reserve-all` fell from 74,132 to 53,272 tokens). Review prompts cost about a quarter less. A general rule did not fix a compile error: the calendar-date patch failed TypeScript for a reason the rules already named.

**Second real runs.** Both reviews failed 0 of 5 on the earlier build, on the new build with thinking off and with thinking high: 30 runs, all ending normally. The evidence rules and thinking changed nothing. Two rounds of fixes had been shipped without a way to measure them here, and only hashes came back from the worker machine.

**Stand-in workers here.** The exact worker input was given to small stand-in models and their answers scored by the pack's checker. On the old `review-total` brief 1 of 3 passed, although all three had found both defects with every number right: two failed on layout and on the checker's wording patterns. With a literal template 2 of 4 passed; one made a single addition slip, one renamed a label. With the coordinator's observed totals and a fill-in form, 5 of 5 passed, once the checker stopped counting headings in the working as answer sections. The reworked `review-stock` brief passed 4 of 4. The answers and scores are kept in [research](../research/evidence/review-brief-standin-20261114/README.md). This is a floor test: it shows a brief is fragile, not that Vibe will pass it. The stand-ins passed `review-stock` on the old brief where Vibe did not.

**Audit of the delegation chain.** Credentials and the pin were checked only after the grant was spent (an agy review burned a start on a missing key). A start did not recheck preparation. `prepare check` printed a hash and nothing to act on. The coordinator could not see which named files a review read, and an empty answer read as success. A stale receipt did not say what changed.

**Third real runs, on `e429a9b`** ([evidence](../research/evidence/vibe-312-quality-e429-20261114/README.md)).

- **Vibe passed the whole quality pack, 12 of 12:** `review-total` 5 of 5, `review-stock` 5 of 5, both edits. Every review read exactly its three named files and ended normally.
- **The briefs did it, not the checker.** The 30 earlier answers were re-scored with the new checker and all 30 still fail. Every old `review-stock` answer lacked the evidence (no error class, no file). Every old `review-total` answer missed the strict comparison, and most of its failed value checks were wrong numbers, not layout.
- **Thinking is not attributed.** Old briefs with thinking high passed 0 of 5; new briefs with thinking high passed 5 of 5; new briefs with thinking off have not been run.
- **Reviews cost more.** `review-total` went from 2 model calls and about 11,600 tokens to 4 calls and about 29,000 to 33,000; `review-stock` from about 11,000 to about 17,300. Edits did not change.
- **The evidence loop works.** Twelve record files and the 30 old answers came back committed, and agy's own diagnostics named why strict mode fails.
- **A correct patch was still lost.** The calendar-date correction fixed the compile error from the exact diagnostic (one run). Its request capped the turns at 12, the figure our skill gives for reviews. After finishing, the worker twice tried a shell tool it had been told it does not have, ran out of turns, and the run was closed rejected although build, lint, typecheck and both checks passed.
- **agy 1.5.9 passed one live review** (`review-stock`) with `antigravity_skip_permissions = true`. Before that, preparation had passed and the live run then failed after inference: agy 1.5.9 reports a tool call's arguments under `tool_info.parameters`, the preparation probe counted the call by name, and the run's audit needed a call ID or the arguments. agy `review-total` and edits are unrun.
- **agy strict mode has a named cause.** The hook approved the read, and agy then refused it because headless mode cannot prompt and no allow rule matched. Our rule names the workspace path and `/**`; the probe reads an absolute path. Which target form agy matches is not known.
- **Two gaps in the diagnostics:** agy's remedy text was cut at 240 characters, and the tool names from its `init` event came back empty.

**Fourth real runs, 2.2.2 on Vibe 3.1.3** ([evidence](../research/evidence/vibe-313-model-pin-20261118/README.md)).

- **The supervisor's side held.** A downgrade and an upgrade each re-pinned and re-prepared in about 18 seconds with no manual step, a changed file under the same version blocked the start and left the grant unspent, and a provider refusal named the model.
- **The pack passed 6 of 6,** each edit once. Both edits were already at 100%, so the pack cannot show an edit getting better.
- **The one real edit was rejected twice.** The first patch stored a documented flag under one key and read it under another, so valid input was refused. The correction passed all four contract checks, still refused the flag, and broke its own test setup in a new way. A contract shows the shape of a patch, not that the code works.
- **The correction started again from the base,** as the skill told it to, so the worker rewrote all seven files. This is the likely reason one correction did not converge; a brief without the exact reproduction is the other.
- **Five idle minutes.** The first run sat for more than 300 seconds between its last tool call and its end. Vibe waits 300 seconds on a silent stream before retrying once (`api_stream_idle_timeout`); the link is inferred until the run's events show a retry.
- **The same review took 18 to 62 seconds** and 2 to 4 model calls. Each named file costs one read call.
- **The worker tried the shell once in each run,** against its rules and, in the correction, against the brief. Each attempt cost one turn and nothing else.

**Fifth real runs, the hard edit on Vibe 3.1.3** ([evidence](../research/evidence/vibe-313-stock-export-20261119/README.md)).

- **The hard edit passed 3 of 5 on its patch and 2 of 5 end to end.** It is the first edit rate that can move. The existing pack still passed 4 of 4.
- **One finished patch was lost.** It passed 20 of 20 independent tests; then the model stream stalled, Vibe retried once and failed the turn, and the run ended `failed` and could not be assessed. Retry notices appeared in about three of fifteen edit runs, so a stall is routine.
- **A setting of ours is involved.** The stream-idle wait had been cut from Vibe's 300 seconds to 120. At 300 one stalled run recovered; at 120 this one failed. One run each attributes nothing; the owner keeps 120 (2026-11-20), because a stall then costs two minutes and a finished edit is kept.
- **Both rejected patches were readings the brief left open:** the option key for a documented flag, and the bytes of an expected file. The brief had not been through stand-in workers.
- **A correction from the rejected patch** used all 25 turns and 670,000 tokens in 61 seconds and was still rejected. Where the turns went is not in the record.
- **The records cannot explain a failure:** no duration, cached tokens, tool kinds, error or warnings.
- **An edit's cost is its context sent again with each model call:** 7,000 to 18,000 prompt tokens a call, 107,000 to 416,000 for one hard edit. Whether the provider caches them is not recorded.
- **Neither trial went through Codex itself,** so the coordinator skill and the agent file have not been exercised by the client they are written for. The skill is about 7,500 tokens in one file and shared ten rules with the agent file.

**Architecture review (2026-11-18).** Three read-only reviews of that day's build: what the worker decides for the supervisor, what Codex is told when a run fails, and setup. Not every line was read a second time. Five findings became the 2.2.3 work:

- the preparation check accepts a missing hook or skill count that every run rejects;
- `prepare check` needs `--kit` although the script ships in the package, the blocker for a missing preparation prints a placeholder, and the first `pin-manifest` is manual;
- the read-back compares five bundled skill names, so a sixth fails every preparation and run although all skills are already hidden from the model;
- the Vibe key in the macOS Keychain is looked up only at a start. The review said "after the grant"; the start's admission check refuses it with the grant unspent, so the cost is one authorization and one refused start;
- agy has no classification of its own auth, quota and rate failures.

**Sixth real runs, the 2.2.2 build on Vibe 3.1.3 (2026-11-21)** ([evidence](../research/evidence/vibe-313-main-70b2c16-20261121/README.md)).

- **Nothing got worse.** Release verification passed 2,012 tests, preparation passed, and the pack passed 4 of 4: the reviews 4 of 4 and 9 of 9 checks, the edits 14 of 14 and 17 of 17 hidden tests.
- **A record now explains a run:** seconds, cached tokens, tool calls by kind, the error, warnings and retries.
- **The provider caches.** 71% and 82% of the two edits' prompt tokens were cached, and 49% and 59% of the reviews'. These are the pack's small tasks; the hard edit has no figure yet.
- **A review's time follows what it writes.** `review-total` wrote 10,352 completion tokens in 47.9 seconds, `review-stock` 3,329 in 19.9, both with thinking `high`.
- **Nothing new in the build was exercised.** No stall, compaction or Vibe update happened, the edits ran with thinking off, and the connection was standalone, not Codex. Apart from the records, what was written on 2026-11-20 is still tested with the fake worker only.
- **The run behind the lost patch was gone two days later,** so its wire code cannot be read from it. In the Vibe 3.1.3 source a stall that outlives its one retry ends as `model_stream_failed`, with no HTTP status and the retry category `timed_out`. That much was read on 2026-11-23. The rule that keeps an edit expects the app-server to send it as `backend_error`; that last step was read on 2026-11-20 and not again, and neither has been seen on a wire.

**agy 1.5.11 (2026-11-21)** ([evidence](../research/evidence/agy-1511-preparation-20261121/README.md)). A manual preparation passed with `antigravity_skip_permissions = true`. Strict mode still refuses the allowed control read. Readiness blocked the hosted run for a missing Google key, before any grant. Re-preparation after an agy update is still not shown.

**The release build was not reproduced on a second machine (2026-11-23).** One build of the same commit, under Node 26 and with installed dependencies that match the lockfile but were not freshly installed, gave the build identity `4fe95e34…`. The worker's notes give `35f23890…` as the candidate SHA-256. That the two figures name the same thing was not confirmed, and the cause of the difference was not found; under that one Node, file order and locale made none. Until a second machine reproduces the worker's figure, a release is the archive the worker tested.

**Two Vibe updates stopped work (2026-11-23 and 2026-11-29)** ([3.1.4](../research/evidence/worker-updates-20261123/README.md), [3.1.5](../research/evidence/vibe-315-patched-222-20261129/README.md)).

- **The update repaired itself as far as it could, and then failed closed.** On 3.1.4 readiness re-pinned and ran preparation, which failed: the read-back showed runtime issues and no denylist on any profile tool. No run could start. 3.1.5 failed the same way and had also renamed the model-catalog setting.
- **The cause was not in the blocker.** Vibe 3.1.4 ignores a denylist in an agent profile and says so in a runtime issue, and the finding cut that text off. The renamed setting was named nowhere. A person read Vibe's source to find both.
- **The fix was a supervisor change** (`2b7a00b`): the denylist goes into the run's private Vibe configuration and the setting gets its new name. With it, a 2.2.2 archive passed `prepare check --kit` and the pack 4 of 4 on 3.1.5. The patched build has not run on 3.1.4.
- **The worker met three Vibe versions in twelve days** (3.1.3 on 2026-11-18, 3.1.4 on 2026-11-23, 3.1.5 on 2026-11-29), and two of them needed a supervisor change before any run could start.
- **agy's refresh was shown:** 1.5.11 to 1.5.15 went `VSUP_PREPARING` and then passed preparation, with skip-permissions. Hosted work stayed blocked for want of a Google key.

**A stall after the writes kept its patch (2026-11-29).** In the pack's shipping edit the provider stopped for 120 seconds, was retried and failed with `backend_error` after the writes. The run completed as `provider_error`, the audit ran and the patch passed its contract and 14 of 14 tests. The worker's own script first rejected the run because it expected `end_turn`; the skill did not say that such a run is judged by its checks. It says so since 2026-12-02.

**The first delegations through Codex (2026-11-29 and 11-30)** ([evidence](../research/evidence/vibe-315-native-codex-20261129/README.md)). Through the Codex command line, on the patched 2.2.2 archive and Vibe 3.1.5:

- **A review and an edit passed with the skill and agent file from before 2026-11-20 and with the released ones:** 4 of 4 and 14 of 14 each time, three approved reads per review, every run closed.
- **The named reviewer agent ran** in a stored session; a throwaway session could not spawn it and made no hosted call.
- **`doctor` confirmed the registration and the 600-second tool timeout.**
- **With Codex's approval policy `never`, readiness worked and the start was blocked** before dispatch, because the start tool needs approval. The runs that passed used Codex's automatic approval review. The prompts of the desktop app have not been seen.

**2.2.3 readiness on a worker (2026-11-30)** ([evidence](../research/evidence/vibe-315-readiness-223-20261130/README.md)). A source build of `1c33a50` with the 3.1.5 fix, on a standalone connection with disposable state and no hosted run: a valid pin with no receipt and a fresh state each went `VSUP_PREPARING` and then eligible; a pin removed while its receipt remained stayed blocked until `pin-manifest`; the Keychain key was found with `MISTRAL_API_KEY` unset. Removing and restoring the key was tried only with a simulated Keychain.

**What Vibe 3.1.5's source says about three open points (read on 2026-12-02, not run).**

- **Only Vibe's own package can give a skill the built-in origin.** A fresh session takes built-in plugins from the folder inside the installed package, which the pin manifest hashes, and reserves the `vibe` name prefix for them. 3.1.5 ships five: `create-plugin`, `import`, `skill-creator`, `vibe` and `worktree`.
- **`enter_worktree` is never offered to a supervised session.** Vibe offers it only to a client that declares worktree support, which the supervisor does not, and drops any provided tool outside the enabled list, which the supervisor sets to the profile.
- **Vibe's own worktree skill needs a shell,** which the worker never gets. The supervisor keeps its own worktrees.

**Seventh real runs, both archives on Vibe 3.2.0 (2026-12-02 and 12-03)** ([evidence](../research/evidence/dec02-archive-preflight-20261202/README.md)).

- **The installed 2.2.3 archive qualified.** It prepared itself from a pin with no receipt and from fresh state, found the Keychain key, passed the pack 4 of 4, and passed a review and an edit through the Codex command line with the named reviewer agent.
- **A passing Vibe update named what changed.** Both archives re-pinned from 3.1.5 to 3.2.0 and passed preparation, and each refresh named five added settings.
- **Thinking decides the hard edit.** Same build, model, brief and limits: 1 of 5 patches accepted with thinking off, 4 of 5 with `high`, at a median 85 seconds and 108,000 tokens against 159 seconds and 166,000. All ten passed the supervisor's contract; the hidden tests rejected five.
- **Vibe itself refuses a denylisted path.** A read of a synthetic `.env`: one denial by Vibe's policy, none by the supervisor's handler, nothing executed.
- **A review can time out for no visible reason.** `review-total` hit its 240-second limit after four model calls and 18,904 tokens with no retry notice; repeated, it passed in 54 seconds. The timeout is not retryable, and `record` could not record the failed run, so it was saved by hand without its duration.
- **One review cost about €0.05** of the Free plan's Vibe allowance; pay-as-you-go stayed off.
- **Two builds of the same code on the worker gave two build identities** (`fd829827…` in November, `31e53626…` in December for the 2.2.2 branch). The cause is not found; a release is still the archive that was tested.
- **Codex's desktop app on the worker still ran the released 2.2.1,** so its approval prompts have not been seen on a trial build.

**Vibe 3.2.2 to 3.2.4 stopped work again (2026-12-14 to 12-16).**

- **Vibe 3.2.2 stopped shipping `mistral-medium-3.5` as a built-in model.** With the catalog off, Vibe cleared the supervisor's `active_model` and ran `mistral-large-4-0`, and the read-back refused every start with `model_not_selected`. Seen on Vibe 3.2.3 with a build of 2.2.3; naming Large 4 passed preparation.
- **The owner's model, `zai-glm-5-3-flash-vibe-free`, failed the same way:** it is not built in either.
- **Vibe 3.2.4 removed the setting `enable_auto_update`,** which the supervisor set and read back. Read from Vibe's schema and changelog; not run.
- **Four releases in four weeks have each stopped all work:** the denylist layout, a renamed setting, the built-in model, a removed setting. Each failed closed, and each was found by the owner after an update.

**What Vibe's source says about models and new inputs (`v3.2.3` and `v3.2.4`, read on 2026-12-16, not run).**

- **The model catalog and the offline preparation cannot both hold.** The catalog is fetched from the provider with the account key at every session start, cold each time in a run's private home, and every failure silently leaves Vibe on its local list. Preparation refuses every network request by design.
- **A model entry in configuration makes a model known with the catalog off** (`name`, `provider`, `alias`), and a catalog entry becomes the same fields. The entry carries no price.
- **The free GLM model offers thinking `low`, `high` and `max`** and cannot turn reasoning off; Vibe sends `off` as its lowest level.
- **Vibe 3.2.3 added `web_fetch` and `web_search`.** The app-server offers them only to a client that asks, drops them outside the enabled list and sets both to ask. No hosted run has shown them refused.
- **Vibe 3.2.4 reads a system-wide managed directory** for settings and hooks, which a private home does not hide. A machine that has one fails the read-back.

**Eighth real runs, GLM Free on Vibe 3.2.3 (plain probe) and 2.2.3 on Vibe 3.2.4 (2026-12-16)** ([probe](../research/evidence/glm-free-plain-vibe-20261216/README.md), [trials](../research/evidence/vibe-324-package-223-20261216/README.md)).

- **The model entry works.** Plain Vibe with the catalog off took the alias and answered. Through the installed 2.2.3 archive readiness went `VSUP_PREPARING`, then eligible, and reported the model.
- **The first supervised task on the owner's model passed.** `review-stock` read its three files and passed 4 of 4 checks in 7.4 seconds, with thinking `high`.
- **Vibe reports a price of zero for the model,** so a run's cost is unknown. Cost limits are now refused when the configuration loads, on every backend.
- **A made-up model id failed after one model call and before any read,** with HTTP 400 `invalid_model`. The supervisor called it a transient backend error and advised a retry. It is now non-retryable and names `vibe_model`; the rerun is pending.
- **Four stops came outside any run, before the review:** lint read old trial worktrees under the release directory; a copied configuration named workspace roots that no longer exist; setup's own doctor check failed a fresh install for the pin that readiness would write; `task authorize` refused a request path through the macOS temporary-directory symlink. After the invalid-model run, the rebuilt archive stopped at `pin-manifest`: the install step had appended the pin path under `[experimental]`.


## Where we stand

| Goal | Today | What closes the gap |
|---|---|---|
| Stable | The pack passed on Vibe 3.1.3, 3.1.5 and 3.2.0, with one review lost to an unexplained timeout. The hard edit passes 4 of 5 with thinking `high` and 1 of 5 without. On the new default model one stock review passed (2026-12-16). | The pack and five hard edits on GLM Free |
| Fault tolerant | Known only at the first model call, after the grant: a model the account cannot use and, from 2.2.3, a mistyped model id. Still after inference: an agy stream shape that preparation does not audit. A slow provider ends a review at its deadline and nothing retries it. The first made-up model id read as a transient error; it is classified now. | The made-up model id run again; the timeout waits for a record that shows where the seconds went; the agy audit |
| Resilient | A worker update repairs itself on both workers, and a new build and a fresh install prepare themselves (seen on an installed 2.2.3 archive). A Vibe release that changes what the supervisor relies on still stops all work, and four of the last six did. A daily check now finds it the same day. | A fixed supervisor within a day of a red check. Keeping the last Vibe that passed would remove the outage; it was offered to the owner on 2026-12-16 and not chosen |
| Flexible | Vibe passes the pack on the model it no longer ships; the owner's model has run one supervised review. agy 1.5.9 passed each of the four tasks once; later versions have not run one, for want of a key. Review thinking has a result for both settings, edit thinking too; agy's strict mode has none. | GLM Free on the worker; the Google key; strict mode |
| Efficient | Calls, tokens and the cached share are recorded. With thinking `high` the hard edit took a median 108,000 tokens and 85 seconds, less than without it. A review costs about €0.05 on the Free plan. On GLM Free one review took 7.4 seconds, and cost is unknown because the price is reported as zero. | The pack and hard-edit figures on GLM Free |

**The first link has been used on two builds.** A review and an edit went through the Codex command line on the 2.2.2 archive (2026-11-29) and on the installed 2.2.3 archive (2026-12-03). The desktop app's approval prompts have not been seen: the desktop app on the worker was still registered to 2.2.1.

## What we work on

Done and proven on Vibe 3.1.2: version floors, worker rules per tool, no listing when files are named, review briefs by the delegation rules, checks before the grant, review results that show what was read, preparation that explains itself, one-command evidence.

Implemented and verified on live Vibe 3.1.2 and 3.1.3 ([trial evidence](../research/evidence/vibe-313-model-pin-20261118/README.md)): a worker update repairs itself at the next readiness check (Vibe re-pin once every file matches its `RECORD` hash, re-preparation for both workers, the retryable `VSUP_PREPARING`), and readiness reports the running build, the limits in force and the worker version. *Failure:* every `vibe update` stopped work until the manifest and preparation were redone by hand, and the copy-rules trial ran on an older build than expected.

Done and seen on Vibe 3.1.3 on 2026-11-19: the hard edit in the quality pack, Vibe's waits and project context set by the supervisor and read back, failures that name their cause, and a Vibe edit judged by its contract and checks at the turn limit (owner, 2026-11-15). That stop is reported only after a clean final audit, so the checks decide and a finished patch is kept; agy turn-limit edits stay `incomplete`, because the worker is ended at the limit and a write in flight cannot be confirmed. A correction that continues from the rejected patch ran once and did not converge. Seen on 2026-11-21: records that explain a run.

Seen on a worker by 2026-12-03, on installed archives: an edit kept after a late provider error, a delegation through Codex, readiness that prepares a new build and a fresh install, a refresh that names new Vibe settings, and thinking `high` for edits. Still tested with the fake worker only: a compaction accepted when the history is complete, the single retry, a failed preparation that names its cause, a new bundled skill accepted by its origin, and everything written on 2026-12-16 except the model entry and the default model, seen once on 2026-12-16. The stock-export brief with exact spellings and bytes ran in the December hard-edit sets.

Now, in this order (owner, 2026-12-16). Each step names the goal it serves, where it comes from and how it is measured.

1. **Release 2.2.3 on today's Vibe** (stable, resilient). One release: 2.2.2 was never published, and its changes are part of 2.2.3 (owner, 2026-12-16). Written on 2026-12-16 and 12-17; items 1 and 2 and the model half of item 3 have been seen once on the worker; no edit has run, so thinking `high` for edits on GLM Free is unseen, and the rest is fake worker only:
   1. **The supervisor writes the model's entry** into the run's private Vibe configuration, and Vibe's catalog stays off (owner, 2026-12-16). *Failure:* Vibe 3.2.2 dropped the built-in model and every start was refused. The catalog was the first answer and cannot hold beside an offline preparation. `vibe_model` is now the model id the provider serves. *Measure:* readiness eligible and one review on the owner's model.
   2. **`enable_auto_update` leaves the layout, and the minimum Vibe is 3.2.4.** *Failure:* Vibe 3.2.4 removed the setting. The minimum rises because older Vibe cannot be trusted with a model entry. The tests take the minimum from the constant; two scripts that cannot import it keep a copy, each checked against it by a test, so the next raise is three lines.
   3. **The default model is `zai-glm-5-3-flash-vibe-free`, and edits think at `high`** (owner, 2026-12-16). *From:* 4 of 5 hard edits against 1 of 5. Both modes now ask for `high`, which the model offers. *Measure:* the pack and five hard edits on the new default. The pack below 4 of 4 on two runs, or two or fewer of five hard edits accepted, sends the default model back to the owner, with the records (owner, 2026-12-17).
   4. **`record` records a failed run.** *Failure:* the 240-second review was saved by hand, without its duration.
   5. **A daily check against the newest Vibe** (owner, 2026-12-16): the full no-inference preparation in GitHub Actions, with no key. *Failure:* four breaking releases, each found by the owner. *Measure:* its log names the finding. It does not keep work going. Its first scheduled run was cancelled for want of a runner. The tag does not wait for it: the owner starts one run by hand and its log is read once (owner, 2026-12-17).
   6. **A provider's `invalid_model` is a configuration error,** not retryable, and names `vibe_model` (2026-12-16). *Failure:* the made-up model id was called transient and a retry advised.
   7. **Cost limits are refused when the configuration loads,** on every backend, and an unknown cost prints as unknown (2026-12-17). *Failure:* the written model entry has no price, so a cost limit was accepted and could never trip.
   8. **A known setting in the wrong table is named with the table it belongs in** (2026-12-17). *Failure:* the rebuilt archive stopped at `pin-manifest` on a key the install step had appended under `[experimental]`.
   9. **A start request is its own authorization** (owner, 2026-12-17): the start tools need no grant ids, readiness gives no `task authorize` command, and the skill's dispatch is readiness, then the start. *Failure:* `task authorize` refused a request path through a symlinked temporary directory on the first native review, and every delegation paid a request file, a command and a turn. *Measure:* a review and an edit through Codex with no request file and no command. Given up: the owner's approval of that command before each start; whether a start is approved is now the host's setting.
   10. **Setup does not fail a fresh install for the missing pin** that readiness writes itself (owner, 2026-12-17: before the build). *Failure:* setup exited 1 on the worker's fresh install. A manifest that is absent with no earlier pin record is a warning in doctor; one that is gone while a record remains stays a failure. Written 2026-12-17, fake worker only.

   Items 9 and 10 are on `main` (`efde9b1`); the build commit is `b1542bc`: the changelog is dated, and the minimum Node is 24.24.0 with Node 20 no longer supported (owner, 2026-12-17), so CI is one job. From it until the tag nothing packaged changes, only the Handoff, `planning/` and `research/`.

   Before the release, on the worker ([handoff](../Handoff.md#on-the-worker-machine)). Done on 2026-12-16: the model probe with plain Vibe; install, `setup` and `doctor`; readiness and one review. Left, on an archive built from `b1542bc`: `pin-manifest`; one run with a made-up model id, whose failure must now name `vibe_model`; the pack, five hard edits, and a review and an edit through Codex; one review told to fetch a URL, with nothing executed. The worker stops when a result under test fails; an obstacle in its own install is fixed, recorded and passed (owner, 2026-12-17). The tag waits for the owner's word.
2. **After the release, each its own change** (efficient, stable). A change to the worker is its own five-run hard-edit set, read by cause before rate.
   - First, the cost-limit leftovers go: the settings are refused when the configuration loads, so the code that enforced them is dead.
   - The skill's brief templates and correction procedure as reference files, before the skill reaches its size limit again (28.5k of 30.6k on 2026-12-17).
   - A worker rule that an option, key or field is spelled the same where it is defined, parsed and used.
   - The correction's turn budget, read from the records' tool kinds.
   - A read-only review that times out: retry once or a longer default, once a record shows where the seconds went.
   - agy, once a Google key is on the worker: preparation, the pack, an invalid-key sample; then its failure classes, the ledger audit in preparation and strict mode.
3. **Candidates, no failure behind them yet:** `doctor --fix` for the Codex registration; Vibe's own warning text in `model_not_selected`; a wider kept-edit rule; the named files' content in a review's prompt; two lines of server instructions for a client without the skill; the 2026-07-28 revision of the Model Context Protocol once Codex speaks it; `context_reads` and model selection for agy; the [search sidecar](review-search-tool.md) only if reviews miss code they were not given; a build identity that a second build reproduces.

**Left out on 2026-12-16, with the reason.** Thinking that adapts to a model's levels: both defaults are `high`, and Vibe lowers `off` by itself. A model check with the account key at readiness: it would cost preparation its offline proof. A Vibe the supervisor keeps for itself and upgrades only when preparation passes: the only thing that would keep work going through a break; offered and not chosen, and it comes back to the owner if the next break stops work for more than a day.

**Only the owner can:** confirm the 2.2.3 tag and publication; delete `release/2.2.2` afterwards; restart Codex after installing a build; put a Google key on the worker machine; ask GitHub Support to purge the commits from before the history rewrite.

After every Vibe or agy release: readiness until eligible, then the quality pack and one hard-edit sample, recorded. That run is the regression test for the worker. When the daily check is red, or readiness does not become eligible, the finding in the log or the readiness reply goes to whoever fixes the supervisor, before anyone reads Vibe's source.

## How we judge it

Here, with no worker installed (this proves the client against its fakes, and briefs against stand-ins, not against Vibe or agy):

- `npm run verify:release` passes on Node 20 and 24 in CI.
- A start refused for a missing credential, a stale preparation or a pin mismatch leaves its grant unspent, and the same grant starts once the cause is fixed.
- A changed brief or worker rule is printed with `quality-pack.mjs prompt`, answered by at least four stand-in workers, and scored by the unchanged checker. A brief that fails any of them is fragile; fix it before it reaches a worker. The stand-ins are a floor: they passed an old brief that Vibe failed 15 times.

On the worker machine: `prepare check`, then each review task five times per configuration and each edit once, exported and recorded, and the record files committed. A change stays when no task gets worse and an earlier failure passes, or model calls and tokens go down. One run attributes nothing.

- **A five-run set is read by cause before rate.** Its baseline is the last kept set on the same build, Vibe version and model. Every rejection gets its cause from the patch and the record. The change stays when the cause it aimed at does not come back and no new one appears. Five runs cannot tell 3 of 5 from 4 of 5, so a set whose causes are unclear is run again before anything is decided.
- **A task that always passes shows only regressions.** When the hard edit passes 5 of 5 in two sets running, the next real task that was rejected becomes a pack task, as the stock export did.
- **A repair counts as working once a worker record shows it.** One that cannot be forced stays "fake worker only" until it is seen.
- **A release is the bytes that were tested** (owner, 2026-11-23). The worker builds the archive from the release commit, installs it, prepares it with its kit and runs the pack; that archive is then tagged and published from the worker machine, where it is. The handoff says for each change whether a worker has shown it or only the fake worker.

## Architecture and enforcement points

One run is one worker process (`vibe-app-server` driven over newline-delimited JSON-RPC on stdio when `backend = "app-server"`, or `agy` driven in headless `--output-format stream-json` mode when `backend = "antigravity"`). The run manager (admission, slot, snapshot or worktree, settlement, retention) is the frame both backends plug into; the engine adds the points below, and the coordinator layers sit around both. Preventive points stop a call before it runs; detective points notice it afterwards and interrupt. [Security](../docs/security.md#enforcement-points) is the normative text.

| Point | What happens | Fails closed on |
|---|---|---|
| Preparation | `prepare check` verifies the version-matched kit against the installed candidate, runs the no-inference conformance check once with a fixed fake key and the refusing network observer, and saves a private receipt bound to the candidate bytes, pin manifest, Node, platform and the boot-bound settings; after a worker update readiness re-runs it itself. Starting a check invalidates the earlier pass. Readiness reports workspace eligibility, candidate, preparation and an optional expected candidate separately ([preparation](../docs/preparation.md)). | Missing, failed, stale or changed evidence blocks ordinary dispatch; a wrong `expected_candidate` blocks readiness |
| Launch | Pin check and credential lookup (`MISTRAL_API_KEY`, or the macOS Keychain through `/usr/bin/security`) before any process exists; then `vibe-app-server` from the real path the pin hashed, no arguments, own process group, filtered environment, private `HOME`, `VIBE_HOME` and `TMPDIR` in the run directory, and a per-worker loopback managed-config endpoint bound before spawn. The task travels in `turn/start`, never in arguments. | Pin, credential or endpoint failure, before spawn |
| Antigravity launch & policy (`backend = "antigravity"`, experimental, needs `experimental.antigravity = true`) | Probes `agy --version`, verifies `assertNoProjectVibeExtensions` and `assertNoProjectAntigravityExtensions` (rejecting any `.gemini`, `.agent`, `.agents`, `GEMINI.md` or `AGENTS.md` at the workspace root or an ancestor, so this repository itself is not eligible for the Antigravity backend), creates private `antigravity-home` and `antigravity-tmp`, writes `$HOME/.gemini/antigravity-cli/settings.json` (`toolPermission = "strict"`, `enableTerminalSandbox = true`, `allowNonWorkspaceAccess = false`, mode-specific `permissions.allow` and `permissions.deny`), spawns `agy -p <prompt> --mode <plan\|accept-edits> --output-format stream-json --disable-slash-commands --sandbox --print-timeout <N>s` in `workerWorkspace`, parses `status`, `usage`, `num_turns` and `denied_actions`, and removes `antigravity-home` and `antigravity-tmp` on completion/close and restart recovery. The child gets only the selected Google key, `BROWSER=false` and `open`/`xdg-open` shims on `PATH`; preparation accepts only built-in skills (`builtin: true`) and exact global permissions. | Missing `agy` or API key, untrusted workspace extensions, `status: "ERROR" \| "INVALID"`, output limit or timeout |
| Pin | Installed files match the manifest `pin-manifest` wrote on the Vibe machine; `serverInfo.version` equals the installed version after `initialize`. | Any version, `RECORD`, file or unsafe-file mismatch (`VSUP_VIBE_VERSION_UNSUPPORTED`) |
| Session configuration | `agentConfig` with the worker workspace as `cwd`, a supervisor-written profile (`permission = "ask"` per tool) and, in the run's private Vibe configuration, the reserved-directory and secret-file denylist per tool, `enabledTools`, `disabledTools`, `maxTurns`, the supervisor's worker rules as `systemPrompt`, no auto-approve, no workspace trust, no roots, no MCP servers; `VIBE_*` settings turn off subagents, shell, connectors, root user and project skills, MCP, telemetry, updates, experiments and session logging, and set `vibe_base_url` to the owned endpoint; thinking off through `config/model/write` before the first turn. | Preventive by construction |
| Read-back | `runtime/read`, `config/effective/read` and `config/read` must show exactly the profile tools, only skills with the bundled origin ADR 0006 permits (Vibe's own plugin, built-in scope, no registry, a `vibe:` name) and a root skill count of 0, no MCP, connectors, hooks or issues, bypass off, the unified harness (a null selection source accepted), the expected `cwd`, the owned managed-config URL, every setting above, `ask` and the exact denylist per tool, thinking off; repeated after thinking is written and after every handoff. | Any difference or missing field (`readback_mismatch`), before the first turn |
| Approvals | The supervisor answers every `callback/call`: approve only the profile's tool (`file_system.read_file`; for an edit also `file_system.write_file` and `file_system.search_replace`, named `file_system.edit` from Vibe 3.0.3) with the matching effect kind on an in-workspace path that names no reserved directory or secret file; deny everything else within 5 seconds; never a session or permanent approval; each approval bound to one effect by a fingerprint of the shown input. | Deadline, repeated id, malformed callback, wrong session, revoked handler: deny |
| Event validation | Every history entry is classified; reasoning is dropped on receipt. A denied effect is recorded as `tool_denied` and the run continues. An allowed or executed effect is approved only with decision `execute`, type `ask`, source `user`, linked to the handler's approval for the same effect, tool and turn, with an equal fingerprint; null metadata is unapproved. | `turn/interrupt`, then `VSUP_BACKEND_ERROR` with `details.reason` (`unapproved_effect`, `unknown_entry_kind`, `watermark_gap`, `unfinished_effect`, a malformed notification) |
| Handoffs | `session/compacted` and `session/contextCleared` are accepted only from the active session, with a watermark, no open gap, no unfinished effect, no open callback; the new session's history is paged and every settled effect compared with its fingerprint; the read-back repeats; usage totals carry across; the model observation repeats. | `session_handoff_unsafe`, `historical_effect_changed`; a failed re-validation revokes the handler |
| Usage, budgets and observations | No run export exists, so prompt, completion and cached tokens, model calls and cost are rebuilt from `session/statsUpdated` and `runtime/read` with Vibe's pricing formula; the reported model name, alias, thinking and prices are recorded at startup and each handoff; `maxTurns` is Vibe's iteration limit, backstopped by the model-call count; `limits.max_tokens` and `limits.max_cost_usd` interrupt the turn when crossed. Unknown values stay unknown. | `usage_counter_regressed`; `price_unavailable` when a cost ceiling has no price |
| Outcome | Turn status, stop reason and error code, supervisor-detected limits first: `end_turn`, `turn_limit`, `token_limit`, `price_limit`, `refusal` (completed with a warning), `cancelled`; the error-code mapping settled by the owner (`VSUP_AUTH_REQUIRED`, `VSUP_BACKEND_ERROR`, `VSUP_OUTPUT_LIMIT`, `VSUP_RATE_LIMITED`) is in [functionality](../docs/functionality.md#settlement-and-close). An earlier protocol failure outranks a later cancel or deadline. | A limit stop whose final audit could not run (`audit_unavailable`) |
| Reaper | A small Node process in its own group kills the worker's group when the supervisor's PID disappears or the deadline plus a 15-second margin passes; it stays running when a stop cannot be verified, a failed start included. | Nothing; it is the backstop |
| Cleanup | Every stop revokes the handler first, sends `turn/interrupt`, closes stdin (Vibe's clean path, which removes its throwaway store), waits, kills the group if needed, verifies termination, closes the managed-config endpoint, then deletes `child-home`, `vibe-home`, `tmp`, `antigravity-home` and `antigravity-tmp`; a review's snapshot comparison and an edit's export and verified worktree cleanup are the run manager's own checks. | Unverified termination keeps handle, slot, endpoint, worktree and lock (`worker_termination_unverified`); undeletable state is a `private_state_retained` warning |
| Restart | Interrupted runs are marked failed; recovery waits for the old reaper (at most 6 seconds), then deletes the private directories before the server accepts work. Nothing is launched, resumed, replayed, restored or signalled from saved data. | Nothing is trusted from saved state |
| Patch acceptance | An optional contract (exact allowed and required paths, text and hash assertions, required validation IDs) is normalized, hashed and frozen before launch, and evaluated on the committed base plus the exported patch in a private index; bounded saved inputs allow re-verification after cleanup ([workflow acceptance](../docs/workflow-acceptance.md)). Project code never runs. | Missing, unsafe or changed inputs give `incomplete`, never a pass |
| Coordinator decision | `vibe_close` takes an assessment bound to the patch and contract hashes and the coordinator's validations; acceptance needs a fresh automated pass and every required validation passed. Assessments append; a correction keeps the earlier decision. | A hash mismatch or missing validation refuses acceptance |
| Validation | `validation prepare` builds independent baseline and candidate copies from the immutable base and exact patch, with hooks, global Git configuration, lifecycle scripts and fetches off, from a private copy of a populated offline cache; `validation clean` removes only an owned copy whose content still matches ([validation workspaces](../docs/validation-workspace.md)). Project checks stay deliberate coordinator work. | Unsupported profiles are blockers; any doubt about ownership retains the copy |
| Export | `runs verify` and `runs export` write sanitized reports with hashes, optionally the exact patch and projected events; no transcript, reasoning, receipt, history or credential, and private paths replaced. | A patch that trips the credential check is refused, not rewritten |

Around this sit the run controls: strict schemas and exactly five tools; a start request that is its own authorization (owner, 2026-12-17), its inputs bound to a digest that is checked again just before launch, with a single-use grant from `task authorize` for a caller that wants one ([ADR 0010](../docs/adr/0010-dispatch-attempt-authorization.md)); the owner-controlled allowlist reread before every readiness check and start; boot-bound settings (`backend`, `paths.*`, `limits.*`, `retention.days`, `version`) that demand a restart; readiness receipts (HMAC, 10 minutes, bound to instance, policy revision, operation, workspace and edit base); one active slot per instance with an owner lock; `--isolated` storage per connection; bounded, redacted, atomically written persistence.

## Risks and dependencies

| Risk | What it would do | How it is held |
|---|---|---|
| Mistral's protocol | `vibe-app-server` has no version field, no official page names it a third-party boundary, and Vibe's earlier headless entry point went from "temporary escape hatch" to removed within days, and 3.0.0 removed three app-server RPCs; a breaking change strands the pinned candidate. Four Vibe releases did between 2026-11-23 and 2026-12-15 | Any stable Vibe at or above the minimum runs (3.2.4 from 2.2.3), bound to an exact installed-file manifest and the version the server reports; drift and unexpected wire behaviour fail closed; after a Vibe upgrade readiness re-pins and re-prepares by itself, and from 2.2.3 a preparation that fails says which settings changed and what Vibe reported. A daily check against the newest Vibe finds a break the same day. The time from a red check to an installed fix is not held by anything: it was six days for 3.1.4 |
| Vibe's own remote configuration | The pinned server refreshes an organization-managed configuration whenever a provider key is present, and a remote layer could override the private settings | The owned loopback endpoint serves a disabled policy and is read back (ADR 0005); there is no remote fallback, so deployments that need organization policy cannot use this profile |
| Codex and Antigravity churn | Codex's tool search and managed worktrees change how the five tools appear; Antigravity ships weekly, has moved its config paths three times and lazy-loads MCP tools | Readiness proves the catalogue on the live connection, and `expected_candidate` proves the build; every claim names the client/CLI version; agy is bound by a version floor (1.5.8) and its binary hash |
| Antigravity consumer terms | Running agy headless under a consumer Google sign-in may be outside Antigravity's consumer terms, and forum users report account suspensions, a risk that falls on the account holder | The backend is opt-in and experimental; documentation says to prefer an API key or enterprise authentication and never to use a consumer sign-in from anything that ships; the two-provider data flow is stated |
| Antigravity behaviour unproven | The Antigravity gate is a hook that agy must load, run and obey; if agy skips it, denies nothing on a failed hook, bypasses the proxy or loads project configuration above the workspace, the tool limits are not enforced | Off by default; `prepare check` probes each behaviour through agy and fails the receipt unless it passes; with `antigravity_skip_permissions` on, the probes do not yet cover a review-mode write or a shell tool; on agy 1.5.9 each of the four pack tasks passed once with the bypass on, and on 1.5.11 strict mode still refuses the allowed read |
| Single platform | macOS Apple silicon only; Linux and Windows code paths exist without evidence | Said in the first paragraph of everything; other platforms are contribution areas, not roadmap |
| Costs measured on small tasks only | The four pack tasks are recorded with their cached share (2026-11-21): 14,401 and 21,866 tokens for the reviews, 29,694 and 59,341 for the edits. A hard edit sends 107,000 to 416,000 prompt tokens and its cached share is not recorded; cost in USD is the runtime's estimate | Optional ceilings; model, price and cached tokens recorded per run; the hard-edit sets record the rest; the usefulness log reports rejected runs beside accepted ones |
| The desktop app unseen | A review and an edit have gone through the Codex command line on two builds; the desktop app's approval prompts have not been seen, and a start is blocked when Codex's approval policy is `never` | `doctor` reads the registration and names the fix; the desktop trial follows the install of 2.2.3 |
| One Vibe layout (from 2.2.3) | A user who cannot update Vibe to the minimum cannot use the new supervisor, and each breaking Vibe release raises it | The minimum is named in the refusal; raising it is one constant and two checked copies |
| The supervisor writes the model's entry (from 2.2.3) | A mistyped or unavailable model id is found at the first model call, after the grant, not at readiness. The entry carries no price, and Vibe reports zero for it, so cost is unknown for every run | The provider's refusal names the model; a zero price counts as no price, and a configuration that sets a cost limit or a daily cost budget is refused when it is loaded, on every backend, so no limit is silently unenforced; token limits hold. Cost limits come back when there is a price source |
| The default model is a free hosted deployment (from 2.2.3) | Its quality under the supervisor is unmeasured, another plan may not offer it, and nothing in Vibe marks its data terms | The pack and five hard edits before the release; `vibe_model` is one setting; the README says whose terms apply |
| Bundled skills by origin (from 2.2.3) | A skill Vibe ships in a later release is accepted unseen; its text can describe actions the worker cannot take | Skills grant no tool: the profile, the approval handler and the read-back are unchanged, and the pin manifest hashes the skill files; a new name is listed in the refresh warning |
| The supervisor prepares itself (from 2.2.3) | Nothing outside the package confirms that an installed build is the released one before it runs | The build's hash stays in the receipt and in readiness; `expected_candidate` can require one build; `prepare check --kit` confirms a release install |
| The coordinator retries (from 2.2.3) | A retry repeats a failed start's cost, and applied to a run with kept writes it would discard them. A write to a path Git ignores is not in the patch, so such a run can still be retried; it starts in a fresh worktree | The skill's rule of one retry, and the host's permission where the host asks for it; the supervisor does not refuse a second one. The signal is absent when the patch lists changed files and after the request's one retry on that server; the retry spends one hosted start from the user's allowance |
| Small samples | Five runs cannot tell 3 of 5 from 4 of 5, and the pack's four tasks are at 100% | Sets are read by cause; an unclear set is run again; a task that can fail is kept in the pack |
| Answer quality | Real-project and fixture runs are mixed: the 2.0.1 review reversed two of five cases and its edit missed its contract, while the 2.1.0 fixture edit and both 2.2.0 trials were accepted. A pattern, not a rate; one correct patch was once rejected from an abbreviated summary | Narrow task templates; contracts checked on exported bytes; every answer verified independently; the quality pack measures edit and review quality on the same four tasks after each change |
| The pin's reach | A matching pin does not prove the code that runs is the code hashed | Documented as drift detection; the wheel-derived manifest later; never called a sandbox |
| Network attribution | A host-only proxy observation cannot say which feature made a request | Every subject request fails the check, so an experiments request cannot slip through even though it cannot be told apart |
| Dependency preparation | Offline validation blocks project manager configuration, local dependencies and required build scripts, so not every project can be prepared | Explicit blockers, never implicit script or network permission; reviewed profiles only with authorization |
| Start friction | Until 2026-12-17 every start needed a grant registered with the same install, Node and configuration as the server, through a request file and a command; a symlinked request path stopped the first native review on 2026-12-16 | A start request is its own authorization (owner, 2026-12-17): readiness, then the start. Fake worker only |
| Antigravity permission bypass | Headless agy auto-denies some calls; `--dangerously-skip-permissions` avoids that but switches off agy's own permission layer, leaving the `PreToolUse` hook as the only tool gate | Opt-in configuration only, boot-bound and in the policy fingerprint, logged at start and on every denial; preparation probes the mode that is configured |

## Lessons

**About Vibe's protocol.** Each of these was a guess that would have broken every real run, caught by reading the tagged source or by the first target check:
- Wire fields are camelCase (`filePath`), because app-server models serialize by alias. The Python attribute name is not the wire name.
- Callbacks and effects name tools `file_system.read_file`, `file_system.write_file` and `file_system.search_replace`; `enabledTools` takes the config names `read_file`, `write_file`, `edit`.
- `read_file` defaults to `always`, and a path allowlist resolves to `always`: both skip the approval callback. The agent profile sets `permission = "ask"`; the denylist travelled in the profile until Vibe 3.1.4 began to ignore it there, and has been in the run's private Vibe configuration since.
- Vibe can allow a call without asking (scratchpad paths, session grants, the bypass gate). Only an `execute` / `ask` / `user` effect linked to the handler's own approval counts as approved.
- `vibe-app-server` writes no run export, so usage is rebuilt from events, and counters reset at a context handoff.
- `config/effective/read` has no `max_turns`, and the server redacts MCP `args` and `env`. A read-back that expects either fails every start.
- After a handoff, the new session id is `sessionId`; the old one is `oldSessionId`.
- `config/read.harnessSelectionSource` is null on the unified implementation, the packaged plugin skills are listed even with every skill disabled, and a managed-configuration refresh runs whenever a provider key is present. The source read did not settle these; the installed server did.

**About verification.**
- A fake server encodes what we believe. It proves the client against those beliefs, not against Vibe. Write the fake from source answers with file hashes, reject anything the source contradicts, and expect the target to find what both missed.
- An independent implementation is a strong check. The parallel Codex line and this one each caught errors the other made, and each built pieces the other lacked.
- A cold review before every merge pays for itself. The engine review found a reaper dropped on a failed start, approvals still granted after a stop, and protocol faults hidden by a later cancel, all after a full green test suite.
- Grep-based audits miss behaviour; read the tagged source and record its hashes.

- A real run finds what tests do not. The first populated-pnpm run found that the lockfile check matched `file:` inside `excludeLinksFromLockfile`, so every pnpm 9 project was blocked, after the whole suite had passed.
- Verify the packaged archive itself, not the tree. The target packet passed release verification, the smoke and every test, and its kit still named other bytes; only an independent inspection of the archive caught it, so packaging now installs the exact archive and compares identities before it reports success.
- Watch CI after every push. On 2026-11-04 four pushes went red while the local Node 20 run was green: on Node 24, `node --test <directory>` fails and the default reporter is spec rather than TAP, and a 5-second fake-agy run limit was too short for the macOS runners. Run test-runner changes on Node 24 too, pass test files explicitly and ask for `--test-reporter=tap` when parsing.
- Package early and on the machine that will test. `npm pack` runs `prepare` even with `--ignore-scripts`; a cache filled by `npm ci` lacks the metadata an offline tarball install needs, so fill a dedicated cache with `npm cache add` per locked version; and the SBOM's time and namespace make archives differ across machines, so test and publish the same bytes.

**About the 2.1 and Antigravity cold reviews.**
- A hook-based gate needs per-run proof that it ran. A hook file on disk and a read-back of it say nothing about whether the vendor's process called it for a tool call; prove it through the vendor binary, and treat a run whose hook ledger cannot account for its tool calls as failed.
- Denylist filters leak. Dropping reasoning or secrets by a list of known field names misses the next field name; keep what is known safe (an allowlist) and drop the rest.
- Resolve a binary once and execute exactly what was hashed. Looking it up again on `PATH`, or probing its version with the full environment, means what runs need not be what was checked.
- Key budgets by canonical paths. A budget or exclusion keyed by the path as written can be sidestepped by another spelling of the same directory.
- A check that the supervisor runs on its own script is not evidence about the vendor. The first Antigravity no-inference check ran the hook directly; it showed the script works, not that agy uses it.

**About the Vibe updates of late November.**
- Failing closed was right both times and was not enough. The update was caught before any grant, and work still stopped for days, because the blocker did not carry what Vibe itself had said.
- A bound on a message is a decision about what the reader may know. The 160-character cut hid the one sentence that named the cause.
- A fix for the newest version must not invent a layout for the one before it. The 3.1.5 fix gave 3.1.4 a combination nothing had run; one layout and a floor is the smaller thing.
- A fake that agrees with itself proves nothing. Both fake servers accepted a denylist wherever it was written and echoed any setting name, so the test for the new layout passed on the old one too.
- Two sessions on one repository need to say who owns which files before either edits. On 2026-12-02 two sessions built the same release branch within minutes of each other.

**About December.**
- An answer given before it is checked against the code is a guess. "Turn the catalog on" was decided in the morning and could not pass a preparation that refuses every request.
- Before letting a check go online, look for the configuration that needs no network. The model entry did what the catalog was wanted for.
- Finding a break the same day is not the same as working through it. The daily check shortens the notice; only a kept copy of the last good worker removes the outage.
- A record the tool cannot write gets written by hand and loses its fields.
- A plan is finished when the parts with no failure behind them are out of it.
- A change that removes a fact removes every check that rested on it. Writing the model's entry removed its price, and two cost limits kept being accepted while they could no longer trip. A second review found it; ask of each simplification what it stops being true.

**About 2.1 and 2.2.**
- Ship no unreachable code on a live path. The deferred correction mode was off everywhere, yet its edits to turn completion and deadline handling broke every one-shot run's finalization; deferring a feature means removing its code from shared paths, not just its entry point.
- Bind what matters, not what is cheap to read. A review grant bound to file timestamps was spent by any editor or build touching the tree; content of the files Git can see is what the review reads.
- An authorization needs diagnostics from the start. A single "invalid or unavailable" hid a Node-runtime mismatch between `task authorize` and the server; per-field hashes name the cause without exposing values.
- Read the vendor's spawn path before trusting a process boundary. Vibe's MCP SDK starts stdio servers in a new session, so a sidecar escapes the worker's process group and the reaper and needs its own lifetime check.
- A source review can retire a design. Vibe 3.0.2's client-provided tools looked like a simpler search route; its own source marks them internal to embedding hosts, so the MCP route stands.

**About the worker trials of November.**
- A setting we changed is the first suspect. The stream-idle wait went from 300 to 120 seconds one trial before a finished patch was lost to a stall.
- A pack that always passes cannot show an improvement. Both edits were at 100%; the first rate that could move came from a task modelled on a real rejection.
- A brief that has not been through stand-in workers leaves readings open. Both rejected hard-edit patches chose a spelling the brief had not given.
- Take another product's default from its source. A secondary page gave Codex's tool timeout as 60 seconds; its source says 300.
- Passing with the fake worker is not having run. A trial that goes well exercises none of the failure paths, so each one waits for its failure or for a way to force it.
