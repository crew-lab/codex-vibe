import { describe, expect, it } from 'vitest';
import { REASON_REMEDIATION, REMEDIATION } from '../../src/contracts.js';
import type { EventFatal } from '../../src/backends/app-server/events.js';
import {
  INCOMPLETE_RESULT_WARNING,
  NO_FINAL_MESSAGE_WARNING,
  REFUSAL_WARNING,
  STOP_REASON_PROVIDER_ERROR,
  mapOutcome,
  providerErrorWarning,
  type SupervisorCondition, LATE_COMPLETION_WARNING, TIMEOUT_RESULT_WARNING } from '../../src/backends/app-server/outcome.js';
import { parseTurnStartResult, type Turn } from '../../src/backends/app-server/protocol.js';
import { runScenario } from './support/app-server-driver.js';

function turn(overrides: Record<string, unknown> = {}): Turn {
  return parseTurnStartResult({ turn: { id: 't1', status: 'completed', stopReason: null, error: null, ...overrides }, lastEventId: 1 }).turn;
}

const failedWith = (code: string | null) => turn({ status: 'failed', error: code === null ? null : { code, message: `m-${code}` } });
const fatal: EventFatal = { code: 'unapproved_effect', message: 'file_system.write_file was allowed', tool: 'file_system.write_file', entryId: 'effect-1' };

describe('turn outcome mapping', () => {
  it('classifies the Vibe HTTP 400 invalid-model envelope without retry advice', () => {
    const model = 'handoff-invalid-model-20261216';
    const message = 'API error occurred: Status 400. Body: ' + JSON.stringify({
      object: 'error', message: `Invalid model: ${model}`, type: 'invalid_model', param: null, code: '1500', raw_status_code: 400
    });
    const result = mapOutcome({ model, turn: turn({ status: 'failed', error: { code: 'backend_error', message, details: { httpStatus: 400 } } }), hasFinalMessage: false });
    expect(result).toMatchObject({
      state: 'failed', error: {
        code: 'VSUP_BACKEND_ERROR', retryable: false, message: expect.stringContaining(model),
        remediation: expect.stringContaining('Set vibe_model'),
        details: { reason: 'invalid_model', classification: 'configuration', model, error_code: 'backend_error', http_status: 400, message }
      }
    });
  });

  it('maps a normal completion, warning when there is no final message', () => {
    expect(mapOutcome({ turn: turn(), hasFinalMessage: true })).toEqual({ state: 'completed', stopReason: 'end_turn', warnings: [] });
    expect(mapOutcome({ turn: turn(), hasFinalMessage: false })).toEqual({ state: 'completed', stopReason: 'end_turn', warnings: [NO_FINAL_MESSAGE_WARNING] });
  });

  it('maps the limit stop reason to a completed run with the incomplete-result warning', () => {
    expect(mapOutcome({ turn: turn({ stopReason: 'limit' }), hasFinalMessage: true })).toEqual({ state: 'completed', stopReason: 'turn_limit', warnings: [INCOMPLETE_RESULT_WARNING] });
  });

  it('fails the length stop reason as an output limit', () => {
    expect(mapOutcome({ turn: turn({ stopReason: 'length' }), hasFinalMessage: true })).toMatchObject({ state: 'failed', error: { code: 'VSUP_OUTPUT_LIMIT', details: { classification: 'length' } } });
  });

  it('keeps an unrecognized stop reason visible instead of calling it a normal end', () => {
    expect(mapOutcome({ turn: turn({ stopReason: 'something_new' }), hasFinalMessage: true })).toEqual({ state: 'completed', stopReason: 'something_new', warnings: [INCOMPLETE_RESULT_WARNING] });
  });

  it('marks a worker stop reason that collides with a supervisor stop reason so it cannot be read as one', () => {
    for (const reason of ['provider_error', 'timeout', 'turn_limit', 'end_turn', 'token_limit', 'price_limit', 'refusal', 'cancelled', 'worker:end_turn']) {
      const outcome = mapOutcome({ turn: turn({ stopReason: reason }), hasFinalMessage: true, mode: 'edit', auditClean: true, auditedWrites: 2 });
      expect(outcome, reason).toEqual({ state: 'completed', stopReason: `worker:${reason}`, warnings: [INCOMPLETE_RESULT_WARNING] });
      expect(['end_turn', 'timeout', 'turn_limit', 'provider_error'], reason).not.toContain(outcome.stopReason);
    }
  });

  it('fails an interrupt the supervisor did not request, whatever the stop reason says', () => {
    expect(mapOutcome({ turn: turn({ status: 'interrupted', stopReason: 'limit' }), hasFinalMessage: true })).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', details: { classification: 'unrequested_interrupt' } } });
  });

  it('reports a provider refusal that is not about the key as a configuration failure naming the model', () => {
    const refused = (error: Record<string, unknown>, model?: string) => mapOutcome({ turn: turn({ status: 'failed', error: { code: 'invalid_api_key', ...error } }), hasFinalMessage: false, ...(model === undefined ? {} : { model }) });
    const bySentence = refused({ message: 'The model provider refused this request: This model is not available in your subscription tier.' }, 'mistral-medium-3.5');
    expect(bySentence).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', retryable: false, details: { reason: 'provider_refused', classification: 'configuration', model: 'mistral-medium-3.5', error_code: 'invalid_api_key', message: expect.stringContaining('subscription tier') } } });
    expect(bySentence.error?.message).toContain('for model mistral-medium-3.5');
    expect(bySentence.error?.message).toContain('vibe_model');
    expect(refused({ message: 'wrapped by another layer', details: { reason: 'http_forbidden' } })).toMatchObject({ error: { code: 'VSUP_BACKEND_ERROR', details: { reason: 'provider_refused' } } });
    expect(refused({ message: 'API error from mistral: forbidden', details: { httpStatus: 403 } })).toMatchObject({ error: { code: 'VSUP_BACKEND_ERROR', details: { reason: 'provider_refused', http_status: 403 } } });
    expect(refused({ message: 'API error from mistral: unauthorized', details: { httpStatus: 401 } })).toMatchObject({ error: { code: 'VSUP_AUTH_REQUIRED', details: { http_status: 401 } } });
    expect(refused({ message: 'The model provider refused this request (HTTP 403).' }).error?.message).not.toContain('for model');
    expect(refused({ message: 'Invalid API key (from env var MISTRAL_API_KEY). Please check your API key and try again.', details: { reason: 'http_unauthorized' } })).toMatchObject({ error: { code: 'VSUP_AUTH_REQUIRED' } });
    expect(refused({ message: null })).toMatchObject({ error: { code: 'VSUP_AUTH_REQUIRED' } });
    expect(bySentence.error?.remediation).toBe(REASON_REMEDIATION.provider_refused);
    expect(bySentence.error?.remediation).not.toBe(REMEDIATION.VSUP_BACKEND_ERROR);
  });

  it('names the account, the sign-in and the price for the three Vibe 3.1.3 provider codes', () => {
    const mapped = (code: string) => mapOutcome({ turn: failedWith(code), hasFinalMessage: false, model: 'mistral-medium-3.5' }).error;
    const usage = mapped('usage_limit');
    expect(usage).toMatchObject({ code: 'VSUP_BACKEND_ERROR', retryable: false, remediation: REASON_REMEDIATION.provider_usage_limit, details: { reason: 'provider_usage_limit', error_code: 'usage_limit' } });
    expect(usage?.message).toMatch(/no credit left.*fails the same way until the account is topped up/);
    const credential = mapped('credential_unavailable');
    expect(credential).toMatchObject({ code: 'VSUP_BACKEND_ERROR', retryable: true, remediation: REASON_REMEDIATION.credential_unavailable, details: { reason: 'credential_unavailable', error_code: 'credential_unavailable' } });
    expect(credential?.message).toContain('no request reached the provider');
    const pricing = mapped('pricing_unavailable');
    expect(pricing).toMatchObject({ code: 'VSUP_BACKEND_ERROR', retryable: false, remediation: REASON_REMEDIATION.pricing_unavailable, details: { reason: 'pricing_unavailable', model: 'mistral-medium-3.5' } });
    expect(pricing?.details?.classification).toBeUndefined();
    expect(pricing?.message).toContain('The supervisor sets no price budget in Vibe');
    expect(pricing?.remediation).not.toMatch(/max_cost_usd/);
  });

  it('maps turn error codes', () => {
    expect(mapOutcome({ turn: failedWith('invalid_api_key'), hasFinalMessage: false })).toMatchObject({ state: 'failed', error: { code: 'VSUP_AUTH_REQUIRED' } });
    expect(mapOutcome({ turn: failedWith('invalid_model'), hasFinalMessage: false })).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', details: { classification: 'configuration', error_code: 'invalid_model' } } });
    for (const code of ['context_too_long', 'response_too_long']) {
      expect(mapOutcome({ turn: failedWith(code), hasFinalMessage: false })).toMatchObject({ error: { code: 'VSUP_OUTPUT_LIMIT', details: { classification: 'length' } } });
    }
    expect(mapOutcome({ turn: failedWith('rate_limit'), hasFinalMessage: false })).toMatchObject({ state: 'failed', error: { code: 'VSUP_RATE_LIMITED', retryable: true } });
    expect(mapOutcome({ turn: failedWith('refusal'), hasFinalMessage: true })).toEqual({ state: 'completed', stopReason: 'refusal', warnings: [REFUSAL_WARNING] });
    for (const code of ['backend_error', 'internal_error', 'incomplete_stream', 'compaction_failed', 'brand_new_code']) {
      expect(mapOutcome({ turn: failedWith(code), hasFinalMessage: false }), code).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', details: { error_code: code } } });
    }
  });

  it('applies the error mapping even when the status says completed, and fails a failed turn without a code', () => {
    expect(mapOutcome({ turn: turn({ error: { code: 'rate_limit' } }), hasFinalMessage: true })).toMatchObject({ error: { code: 'VSUP_RATE_LIMITED' } });
    expect(mapOutcome({ turn: failedWith(null), hasFinalMessage: false })).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR' } });
  });

  it('fails a missing or still-running turn', () => {
    expect(mapOutcome({ turn: null, hasFinalMessage: false })).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR' } });
    expect(mapOutcome({ turn: turn({ status: 'in_progress' }), hasFinalMessage: false })).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR' } });
  });
});

describe('supervisor conditions', () => {
  const interrupted = turn({ status: 'interrupted' });
  const resolve = (...conditions: SupervisorCondition[]) => mapOutcome({ turn: interrupted, conditions, hasFinalMessage: true });

  it('maps each supervisor-detected condition over the turn status', () => {
    expect(resolve({ kind: 'deadline' })).toMatchObject({ state: 'failed', error: { code: 'VSUP_TIMEOUT' } });
    expect(resolve({ kind: 'no_progress', seconds: 30 })).toMatchObject({ state: 'failed', error: { code: 'VSUP_NO_PROGRESS', message: expect.stringContaining('30') } });
    expect(resolve({ kind: 'cancelled' })).toEqual({ state: 'cancelled', stopReason: 'cancelled', warnings: [] });
    expect(resolve({ kind: 'backend_crashed', detail: 'exit 139' })).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_CRASHED', details: { detail: 'exit 139' } } });
    expect(resolve({ kind: 'output_limit' })).toMatchObject({ state: 'failed', error: { code: 'VSUP_OUTPUT_LIMIT' } });
    expect(resolve({ kind: 'budget', limit: 'turns' })).toEqual({ state: 'completed', stopReason: 'turn_limit', warnings: [INCOMPLETE_RESULT_WARNING] });
    expect(resolve({ kind: 'budget', limit: 'tokens' })).toMatchObject({ stopReason: 'token_limit' });
    expect(resolve({ kind: 'budget', limit: 'price' })).toMatchObject({ stopReason: 'price_limit' });
  });

  it('reports an unsafe event as a backend error naming the tool, with details', () => {
    expect(resolve({ kind: 'unsafe_event', fatal })).toMatchObject({
      state: 'failed',
      error: { code: 'VSUP_BACKEND_ERROR', details: { reason: 'unapproved_effect', tool: 'file_system.write_file', entry_id: 'effect-1' }, message: expect.stringContaining('file_system.write_file') }
    });
  });

  it('ranks conditions: process failures, then unsafe events, then timeouts, cancels and budgets, then the turn', () => {
    const all: SupervisorCondition[] = [{ kind: 'budget', limit: 'tokens' }, { kind: 'cancelled' }, { kind: 'no_progress' }, { kind: 'deadline' }, { kind: 'unsafe_event', fatal }, { kind: 'output_limit' }, { kind: 'backend_crashed' }];
    const order: string[] = [];
    for (let remaining = all.length; remaining >= 0; remaining -= 1) {
      const outcome = remaining === 0 ? mapOutcome({ turn: turn(), conditions: [], hasFinalMessage: true }) : resolve(...all.slice(0, remaining));
      order.push(outcome.error?.code ?? outcome.state);
    }
    expect(order).toEqual(['VSUP_BACKEND_CRASHED', 'VSUP_OUTPUT_LIMIT', 'VSUP_BACKEND_ERROR', 'VSUP_TIMEOUT', 'VSUP_NO_PROGRESS', 'cancelled', 'completed', 'completed']);
  });

  it('fails a deadline whose final audit did not run cleanly, even after a normal end', () => {
    expect(mapOutcome({ turn: turn(), conditions: [{ kind: 'deadline' }], hasFinalMessage: true })).toMatchObject({ error: { code: 'VSUP_TIMEOUT' } });
    expect(mapOutcome({ turn: turn(), conditions: [{ kind: 'deadline' }], hasFinalMessage: true, auditClean: false, auditedWrites: 2 })).toMatchObject({ error: { code: 'VSUP_TIMEOUT' } });
  });

  it('keeps a turn that finished at the deadline when the final audit is clean', () => {
    expect(mapOutcome({ turn: turn(), conditions: [{ kind: 'deadline' }], hasFinalMessage: true, auditClean: true })).toEqual({ state: 'completed', stopReason: 'end_turn', warnings: [LATE_COMPLETION_WARNING] });
  });

  it('completes an edit cut off at the deadline only when it made audited writes', () => {
    const cut = (auditedWrites: number) => mapOutcome({ turn: interrupted, conditions: [{ kind: 'deadline' }], hasFinalMessage: false, auditClean: true, auditedWrites });
    expect(cut(1)).toEqual({ state: 'completed', stopReason: 'timeout', warnings: [TIMEOUT_RESULT_WARNING] });
    expect(cut(0)).toMatchObject({ state: 'failed', error: { code: 'VSUP_TIMEOUT' } });
    expect(mapOutcome({ turn: null, conditions: [{ kind: 'deadline' }], hasFinalMessage: false, auditClean: true, auditedWrites: 1 })).toMatchObject({ state: 'completed', stopReason: 'timeout' });
  });
});

describe('a provider failure after an audited edit', () => {
  const settle = (code: string, overrides: Partial<Parameters<typeof mapOutcome>[0]> = {}) => mapOutcome({ turn: failedWith(code), hasFinalMessage: false, mode: 'edit', auditClean: true, auditedWrites: 2, model: 'mistral-medium-3.5', ...overrides });

  it.each(['backend_error', 'incomplete_stream', 'rate_limit'])('completes %s with the provider_error stop reason and a warning naming the code', (code) => {
    expect(settle(code)).toEqual({ state: 'completed', stopReason: STOP_REASON_PROVIDER_ERROR, warnings: [providerErrorWarning(code, `m-${code}`)] });
    expect(settle(code).warnings[0]).toMatch(new RegExp(`error code ${code}: m-${code}.*may be incomplete.*acceptance contract and checks`));
  });

  it.each(['backend_error', 'incomplete_stream', 'rate_limit'])('keeps %s a failure without an audited write, with an unclean or missing audit, or in a review', (code) => {
    for (const overrides of [{ auditedWrites: 0 }, { auditClean: false }, { auditClean: undefined }, { mode: 'review' as const }, { mode: undefined }]) {
      expect(settle(code, overrides).state, JSON.stringify(overrides)).toBe('failed');
    }
  });

  it('keeps configuration, account, length and unknown failures as failures', () => {
    for (const code of ['invalid_api_key', 'invalid_model', 'usage_limit', 'pricing_unavailable', 'credential_unavailable', 'context_too_long', 'internal_error', 'compaction_failed', 'brand_new_code']) {
      expect(settle(code).state, code).toBe('failed');
    }
    expect(mapOutcome({ turn: turn({ status: 'failed', error: { code: 'backend_error', message: 'The model provider refused this request.' } }), hasFinalMessage: false, mode: 'edit', auditClean: true, auditedWrites: 1 }).state).toBe('failed');
    expect(mapOutcome({ turn: turn({ status: 'failed', error: { code: 'backend_error', message: 'forbidden', details: { httpStatus: 403 } } }), hasFinalMessage: false, mode: 'edit', auditClean: true, auditedWrites: 1 }).state).toBe('failed');
    expect(mapOutcome({ turn: turn({ status: 'failed', error: { code: 'invalid_api_key', message: 'The model provider refused this request.' } }), hasFinalMessage: false, mode: 'edit', auditClean: true, auditedWrites: 1 })).toMatchObject({ state: 'failed', error: { details: { reason: 'provider_refused' } } });
  });

  it('keeps only a provider failure without an HTTP status or with a retryable one', () => {
    const withStatus = (code: string, httpStatus?: number) => mapOutcome({ turn: turn({ status: 'failed', error: { code, message: 'provider failed', ...(httpStatus === undefined ? {} : { details: { httpStatus } }) } }), hasFinalMessage: false, mode: 'edit', auditClean: true, auditedWrites: 2 });
    for (const status of [400, 401, 402, 404]) {
      expect(withStatus('backend_error', status), String(status)).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', details: { http_status: status } } });
    }
    for (const status of [500, 503, 408, 409, 425, 429, undefined]) {
      expect(withStatus('backend_error', status), String(status)).toMatchObject({ state: 'completed', stopReason: STOP_REASON_PROVIDER_ERROR });
    }
    expect(withStatus('rate_limit', 429).state).toBe('completed');
    expect(withStatus('incomplete_stream', 401).state).toBe('failed');
  });

  it('bounds the provider message and strips control characters', () => {
    const warning = providerErrorWarning('backend_error', `line\u0007${'x'.repeat(1000)}`);
    expect(warning).toContain('line?');
    expect(warning.length).toBeLessThan(600);
  });
});

describe('against the scripted fake vibe-app-server', () => {
  it('completes a limit stop with the limit stop reason and warning', async () => {
    const run = await runScenario({ scenario: 'limit' });
    expect(run.turn).toMatchObject({ status: 'completed', stopReason: 'limit' });
    expect(run.outcome).toEqual({ state: 'completed', stopReason: 'turn_limit', warnings: [INCOMPLETE_RESULT_WARNING] });
    expect(run.audit.finalMessage?.text).toBe('Partial answer.');
  });

  it('fails a length stop', async () => {
    const run = await runScenario({ scenario: 'length' });
    expect(run.outcome).toMatchObject({ state: 'failed', error: { code: 'VSUP_OUTPUT_LIMIT' } });
  });

  it('fails an interrupt nobody asked for and maps it to a cancel only when the supervisor did ask', async () => {
    const unrequested = await runScenario({ scenario: 'interrupted' });
    expect(unrequested.outcome).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', details: { classification: 'unrequested_interrupt' } } });
    const requested = await runScenario({ scenario: 'interrupted', conditions: [{ kind: 'cancelled' }] });
    expect(requested.outcome.state).toBe('cancelled');
  });

  it('fails a backend error turn with its error code in the details', async () => {
    const run = await runScenario({ scenario: 'failed' });
    expect(run.outcome).toMatchObject({ state: 'failed', error: { code: 'VSUP_BACKEND_ERROR', retryable: true, details: { error_code: 'backend_error', message: 'The backend failed.' } } });
  });

  it('maps rate limit, refusal and key errors from the wire', async () => {
    const end = (code: string) => ({ name: code, steps: [{ op: 'end', status: 'failed', error: { message: `wire ${code}`, code, details: null } }] });
    expect((await runScenario({ scenario: end('rate_limit') })).outcome).toMatchObject({ error: { code: 'VSUP_RATE_LIMITED' } });
    expect((await runScenario({ scenario: end('invalid_api_key') })).outcome).toMatchObject({ error: { code: 'VSUP_AUTH_REQUIRED' } });
    expect((await runScenario({ scenario: end('refusal') })).outcome).toMatchObject({ state: 'completed', stopReason: 'refusal', warnings: [REFUSAL_WARNING] });
  });

  it('warns when a normal completion carries no final message', async () => {
    const run = await runScenario({ scenario: { name: 'silent', steps: [] } });
    expect(run.outcome).toEqual({ state: 'completed', stopReason: 'end_turn', warnings: [NO_FINAL_MESSAGE_WARNING] });
  });
});
