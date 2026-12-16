import { mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildSessionStart } from '../../src/backends/app-server/protocol.js';
import {
  AGENT_NAMES,
  DISABLED_TOOLS,
  PROFILE_TOOLS,
  buildSessionConfig,
  buildThinkingWrite,
  sessionDirectories,
  workspaceDenylist,
  writeSessionFiles
} from '../../src/backends/app-server/session-config.js';
import { workerRules } from '../../src/core/worker-context.js';
import { WorkspacePathError } from '../../src/security/paths.js';
import { denylistAnchors } from '../../src/security/globs.js';

const workspace = '/srv/work/space';
const runDirectory = '/srv/runs/run-0001';

function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern.charAt(index);
    if (char === '*') source += '.*';
    else if (char === '?') source += '.';
    else source += char.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 's');
}

function denied(denylist: readonly string[], file: string): boolean {
  return denylist.some((pattern) => globToRegExp(pattern).test(file));
}

let temporary = '';
beforeEach(async () => { temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'session-config-'))); });
afterEach(async () => { await rm(temporary, { recursive: true, force: true }); });

describe('session agentConfig', () => {
  it('keeps the full denylist in private Vibe config', async () => {
    const plan = buildSessionConfig({ mode: 'edit', workspace, runDirectory: temporary, maxTurns: 12 });
    await writeSessionFiles(plan);
    const configPath = path.join(plan.directories.vibeHome, 'config.toml');
    const tools = Object.fromEntries(PROFILE_TOOLS.edit.map((tool) => [tool, { denylist: workspaceDenylist(workspace) }]));
    expect(parse(await readFile(configPath, 'utf8'))).toEqual({ models: [{ name: 'mistral-medium-3.5', alias: 'mistral-medium-3.5', provider: 'mistral' }], tools });
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    expect(plan.profile.document).not.toHaveProperty('safety');
    expect(plan.profile.document.tools.edit).toEqual({ permission: 'ask' });
    expect(plan.expectation.toolPolicies.edit).toEqual({ permission: 'ask', denylist: workspaceDenylist(workspace) });
    expect(plan.environment.VIBE_ENABLE_MODEL_CATALOG).toBe('false');
    expect(plan.environment.VIBE_EXPERIMENTAL_ENABLE_MODEL_CATALOG).toBeUndefined();
  });

  it('writes the session model as the one model entry of the private config for review and edit', async () => {
    for (const mode of ['review', 'edit'] as const) {
      const plan = buildSessionConfig({ mode, workspace, runDirectory: path.join(temporary, mode), maxTurns: 12, model: 'example-model' });
      await writeSessionFiles(plan);
      const entry = [{ name: 'example-model', alias: 'example-model', provider: 'mistral' }];
      expect(parse(plan.privateConfig).models).toEqual(entry);
      expect(parse(await readFile(path.join(plan.directories.vibeHome, 'config.toml'), 'utf8')).models).toEqual(entry);
      expect(plan.environment.VIBE_ACTIVE_MODEL).toBe('example-model');
      expect(plan.environment.VIBE_ENABLE_MODEL_CATALOG).toBe('false');
    }
  });

  it('builds the review profile exactly', () => {
    const plan = buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 12 });
    expect(plan.agentConfig).toEqual({
      cwd: workspace,
      agent: 'supervisor-review',
      enabledTools: ['read_file'],
      disabledTools: ['ask_user_question', 'exit_plan_mode', 'cron'],
      maxTurns: 12,
      systemPrompt: workerRules('vibe', 'review')
    });
  });

  it('builds the edit profile exactly', () => {
    const plan = buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 30 });
    expect(plan.agentConfig.enabledTools).toEqual(['read_file', 'write_file', 'edit']);
    expect(plan.agentConfig.agent).toBe('supervisor-edit');
    expect(plan.agentConfig.cwd).toBe(workspace);
    expect(plan.agentConfig.maxTurns).toBe(30);
    expect(plan.agentConfig.systemPrompt).toBe(workerRules('vibe', 'edit'));
  });

  it('is accepted by the strict session/start builder and never enables shell, search or write tools in a review', () => {
    for (const mode of ['review', 'edit'] as const) {
      const plan = buildSessionConfig({ mode, workspace, runDirectory, maxTurns: 5 });
      const request = buildSessionStart(plan.agentConfig);
      expect(request.params.agentConfig).toMatchObject({ autoApprove: false, trustWorkspace: false, workspaceRoots: [], mcpServers: [], headless: true });
      expect(request.params.agentConfig.systemPrompt).toBe(workerRules('vibe', mode));
      expect(PROFILE_TOOLS[mode]).not.toContain('bash');
      expect(PROFILE_TOOLS[mode]).not.toContain('grep');
    }
    expect(PROFILE_TOOLS.review).not.toContain('write_file');
    expect(PROFILE_TOOLS.review).not.toContain('edit');
    expect(DISABLED_TOOLS).toEqual(['ask_user_question', 'exit_plan_mode', 'cron']);
  });

  it('does not alias the shared constants into the plan', () => {
    const plan = buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 5 });
    plan.agentConfig.enabledTools = [...plan.agentConfig.enabledTools, 'bash'];
    expect(buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 5 }).agentConfig.enabledTools).toEqual(['read_file']);
    expect(PROFILE_TOOLS.review).toEqual(['read_file']);
  });

  it('rejects unsafe input', () => {
    expect(() => buildSessionConfig({ mode: 'review', workspace: 'relative/path', runDirectory, maxTurns: 5 })).toThrow(TypeError);
    expect(() => buildSessionConfig({ mode: 'review', workspace, runDirectory: 'relative', maxTurns: 5 })).toThrow(TypeError);
    expect(() => buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 0 })).toThrow(RangeError);
    expect(() => buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 1.5 })).toThrow(RangeError);
    expect(() => buildSessionConfig({ mode: 'shell' as 'review', workspace, runDirectory, maxTurns: 5 })).toThrow(TypeError);
    for (const unsafe of ['/srv/w*rk', '/srv/w?rk', '/srv/w[a]rk', '/srv/work]']) {
      expect(() => buildSessionConfig({ mode: 'edit', workspace: unsafe, runDirectory, maxTurns: 5 })).toThrow(WorkspacePathError);
    }
  });
});

describe('supervisor agent profile', () => {
  it('asks for every profile tool and leaves the denylist to the private config', () => {
    for (const mode of ['review', 'edit'] as const) {
      const plan = buildSessionConfig({ mode, workspace, runDirectory, maxTurns: 5 });
      const parsed = parse(plan.profile.content) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual(['description', 'display_name', 'tools']);
      const tools = parsed.tools as Record<string, Record<string, unknown>>;
      expect(Object.keys(tools)).toEqual([...PROFILE_TOOLS[mode]]);
      for (const policy of Object.values(tools)) expect(policy).toEqual({ permission: 'ask' });
      const privateTools = (parse(plan.privateConfig) as { tools: Record<string, Record<string, unknown>> }).tools;
      expect(Object.keys(privateTools)).toEqual([...PROFILE_TOOLS[mode]]);
      for (const policy of Object.values(privateTools)) expect(policy).toEqual({ denylist: workspaceDenylist(workspace) });
      expect(plan.profile.file).toBe(path.join(runDirectory, 'vibe-home', 'agents', `${AGENT_NAMES[mode]}.toml`));
    }
  });

  it('denies reserved paths and secret files and leaves ordinary files to the approval handler', () => {
    const denylist = workspaceDenylist(workspace);
    for (const file of [
      '/srv/work/space/.git', '/srv/work/space/.git/config', '/srv/work/space/a/b/.git/HEAD',
      '/srv/work/space/.vibe', '/srv/work/space/.vibe/config.toml', '/srv/work/space/pkg/.agents/skills/x.md',
      '/srv/work/space/.vibeignore', '/srv/work/space/sub/.vibeignore',
      '/srv/work/space/.env', '/srv/work/space/.env.local', '/srv/work/space/.envrc', '/srv/work/space/a/b/.env.production',
      '/srv/work/space/server.pem', '/srv/work/space/deep/dir/id.key', '/srv/work/space/x/y.p12', '/srv/work/space/z.pfx'
    ]) expect(denied(denylist, file), file).toBe(true);
    for (const file of [
      '/srv/work/space/src/index.ts', '/srv/work/space/README.md', '/srv/work/space/environment.ts',
      '/srv/work/space/docs/.github.md', '/srv/work/spacex/.git/config', '/srv/other/.env'
    ]) expect(denied(denylist, file), file).toBe(false);
  });

  it('writes the profile and private directories with owner-only permissions and can rewrite it', async () => {
    const run = path.join(temporary, 'run');
    const plan = buildSessionConfig({ mode: 'edit', workspace, runDirectory: run, maxTurns: 5 });
    await writeSessionFiles(plan);
    await writeSessionFiles(plan);
    expect(await readFile(plan.profile.file, 'utf8')).toBe(plan.profile.content);
    expect((await stat(plan.profile.file)).mode & 0o777).toBe(0o600);
    for (const directory of [plan.directories.home, plan.directories.vibeHome, plan.directories.tmp, plan.profile.directory]) {
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
    }
  });

  it('refuses to write through a symlinked profile path', async () => {
    const run = path.join(temporary, 'run');
    const plan = buildSessionConfig({ mode: 'review', workspace, runDirectory: run, maxTurns: 5 });
    await writeSessionFiles(plan);
    await rm(plan.profile.file);
    const target = path.join(temporary, 'elsewhere.toml');
    await writeFile(target, 'untouched');
    await symlink(target, plan.profile.file);
    await expect(writeSessionFiles(plan)).rejects.toThrow();
    expect(await readFile(target, 'utf8')).toBe('untouched');
  });
});

describe('child process environment additions', () => {
  it('pins the private directories and every Vibe setting by name and encoding', () => {
    const plan = buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 5 });
    expect(plan.environment).toEqual({
      HOME: '/srv/runs/run-0001/child-home',
      VIBE_HOME: '/srv/runs/run-0001/vibe-home',
      TMPDIR: '/srv/runs/run-0001/tmp',
      LOG_LEVEL: 'ERROR',
      VIBE_SESSION_LOGGING__SAVE_DIR: '/srv/runs/run-0001/vibe-home/sessions',
      VIBE_ENABLE_SUBAGENTS: 'false',
      VIBE_ENABLE_BACKGROUND_PROCESSES: 'false',
      VIBE_MANAGED_SHELL_TOOLS_ENABLED: 'false',
      VIBE_ENABLE_CONNECTORS: 'false',
      VIBE_DISABLED_SKILLS: '["*"]',
      VIBE_MCP_SERVERS: '[]',
      VIBE_ENABLE_TELEMETRY: 'false',
      VIBE_ENABLE_OTEL: 'false',
      VIBE_ENABLE_UPDATE_CHECKS: 'false',
      VIBE_ENABLE_AUTO_UPDATE: 'false',
      VIBE_ENABLE_PR_MONITORING: 'false',
      VIBE_INCLUDE_COMMIT_SIGNATURE: 'false',
      VIBE_INCLUDE_PROJECT_CONTEXT: 'false',
      VIBE_API_TIMEOUT: '300',
      VIBE_API_STREAM_IDLE_TIMEOUT: '120',
      VIBE_API_RETRY_MAX_ELAPSED_TIME: '180',
      VIBE_ENABLE_MODEL_CATALOG: 'false',
      VIBE_EXPERIMENTAL_ENABLE_REGISTRY_SKILLS: 'false',
      VIBE_EXPERIMENTS__ENABLE: 'false',
      VIBE_SESSION_LOGGING__ENABLED: 'false',
      VIBE_SESSION_LOGGING__GENERATE_TITLES: 'false',
      VIBE_BYPASS_TOOL_PERMISSIONS: 'false',
      VIBE_DEFAULT_AGENT: 'supervisor-review',
      VIBE_ENABLED_AGENTS: '["supervisor-review"]',
      VIBE_ACTIVE_MODEL: 'mistral-medium-3.5'
    });
    expect(buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 5, model: 'mistral-large-4-0' }).environment.VIBE_ACTIVE_MODEL).toBe('mistral-large-4-0');
  });

  it('keeps every writable location inside the run directory and carries no credential', () => {
    const plan = buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 5 });
    expect(sessionDirectories(runDirectory)).toEqual(plan.directories);
    for (const name of ['HOME', 'VIBE_HOME', 'TMPDIR', 'VIBE_SESSION_LOGGING__SAVE_DIR']) {
      expect(plan.environment[name]?.startsWith(`${runDirectory}/`), name).toBe(true);
    }
    expect(Object.keys(plan.environment).filter((name) => /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(name))).toEqual([]);
    expect(Object.values(plan.environment).every((value) => typeof value === 'string')).toBe(true);
  });

  it('differs between the modes only in the agent selection', () => {
    const review = buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 5 });
    const edit = buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 5 });
    const { VIBE_DEFAULT_AGENT: reviewDefault, VIBE_ENABLED_AGENTS: reviewEnabled, ...reviewRest } = review.environment;
    const { VIBE_DEFAULT_AGENT: editDefault, VIBE_ENABLED_AGENTS: editEnabled, ...editRest } = edit.environment;
    expect(editRest).toEqual(reviewRest);
    expect([reviewDefault, reviewEnabled]).toEqual(['supervisor-review', '["supervisor-review"]']);
    expect([editDefault, editEnabled]).toEqual(['supervisor-edit', '["supervisor-edit"]']);
  });
});

describe('session thinking', () => {
  const runDirectory = '/srv/runs/run-thinking';
  const workspace = '/srv/work/space';
  const plan = (mode: 'review' | 'edit', reviewThinking?: 'off' | 'high', editThinking?: 'off' | 'high') => buildSessionConfig({ mode, workspace, runDirectory, maxTurns: 5, ...(reviewThinking === undefined ? {} : { reviewThinking }), ...(editThinking === undefined ? {} : { editThinking }) });

  it('thinks high in a review by default, takes off when configured, and leaves an edit off unless the edit setting names high', () => {
    expect(plan('review').expectation.thinking).toBe('high');
    expect(plan('review', 'off').expectation.thinking).toBe('off');
    expect(plan('review', 'high').expectation.thinking).toBe('high');
    expect(plan('review', undefined, 'off').expectation.thinking).toBe('high');
    expect(plan('edit').expectation.thinking).toBe('off');
    expect(plan('edit', 'high').expectation.thinking).toBe('off');
    expect(plan('edit', undefined, 'high').expectation.thinking).toBe('high');
    expect(plan('edit', 'high', 'off').expectation.thinking).toBe('off');
  });

  it('writes the plan level as a config/model/write that only sets the reasoning effort', () => {
    expect(buildThinkingWrite('session-1', plan('review'))).toEqual({ method: 'config/model/write', params: { sessionId: 'session-1', reasoningEffort: 'high' } });
    expect(buildThinkingWrite('session-1', plan('review', 'off'))).toEqual({ method: 'config/model/write', params: { sessionId: 'session-1', reasoningEffort: 'off' } });
    expect(buildThinkingWrite('session-1', plan('edit', 'high'))).toEqual({ method: 'config/model/write', params: { sessionId: 'session-1', reasoningEffort: 'off' } });
    expect(buildThinkingWrite('session-1', plan('edit', undefined, 'high'))).toEqual({ method: 'config/model/write', params: { sessionId: 'session-1', reasoningEffort: 'high' } });
    expect(() => buildThinkingWrite('', plan('review'))).toThrow(TypeError);
  });
});

describe('read-back expectation', () => {
  it('is derived from the same values the session is started with', () => {
    const plan = buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 5 });
    expect(plan.expectation.harness).toBe('unified');
    expect(plan.expectation.agent).toBe(plan.agentConfig.agent);
    expect(plan.expectation.cwd).toBe(workspace);
    expect(plan.expectation.tools).toEqual(plan.agentConfig.enabledTools);
    expect(plan.expectation.disabledTools).toEqual(plan.agentConfig.disabledTools);
    expect(Object.keys(plan.expectation.toolPolicies)).toEqual(plan.agentConfig.enabledTools);
    expect(plan.expectation.toolPolicies.edit).toEqual({ permission: 'ask', denylist: (parse(plan.privateConfig) as { tools: Record<string, { denylist: string[] }> }).tools.edit?.denylist });
    const paths = plan.expectation.settings.map((setting) => setting.path.join('.'));
    expect(paths).toContain('enable_subagents');
    expect(paths).toContain('session_logging.enabled');
    expect(plan.expectation.settings.find((setting) => setting.path.join('.') === 'disabled_skills')).toEqual({ path: ['disabled_skills'], value: ['*'], match: 'includes' });
    expect(plan.expectation.settings.find((setting) => setting.path.join('.') === 'default_agent')).toEqual({ path: ['default_agent'], value: 'supervisor-edit', match: 'equal' });
    expect(plan.expectation.settings.find((setting) => setting.path.join('.') === 'enabled_agents')).toEqual({ path: ['enabled_agents'], value: ['supervisor-edit'], match: 'equal' });
  });
});

describe('excluded globs in the denylist', () => {
  const fixed = workspaceDenylist(workspace);

  it('returns the fixed list unchanged when nothing is excluded', () => {
    expect(workspaceDenylist(workspace, [])).toEqual(fixed);
    expect(fixed.length).toBeGreaterThan(0);
  });

  it('appends the anchored entry, plus the any-depth entry for a one-segment glob, after the fixed entries in order', () => {
    const merged = workspaceDenylist(workspace, ['*.tfvars', 'fixtures/private/**', 'dumps/*.sql', 'secrets']);
    expect(merged.slice(0, fixed.length)).toEqual(fixed);
    expect(merged.slice(fixed.length)).toEqual([
      '/srv/work/space/*.tfvars', '/srv/work/space/**/*.tfvars',
      '/srv/work/space/fixtures/private/**',
      '/srv/work/space/dumps/*.sql',
      '/srv/work/space/secrets', '/srv/work/space/**/secrets'
    ]);
  });

  it('keeps every fixed entry whatever is excluded, and denies the excluded files', () => {
    const merged = workspaceDenylist(workspace, ['**']);
    for (const entry of fixed) expect(merged).toContain(entry);
    const denylist = workspaceDenylist(workspace, ['*.tfvars', 'fixtures/private/**', 'dumps/*.sql']);
    for (const file of ['/srv/work/space/prod.tfvars', '/srv/work/space/infra/prod.tfvars', '/srv/work/space/fixtures/private/a/b.json', '/srv/work/space/dumps/full.sql']) expect(denied(denylist, file), file).toBe(true);
    for (const file of ['/srv/work/space/fixtures/public/a.json', '/srv/work/space/src/prod.tfvars.md', '/srv/work/space/src/index.ts']) expect(denied(denylist, file), file).toBe(false);
  });

  it('refuses a glob that would not stay inside the workspace', () => {
    for (const glob of ['/etc/passwd', '../outside', 'a/../b', '~/x', '', '!keep', 'a?b', 'a[b]', '{a,b}', 'a//b', 'a/']) {
      expect(() => workspaceDenylist(workspace, [glob]), glob).toThrow(TypeError);
    }
  });

  it('puts the same merged list in the private config of every tool and in the read-back expectation, and none in the profile', () => {
    const excluded = ['*.tfvars', 'fixtures/private/**'];
    const merged = workspaceDenylist(workspace, excluded);
    for (const mode of ['review', 'edit'] as const) {
      const plan = buildSessionConfig({ mode, workspace, runDirectory, maxTurns: 5, excludedGlobs: excluded });
      const parsed = parse(plan.privateConfig) as { tools: Record<string, { denylist: string[] }> };
      expect(Object.keys(parsed.tools)).toEqual([...PROFILE_TOOLS[mode]]);
      for (const tool of PROFILE_TOOLS[mode]) {
        expect(parsed.tools[tool]?.denylist).toEqual(merged);
        expect(plan.profile.document.tools[tool]).toEqual({ permission: 'ask' });
        expect(plan.expectation.toolPolicies[tool]).toEqual({ permission: 'ask', denylist: merged });
      }
      expect(plan.profile.content).not.toContain('denylist');
    }
  });

  it('leaves the plan identical to the one without exclusions when the list is empty or absent', () => {
    const plain = buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 5 });
    expect(buildSessionConfig({ mode: 'review', workspace, runDirectory, maxTurns: 5, excludedGlobs: [] })).toEqual(plain);
  });
});

describe('exclusions anchored at their allowed root in the denylist', () => {
  const root = '/srv/work';
  const scopes = [{ root, globs: ['space/fixtures/private/**', '*/dumps/*.sql', '*.tfvars', 'other/**'] }];
  const fixed = workspaceDenylist(workspace);

  it('writes a review entry under the configured root, so a workspace below it is covered by root-relative globs', () => {
    const merged = workspaceDenylist(workspace, denylistAnchors(scopes, workspace, workspace));
    expect(merged.slice(fixed.length)).toEqual([
      '/srv/work/space/fixtures/private/**', '/srv/work/*/dumps/*.sql', '/srv/work/*.tfvars', '/srv/work/**/*.tfvars', '/srv/work/other/**'
    ]);
    for (const file of ['/srv/work/space/fixtures/private/a.json', '/srv/work/space/dumps/full.sql', '/srv/work/space/deep/prod.tfvars']) expect(denied(merged, file), file).toBe(true);
    expect(denied(merged, '/srv/work/space/src/index.ts')).toBe(false);
  });

  it('rebases an edit entry on the detached worktree after the root-to-source prefix', () => {
    const worktree = '/srv/data/worktrees/run-1';
    const merged = workspaceDenylist(worktree, denylistAnchors(scopes, workspace, worktree));
    expect(merged.slice(workspaceDenylist(worktree).length)).toEqual([
      `${worktree}/fixtures/private/**`, `${worktree}/dumps/*.sql`, `${worktree}/*.tfvars`, `${worktree}/**/*.tfvars`
    ]);
    for (const file of [`${worktree}/fixtures/private/a.json`, `${worktree}/dumps/full.sql`, `${worktree}/x/prod.tfvars`]) expect(denied(merged, file), file).toBe(true);
    for (const file of [`${worktree}/src/index.ts`, `${worktree}/other/a.ts`, '/srv/work/space/dumps/full.sql']) expect(denied(merged, file), file).toBe(false);
  });

  it('denies the whole worktree when a glob covers the source workspace itself', () => {
    const worktree = '/srv/data/worktrees/run-2';
    const merged = workspaceDenylist(worktree, denylistAnchors([{ root, globs: ['space/**', 'space'] }], workspace, worktree));
    expect(merged.slice(workspaceDenylist(worktree).length)).toEqual([`${worktree}/**`]);
  });

  it('reads back the anchored entries it wrote', () => {
    const worktree = '/srv/data/worktrees/run-3';
    const excludedGlobs = denylistAnchors(scopes, workspace, worktree);
    const plan = buildSessionConfig({ mode: 'edit', workspace: worktree, runDirectory, maxTurns: 5, excludedGlobs });
    for (const tool of PROFILE_TOOLS.edit) expect(plan.expectation.toolPolicies[tool]?.denylist).toEqual(workspaceDenylist(worktree, excludedGlobs));
  });

  it('refuses a source workspace outside the exclusion root', () => {
    expect(() => denylistAnchors([{ root: '/srv/elsewhere', globs: ['x'] }], workspace, workspace)).toThrow(RangeError);
  });
});
