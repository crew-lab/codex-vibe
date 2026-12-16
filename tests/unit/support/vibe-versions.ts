import { MINIMUM_VIBE_VERSION } from '../../../src/backends/app-server/supported-vibe.js';

const [major, minor, patch] = MINIMUM_VIBE_VERSION.split('.').map(Number) as [number, number, number];

export const minimumVibe = MINIMUM_VIBE_VERSION;

export function vibeAbove(patches: number): string {
  return `${major}.${minor}.${patch + patches}`;
}

export function vibeBelow(): string {
  if (patch > 0) return `${major}.${minor}.${patch - 1}`;
  if (minor > 0) return `${major}.${minor - 1}.99`;
  return `${major - 1}.99.99`;
}
