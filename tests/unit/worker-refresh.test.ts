import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { digest } from '../../src/acceptance/schema.js';
import { AntigravityBackend } from '../../src/backends/antigravity.js';
import { describe, expect, it } from 'vitest';
import { REMEDIATION, supervisorError } from '../../src/contracts.js';
import { PinCheckError, type PinManifest } from '../../src/backends/app-server/pin.js';
import type { OwnerLock } from '../../src/core/owner-lock.js';
import { effectiveTopLevelKeys, newBundledSkills, settingsChange, type PreparationFacts } from '../../src/preparation/evidence.js';
import type { RunPreparationInput } from '../../src/preparation/run.js';
import { decideRefresh, hasEarlierPinRecords, refreshHold, refreshSummary, refreshWarning, runWorkerRefresh, settingsChangeNote, type WorkerRefreshDependencies, type WorkerRefreshPlan } from '../../src/preparation/worker-refresh.js';
import { DEFAULT_CONFIG } from '../../src/config/defaults.js';
import { errorsDocPath, renderErrorsDoc } from '../../scripts/errors-doc.mjs';
import { minimumVibe, vibeAbove } from './support/vibe-versions.js';

const nextVibe = vibeAbove(1);

const status = (value: 'passed' | 'failed' | 'missing' | 'stale') => ({ status: value, candidate_sha256: null, version: 'test', reason: 'test' });
const facts = (value: 'passed' | 'failed' | 'missing' | 'stale', extra: Partial<PreparationFacts> = {}): PreparationFacts => ({ status: status(value), changed: null, interrupted: false, ...extra });

describe('decideRefresh', () => {
  it('re-pins a Vibe manifest whose version differs from the install', () => {
    expect(decideRefresh({ backend: 'app-server', pinReason: 'manifest-version-mismatch', facts: facts('passed') })).toBe('repin');
  });

  it('pins a missing Vibe manifest only when no earlier pin record remains, and fails closed when that is unknown', () => {
    for (const observed of [facts('missing'), facts('passed'), facts('failed')]) {
      expect(decideRefresh({ backend: 'app-server', pinReason: 'manifest-missing', facts: observed, earlierPinRecords: false })).toBe('repin');
      expect(decideRefresh({ backend: 'app-server', pinReason: 'manifest-missing', facts: observed, earlierPinRecords: true })).toBe('none');
      expect(decideRefresh({ backend: 'app-server', pinReason: 'manifest-missing', facts: observed })).toBe('none');
    }
    expect(decideRefresh({ backend: 'app-server', pinReason: 'manifest-version-mismatch', facts: facts('passed'), earlierPinRecords: true })).toBe('repin');
  });

  it('finds an earlier pin record in the receipt or the pin history beside the manifest', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'vsup-pin-records-')));
    try {
      const config = { ...DEFAULT_CONFIG, paths: { vibePinManifest: path.join(root, 'vibe-pin-manifest.json') } };
      expect(await hasEarlierPinRecords(config, root)).toBe(false);
      await writeFile(path.join(root, 'preparation-receipt.json'), '{}');
      expect(await hasEarlierPinRecords(config, root)).toBe(true);
      await rm(path.join(root, 'preparation-receipt.json'));
      await mkdir(path.join(root, 'pin-history'));
      expect(await hasEarlierPinRecords(config, root)).toBe(true);
      expect(await hasEarlierPinRecords({ ...DEFAULT_CONFIG, paths: {} }, root)).toBe(true);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('never re-pins for agy or for any other pin failure', () => {
    expect(decideRefresh({ backend: 'antigravity', pinReason: 'manifest-version-mismatch', facts: facts('stale', { changed: ['pin'] }) })).toBe('none');
    expect(decideRefresh({ backend: 'antigravity', pinReason: 'manifest-missing', facts: facts('missing') })).toBe('none');
    for (const reason of ['manifest-unreadable', 'manifest-invalid', 'version-mismatch', 'file-mismatch', 'record-mismatch', 'record-unhashed', 'file-extra', 'dist-info-missing', 'VSUP_VIBE_NOT_FOUND']) {
      expect(decideRefresh({ backend: 'app-server', pinReason: reason, facts: facts('stale', { changed: ['pin'] }) })).toBe('none');
      expect(decideRefresh({ backend: 'app-server', pinReason: reason, facts: facts('missing') }), reason).toBe('none');
    }
  });

  it('re-prepares a receipt made stale by a new build, the pin, the policy or the Node major', () => {
    for (const changed of [['candidate'], ['pin'], ['policy'], ['node_major'], ['candidate', 'pin', 'policy', 'node_major']] as const) {
      expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('stale', { changed: [...changed] }) })).toBe('prepare');
      expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: [...changed], worker_version: '1.5.8' }), workerVersion: '1.6.0' })).toBe('prepare');
    }
  });

  it('leaves an agy binary that changed without a version change, or without a recorded version, to the owner', () => {
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: ['pin'], worker_version: '1.6.0' }), workerVersion: '1.6.0' })).toBe('none');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: ['pin'] }), workerVersion: '1.6.0' })).toBe('none');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: ['pin'], worker_version: '1.5.8' }), workerVersion: null })).toBe('none');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: ['candidate', 'pin'], worker_version: '1.6.0' }), workerVersion: '1.6.0' })).toBe('none');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: ['policy'] }), workerVersion: '1.6.0' })).toBe('prepare');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('stale', { changed: ['candidate'], worker_version: '1.6.0' }), workerVersion: '1.6.0' })).toBe('prepare');
  });

  it('re-prepares an interrupted run', () => {
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('failed', { interrupted: true }) })).toBe('prepare');
  });

  it('prepares a missing receipt for both backends', () => {
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('missing') })).toBe('prepare');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('missing'), workerVersion: '1.6.0' })).toBe('prepare');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('missing'), workerVersion: null })).toBe('prepare');
  });

  it('leaves an unknown change and a finished failure to the owner', () => {
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('stale', { changed: null }) })).toBe('none');
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('stale', { changed: [] }) })).toBe('none');
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('failed') })).toBe('none');
    expect(decideRefresh({ backend: 'antigravity', pinReason: null, facts: facts('failed') })).toBe('none');
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: facts('passed') })).toBe('none');
    expect(decideRefresh({ backend: 'app-server', pinReason: null, facts: null })).toBe('none');
  });
});

describe('refreshHold', () => {
  const free = { stopping: false, bootDrift: [], configPath: '/config.toml', busy: false };
  it('allows a refresh only with no drift, no shutdown, a known config path and no run', () => {
    expect(refreshHold(free)).toBeNull();
    expect(refreshHold({ ...free, stopping: true })).toBe('stopping');
    expect(refreshHold({ ...free, bootDrift: ['build'] })).toBe('boot_drift');
    expect(refreshHold({ ...free, configPath: null })).toBe('no_config_path');
    expect(refreshHold({ ...free, busy: true })).toBe('busy');
  });
});

describe('refresh wording', () => {
  it('names the versions for Vibe and agy', () => {
    expect(refreshWarning('app-server', minimumVibe, nextVibe)).toBe(`Vibe ${minimumVibe} -> ${nextVibe} was refreshed automatically; no-inference preparation passed; hosted quality has not been re-run on this version.`);
    expect(refreshWarning('antigravity', '1.5.8', '1.6.0')).toBe('Antigravity CLI 1.5.8 -> 1.6.0 was refreshed automatically; no-inference preparation passed; hosted quality has not been re-run on this version.');
    expect(refreshSummary('app-server', { kind: 'prepared', passed: true, repinned: true, from: minimumVibe, to: nextVibe, reportPath: '/private/report.json', findings: [] })).toBe(`Vibe ${minimumVibe} -> ${nextVibe}: re-pinned, preparation passed`);
    expect(refreshSummary('app-server', { kind: 'not_needed' })).toBeUndefined();
  });

  it('names the settings a new version added or removed, bounded, and says nothing when they are the same', () => {
    const base = `Vibe ${minimumVibe} -> ${nextVibe} was refreshed automatically; no-inference preparation passed; hosted quality has not been re-run on this version.`;
    const change = settingsChange(['active_model', 'old_flag', 'tools'], ['active_model', 'auto_compact', 'goal_mode', 'tools']);
    expect(change).toEqual({ added: { names: ['auto_compact', 'goal_mode'], total: 2 }, removed: { names: ['old_flag'], total: 1 } });
    expect(refreshWarning('app-server', minimumVibe, nextVibe, change)).toBe(`${base} New Vibe settings the supervisor neither sets nor checks, so their defaults apply: auto_compact, goal_mode. Vibe settings no longer present: old_flag.`);
    expect(settingsChange(['a', 'b'], ['b', 'a'])).toBeUndefined();
    expect(refreshWarning('app-server', minimumVibe, nextVibe, undefined)).toBe(base);
    const many = settingsChange([], Array.from({ length: 25 }, (_, index) => `setting_${String(index).padStart(2, '0')}_${'x'.repeat(100)}\u0007`));
    expect(many?.added?.names).toHaveLength(20);
    expect(many?.added?.total).toBe(25);
    expect(many?.added?.names.every((name) => name.length <= 64 && /^[\x20-\x7e]+$/.test(name))).toBe(true);
    expect(refreshWarning('app-server', minimumVibe, nextVibe, many)).toMatch(/ and 5 more\.$/);
  });

  it('names the bundled skills this build has not seen, from subject runs only, and drops malformed names', () => {
    const base = `Vibe ${minimumVibe} -> ${nextVibe} was refreshed automatically; no-inference preparation passed; hosted quality has not been re-run on this version.`;
    const report = { runs: [
      { role: 'subject', observed: { new_bundled_skills: ['vibe:release-notes', 'team:other', 'vibe:Bad'] } },
      { role: 'subject', observed: { new_bundled_skills: ['vibe:release-notes', 'vibe:changelog'] } },
      { role: 'control', observed: { new_bundled_skills: ['vibe:control-only'] } }
    ] };
    const skills = newBundledSkills(report);
    expect(skills).toEqual({ names: ['vibe:changelog', 'vibe:release-notes'], total: 2 });
    expect(refreshWarning('app-server', minimumVibe, nextVibe, undefined, skills)).toBe(`${base} Bundled Vibe skills new to this supervisor build, accepted by their built-in origin: vibe:changelog, vibe:release-notes.`);
    expect(newBundledSkills({ runs: [{ role: 'subject', observed: { new_bundled_skills: [] } }] })).toBeUndefined();
    expect(newBundledSkills({})).toBeUndefined();
  });

  it('turns the settings a failed refresh recorded into one sentence, and says nothing without them', () => {
    const change = settingsChange(['active_model', 'experimental_enable_model_catalog', 'tools'], ['active_model', 'enable_model_catalog', 'goal_mode', 'tools']);
    expect(settingsChangeNote('app-server', change)).toBe('Vibe settings new in this version: enable_model_catalog, goal_mode. Vibe settings no longer present: experimental_enable_model_catalog.');
    expect(settingsChangeNote('app-server', settingsChange(['a'], ['a', 'b']))).toBe('Vibe settings new in this version: b.');
    expect(settingsChangeNote('app-server', settingsChange(['a', 'b'], ['a']))).toBe('Vibe settings no longer present: b.');
    expect(settingsChangeNote('app-server', settingsChange([], Array.from({ length: 23 }, (_, index) => `key_${String(index).padStart(2, '0')}`)))).toMatch(/^Vibe settings new in this version: key_00, .*key_19 and 3 more\.$/);
    expect(settingsChangeNote('app-server', undefined)).toBeUndefined();
    expect(settingsChangeNote('app-server', {})).toBeUndefined();
  });

  it('reads the keys of the subject runs only, and none from a report without them', () => {
    expect(effectiveTopLevelKeys({ runs: [{ role: 'subject', observed: { effective_top_level_keys: ['b', 'a'] } }, { role: 'subject', observed: { effective_top_level_keys: ['c'] } }, { role: 'control', observed: { effective_top_level_keys: ['control_only'] } }] })).toEqual(['a', 'b', 'c']);
    expect(effectiveTopLevelKeys({ result: 'incomplete' })).toBeNull();
    expect(effectiveTopLevelKeys({ runs: [{ role: 'subject', observed: null }] })).toBeNull();
  });
});

describe('VSUP_PREPARING', () => {
  it('is documented as retryable', async () => {
    expect(REMEDIATION.VSUP_PREPARING).toMatch(/wait_seconds/);
    const doc = renderErrorsDoc(REMEDIATION);
    expect(doc).toMatch(/^\| `VSUP_PREPARING` \|.*\| yes \|$/m);
    expect(await readFile(errorsDocPath, 'utf8')).toBe(doc);
  });
});

describe('agy worker identity', () => {
  it('hashes the binary without launching it and reports no version', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'vsup-agy-identity-')));
    try {
      const marker = path.join(root, 'launched');
      const binary = path.join(root, 'agy');
      await writeFile(binary, `#!/bin/sh\ntouch "${marker}"\necho "agy 1.6.0"\n`, { mode: 0o755 });
      const backend = new AntigravityBackend({ ...DEFAULT_CONFIG, backend: 'antigravity', paths: { antigravity: binary }, experimental: { antigravity: true } });
      expect(await backend.workerIdentity()).toEqual({ version: null, digest: digest(await readFile(binary)) });
      await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe('runWorkerRefresh', () => {
  const assessments = (...steps: Awaited<ReturnType<WorkerRefreshPlan['assess']>>[]): WorkerRefreshPlan['assess'] => {
    let index = 0;
    return async () => steps[Math.min(index++, steps.length - 1)]!;
  };
  const lock = (): OwnerLock & { released: number } => {
    const value = { path: '/lock', token: 't', released: 0, release: async () => { value.released += 1; } };
    return value;
  };
  const manifest: PinManifest = { format: 1, version: nextVibe, record_sha256: 'e'.repeat(64), files: {} };
  const plan = (overrides: Partial<WorkerRefreshPlan> = {}): WorkerRefreshPlan => ({
    backend: 'app-server', config: { ...DEFAULT_CONFIG, paths: { vibePinManifest: '/nowhere/vibe-pin-manifest.json' } }, configPath: '/nowhere/config.toml', dataDir: '/nowhere',
    signal: new AbortController().signal, pinTarget: { executable: '/nowhere/vibe-app-server', manifestPath: '/nowhere/vibe-pin-manifest.json', minimumVersion: minimumVibe },
    workerVersion: async () => nextVibe, assess: assessments({ action: 'repin', facts: facts('passed') }, { action: 'prepare', facts: facts('stale', { changed: ['pin'] }) }), onStage: () => undefined, ...overrides
  });
  const dependencies = (overrides: Partial<WorkerRefreshDependencies> = {}): WorkerRefreshDependencies & { prepared: RunPreparationInput[] } => {
    const prepared: RunPreparationInput[] = [];
    return {
      prepared,
      acquireLock: async () => lock(),
      generatePinManifest: async () => manifest,
      replacePinManifest: async () => ({ previousVersion: minimumVibe, historyPath: '/nowhere/pin-history/old.json' }),
      runPreparation: async (input) => { prepared.push(input); return { status: 'passed', candidate_sha256: 'c'.repeat(64), hosted_acceptance: 'unverified', report_sha256: 'r'.repeat(64), report_path: '/nowhere/report.json', findings: [] }; },
      ...overrides
    };
  };

  it('re-pins but leaves the receipt alone when it is not one a refresh may renew', async () => {
    for (const after of [facts('passed'), facts('failed'), facts('stale', { changed: null })]) {
      const held = lock(); const deps = dependencies(); let replaced = 0;
      deps.replacePinManifest = async () => { replaced += 1; return { previousVersion: minimumVibe, historyPath: null }; };
      const decided = (observed: PreparationFacts, pinReason: string | null) => ({ action: decideRefresh({ backend: 'app-server', pinReason, facts: observed }), facts: observed });
      const outcome = await runWorkerRefresh(plan({ assess: assessments(decided(facts('passed'), 'manifest-version-mismatch'), decided(after, null)) }), held, deps);
      expect(outcome).toEqual({ kind: 'repinned', from: minimumVibe, to: nextVibe });
      expect(replaced).toBe(1);
      expect(deps.prepared).toEqual([]);
      expect(held.released).toBe(1);
    }
    const prepared = dependencies();
    const refreshable = facts('stale', { changed: ['pin'] });
    expect(await runWorkerRefresh(plan({ assess: assessments({ action: decideRefresh({ backend: 'app-server', pinReason: 'manifest-version-mismatch', facts: facts('passed') }), facts: facts('passed') }, { action: decideRefresh({ backend: 'app-server', pinReason: null, facts: refreshable }), facts: refreshable }) }), lock(), prepared)).toMatchObject({ kind: 'prepared', repinned: true });
    expect(refreshSummary('app-server', { kind: 'repinned', from: minimumVibe, to: nextVibe })).toBe(`Vibe ${minimumVibe} -> ${nextVibe}: re-pinned; the preparation receipt was left as it is`);
  });

  it('pins a manifest that does not exist yet, then prepares with the packaged script', async () => {
    const held = lock(); const deps = dependencies(); const stages: string[] = []; let written: PinManifest | undefined;
    deps.replacePinManifest = async (_path, pinned) => { written = pinned; return { previousVersion: null, historyPath: null }; };
    const decided = (observed: PreparationFacts, pinReason: string | null) => ({ action: decideRefresh({ backend: 'app-server', pinReason, facts: observed, earlierPinRecords: false }), facts: observed });
    const outcome = await runWorkerRefresh(plan({ assess: assessments(decided(facts('missing'), 'manifest-missing'), decided(facts('missing'), null)), onStage: (stage) => { stages.push(stage); } }), held, deps);
    expect(outcome).toMatchObject({ kind: 'prepared', passed: true, repinned: true, to: nextVibe });
    expect(outcome).not.toHaveProperty('from', expect.anything());
    expect(written).toEqual(manifest);
    expect(stages).toEqual(['pinning', 'preparing']);
    expect(deps.prepared).toHaveLength(1);
    expect(deps.prepared[0]).toMatchObject({ origin: 'automatic', kit: 'packaged' });
    expect(deps.prepared[0]!.conformanceScript).toBeUndefined();
    expect(deps.prepared[0]!.previousWorkerVersion).toBeUndefined();
    expect(held.released).toBe(1);
  });

  it('prepares a new build or a missing receipt without touching the pin', async () => {
    for (const observed of [facts('stale', { changed: ['candidate'] }), facts('missing')]) {
      let pinned = 0;
      const deps = dependencies({ generatePinManifest: async () => { pinned += 1; return manifest; } });
      const outcome = await runWorkerRefresh(plan({ assess: async () => ({ action: decideRefresh({ backend: 'app-server', pinReason: null, facts: observed }), facts: observed }) }), lock(), deps);
      expect(outcome).toMatchObject({ kind: 'prepared', repinned: false });
      expect(pinned).toBe(0);
      expect(deps.prepared[0]).toMatchObject({ origin: 'automatic', kit: 'packaged' });
    }
  });

  it('does not retry a finished failure for the same identity', async () => {
    const deps = dependencies();
    const failed = facts('failed');
    expect(await runWorkerRefresh(plan({ assess: async () => ({ action: decideRefresh({ backend: 'app-server', pinReason: null, facts: failed }), facts: failed }) }), lock(), deps)).toEqual({ kind: 'not_needed' });
    expect(deps.prepared).toEqual([]);
  });

  it('writes nothing and prepares nothing when a missing manifest cannot be pinned', async () => {
    for (const failure of [new PinCheckError('record-unhashed', 'RECORD lists files without a sha256 hash.', { unhashed: { paths: ['vibe/core.py'], total: 1 } }), new PinCheckError('record-hash-mismatch', 'Installed files differ from the hashes in RECORD.')]) {
      let replaced = 0;
      const deps = dependencies({ generatePinManifest: async () => { throw failure; }, replacePinManifest: async () => { replaced += 1; return { previousVersion: null, historyPath: null }; } });
      const outcome = await runWorkerRefresh(plan({ assess: async () => ({ action: decideRefresh({ backend: 'app-server', pinReason: 'manifest-missing', facts: facts('missing'), earlierPinRecords: false }), facts: facts('missing') }) }), lock(), deps);
      expect(outcome.kind).toMatch(/^(pin_failed|install_unsettled)$/);
      expect(replaced).toBe(0);
      expect(deps.prepared).toEqual([]);
    }
  });

  it('takes the previous version from the old receipt when it differs from the installed one', async () => {
    const deps = dependencies();
    await runWorkerRefresh(plan({ assess: async () => ({ action: 'prepare', facts: facts('stale', { changed: ['pin'], worker_version: '3.1.1', previous_worker_version: '3.0.9' }) }) }), lock(), deps);
    expect(deps.prepared[0]).toMatchObject({ previousWorkerVersion: '3.1.1' });
    const same = dependencies();
    await runWorkerRefresh(plan({ assess: async () => ({ action: 'prepare', facts: facts('failed', { interrupted: true, worker_version: nextVibe, previous_worker_version: minimumVibe }) }) }), lock(), same);
    expect(same.prepared[0]).toMatchObject({ previousWorkerVersion: minimumVibe });
  });

  it('hands on the settings change a failed preparation recorded, and adds nothing when there is none', async () => {
    const settings = settingsChange(['old_flag'], ['new_flag'])!;
    const failing = dependencies({ runPreparation: async () => ({ status: 'failed', candidate_sha256: 'c'.repeat(64), hosted_acceptance: 'unverified', report_sha256: 'r'.repeat(64), report_path: '/nowhere/report.json', findings: [{ code: 'readback-mismatch', message: 'runtime.issues: expected none' }], settings_change: settings }) });
    expect(await runWorkerRefresh(plan(), lock(), failing)).toMatchObject({ kind: 'prepared', passed: false, settings });
    expect(await runWorkerRefresh(plan(), lock(), dependencies())).not.toHaveProperty('settings');
  });

  it('re-pins, then prepares with the previous version and releases the lock', async () => {
    const held = lock(); const deps = dependencies(); const stages: string[] = [];
    const outcome = await runWorkerRefresh(plan({ onStage: (stage) => { stages.push(stage); } }), held, deps);
    expect(outcome).toMatchObject({ kind: 'prepared', passed: true, repinned: true, from: minimumVibe, to: nextVibe });
    expect(stages).toEqual(['pinning', 'preparing']);
    expect(deps.prepared[0]).toMatchObject({ origin: 'automatic', previousWorkerVersion: minimumVibe, stderr: 'ignore' });
    expect(held.released).toBe(1);
  });

  it('stops when the re-assessment under the lock finds nothing to do', async () => {
    const held = lock(); const deps = dependencies();
    expect(await runWorkerRefresh(plan({ assess: async () => ({ action: 'none', facts: facts('passed') }) }), held, deps)).toEqual({ kind: 'not_needed' });
    expect(deps.prepared).toEqual([]);
    expect(held.released).toBe(1);
  });

  it('reports an install that is still changing and writes nothing', async () => {
    for (const reason of ['dist-info-missing', 'dist-info-ambiguous', 'record-unreadable', 'record-hash-mismatch', 'file-missing'] as const) {
      let replaced = 0;
      const deps = dependencies({ generatePinManifest: async () => { throw new PinCheckError(reason, 'changing'); }, replacePinManifest: async () => { replaced += 1; return { previousVersion: null, historyPath: null }; } });
      expect(await runWorkerRefresh(plan(), lock(), deps)).toMatchObject({ kind: 'install_unsettled', reason });
      expect(replaced).toBe(0);
      expect(deps.prepared).toEqual([]);
    }
  });

  it('refuses a RECORD row without a hash instead of waiting for it, and names the row', async () => {
    const deps = dependencies({ generatePinManifest: async () => { throw new PinCheckError('record-unhashed', 'RECORD lists files without a sha256 hash.', { unhashed: { paths: ['vibe/core.py'], total: 1 } }); } });
    expect(await runWorkerRefresh(plan(), lock(), deps)).toMatchObject({ kind: 'pin_failed', error: { details: { reason: 'record-unhashed', unhashed: { paths: ['vibe/core.py'], total: 1 } } } });
    expect(deps.prepared).toEqual([]);
  });

  it('reports any other re-pin failure as a pin error', async () => {
    const deps = dependencies({ generatePinManifest: async () => { throw new PinCheckError('file-extra', 'Files exist that RECORD does not list.'); } });
    const outcome = await runWorkerRefresh(plan(), lock(), deps);
    expect(outcome).toMatchObject({ kind: 'pin_failed', error: { code: 'VSUP_VIBE_VERSION_UNSUPPORTED', details: { reason: 'file-extra' } } });
    expect(deps.prepared).toEqual([]);
  });

  it('carries the previous version of an interrupted run forward', async () => {
    const deps = dependencies();
    await runWorkerRefresh(plan({ assess: async () => ({ action: 'prepare', facts: facts('failed', { interrupted: true, origin: 'automatic', previous_worker_version: '3.1.1' }) }) }), lock(), deps);
    expect(deps.prepared[0]).toMatchObject({ previousWorkerVersion: '3.1.1' });
  });

  it('reports an abort as aborted and still releases the lock', async () => {
    const controller = new AbortController(); const held = lock();
    const deps = dependencies({ runPreparation: async () => { controller.abort(); throw controller.signal.reason; } });
    expect(await runWorkerRefresh(plan({ signal: controller.signal, assess: async () => ({ action: 'prepare', facts: facts('stale', { changed: ['policy'] }) }) }), held, deps)).toEqual({ kind: 'aborted' });
    expect(held.released).toBe(1);
  });

  it('turns an unexpected failure into an error without a path in the summary', async () => {
    const deps = dependencies({ replacePinManifest: async () => { throw new Error('EACCES: /secret/place'); } });
    const outcome = await runWorkerRefresh(plan(), lock(), deps);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'VSUP_INTERNAL' } });
    expect(refreshSummary('app-server', outcome)).not.toContain('/secret');
    expect(supervisorError('VSUP_PREPARING', 'x').remediation).toBe(REMEDIATION.VSUP_PREPARING);
  });
});
