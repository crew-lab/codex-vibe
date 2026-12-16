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
