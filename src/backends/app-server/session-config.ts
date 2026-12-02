import path from 'node:path';
import { stringify } from 'smol-toml';
import type { RunMode } from '../../contracts.js';
import { WorkspacePathError, createPrivateDir, createPrivateFile } from '../../security/paths.js';
import { excludedGlobProblem } from '../../config/validation.js';
import { isStableVersionAtLeast } from '../../core/stable-version.js';
import { workerRules } from '../../core/worker-context.js';
import { anchoredDenylistPatterns, type DenylistAnchor } from '../../security/globs.js';
import { buildConfigModelWrite, type SessionAgentConfigInput } from './protocol.js';
import { type ReadbackExpectation, type SettingExpectation, type ToolPolicyExpectation } from './readback.js';
import { sessionModel } from './model.js';
import { sessionThinking, type SessionThinking } from './thinking.js';
import { SUPPORTED_VIBE } from './supported-vibe.js';
import { PINNED_WIRE, type WireSetting, type WireSettingValue } from './vibe-wire.js';

export const PROFILE_TOOLS: Readonly<Record<RunMode, readonly string[]>> = PINNED_WIRE.profiles;

export const DISABLED_TOOLS: readonly string[] = PINNED_WIRE.disabledTools;
export const AGENT_NAMES: Readonly<Record<RunMode, string>> = { review: 'supervisor-review', edit: 'supervisor-edit' };
export const PRIVATE_DIRECTORY_NAMES = { home: 'child-home', vibeHome: 'vibe-home', tmp: 'tmp' } as const;
export const TOOL_PERMISSION = PINNED_WIRE.toolPermission;
export const LOG_LEVEL = 'ERROR';

const AGENT_SAFETY: Readonly<Record<RunMode, 'safe' | 'destructive'>> = { review: 'safe', edit: 'destructive' };
const SECRET_FILE_PATTERNS = ['.env', '.env.*', '.envrc', '.envrc.*', '*.pem', '*.key', '*.p12', '*.pfx'];
const RESERVED_DIRECTORIES = ['.git', '.vibe', '.agents'];
const RESERVED_FILES = ['.vibeignore'];

function runtimeSettings(agent: string, model: string, version: string): readonly WireSetting[] {
  const { defaultAgent, enabledAgents } = PINNED_WIRE.agentSettingKeys;
  const settings = PINNED_WIRE.runtimeSettings.map((setting) =>
    setting.key === 'experimental_enable_model_catalog' && isStableVersionAtLeast(version, '3.1.5')
      ? { ...setting, key: 'enable_model_catalog' }
      : setting);
  return [...settings, { key: defaultAgent, value: agent }, { key: enabledAgents, value: [agent] }, { key: PINNED_WIRE.modelSettingKey, value: model }];
}

export interface SessionDirectories {
  home: string;
  vibeHome: string;
  tmp: string;
}

export interface SessionConfigInput {
  mode: RunMode;
  workspace: string;
  runDirectory: string;
  maxTurns: number;
  vibeVersion?: string;
  excludedGlobs?: readonly DenylistExclusion[];
  reviewThinking?: SessionThinking;
  editThinking?: SessionThinking;
  model?: string;
}

export interface AgentProfileDocument {
  display_name: string;
  description: string;
  safety?: 'safe' | 'destructive';
  tools: Record<string, { permission: typeof TOOL_PERMISSION; denylist?: string[] }>;
}

export interface SessionConfigPlan {
  mode: RunMode;
  agent: string;
  directories: SessionDirectories;
  agentConfig: SessionAgentConfigInput;
  profile: { directory: string; file: string; document: AgentProfileDocument; content: string };
  privateConfig?: string;
  environment: Record<string, string>;
  expectation: ReadbackExpectation;
}

function requireAbsolute(value: string, name: string): string {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new TypeError(`${name} must be an absolute path`);
  return path.resolve(value);
}

export function assertGlobSafeRoot(root: string): void {
  if (/[*?[\]]/.test(root)) throw new WorkspacePathError(`Workspace path contains glob characters (* ? [ ]) and cannot be safely encoded for Vibe: ${root}`);
}

export type DenylistExclusion = string | DenylistAnchor;

function denylistAnchor(root: string, exclusion: DenylistExclusion): DenylistAnchor {
  if (typeof exclusion === 'string') return { base: root, prefix: [], globs: [exclusion] };
  const base = requireAbsolute(exclusion.base, 'exclusion base');
  assertGlobSafeRoot(base);
  return { base, prefix: exclusion.prefix, globs: exclusion.globs };
}

export function workspaceDenylist(workspace: string, excluded: readonly DenylistExclusion[] = []): string[] {
  const root = requireAbsolute(workspace, 'workspace');
  assertGlobSafeRoot(root);
  const excludedEntries = [...new Set(excluded.flatMap((exclusion) => {
    const anchor = denylistAnchor(root, exclusion);
    for (const glob of anchor.globs) {
      const problem = excludedGlobProblem(glob);
      if (problem !== null) throw new TypeError(`excluded glob ${JSON.stringify(glob)} ${problem}`);
    }
    return anchoredDenylistPatterns(anchor);
  }))];
  return [
    ...RESERVED_DIRECTORIES.flatMap((name) => [`${root}/${name}`, `${root}/${name}/**`, `${root}/**/${name}`, `${root}/**/${name}/**`]),
    ...RESERVED_FILES.flatMap((name) => [`${root}/${name}`, `${root}/**/${name}`]),
    ...SECRET_FILE_PATTERNS.map((pattern) => `${root}/${pattern}`),
    ...SECRET_FILE_PATTERNS.map((pattern) => `${root}/**/${pattern}`),
    ...excludedEntries
  ];
}

export function sessionDirectories(runDirectory: string): SessionDirectories {
  const root = requireAbsolute(runDirectory, 'runDirectory');
  return { home: path.join(root, PRIVATE_DIRECTORY_NAMES.home), vibeHome: path.join(root, PRIVATE_DIRECTORY_NAMES.vibeHome), tmp: path.join(root, PRIVATE_DIRECTORY_NAMES.tmp) };
}

export function settingEnvironmentName(key: string): string {
  return `VIBE_${key.split('.').join('__').toUpperCase()}`;
}

function encodeSettingValue(value: WireSettingValue): string {
  if (typeof value === 'string') return value;
  return typeof value === 'boolean' || typeof value === 'number' ? String(value) : JSON.stringify(value);
}

function buildEnvironment(directories: SessionDirectories, agent: string, model: string, version: string): Record<string, string> {
  const environment: Record<string, string> = {
    HOME: directories.home,
    VIBE_HOME: directories.vibeHome,
    TMPDIR: directories.tmp,
    LOG_LEVEL,
    VIBE_SESSION_LOGGING__SAVE_DIR: path.join(directories.vibeHome, 'sessions')
  };
  for (const setting of runtimeSettings(agent, model, version)) environment[settingEnvironmentName(setting.key)] = encodeSettingValue(setting.value);
  return environment;
}

function buildExpectation(workspace: string, agent: string, tools: readonly string[], denylist: readonly string[], thinking: SessionThinking, model: string, version: string): ReadbackExpectation {
  const toolPolicies: Record<string, ToolPolicyExpectation> = Object.fromEntries(tools.map((tool) => [tool, { permission: TOOL_PERMISSION, denylist }]));
  const settings: SettingExpectation[] = runtimeSettings(agent, model, version).map((setting) => ({ path: setting.key.split('.'), value: setting.value, match: setting.match ?? 'equal' }));
  return { harness: PINNED_WIRE.harness, agent, cwd: workspace, tools, disabledTools: DISABLED_TOOLS, toolPolicies, settings, thinking, model };
}

export function buildSessionConfig(input: SessionConfigInput): SessionConfigPlan {
  if (input.mode !== 'review' && input.mode !== 'edit') throw new TypeError('mode must be review or edit');
  if (!Number.isInteger(input.maxTurns) || input.maxTurns < 1) throw new RangeError('maxTurns must be a positive integer');
  const workspace = requireAbsolute(input.workspace, 'workspace');
  const denylist = workspaceDenylist(workspace, input.excludedGlobs ?? []);
  const directories = sessionDirectories(input.runDirectory);
  const tools = PROFILE_TOOLS[input.mode];
  const agent = AGENT_NAMES[input.mode];
  const model = sessionModel(input.model);
  const version = input.vibeVersion ?? SUPPORTED_VIBE;
  const globalDenylist = isStableVersionAtLeast(version, '3.1.4');
  const document: AgentProfileDocument = {
    display_name: input.mode === 'review' ? 'Supervisor Review' : 'Supervisor Edit',
    description: 'Supervisor-owned workspace policy',
    ...(globalDenylist ? {} : { safety: AGENT_SAFETY[input.mode] }),
    tools: Object.fromEntries(tools.map((tool) => [tool, { permission: TOOL_PERMISSION, ...(globalDenylist ? {} : { denylist: [...denylist] }) }]))
  };
  const profileDirectory = path.join(directories.vibeHome, 'agents');
  return {
    mode: input.mode,
    agent,
    directories,
    agentConfig: { cwd: workspace, agent, enabledTools: [...tools], disabledTools: [...DISABLED_TOOLS], maxTurns: input.maxTurns, systemPrompt: workerRules('vibe', input.mode) },
    profile: { directory: profileDirectory, file: path.join(profileDirectory, `${agent}.toml`), document, content: stringify(document) },
    ...(globalDenylist ? { privateConfig: stringify({ tools: Object.fromEntries(tools.map((tool) => [tool, { denylist }])) }) } : {}),
    environment: buildEnvironment(directories, agent, model, version),
    expectation: buildExpectation(workspace, agent, tools, denylist, sessionThinking(input.mode, input.reviewThinking, input.editThinking), model, version)
  };
}

export async function writeSessionFiles(plan: SessionConfigPlan): Promise<void> {
  await createPrivateDir(plan.directories.home);
  await createPrivateDir(plan.directories.vibeHome);
  await createPrivateDir(plan.directories.tmp);
  await createPrivateDir(plan.profile.directory);
  if (plan.privateConfig !== undefined) await createPrivateFile(path.join(plan.directories.vibeHome, 'config.toml'), plan.privateConfig, 'w');
  await createPrivateFile(plan.profile.file, plan.profile.content, 'w');
}

export function buildThinkingWrite(sessionId: string, plan: Pick<SessionConfigPlan, 'expectation'>): ReturnType<typeof buildConfigModelWrite> {
  return buildConfigModelWrite(sessionId, { reasoningEffort: plan.expectation.thinking });
}
