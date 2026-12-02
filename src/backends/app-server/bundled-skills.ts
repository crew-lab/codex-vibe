import { PINNED_WIRE } from './vibe-wire.js';

export const BUNDLED_SKILL_NAMES: readonly string[] = PINNED_WIRE.bundledSkills.names;
export const BUNDLED_SKILL_PROVENANCE = PINNED_WIRE.bundledSkills.provenance;
export const BUNDLED_SKILL_NAME = /^vibe:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_BUNDLED_SKILL_NAME_CHARS = 64;

export function isBundledSkillName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_BUNDLED_SKILL_NAME_CHARS && BUNDLED_SKILL_NAME.test(value);
}

export function onlyBundledSkills(value: readonly unknown[]): boolean {
  const seen = new Set<string>();
  return value.every((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const skill = entry as Record<string, unknown>;
    if (!isBundledSkillName(skill.name) || seen.has(skill.name)) return false;
    seen.add(skill.name);
    return skill.source === BUNDLED_SKILL_PROVENANCE.source && skill.scope === BUNDLED_SKILL_PROVENANCE.scope && skill.registry === BUNDLED_SKILL_PROVENANCE.registry;
  });
}

export function unseenBundledSkills(value: readonly unknown[]): string[] {
  if (!onlyBundledSkills(value)) return [];
  return value.map((entry) => (entry as { name: string }).name).filter((name) => !BUNDLED_SKILL_NAMES.includes(name)).sort();
}
