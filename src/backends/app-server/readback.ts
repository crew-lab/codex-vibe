import { BUNDLED_SKILL_PROVENANCE, onlyBundledSkills } from './bundled-skills.js';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RuntimeReadResult, SessionStartResult } from './protocol.js';
import type { SessionThinking } from './thinking.js';

export interface SettingExpectation {
  path: readonly string[];
  value: unknown;
  match: 'equal' | 'includes';
}

export interface ToolPolicyExpectation {
  permission: string;
  denylist: readonly string[];
}

export interface ReadbackExpectation {
  harness: string;
  agent: string;
  cwd: string;
  tools: readonly string[];
  disabledTools: readonly string[];
  toolPolicies: Readonly<Record<string, ToolPolicyExpectation>>;
  settings: readonly SettingExpectation[];
  thinking: SessionThinking;
  model: string;
}

export interface ReadbackObservation {
  sessionStart: SessionStartResult;
  runtime: RuntimeReadResult;
  effective: { config: Record<string, unknown> };
}

export interface ReadbackOptions {
  checkThinking: boolean;
}

export interface ReadbackMismatch {
  path: string;
  expected: unknown;
  actual: unknown;
}

export const ACTIVE_MODEL_ALIAS_FIELD = 'runtime.config.activeModel.alias';
export const RUNTIME_ISSUES_FIELD = 'runtime.issues';
export const MAX_DESCRIBED_ISSUES = 5;
export const MAX_ISSUE_CHARS = 360;
export const MAX_RUNTIME_ISSUES_MESSAGE_CHARS = 80 + MAX_DESCRIBED_ISSUES * (MAX_ISSUE_CHARS + 16);

const MAX_FORMATTED_MISMATCHES = 20;
const MAX_FORMATTED_VALUE_CHARS = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function describePath(segments: readonly string[]): string {
  return segments.map((segment, index) => (/^[A-Za-z0-9_]+$/.test(segment) ? (index === 0 ? segment : `.${segment}`) : `[${JSON.stringify(segment)}]`)).join('');
}

function valueAt(root: unknown, segments: readonly string[]): unknown {
  let cursor: unknown = root;
  for (const segment of segments) {
    if (!isRecord(cursor) || !Object.hasOwn(cursor, segment)) return undefined;
    cursor = cursor[segment];
  }
  return cursor;
}

function sameStringSet(actual: unknown, expected: readonly string[]): boolean {
  if (!Array.isArray(actual) || !actual.every((item) => typeof item === 'string')) return false;
  const unique = new Set(actual as string[]);
  return unique.size === actual.length && unique.size === expected.length && expected.every((item) => unique.has(item));
}

function includesAll(actual: unknown, expected: unknown): boolean {
  if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
  return expected.every((item) => actual.some((candidate) => isDeepStrictEqual(candidate, item)));
}

export function compareReadback(expected: ReadbackExpectation, observed: ReadbackObservation, options: ReadbackOptions): ReadbackMismatch[] {
  const mismatches: ReadbackMismatch[] = [];
  const expect = (field: string, want: unknown, actual: unknown, ok: boolean): void => {
    if (!ok) mismatches.push({ path: field, expected: want, actual });
  };
  const equal = (field: string, want: unknown, actual: unknown): void => expect(field, want, actual, isDeepStrictEqual(actual, want));

  const { state } = observed.sessionStart;
  const { session } = state;
  equal('session.harness', expected.harness, session.harness);
  expect('session.cwd', expected.cwd, session.cwd, session.cwd !== null && path.resolve(session.cwd) === path.resolve(expected.cwd));
  equal('state.activeCallbacks', [], state.activeCallbacks ?? undefined);
  equal('state.childSessions', [], state.childSessions ?? undefined);
  equal('state.backgroundProcesses', [], state.backgroundProcesses ?? undefined);

  const { runtime } = observed.runtime;
  const toolNames = runtime.tools.map((tool) => tool.name);
  expect('runtime.tools', [...expected.tools], toolNames, sameStringSet(toolNames, expected.tools));
  expect('runtime.skills', { ...BUNDLED_SKILL_PROVENANCE, name: 'vibe:<name>, each once' }, runtime.skills, onlyBundledSkills(runtime.skills));
  equal('runtime.hooksCount', 0, runtime.hooksCount);
  equal('runtime.issues', [], runtime.issues);
  equal('runtime.bypassToolPermissions', false, runtime.bypassToolPermissions);
  equal('runtime.activeAgent.name', expected.agent, runtime.activeAgent?.name ?? undefined);

  const mcpSources = isRecord(runtime.mcp) ? runtime.mcp.sources : undefined;
  equal('runtime.mcp.sources', [], mcpSources);
  equal('runtime.mcp.discoveryErrors', {}, isRecord(runtime.mcp) ? runtime.mcp.discoveryErrors : undefined);

  const connectors = isRecord(runtime.connectors) ? runtime.connectors : undefined;
  equal('runtime.connectors.connected', 0, connectors?.connected);
  const total = connectors?.total;
  expect('runtime.connectors.total', 0, total, total === undefined || total === null || total === 0);

  const { config } = observed.effective;
  expect('config.enabled_tools', [...expected.tools], config.enabled_tools, sameStringSet(config.enabled_tools, expected.tools));
  expect('config.disabled_tools', [...expected.disabledTools], config.disabled_tools, includesAll(config.disabled_tools, expected.disabledTools));

  for (const setting of expected.settings) {
    const actual = valueAt(config, setting.path);
    const field = `config.${describePath(setting.path)}`;
    if (setting.match === 'includes') expect(field, setting.value, actual, includesAll(actual, setting.value));
    else equal(field, setting.value, actual);
  }

  for (const [tool, policy] of Object.entries(expected.toolPolicies)) {
    const entry = valueAt(config, ['tools', tool]);
    const prefix = `config.${describePath(['tools', tool])}`;
    equal(`${prefix}.permission`, policy.permission, isRecord(entry) ? entry.permission : undefined);
    const allowlist = isRecord(entry) ? entry.allowlist : undefined;
    expect(`${prefix}.allowlist`, [], allowlist, allowlist === undefined || isDeepStrictEqual(allowlist, []));
    equal(`${prefix}.denylist`, [...policy.denylist], isRecord(entry) ? entry.denylist : undefined);
  }

  const active = runtime.activeModel;
  const alias = active?.alias ?? undefined;
  if (options.checkThinking) equal('runtime.config.activeModel.thinking', expected.thinking, active?.thinking ?? undefined);
  equal(ACTIVE_MODEL_ALIAS_FIELD, expected.model, alias);
  equal(`config.${describePath(['models', expected.model, 'name'])}`, expected.model, valueAt(config, ['models', expected.model, 'name']));
  if (options.checkThinking && alias !== undefined) equal(`config.${describePath(['models', alias, 'thinking'])}`, expected.thinking, valueAt(config, ['models', alias, 'thinking']));

  return mismatches;
}

function formatValue(value: unknown): string {
  if (value === undefined) return 'missing';
  const text = JSON.stringify(value) ?? String(value);
  return text.length > MAX_FORMATTED_VALUE_CHARS ? `${text.slice(0, MAX_FORMATTED_VALUE_CHARS)}...` : text;
}

export function modelNotSelectedMessage(mismatch: ReadbackMismatch): string {
  const reported = mismatch.actual === undefined ? 'no active model' : formatValue(mismatch.actual);
  return `Vibe did not select the configured model ${formatValue(mismatch.expected)}; it reports ${reported}. Vibe did not take the model entry the supervisor wrote.`;
}

export type IssueRedactor = (text: string) => string;

const unchanged: IssueRedactor = (text) => text;

function issueText(issue: unknown, redact: IssueRedactor): string {
  let text: string;
  try { text = typeof issue === 'string' ? issue : JSON.stringify(issue) ?? String(issue); } catch { text = String(issue); }
  text = redact(text).replace(/[^\x20-\x7e]/g, '?');
  return text.length > MAX_ISSUE_CHARS ? `${text.slice(0, MAX_ISSUE_CHARS)}...` : text;
}

export function describeRuntimeIssues(issues: unknown, redact: IssueRedactor = unchanged): string {
  if (!Array.isArray(issues)) return redact(formatValue(issues));
  const shown = issues.slice(0, MAX_DESCRIBED_ISSUES).map((issue, index) => `(${index + 1}) ${issueText(issue, redact)}`);
  const hidden = issues.length - shown.length;
  return `${issues.length} issue${issues.length === 1 ? '' : 's'}: ${shown.join(' ')}${hidden > 0 ? ` and ${hidden} more` : ''}`;
}

export function describeMismatch(item: ReadbackMismatch, redact: IssueRedactor = unchanged): string {
  if (item.path === RUNTIME_ISSUES_FIELD) return `${item.path}: expected none, Vibe reported ${describeRuntimeIssues(item.actual, redact)}`;
  return `${item.path}: expected ${formatValue(item.expected)}, got ${formatValue(item.actual)}`;
}

export function formatReadbackMismatches(mismatches: readonly ReadbackMismatch[], redact: IssueRedactor = unchanged): string {
  const shown = mismatches.slice(0, MAX_FORMATTED_MISMATCHES).map((item) => describeMismatch(item, redact));
  const hidden = mismatches.length - shown.length;
  return `${shown.join('; ')}${hidden > 0 ? `; and ${hidden} more` : ''}`;
}
