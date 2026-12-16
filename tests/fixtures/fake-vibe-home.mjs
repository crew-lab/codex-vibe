import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'smol-toml';

export function vibeHomeModels(vibeHome) {
  const configPath = vibeHome ? path.join(vibeHome, 'config.toml') : null;
  if (configPath === null || !fs.existsSync(configPath)) return [];
  const models = parse(fs.readFileSync(configPath, 'utf8')).models ?? [];
  return models.map((entry) => ({ name: entry.name, alias: entry.alias ?? entry.name, provider: entry.provider }));
}

export function vibeHomeTools(vibeHome) {
  const agents = path.join(vibeHome, 'agents');
  const configPath = path.join(vibeHome, 'config.toml');
  const configTools = fs.existsSync(configPath) ? parse(fs.readFileSync(configPath, 'utf8')).tools ?? {} : {};
  const profileFile = fs.readdirSync(agents).find((name) => name.endsWith('.toml'));
  const profile = parse(fs.readFileSync(path.join(agents, profileFile), 'utf8'));
  const issues = [];
  const tools = Object.fromEntries(Object.entries(profile.tools ?? {}).map(([tool, settings]) => {
    const { denylist, ...accepted } = settings;
    if (denylist !== undefined) issues.push({ kind: 'agent_profile', message: `Agent profile ${profileFile} sets tools.${tool}.denylist, which an agent profile cannot set; it was ignored.` });
    return [tool, { ...configTools[tool], ...accepted }];
  }));
  return { tools, issues };
}

export function applyVibeHome(scenario, vibeHome) {
  const { tools, issues } = vibeHomeTools(vibeHome);
  scenario.effectiveConfig = { ...(scenario.effectiveConfig ?? {}), tools };
  if (issues.length > 0) scenario.runtime = { ...(scenario.runtime ?? {}), issues: [...(scenario.runtime?.issues ?? []), ...issues] };
  return scenario;
}
