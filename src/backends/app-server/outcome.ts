import { REASON_REMEDIATION, supervisorError, type RunState, type SupervisorError } from '../../contracts.js';
import type { EventFatal } from './events.js';
import type { Turn, TurnError } from './protocol.js';

export const STOP_REASON_END_TURN = 'end_turn';
export const STOP_REASON_TURN_LIMIT = 'turn_limit';
export const STOP_REASON_TOKEN_LIMIT = 'token_limit';
export const STOP_REASON_PRICE_LIMIT = 'price_limit';
export const STOP_REASON_REFUSAL = 'refusal';
export const STOP_REASON_CANCELLED = 'cancelled';
export const STOP_REASON_TIMEOUT = 'timeout';
export const STOP_REASON_PROVIDER_ERROR = 'provider_error';

export type SupervisorCondition =
  | { kind: 'backend_crashed'; detail?: string }
  | { kind: 'output_limit'; detail?: string }
  | { kind: 'unsafe_event'; fatal: EventFatal }
  | { kind: 'deadline' }
  | { kind: 'no_progress'; seconds?: number }
  | { kind: 'cancelled' }
  | { kind: 'budget'; limit: 'turns' | 'tokens' | 'price' };

export interface OutcomeInput {
  turn: Turn | null;
  conditions?: readonly SupervisorCondition[];
  hasFinalMessage: boolean;
  auditClean?: boolean;
  auditedWrites?: number;
  model?: string;
  mode?: 'review' | 'edit';
}

export interface RunOutcome {
  state: Extract<RunState, 'completed' | 'failed' | 'cancelled'>;
  stopReason?: string;
  error?: SupervisorError;
  warnings: string[];
}

const BUDGET_STOP_REASONS = {
  turns: STOP_REASON_TURN_LIMIT,
  tokens: STOP_REASON_TOKEN_LIMIT,
  price: STOP_REASON_PRICE_LIMIT
} as const;

export const NO_FINAL_MESSAGE_WARNING = 'The turn finished without a final assistant message.';
export const INCOMPLETE_RESULT_WARNING = 'The run stopped at a limit before a final answer; the result may be incomplete.';
export const LATE_COMPLETION_WARNING = 'The turn finished as the run reached its timeout; the final history audit confirmed every effect.';
export const TIMEOUT_RESULT_WARNING = 'The run reached its timeout before the turn finished; every effect was audited, but the result may be incomplete.';
export const REFUSAL_WARNING = 'The model declined the request (error code refusal); the result is not a review or an edit.';
const TRANSIENT_PROVIDER_CODES: ReadonlySet<string> = new Set(['backend_error', 'incomplete_stream', 'rate_limit']);
const MAX_PROVIDER_MESSAGE_CHARS = 300;
const TRANSIENT_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 409, 425, 429]);
const SUPERVISOR_STOP_REASONS: ReadonlySet<string> = new Set([STOP_REASON_END_TURN, STOP_REASON_TURN_LIMIT, STOP_REASON_TOKEN_LIMIT, STOP_REASON_PRICE_LIMIT, STOP_REASON_REFUSAL, STOP_REASON_CANCELLED, STOP_REASON_TIMEOUT, STOP_REASON_PROVIDER_ERROR]);
export const WORKER_STOP_REASON_PREFIX = 'worker:';
const HISTORY_INCOMPLETE_AFTER_COMPACTION = 'history_incomplete_after_compaction';

function printable(text: string, limit: number): string {
  return text.replace(/[^\x20-\x7e]/g, '?').slice(0, limit);
}

export function providerErrorWarning(rawCode: string | null, message: string | null): string {
  const reported = message === null ? '' : `: ${printable(message, MAX_PROVIDER_MESSAGE_CHARS)}`;
  return `The model provider failed the turn after the edit's writes (error code ${printable(rawCode ?? 'unknown', 64)}${reported}); every effect was audited, but the result may be incomplete and is judged by the acceptance contract and checks.`;
}

function failure(code: Parameters<typeof supervisorError>[0], message: string, details?: Record<string, unknown>, retryable = false, remediation?: string): RunOutcome {
  return { state: 'failed', error: supervisorError(code, message, details, retryable, remediation), warnings: [] };
}

function conditionOutcome(input: OutcomeInput): RunOutcome | null {
  const conditions = input.conditions ?? [];
  const find = <K extends SupervisorCondition['kind']>(kind: K) => conditions.find((condition): condition is Extract<SupervisorCondition, { kind: K }> => condition.kind === kind);
  const crashed = find('backend_crashed');
  if (crashed) return failure('VSUP_BACKEND_CRASHED', 'The Vibe app-server process ended before the turn completed.', crashed.detail ? { detail: crashed.detail } : undefined);
  const overflow = find('output_limit');
  if (overflow) return failure('VSUP_OUTPUT_LIMIT', 'The Vibe app-server produced more output than the configured limit allows.', overflow.detail ? { detail: overflow.detail } : undefined);
  const unsafe = find('unsafe_event');
  if (unsafe?.fatal.code === HISTORY_INCOMPLETE_AFTER_COMPACTION) {
    return failure('VSUP_BACKEND_ERROR', `Vibe compacted its context and the history read at the end of the run no longer holds entries streamed before the compaction, so a hidden effect cannot be ruled out; the run failed closed: ${unsafe.fatal.message}`, { reason: HISTORY_INCOMPLETE_AFTER_COMPACTION, ...(unsafe.fatal.entryId === null ? {} : { entry_id: unsafe.fatal.entryId }) });
  }
  if (unsafe) {
    return failure('VSUP_BACKEND_ERROR', `The run was stopped because of an unsafe or unrecognized backend event: ${unsafe.fatal.message}`, {
      reason: unsafe.fatal.code,
      ...(unsafe.fatal.tool === null ? {} : { tool: unsafe.fatal.tool }),
      ...(unsafe.fatal.entryId === null ? {} : { entry_id: unsafe.fatal.entryId })
    });
  }
  if (find('deadline')) return deadlineOutcome(input);
  const stalled = find('no_progress');
  if (stalled) return failure('VSUP_NO_PROGRESS', stalled.seconds === undefined ? 'The worker produced no output within the configured limit.' : `The worker produced no output for ${stalled.seconds} seconds.`);
  if (find('cancelled')) return { state: 'cancelled', stopReason: STOP_REASON_CANCELLED, warnings: [] };
  const budget = find('budget');
  if (budget) return { state: 'completed', stopReason: BUDGET_STOP_REASONS[budget.limit], warnings: [INCOMPLETE_RESULT_WARNING] };
  return null;
}

function deadlineOutcome(input: OutcomeInput): RunOutcome {
  if (input.auditClean !== true) return failure('VSUP_TIMEOUT', 'The run exceeded its configured timeout.');
  const turn = input.turn;
  if (turn !== null && turn.status === 'completed' && turn.error === null) {
    const finished = turnOutcome(input);
    return { ...finished, warnings: [...finished.warnings, LATE_COMPLETION_WARNING] };
  }
  if ((input.auditedWrites ?? 0) > 0) return { state: 'completed', stopReason: STOP_REASON_TIMEOUT, warnings: [TIMEOUT_RESULT_WARNING] };
  return failure('VSUP_TIMEOUT', 'The run exceeded its configured timeout.');
}

const PROVIDER_REFUSAL_SENTENCE = /model provider refused this request/i;
const PROVIDER_REFUSAL_REASON = 'http_forbidden';
const HTTP_FORBIDDEN = 403;

function providerRefusedForAnotherReason(error: TurnError): boolean {
  return error.reason === PROVIDER_REFUSAL_REASON || error.httpStatus === HTTP_FORBIDDEN || (error.message !== null && PROVIDER_REFUSAL_SENTENCE.test(error.message));
}

function transientHttpStatus(status: number | undefined): boolean {
  return status === undefined || (status >= 500 && status <= 599) || TRANSIENT_HTTP_STATUSES.has(status);
}

function providerRejectedModel(error: TurnError): boolean {
  if (error.code === 'invalid_model') return true;
  if (error.code !== 'backend_error' || error.httpStatus !== 400) return false;
  const body = error.message?.match(/^API error occurred: Status 400\. Body: (\{[\s\S]*\})$/)?.[1];
  if (body === undefined) return false;
  try {
    const response: { object?: unknown; type?: unknown } | null = JSON.parse(body);
    return response?.object === 'error' && response.type === 'invalid_model';
  } catch {
    return false;
  }
}

function auditedEditSurvivesProviderFailure(input: OutcomeInput, error: TurnError): boolean {
  return input.mode === 'edit' && input.auditClean === true && (input.auditedWrites ?? 0) > 0 && TRANSIENT_PROVIDER_CODES.has(error.code) && transientHttpStatus(error.httpStatus) && !providerRefusedForAnotherReason(error);
}

function errorOutcome(input: OutcomeInput, turn: Turn): RunOutcome | null {
  const error = turn.error;
  if (error === null) return null;
  const model = input.model;
  const details = { error_code: error.rawCode ?? 'unknown', ...(error.message === null ? {} : { message: error.message.slice(0, 300) }), ...(error.httpStatus === undefined ? {} : { http_status: error.httpStatus }) };
  if (providerRejectedModel(error)) {
    return failure('VSUP_BACKEND_ERROR', `The Vibe provider rejected ${model === undefined ? 'the configured model' : `model ${model}`}. Set vibe_model to a model this account can use, then restart the supervisor.`, { ...details, classification: 'configuration', reason: 'invalid_model', ...(model === undefined ? {} : { model }) }, false, REASON_REMEDIATION.provider_refused);
  }
  if (auditedEditSurvivesProviderFailure(input, error)) return { state: 'completed', stopReason: STOP_REASON_PROVIDER_ERROR, warnings: [providerErrorWarning(error.rawCode, error.message)] };
  switch (error.code) {
    case 'invalid_api_key':
      if (providerRefusedForAnotherReason(error)) {
        return failure('VSUP_BACKEND_ERROR', `The model provider refused the request${model === undefined ? '' : ` for model ${model}`} for a reason other than the API key; details.message carries the provider's reason. If the account cannot use this model, set vibe_model to one it can, then restart the supervisor.`, { ...details, classification: 'configuration', reason: 'provider_refused', ...(model === undefined ? {} : { model }) }, false, REASON_REMEDIATION.provider_refused);
      }
      return failure('VSUP_AUTH_REQUIRED', 'The Vibe provider rejected the API key.', details);
    case 'usage_limit':
      return failure('VSUP_BACKEND_ERROR', 'The model provider refused the request because the account has no credit left; a new run fails the same way until the account is topped up.', { ...details, reason: 'provider_usage_limit' }, false, REASON_REMEDIATION.provider_usage_limit);
    case 'credential_unavailable':
      return failure('VSUP_BACKEND_ERROR', 'Vibe could not check its sign-in (for example while the computer slept), so no request reached the provider; the same request may pass later.', { ...details, reason: 'credential_unavailable' }, true, REASON_REMEDIATION.credential_unavailable);
    case 'pricing_unavailable':
      return failure('VSUP_BACKEND_ERROR', `Vibe refused the turn because it applies a price budget but has no price${model === undefined ? '' : ` for model ${model}`}. The supervisor sets no price budget in Vibe, so the budget came from Vibe itself; details carry what Vibe reported.`, { ...details, reason: 'pricing_unavailable', ...(model === undefined ? {} : { model }) }, false, REASON_REMEDIATION.pricing_unavailable);
    case 'context_too_long':
    case 'response_too_long':
      return failure('VSUP_OUTPUT_LIMIT', 'The model hit its context or response length limit.', { ...details, classification: 'length' });
    case 'rate_limit':
      return failure('VSUP_RATE_LIMITED', 'The model provider rate-limited the run.', details, true);
    case 'refusal':
      return { state: 'completed', stopReason: STOP_REASON_REFUSAL, warnings: [REFUSAL_WARNING] };
    default:
      return failure('VSUP_BACKEND_ERROR', `The Vibe backend reported a turn error (${error.rawCode ?? 'unknown'}).`, details, error.code === 'backend_error' || error.code === 'incomplete_stream');
  }
}

function turnOutcome(input: OutcomeInput): RunOutcome {
  const { turn, hasFinalMessage } = input;
  if (turn === null) return failure('VSUP_BACKEND_ERROR', 'The Vibe backend never reported a completed turn.');
  if (turn.status === 'in_progress') return failure('VSUP_BACKEND_ERROR', 'The Vibe backend reported the turn as still in progress at the end of the run.');
  if (turn.status === 'interrupted') return failure('VSUP_BACKEND_ERROR', 'The turn was interrupted by something other than the supervisor.', { classification: 'unrequested_interrupt' });
  const fromError = errorOutcome(input, turn);
  if (fromError) return fromError;
  if (turn.status === 'failed') return failure('VSUP_BACKEND_ERROR', 'The Vibe backend failed the turn without an error code.');
  switch (turn.stopReason) {
    case null: return { state: 'completed', stopReason: STOP_REASON_END_TURN, warnings: hasFinalMessage ? [] : [NO_FINAL_MESSAGE_WARNING] };
    case 'limit': return { state: 'completed', stopReason: STOP_REASON_TURN_LIMIT, warnings: [INCOMPLETE_RESULT_WARNING] };
    case 'length': return failure('VSUP_OUTPUT_LIMIT', 'The model stopped because the response reached its length limit.', { classification: 'length' });
    default: {
      const raw = (turn.rawStopReason ?? 'unknown').replace(/[^\x20-\x7e]/g, '?').slice(0, 64);
      return { state: 'completed', stopReason: SUPERVISOR_STOP_REASONS.has(raw) || raw.startsWith(WORKER_STOP_REASON_PREFIX) ? `${WORKER_STOP_REASON_PREFIX}${raw}` : raw, warnings: [INCOMPLETE_RESULT_WARNING] };
    }
  }
}

export function mapOutcome(input: OutcomeInput): RunOutcome {
  return conditionOutcome(input) ?? turnOutcome(input);
}
