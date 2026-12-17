# Contributor and agent instructions

## The goal

codex-vibe (package `vibe-supervisor`) is a local MCP supervisor: Codex hands a task to a worker (Mistral Vibe, or Google's `agy` CLI as an experimental second worker), the worker reviews or implements it, and it works well every time. That is the only goal: stable, fault-tolerant and efficient work, from a simple implementation. Every change is judged by one question: do Codex-to-worker runs work more reliably, cost fewer turns and tokens, and produce better results after it than before? Give each worker context that fits that tool: what it can do, what it cannot, and nothing it has no use for. A failure must be caught as early as it can be known and must say what happened and what to do. The rules for delegating are in the [development strategy](planning/development-strategy.md#how-we-delegate). Prefer fixing what breaks in real use over procedure, paperwork or process. Do not add rules, gates, decision records or approval steps; delete them where they get in the way.

Usage is in [README.md](README.md), tools/config/CLI in [docs/reference.md](docs/reference.md), behavior in [docs/functionality.md](docs/functionality.md), the security design in [docs/security.md](docs/security.md), and the current state in [Handoff.md](Handoff.md). `vibe-app-server` is the default engine; Google's Antigravity CLI (`agy`) is an experimental backend, off unless `experimental.antigravity = true` and `backend = "antigravity"`. Preserve the MIT license and copyright notice.

## Product boundaries

These are how the solution stays safe to hand work to; keep them intact.

- Vibe gets no shell and no network. `allow_shell: true` is rejected. Reviews use `read_file` only; edits add `write_file` and `edit`. Tools outside the profile stay listed in the model's catalogue and are refused when called.
- Edits run in supervisor-created detached Git worktrees. Worker changes are never applied, committed, merged or pushed automatically.
- Workspaces must be inside the configured allowlist; invalid, unsafe or out-of-root paths are rejected.
- Each run gets a private HOME, VIBE_HOME and TMPDIR and an exactly filtered child environment. No user or project tools, hooks, agents, skills (Vibe's own bundled plugin skills excepted), MCP servers or trust records are inherited. Reasoning and secrets stay out of the supervisor's files; with thinking on (the default for Vibe reviews and edits) Vibe's own store in the run's private TMPDIR can hold reasoning until the run is closed.
- The app-server run is guarded by the supervisor-written session configuration, the owned loopback managed-configuration endpoint, the `permission = "ask"` profile, the tool denylist in the run's private Vibe configuration, the startup read-back, an approval handler that denies anything but the profile's tool on an in-workspace path, and an event validator that fails closed on anything unexpected. The Antigravity backend has its `PreToolUse` hook, private home and filtered environment.
- Any stable Vibe at or above 3.2.4 runs, and nothing in the supervisor branches on which Vibe version is installed: when a Vibe release breaks an assumption, fix the one layout and raise the minimum. The installed files must match their manifest and the server must report that exact version. Any stable `agy` at or above 1.5.8 runs, bound to its binary hash. A worker version change, up or down and at or above the minimum, re-pins (Vibe, once every file matches its `RECORD` hash) and re-prepares itself at the next readiness check. A new supervisor build is prepared the same way, and so is a fresh install: with no earlier pin record, readiness pins the installed Vibe once every file matches its `RECORD` hash. While a pin record exists, a changed worker under the same version fails closed, and so does a manifest that is gone while its receipt or pin history remains; with no record at all, the install is taken as a first one.
- The worker's fixed rules come from the supervisor, not from the worker's own product prompt: Vibe gets them as its session system prompt and agy at the head of its prompt (`src/core/worker-context.ts`). Keep them short, true for that tool, and free of anything the worker cannot do.
- The Vibe model comes from the supervisor too (`vibe_model`): the supervisor writes its entry into the run's private Vibe configuration, sets it for the run and reads it back before the first turn. Vibe's default, its built-in list and its model catalog never decide, and the catalog stays off; agy still chooses its own.
- A start request is its own authorization (owner, 2026-12-17): a review or edit asked of the worker runs without a separate grant. `vibe-supervisor task authorize` stays for a caller that wants a request-bound, single-use grant. One run at a time; a restart never replays a task, and the supervisor never starts one again by itself: a retry is the coordinator's, once.
- Credentials reach the worker only through its child environment (`MISTRAL_API_KEY`; the Antigravity key from the environment or, on macOS, the launchd session). Never write them into docs, prompts, logs or committed files.

## Development

- TypeScript 5.9.3, strict, ESM, pinned dependencies and the lockfile; no framework swaps. Source in `src/`, tests in `tests/`, scripts in `scripts/`, docs in the root or `docs/`. Never edit `dist/` or `node_modules/`.
- No code comments; name things so the code reads without them. Tool directives (`//nolint`-style, `@ts-`, `eslint-`) are fine.
- Keep stdout for MCP frames in server mode; diagnostics go to stderr, redacted.
- Test behavior that matters: lifecycle, permissions, recovery, processes, Git. Run the relevant `npx vitest run <files>`, then `npm run lint`, `npm run typecheck` and `npm run build`; `npm run verify:release` is the full check CI runs. After changing an error remedy, run `npm run docs:errors`.
- The repository is public: no machine paths, private project names or credentials in any tracked file. `tests/unit/public-hygiene.test.ts` enforces paths and comments.
- Commits are one line, `type(scope): summary`. Fetch first, then push `main` with `make push` or a branch with `make push-branch BRANCH=<name>`.
- When you change behavior, update the doc that describes it, and keep [Handoff.md](Handoff.md) to what works, what does not, and what is next.
