# Vibe 3.2.4 and supervisor 2.2.3 packaging, 2026-12-16

Resumed at handoff step 2 on `66e0f9f`, which adds the step 1 evidence to source revision `1ee7a52`.

- Vibe update passed. The existing uv installation upgraded from 3.2.3 to 3.2.4 and the harness from 0.1.40 to 0.1.44. The installed CLI reported `vibe 3.2.4`.
- Populating the dedicated npm cache from the lockfile passed.
- Packaging failed. `npm run package:rc` exited 1 when `npm run verify:release` failed. npm's logs identify `npm run lint` as the first failing subcommand, with exit 1. The packaging wrapper printed no underlying lint diagnostic.
- Stopped at the first failure. No new archive was produced or installed, Codex registration was not updated, and no supervised trials ran.

## Step 2 retry

- Direct lint identified old trial worktrees under the generated release directory as competing TypeScript configuration roots. Excluding that directory from ESLint restored lint without removing the retained worktrees.
- Packaging and the release checks passed. Vitest reported 134 files passed, 2084 tests passed and one skipped. All delivery checksums verified. Archive SHA-256: `22063e2004f6242a87fa5bf825f9f7afa2acc40369073724fd93102b1a16b50b`.
- The archive installed in a separate private prefix and the installed CLI reported 2.2.3. The candidate configuration reused the previous settings with a fresh pin location.
- Setup stopped with `VSUP_CONFIG_INVALID`: two inherited workspace roots no longer exist. Codex registration was not changed. Doctor, restart and supervised trials were not reached.

## Candidate registration retry

- Removed exactly two missing workspace roots from the candidate's copied configuration. Setup accepted the configuration and confirmed the repository was already allowed.
- Setup wrote the Codex registration for the installed 2.2.3 candidate and created a rollback backup. The generated registration omitted the previous entry's Google-related environment forwarding.
- Setup exited 1 because its built-in doctor check reported `VSUP_VIBE_VERSION_UNSUPPORTED` for the missing pin manifest. The diagnostic says first workspace readiness can write the pin on a fresh install and also identifies the `pin-manifest` command.
- Stopped at setup's nonzero exit. The separate doctor command, restart, and readiness and review trials were not reached.

## Pin and registration verification

- `pin-manifest` passed for Vibe 3.2.4 and recorded 1,061 installed files. The installed package's RECORD SHA-256 was `34c23f13a843528ab8a5f929d3d566798c880e7ed3701cc8311009f390a97533`.
- The installed 2.2.3 candidate's `doctor` exited 0. The installed Vibe matched the pin, all six allowed roots resolved, and the Codex registration matched the candidate executable and configuration with a 600-second tool timeout. Authentication is intentionally unverified by doctor.
- Step 2 awaits the owner's Codex restart. Readiness and the stock review have not run.

## Step 3 after Codex restart

- The native Codex connection reported supervisor 2.2.3, candidate SHA-256 `6ce7930b21bba4163fcb494a46c19db3155627bde67d76b58973647f21e07d23`, and Vibe 3.2.4 with model `zai-glm-5-3-flash-vibe-free`.
- Readiness first returned `VSUP_PREPARING`. The next call returned eligible, with matching no-inference preparation passed, an available slot, and no blockers.
- Generated the stock review request from the quality pack against a fresh synthetic fixture. Grant registration stopped with `VSUP_INVALID_ARGUMENT: Cannot read request: link`. The supplied request path passed through the macOS temporary-directory symlink. Resume with the canonical request path.
- No grant was issued, no worker run started, and no run export was available to the quality-pack recorder. The sequence stopped before dispatch or any later trial.

## Stock review and invalid-model trial

- Step 3 passed. The canonical request path allowed authorization. On the native Codex connection, run `405ae454-6533-4833-bd20-bc3fc49cb098` used the GLM Free configuration with high thinking, read exactly the three named files, ended normally in 7.4 seconds, and passed all four quality-pack checks. See [review-stock.json](review-stock.json).
- Step 4 failed its diagnostic acceptance criterion. A separate supervisor connection selected `handoff-invalid-model-20261216` and passed readiness. Run `d9a62abf-c4a0-4ae9-b6ba-c3811e6e5cd8` made one model call and read no files. The provider returned HTTP 400, type `invalid_model`, code `1500`, and message `Invalid model: handoff-invalid-model-20261216`.
- The supervisor returned code `VSUP_BACKEND_ERROR`, no classified reason, and message `The Vibe backend reported a turn error (backend_error).` It marked the error retryable and advised `Inspect backend diagnostics and retry if the problem is transient.` The model was named only in the provider detail, and the remediation did not say to change `vibe_model`. See [invalid-model.json](invalid-model.json).
- Both runs were closed and recorded. Stopped at step 4, with no retry and no later trials.

## Invalid-model fix and rebuild

- The supervisor now classifies the observed Vibe HTTP 400 `invalid_model` envelope as `VSUP_BACKEND_ERROR` with reason `invalid_model` and classification `configuration`. The top-level message names the configured model and the remediation tells the operator to change `vibe_model` and restart. The error is non-retryable.
- The focused suite passed all 33 tests. Packaging passed the release checks with 2,085 tests passed and one skipped, and all delivery checksums verified. The rebuilt archive SHA-256 is `2b9505cc0b13ea307e0241527879cc025c83b609e1029394ee441413c1346ed8`.
- The archive installed in a new private prefix and reported 2.2.3. The next command, `pin-manifest`, returned `VSUP_CONFIG_INVALID`: the installation command appended `vibe_pin_manifest` under `[experimental]` instead of placing it under `[paths]`.
- Stopped at the first failure. The Codex registration was not changed and step 4 was not rerun. Resume by correcting the new candidate's config, then verifying the pin and registration.
