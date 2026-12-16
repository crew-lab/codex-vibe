import { BUNDLED_SKILL_NAMES, unseenBundledSkills } from '../../src/backends/app-server/bundled-skills.js';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLIENT_ENTRYPOINT,
  buildConfigEffectiveRead,
  buildRuntimeRead,
  buildSessionReadyWait,
  buildSessionStart,
  parseConfigEffectiveReadResult,
  parseRuntimeReadResult,
  parseSessionStartResult
} from '../../src/backends/app-server/protocol.js';
import { MAX_FINDING_MESSAGE } from '../../src/preparation/run.js';
import {
  MAX_ISSUE_CHARS,
  MAX_RUNTIME_ISSUES_MESSAGE_CHARS,
  compareReadback,
  describeMismatch,
  describeRuntimeIssues,
  formatReadbackMismatches,
  modelNotSelectedMessage,
  type ReadbackExpectation,
  type ReadbackMismatch,
  type ReadbackObservation
} from '../../src/backends/app-server/readback.js';
import { buildSessionConfig, buildThinkingWrite, writeSessionFiles, type SessionConfigPlan } from '../../src/backends/app-server/session-config.js';
import { applyVibeHome } from '../fixtures/fake-vibe-home.mjs';

type Json = Record<string, unknown>;

const root = path.resolve(import.meta.dirname, '..', '..');
const fixture = path.join(root, 'tests', 'fixtures', 'fake-vibe-app-server.mjs');
const workspace = '/srv/work/space';
const alias = 'zai-glm-5-3-flash-vibe-free';

function assign(target: Json, segments: readonly string[], value: unknown): void {
  let cursor = target;
  for (const segment of segments.slice(0, -1)) {
    const next = cursor[segment];
    if (typeof next === 'object' && next !== null && !Array.isArray(next)) cursor = next as Json;
    else { const created: Json = {}; cursor[segment] = created; cursor = created; }
  }
  cursor[segments.at(-1) as string] = value;
}

function cleanWire(expectation: ReadbackExpectation, thinking: string): { start: unknown; runtime: unknown; effective: unknown } {
  const config: Json = {
    active_model: '',
    models: { [alias]: { name: alias, provider: 'mistral', thinking } },
    enabled_tools: [...expectation.tools],
    disabled_tools: [...expectation.disabledTools],
    tools: Object.fromEntries(Object.entries(expectation.toolPolicies).map(([name, policy]) => [name, { permission: policy.permission, denylist: [...policy.denylist] }])),
    unrelated_future_field: { nested: true }
  };
  for (const setting of expectation.settings) assign(config, setting.path, JSON.parse(JSON.stringify(setting.value)));
  return {
    start: { lastEventId: 3, state: { eventId: 3, session: { id: 's-1', harness: expectation.harness, cwd: expectation.cwd, model: alias, reasoningEffort: thinking, status: { type: 'idle' } }, history: [], historyBeforeCursor: null, turns: [], isQuiescent: true, activeCallbacks: [], childSessions: [], backgroundProcesses: [] } },
    runtime: {
      runtime: {
        config: { activeModel: { alias, thinking } },
        activeAgent: { name: expectation.agent, displayName: 'Supervisor', description: '', safety: 'safe', agentType: 'agent' },
        tools: expectation.tools.map((name) => ({ name, isCustom: false })),
        skills: [],
        mcp: { sources: [], discoveryErrors: {}, connectorError: null, manageConnectorsUrl: null },
        connectors: { connected: 0, total: 0 },
        hooksCount: 0,
        issues: [],
        bypassToolPermissions: false,
        stats: { sessionPromptTokens: 0, sessionCompletionTokens: 0 },
        futureField: 1
      },
      ready: true
    },
    effective: { config }
  };
}

function observe(wire: { start: unknown; runtime: unknown; effective: unknown }): ReadbackObservation {
  return {
    sessionStart: parseSessionStartResult(wire.start),
    runtime: parseRuntimeReadResult(wire.runtime),
    effective: parseConfigEffectiveReadResult(wire.effective)
  };
}

const plan = buildSessionConfig({ mode: 'edit', workspace, runDirectory: '/srv/runs/run-0001', maxTurns: 5, editThinking: 'off' });
const paths = (mismatches: readonly ReadbackMismatch[]) => mismatches.map((item) => item.path);

describe('compareReadback on unit inputs', () => {
  it('passes a clean observation, ignores unknown extra fields, and checks thinking only when asked', () => {
    const wire = cleanWire(plan.expectation, 'high');
    expect(compareReadback(plan.expectation, observe(wire), { checkThinking: false })).toEqual([]);
    expect(paths(compareReadback(plan.expectation, observe(wire), { checkThinking: true }))).toEqual(['runtime.config.activeModel.thinking', `config.models["${alias}"].thinking`]);
    expect(compareReadback(plan.expectation, observe(cleanWire(plan.expectation, 'off')), { checkThinking: true })).toEqual([]);
  });

  const mutations: Array<[string, (wire: ReturnType<typeof cleanWire>) => void, string[]]> = [
    ['a non-unified harness', (wire) => { assign(wire.start as Json, ['state', 'session', 'harness'], 'legacy'); }, ['session.harness']],
    ['a different cwd', (wire) => { assign(wire.start as Json, ['state', 'session', 'cwd'], '/elsewhere'); }, ['session.cwd']],
    ['a null cwd', (wire) => { assign(wire.start as Json, ['state', 'session', 'cwd'], null); }, ['session.cwd']],
    ['an extra runtime tool', (wire) => { ((wire.runtime as Json).runtime as Json).tools = [...plan.expectation.tools, 'bash'].map((name) => ({ name })); }, ['runtime.tools']],
    ['a missing runtime tool', (wire) => { ((wire.runtime as Json).runtime as Json).tools = [{ name: 'read_file' }]; }, ['runtime.tools']],
    ['a duplicated runtime tool', (wire) => { ((wire.runtime as Json).runtime as Json).tools = [{ name: 'read_file' }, { name: 'read_file' }, { name: 'write_file' }, { name: 'edit' }]; }, ['runtime.tools']],
    ['a skill', (wire) => { ((wire.runtime as Json).runtime as Json).skills = [{ name: 'x' }]; }, ['runtime.skills']],
    ['a hook', (wire) => { ((wire.runtime as Json).runtime as Json).hooksCount = 1; }, ['runtime.hooksCount']],
    ['an issue', (wire) => { ((wire.runtime as Json).runtime as Json).issues = [{ file: 'a', message: 'b' }]; }, ['runtime.issues']],
    ['bypassed permissions', (wire) => { ((wire.runtime as Json).runtime as Json).bypassToolPermissions = true; }, ['runtime.bypassToolPermissions']],
    ['an MCP source', (wire) => { ((wire.runtime as Json).runtime as Json).mcp = { sources: [{ name: 'x' }], discoveryErrors: {} }; }, ['runtime.mcp.sources']],
    ['an MCP discovery error', (wire) => { ((wire.runtime as Json).runtime as Json).mcp = { sources: [], discoveryErrors: { x: 'failed' } }; }, ['runtime.mcp.discoveryErrors']],
    ['a different active agent', (wire) => { ((wire.runtime as Json).runtime as Json).activeAgent = { name: 'accept-edits' }; }, ['runtime.activeAgent.name']],
    ['the other supervisor agent', (wire) => { ((wire.runtime as Json).runtime as Json).activeAgent = { name: 'supervisor-review' }; }, ['runtime.activeAgent.name']],
    ['a different default agent', (wire) => { assign(wire.effective as Json, ['config', 'default_agent'], 'accept-edits'); }, ['config.default_agent']],
    ['a widened agent roster', (wire) => { assign(wire.effective as Json, ['config', 'enabled_agents'], ['supervisor-edit', 'accept-edits']); }, ['config.enabled_agents']],
    ['an active callback', (wire) => { assign(wire.start as Json, ['state', 'activeCallbacks'], [{ id: 'cb-1' }]); }, ['state.activeCallbacks']],
    ['a child session', (wire) => { assign(wire.start as Json, ['state', 'childSessions'], [{ id: 'child-1' }]); }, ['state.childSessions']],
    ['a background process', (wire) => { assign(wire.start as Json, ['state', 'backgroundProcesses'], [{ processId: 'p-1', command: 'sleep 1', status: 'running', createdAt: 'now' }]); }, ['state.backgroundProcesses']],
    ['an allowlist grant on a profile tool', (wire) => { assign(wire.effective as Json, ['config', 'tools', 'read_file', 'allowlist'], ['/srv/**']); }, ['config.tools.read_file.allowlist']],
    ['a connected connector', (wire) => { ((wire.runtime as Json).runtime as Json).connectors = { connected: 1, total: 1 }; }, ['runtime.connectors.connected', 'runtime.connectors.total']],
    ['connectors that exist but are not connected', (wire) => { ((wire.runtime as Json).runtime as Json).connectors = { connected: 0, total: 2 }; }, ['runtime.connectors.total']],
    ['a changed permission', (wire) => { assign(wire.effective as Json, ['config', 'tools', 'edit', 'permission'], 'always'); }, ['config.tools.edit.permission']],
    ['a narrowed denylist', (wire) => { assign(wire.effective as Json, ['config', 'tools', 'read_file', 'denylist'], []); }, ['config.tools.read_file.denylist']],
    ['a re-enabled subagent setting', (wire) => { assign(wire.effective as Json, ['config', 'enable_subagents'], true); }, ['config.enable_subagents']],
    ['enabled session logging', (wire) => { assign(wire.effective as Json, ['config', 'session_logging', 'enabled'], true); }, ['config.session_logging.enabled']],
    ['a string where a boolean is expected', (wire) => { assign(wire.effective as Json, ['config', 'enable_telemetry'], 'false'); }, ['config.enable_telemetry']],
    ['a skill pattern that does not disable everything', (wire) => { assign(wire.effective as Json, ['config', 'disabled_skills'], ['other']); }, ['config.disabled_skills']],
    ['an MCP server in the effective config', (wire) => { assign(wire.effective as Json, ['config', 'mcp_servers'], [{ name: 'x' }]); }, ['config.mcp_servers']],
    ['a widened enabled tool list', (wire) => { assign(wire.effective as Json, ['config', 'enabled_tools'], ['read_file', 'write_file', 'edit', 'bash']); }, ['config.enabled_tools']],
    ['a lost disabled tool', (wire) => { assign(wire.effective as Json, ['config', 'disabled_tools'], ['cron']); }, ['config.disabled_tools']],
    ['project context appended to the prompt', (wire) => { assign(wire.effective as Json, ['config', 'include_project_context'], true); }, ['config.include_project_context']],
    ['the default first-output wait', (wire) => { assign(wire.effective as Json, ['config', 'api_timeout'], 720); }, ['config.api_timeout']],
    ['the default stream idle wait', (wire) => { assign(wire.effective as Json, ['config', 'api_stream_idle_timeout'], 300); }, ['config.api_stream_idle_timeout']],
    ['the default retry window', (wire) => { assign(wire.effective as Json, ['config', 'api_retry_max_elapsed_time'], 300); }, ['config.api_retry_max_elapsed_time']],
    ['a string where a number is expected', (wire) => { assign(wire.effective as Json, ['config', 'api_timeout'], '300'); }, ['config.api_timeout']]
  ];
  for (const [name, mutate, expected] of mutations) {
    it(`reports ${name}`, () => {
      const wire = cleanWire(plan.expectation, 'off');
      mutate(wire);
      expect(paths(compareReadback(plan.expectation, observe(wire), { checkThinking: true }))).toEqual(expected);
    });
  }

  it('expects every merged exclusion in the read-back denylist of each profile tool', () => {
    const excluded = ['*.tfvars', 'fixtures/private/**'];
    const withExclusions = buildSessionConfig({ mode: 'edit', workspace, runDirectory: '/srv/runs/run-0003', maxTurns: 5, excludedGlobs: excluded, editThinking: 'off' });
    const clean = cleanWire(withExclusions.expectation, 'off');
    expect(compareReadback(withExclusions.expectation, observe(clean), { checkThinking: true })).toEqual([]);
    const withoutExclusions = cleanWire(plan.expectation, 'off');
    expect(paths(compareReadback(withExclusions.expectation, observe(withoutExclusions), { checkThinking: true }))).toEqual([
      'config.tools.read_file.denylist', 'config.tools.write_file.denylist', 'config.tools.edit.denylist'
    ]);
    for (const dropped of [`${workspace}/*.tfvars`, `${workspace}/**/*.tfvars`, `${workspace}/fixtures/private/**`]) {
      const wire = cleanWire(withExclusions.expectation, 'off');
      const policy = (((wire.effective as Json).config as Json).tools as Record<string, Json>).read_file as Json;
      policy.denylist = (policy.denylist as string[]).filter((entry) => entry !== dropped);
      expect(paths(compareReadback(withExclusions.expectation, observe(wire), { checkThinking: true })), dropped).toEqual(['config.tools.read_file.denylist']);
    }
  });

  it('permits bundled skills by their built-in origin, never user/project/registry lookalikes', () => {
    const wire = cleanWire(plan.expectation, 'off');
    const runtime = (wire.runtime as Json).runtime as Json;
    const skills = BUNDLED_SKILL_NAMES.map((name) => ({ name, source: 'plugin', scope: 'builtin', registry: null }));
    const unseen = { name: 'vibe:release-notes-2', source: 'plugin', scope: 'builtin', registry: null };
    runtime.skills = [...skills, unseen];
    expect(compareReadback(plan.expectation, observe(wire), { checkThinking: true })).toEqual([]);
    expect(unseenBundledSkills(runtime.skills as unknown[])).toEqual(['vibe:release-notes-2']);
    for (const bad of [
      { ...unseen, scope: 'project' }, { ...unseen, scope: 'global' }, { ...unseen, scope: undefined },
      { ...unseen, source: 'local' }, { ...unseen, source: 'registry' }, { ...unseen, source: undefined },
      { ...unseen, registry: { skillId: 'foreign' } }, { name: unseen.name, source: 'plugin', scope: 'builtin' },
      { ...skills[0], scope: 'project' }, { ...skills[0], registry: { skillId: 'foreign' } },
      { ...unseen, name: 'team:worktree' }, { ...unseen, name: 'worktree' }, { ...unseen, name: 'vibe:' },
      { ...unseen, name: 'vibe:Worktree' }, { ...unseen, name: 'vibe:work_tree' }, { ...unseen, name: 'vibe:-worktree' },
      { ...unseen, name: 'vibe:work--tree' }, { ...unseen, name: 'vibe:a/b' }, { ...unseen, name: ' vibe:worktree' },
      { ...unseen, name: `vibe:${'a'.repeat(60)}` }, { ...unseen, name: 7 },
      { name: skills[0]!.name }, null, 'vibe:vibe'
    ]) {
      runtime.skills = [bad];
      expect(paths(compareReadback(plan.expectation, observe(wire), { checkThinking: true })), JSON.stringify(bad)).toContain('runtime.skills');
      expect(unseenBundledSkills(runtime.skills as unknown[])).toEqual([]);
    }
    for (const duplicated of [[skills[0], skills[0]], [unseen, unseen]]) {
      runtime.skills = duplicated;
      expect(paths(compareReadback(plan.expectation, observe(wire), { checkThinking: true }))).toContain('runtime.skills');
    }
  });

  it('accepts an empty allowlist on a profile tool and extra agent fields', () => {
    const wire = cleanWire(plan.expectation, 'off');
    assign(wire.effective as Json, ['config', 'tools', 'read_file', 'allowlist'], []);
    ((wire.runtime as Json).runtime as Json).activeAgent = { name: plan.expectation.agent, futureField: 1 };
    expect(compareReadback(plan.expectation, observe(wire), { checkThinking: true })).toEqual([]);
  });

  it('accepts an unknown connector total and extra disabled tools and skills', () => {
    const wire = cleanWire(plan.expectation, 'off');
    ((wire.runtime as Json).runtime as Json).connectors = { connected: 0, total: null };
    assign(wire.effective as Json, ['config', 'disabled_tools'], ['other', ...plan.expectation.disabledTools]);
    assign(wire.effective as Json, ['config', 'disabled_skills'], ['*', 'other']);
    expect(compareReadback(plan.expectation, observe(wire), { checkThinking: true })).toEqual([]);
  });

  const missing: Array<[string, (wire: ReturnType<typeof cleanWire>) => void, string[]]> = [
    ['every expected setting when the effective config is empty', (wire) => { (wire.effective as Json).config = {}; }, []],
    ['connector counts', (wire) => { ((wire.runtime as Json).runtime as Json).connectors = {}; }, ['runtime.connectors.connected']],
    ['mcp', (wire) => { ((wire.runtime as Json).runtime as Json).mcp = {}; }, ['runtime.mcp.sources', 'runtime.mcp.discoveryErrors']],
    ['the active agent', (wire) => { delete ((wire.runtime as Json).runtime as Json).activeAgent; }, ['runtime.activeAgent.name']],
    ['the session callback, child and background lists', (wire) => { for (const key of ['activeCallbacks', 'childSessions', 'backgroundProcesses']) delete ((wire.start as Json).state as Json)[key]; }, ['state.activeCallbacks', 'state.childSessions', 'state.backgroundProcesses']],
    ['a tool policy entry', (wire) => { delete (((wire.effective as Json).config as Json).tools as Json).write_file; }, ['config.tools.write_file.permission', 'config.tools.write_file.denylist']],
    ['the default agent', (wire) => { delete ((wire.effective as Json).config as Json).default_agent; }, ['config.default_agent']],
    ['a nested setting parent', (wire) => { delete ((wire.effective as Json).config as Json).session_logging; }, ['config.session_logging.enabled', 'config.session_logging.generate_titles']],
    ['the thinking field', (wire) => { ((wire.runtime as Json).runtime as Json).config = {}; }, ['runtime.config.activeModel.thinking', 'runtime.config.activeModel.alias']],
    ['the model entry', (wire) => { delete (((wire.effective as Json).config as Json).models as Json)[alias]; }, [`config.models["${alias}"].name`, `config.models["${alias}"].thinking`]]
  ];
  for (const [name, mutate, expected] of missing) {
    it(`treats missing ${name} as a mismatch`, () => {
      const wire = cleanWire(plan.expectation, 'off');
      mutate(wire);
      const found = paths(compareReadback(plan.expectation, observe(wire), { checkThinking: true }));
      if (expected.length > 0) expect(found).toEqual(expected);
      else {
        expect(found).toEqual(expect.arrayContaining(['config.enabled_tools', 'config.disabled_tools', 'config.enable_subagents', 'config.session_logging.enabled', 'config.tools.read_file.permission']));
        expect(found.length).toBeGreaterThan(20);
      }
    });
  }

  it('reports the expected and actual values and formats them for an error detail', () => {
    const wire = cleanWire(plan.expectation, 'off');
    assign(wire.effective as Json, ['config', 'enable_subagents'], true);
    ((wire.runtime as Json).runtime as Json).connectors = {};
    const mismatches = compareReadback(plan.expectation, observe(wire), { checkThinking: true });
    expect(mismatches).toEqual([
      { path: 'runtime.connectors.connected', expected: 0, actual: undefined },
      { path: 'config.enable_subagents', expected: false, actual: true }
    ]);
    expect(formatReadbackMismatches(mismatches)).toBe('runtime.connectors.connected: expected 0, got missing; config.enable_subagents: expected false, got true');
  });

  it('bounds the formatted detail', () => {
    const wire = cleanWire(plan.expectation, 'off');
    (wire.effective as Json).config = {};
    const text = formatReadbackMismatches(compareReadback(plan.expectation, observe(wire), { checkThinking: true }));
    expect(text).toMatch(/; and \d+ more$/);
    expect(text.split('; ').length).toBeLessThanOrEqual(21);
  });

  it('redacts a secret that straddles the cut, and replaces characters outside printable ASCII', () => {
    const wire = cleanWire(plan.expectation, 'off');
    const padding = 'p'.repeat(MAX_ISSUE_CHARS - 8);
    ((wire.runtime as Json).runtime as Json).issues = [`${padding}secret-token-value tail`, 'line one\nline two\u001b[31m'];
    const text = formatReadbackMismatches(compareReadback(plan.expectation, observe(wire), { checkThinking: true }), (value) => value.replaceAll('secret-token-value', '[REDACTED]'));
    expect(text).not.toContain('secret-t');
    expect(text).toContain(`(1) ${padding}[REDACTE...`);
    expect(text).toContain('(2) line one?line two?[31m');
  });

  it('gives each runtime issue its own text, bounded, redacted before the cut, while other values keep the short bound', () => {
    const issue = { file: 'agents/supervisor.toml', message: `The agent sets bypass_tool_permissions, which an agent may not set; the setting is ignored. ${'Details follow. '.repeat(10)}` };
    const wire = cleanWire(plan.expectation, 'off');
    ((wire.runtime as Json).runtime as Json).issues = [issue, 'second issue mentions secret-token-value', ...Array.from({ length: 5 }, (_, index) => `extra ${index}`)];
    assign(wire.effective as Json, ['config', 'enable_subagents'], 'x'.repeat(300));
    const mismatches = compareReadback(plan.expectation, observe(wire), { checkThinking: true });
    expect(paths(mismatches)).toEqual(['runtime.issues', 'config.enable_subagents']);
    const text = formatReadbackMismatches(mismatches, (value) => value.replaceAll('secret-token-value', '[REDACTED]'));
    expect(text).toContain(`runtime.issues: expected none, Vibe reported 7 issues: (1) ${JSON.stringify(issue)} (2) second issue mentions [REDACTED] (3) extra 0 (4) extra 1 (5) extra 2 and 2 more`);
    expect(text).not.toContain('secret-token-value');
    expect(text).toContain(`config.enable_subagents: expected false, got "${'x'.repeat(119)}...`);
    const long = describeRuntimeIssues(['y'.repeat(MAX_ISSUE_CHARS + 50)]);
    expect(long).toBe(`1 issue: (1) ${'y'.repeat(MAX_ISSUE_CHARS)}...`);
    const widest = describeMismatch({ path: 'runtime.issues', expected: [], actual: Array.from({ length: 99 }, () => 'z'.repeat(MAX_ISSUE_CHARS + 1)) });
    expect(widest.length).toBeLessThanOrEqual(MAX_RUNTIME_ISSUES_MESSAGE_CHARS);
    expect(MAX_FINDING_MESSAGE).toBeGreaterThanOrEqual(MAX_RUNTIME_ISSUES_MESSAGE_CHARS);
  });

  it('judges review expectations against a review-only catalogue', () => {
    const review = buildSessionConfig({ mode: 'review', workspace, runDirectory: '/srv/runs/run-0002', maxTurns: 5 });
    expect(compareReadback(review.expectation, observe(cleanWire(review.expectation, 'high')), { checkThinking: true })).toEqual([]);
    expect(paths(compareReadback(review.expectation, observe(cleanWire(plan.expectation, 'high')), { checkThinking: true }))).toEqual(['runtime.tools', 'runtime.activeAgent.name', 'config.enabled_tools', 'config.default_agent', 'config.enabled_agents']);
  });

  it('expects the thinking level the plan carries in both the runtime and the effective model entry', () => {
    const high = buildSessionConfig({ mode: 'review', workspace, runDirectory: '/srv/runs/run-0003', maxTurns: 5 });
    const off = buildSessionConfig({ mode: 'review', workspace, runDirectory: '/srv/runs/run-0003', maxTurns: 5, reviewThinking: 'off' });
    const thinkingPaths = ['runtime.config.activeModel.thinking', `config.models["${alias}"].thinking`];
    expect(paths(compareReadback(high.expectation, observe(cleanWire(high.expectation, 'off')), { checkThinking: true }))).toEqual(thinkingPaths);
    expect(compareReadback(off.expectation, observe(cleanWire(off.expectation, 'off')), { checkThinking: true })).toEqual([]);
    expect(paths(compareReadback(off.expectation, observe(cleanWire(off.expectation, 'high')), { checkThinking: true }))).toEqual(thinkingPaths);
    const editHigh = buildSessionConfig({ mode: 'edit', workspace, runDirectory: '/srv/runs/run-0003', maxTurns: 5, editThinking: 'high' });
    expect(compareReadback(editHigh.expectation, observe(cleanWire(editHigh.expectation, 'high')), { checkThinking: true })).toEqual([]);
    expect(paths(compareReadback(editHigh.expectation, observe(cleanWire(editHigh.expectation, 'off')), { checkThinking: true }))).toEqual(thinkingPaths);
    const runtimeOnly = cleanWire(high.expectation, 'high');
    assign(runtimeOnly.effective as Json, ['config', 'models', alias, 'thinking'], 'off');
    expect(paths(compareReadback(high.expectation, observe(runtimeOnly), { checkThinking: true }))).toEqual([`config.models["${alias}"].thinking`]);
    const effectiveOnly = cleanWire(high.expectation, 'high');
    assign(effectiveOnly.runtime as Json, ['runtime', 'config', 'activeModel', 'thinking'], 'off');
    expect(paths(compareReadback(high.expectation, observe(effectiveOnly), { checkThinking: true }))).toEqual(['runtime.config.activeModel.thinking']);
  });

  it('requires the model the plan names, under its own name, in every read-back', () => {
    const large = buildSessionConfig({ mode: 'review', workspace, runDirectory: '/srv/runs/run-0004', maxTurns: 5, model: 'mistral-large-4-0' });
    expect(large.environment.VIBE_ACTIVE_MODEL).toBe('mistral-large-4-0');
    expect(plan.environment.VIBE_ACTIVE_MODEL).toBe(alias);
    for (const checkThinking of [false, true]) {
      const found = compareReadback(large.expectation, observe(cleanWire(large.expectation, 'high')), { checkThinking });
      expect(paths(found)).toEqual(['runtime.config.activeModel.alias', 'config.models["mistral-large-4-0"].name']);
      expect(found[0]).toMatchObject({ expected: 'mistral-large-4-0', actual: alias });
    }
    const renamed = cleanWire(plan.expectation, 'off');
    assign(renamed.effective as Json, ['config', 'models', alias, 'name'], 'mistral-large-4-0');
    expect(compareReadback(plan.expectation, observe(renamed), { checkThinking: true })).toEqual([{ path: `config.models["${alias}"].name`, expected: alias, actual: 'mistral-large-4-0' }]);
    const fallenBack = cleanWire(plan.expectation, 'off');
    assign(fallenBack.effective as Json, ['config', 'active_model'], '');
    assign(fallenBack.runtime as Json, ['runtime', 'config', 'activeModel', 'alias'], 'mistral-large-4-0');
    assign(fallenBack.effective as Json, ['config', 'models', 'mistral-large-4-0', 'thinking'], 'off');
    const mismatches = compareReadback(plan.expectation, observe(fallenBack), { checkThinking: true });
    expect(paths(mismatches)).toEqual(['config.active_model', 'runtime.config.activeModel.alias']);
    expect(modelNotSelectedMessage(mismatches[1]!)).toBe('Vibe did not select the configured model "zai-glm-5-3-flash-vibe-free"; it reports "mistral-large-4-0". Vibe did not take the model entry the supervisor wrote.');
    expect(modelNotSelectedMessage({ path: 'runtime.config.activeModel.alias', expected: 'zai-glm-5-3-flash-vibe-free', actual: undefined })).toContain('it reports no active model.');
  });
});

class FixtureClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, (frame: Json) => void>();
  private nextId = 1;
  private buffered = '';
  started: unknown;

  constructor(scenario: string, env: Record<string, string>) {
    this.child = spawn(process.execPath, [fixture, '--scenario', scenario], { env: { PATH: process.env.PATH ?? '', MISTRAL_API_KEY: 'fake-credential-not-a-real-value', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.buffered += chunk;
      for (let newline = this.buffered.indexOf('\n'); newline >= 0; newline = this.buffered.indexOf('\n')) {
        const line = this.buffered.slice(0, newline);
        this.buffered = this.buffered.slice(newline + 1);
        const frame = JSON.parse(line) as Json;
        if (typeof frame.id === 'number' && ('result' in frame || 'error' in frame)) this.pending.get(frame.id)?.(frame);
      }
    });
    this.child.stdin.on('error', () => undefined);
  }

  async call(method: string, params: Json): Promise<unknown> {
    const id = this.nextId++;
    const response = new Promise<Json>((resolve) => this.pending.set(id, resolve));
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const frame = await response;
    if (frame.error) throw new Error(`${method} failed: ${JSON.stringify(frame.error)}`);
    return frame.result;
  }

  async startSession(agentConfig: Json): Promise<string> {
    await this.call('initialize', { clientInfo: { name: 'vibe-supervisor', version: '2.0.0', entrypoint: CLIENT_ENTRYPOINT }, capabilities: { callbackKinds: ['approval'] } });
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`);
    const started = await this.call('session/start', { agentConfig, historyLimit: 200 });
    this.started = started;
    return (parseSessionStartResult(started).state.session.id);
  }

  kill(): void { this.child.kill('SIGKILL'); }
}

let temporary = '';
let runDirectory = '';
let sessionPlan: SessionConfigPlan;
const clients: FixtureClient[] = [];

beforeEach(async () => {
  temporary = await realpath(await mkdtemp(path.join(tmpdir(), 'readback-')));
  runDirectory = path.join(temporary, 'run');
  sessionPlan = buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 7, editThinking: 'off' });
  await writeSessionFiles(sessionPlan);
});
afterEach(async () => {
  for (const client of clients.splice(0)) client.kill();
  await rm(temporary, { recursive: true, force: true });
});

async function scenarioFile(patch: Json): Promise<string> {
  const file = path.join(temporary, `scenario-${Math.random().toString(36).slice(2)}.json`);
  const fromVibeHome = applyVibeHome({ name: 'readback' }, sessionPlan.directories.vibeHome) as Json;
  const runtime = { ...(fromVibeHome.runtime as Json | undefined), ...(patch.runtime as Json | undefined) };
  await writeFile(file, JSON.stringify({ ...fromVibeHome, ...patch, effectiveConfig: { ...(fromVibeHome.effectiveConfig as Json), ...(patch.effectiveConfig as Json | undefined) }, runtime }));
  return file;
}

async function readBack(patch: Json, options: { applyEnvironment?: boolean; thinkingOff?: boolean; environment?: Record<string, string> } = {}): Promise<{ first: ReadbackMismatch[]; second: ReadbackMismatch[] | null }> {
  const env = options.applyEnvironment === false ? { HOME: temporary, TMPDIR: sessionPlan.directories.tmp } : options.environment ?? sessionPlan.environment;
  const client = new FixtureClient(await scenarioFile(patch), env);
  clients.push(client);
  const request = buildSessionStart(sessionPlan.agentConfig);
  const sessionId = await client.startSession(request.params.agentConfig);
  await client.call('session/ready/wait', buildSessionReadyWait(sessionId).params);
  const read = async () => ({
    sessionStart: parseSessionStartResult(client.started),
    runtime: parseRuntimeReadResult(await client.call('runtime/read', buildRuntimeRead(sessionId).params)),
    effective: parseConfigEffectiveReadResult(await client.call('config/effective/read', buildConfigEffectiveRead(sessionId).params))
  });
  const first = compareReadback(sessionPlan.expectation, await read(), { checkThinking: false });
  if (options.thinkingOff !== true) return { first, second: null };
  await client.call('config/model/write', buildThinkingWrite(sessionId, sessionPlan).params);
  return { first, second: compareReadback(sessionPlan.expectation, await read(), { checkThinking: true }) };
}

describe('compareReadback against the fake vibe-app-server', () => {
  it('passes the startup read-back and the post-write read-back on a clean start', async () => {
    const { first, second } = await readBack({}, { thinkingOff: true });
    expect(first).toEqual([]);
    expect(second).toEqual([]);
  });

  it('fails the thinking check when the server ignores the model write', async () => {
    const { first, second } = await readBack({ modelWrite: { ignore: true } }, { thinkingOff: true });
    expect(first).toEqual([]);
    expect(paths(second ?? [])).toEqual(['runtime.config.activeModel.thinking', `config.models["${alias}"].thinking`]);
  });

  it('fails the readback-mismatch scenario on the hook count only', async () => {
    const { first } = await readBack({ runtime: { hooksCount: 1 } });
    expect(first).toEqual([{ path: 'runtime.hooksCount', expected: 0, actual: 1 }]);
  });

  it('fails when the process environment did not apply', async () => {
    const { first } = await readBack({}, { applyEnvironment: false });
    expect(paths(first)).toEqual(expect.arrayContaining([
      'config.enable_subagents', 'config.enable_background_processes', 'config.enable_connectors', 'config.disabled_skills',
      'config.enable_telemetry', 'config.enable_update_checks', 'config.session_logging.enabled', 'config.default_agent', 'config.enabled_agents'
    ]));
    expect(first.find((item) => item.path === 'config.enable_subagents')).toEqual({ path: 'config.enable_subagents', expected: false, actual: true });
  });

  it('fails when the agent profile layer is not reflected in the effective config', async () => {
    const { first } = await readBack({ effectiveConfig: { tools: { $delete: true } } });
    expect(paths(first)).toEqual(['config.tools.read_file.permission', 'config.tools.read_file.denylist', 'config.tools.write_file.permission', 'config.tools.write_file.denylist', 'config.tools.edit.permission', 'config.tools.edit.denylist']);
  });

  it('fails the layout that puts the denylist in the agent profile', async () => {
    const tools = sessionPlan.profile.document.tools;
    const denylist = sessionPlan.expectation.toolPolicies.edit?.denylist ?? [];
    await writeFile(sessionPlan.profile.file, stringify({ ...sessionPlan.profile.document, tools: Object.fromEntries(Object.keys(tools).map((tool) => [tool, { permission: 'ask', denylist }])) }));
    await writeFile(path.join(sessionPlan.directories.vibeHome, 'config.toml'), stringify({ models: parse(sessionPlan.privateConfig).models }));
    const { first } = await readBack({});
    expect(paths(first)).toEqual(['runtime.issues', 'config.tools.read_file.denylist', 'config.tools.write_file.denylist', 'config.tools.edit.denylist']);
  });

  it('fails on the built-in model when the private config carries no model entry', async () => {
    await writeFile(path.join(sessionPlan.directories.vibeHome, 'config.toml'), stringify({ tools: parse(sessionPlan.privateConfig).tools }));
    const { first } = await readBack({});
    expect(paths(first)).toEqual(['config.active_model', 'runtime.config.activeModel.alias', `config.models["${alias}"].name`]);
    expect(first[1]).toMatchObject({ expected: alias, actual: 'mistral-large-4-0' });
  });

  it('fails the model-catalog setting under its pre-3.1.5 name', async () => {
    const environment = Object.fromEntries(Object.entries(sessionPlan.environment).map(([name, value]) => [name === 'VIBE_ENABLE_MODEL_CATALOG' ? 'VIBE_EXPERIMENTAL_ENABLE_MODEL_CATALOG' : name, value]));
    const { first } = await readBack({}, { environment });
    expect(paths(first)).toEqual(['config.enable_model_catalog']);
  });

  it('reads back the excluded globs from the private config denylist', async () => {
    sessionPlan = buildSessionConfig({ mode: 'edit', workspace, runDirectory, maxTurns: 7, excludedGlobs: ['*.tfvars'], editThinking: 'off' });
    await writeSessionFiles(sessionPlan);
    expect(sessionPlan.expectation.toolPolicies.edit?.denylist).toEqual(expect.arrayContaining(['/srv/work/space/*.tfvars', '/srv/work/space/**/*.tfvars']));
    const { first } = await readBack({});
    expect(first).toEqual([]);
  });

  it('fails on a wrong active agent, MCP discovery errors, and start-time callbacks, children and background processes', async () => {
    const { first } = await readBack({
      runtime: {
        activeAgentName: 'accept-edits',
        discoveryErrors: { search: 'spawn failed' },
        activeCallbacks: [{ id: 'cb-1' }],
        childSessions: [{ id: 'child-1' }],
        backgroundProcesses: [{ processId: 'p-1', command: 'sleep 1', status: 'running', createdAt: 'now' }]
      }
    });
    expect(paths(first).sort()).toEqual(['runtime.activeAgent.name', 'runtime.mcp.discoveryErrors', 'state.activeCallbacks', 'state.backgroundProcesses', 'state.childSessions']);
  });

  it('fails when the default agent and agent roster are not applied', async () => {
    const { first } = await readBack({ effectiveConfig: { default_agent: 'accept-edits', enabled_agents: [] } });
    expect(paths(first)).toEqual(['config.default_agent', 'config.enabled_agents']);
  });

  it('fails on a legacy harness, a skill, an MCP source, a connected connector, bypass and an issue', async () => {
    const { first } = await readBack({
      harness: 'legacy',
      runtime: {
        skills: [{ name: 'plugin-skill', description: '', prompt: '' }],
        mcpSources: [{ name: 'x', kind: 'server', transport: 'stdio', status: 'enabled' }],
        connectors: { connected: 1, total: 1 },
        bypassToolPermissions: true,
        issues: [{ file: 'config.toml', message: 'bad' }]
      }
    });
    expect(paths(first).sort()).toEqual([
      'runtime.bypassToolPermissions', 'runtime.connectors.connected', 'runtime.connectors.total',
      'runtime.issues', 'runtime.mcp.sources', 'runtime.skills', 'session.harness'
    ].sort());
  });
});
