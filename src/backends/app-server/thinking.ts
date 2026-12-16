import type { RunMode } from '../../contracts.js';

export const SESSION_THINKING_LEVELS = ['off', 'high'] as const;
export type SessionThinking = typeof SESSION_THINKING_LEVELS[number];
export const DEFAULT_REVIEW_THINKING: SessionThinking = 'high';
export const DEFAULT_EDIT_THINKING: SessionThinking = 'high';

export function sessionThinking(mode: RunMode, reviewThinking: SessionThinking | undefined, editThinking: SessionThinking | undefined): SessionThinking {
  return mode === 'review' ? reviewThinking ?? DEFAULT_REVIEW_THINKING : editThinking ?? DEFAULT_EDIT_THINKING;
}
