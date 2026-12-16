export const DEFAULT_VIBE_MODEL = 'zai-glm-5-3-flash-vibe-free';
export const VIBE_MODEL_ALIAS = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

export function sessionModel(configured: string | undefined): string {
  return configured ?? DEFAULT_VIBE_MODEL;
}
