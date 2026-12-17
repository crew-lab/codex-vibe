import { afterEach, describe, expect, it } from 'vitest';
import { chmod, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_CONFIG } from '../unit/support/test-config.js';
import { runDoctor } from '../../src/diagnostics/doctor.js';
import { makeFakeVibeEnvironment } from '../unit/support/fake-vibe-environment.js';

const dirs: string[] = [];
const savedCwd = process.cwd();
const savedPath = process.env.PATH;
const savedHome = process.env.VIBE_SUPERVISOR_HOME;

afterEach(async () => {
  process.chdir(savedCwd);
  if (savedHome === undefined) delete process.env.VIBE_SUPERVISOR_HOME; else process.env.VIBE_SUPERVISOR_HOME = savedHome;
  if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath;
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(await realpath(os.tmpdir()), 'vsup-doctor-lookup-')));
  dirs.push(dir);
  process.env.VIBE_SUPERVISOR_HOME = path.join(dir, 'data');
  return dir;
}

async function marker(dir: string, name: string): Promise<string> {
  const file = path.join(dir, name);
  const hit = path.join(dir, `${name}.hit`);
  await writeFile(file, `#!/bin/sh\necho hit > ${JSON.stringify(hit)}\n`);
  await chmod(file, 0o755);
  return hit;
}

function vibeCheck(report: Awaited<ReturnType<typeof runDoctor>>) {
  return report.checks.find((check) => check.name === 'vibe');
}

describe('doctor executable lookup', () => {
  it('never resolves a bare configured name against the current directory', async () => {
    const dir = await tempDir();
    const empty = path.join(dir, 'empty'); await mkdir(empty);
    const hit = await marker(dir, 'vibe');
    const appServerHit = await marker(dir, 'vibe-app-server');
    process.chdir(dir);
    process.env.PATH = empty;
    const report = await runDoctor({ ...TEST_CONFIG, paths: { vibe: 'vibe', vibePinManifest: '/unused/manifest.json' } });
    expect(vibeCheck(report)).toMatchObject({ ok: false });
    expect(vibeCheck(report)?.message).not.toContain(dir);
    expect(existsSync(hit)).toBe(false);
    expect(existsSync(appServerHit)).toBe(false);
  });

  it('resolves a bare configured name through PATH and verifies the sibling vibe-app-server without executing it', async () => {
    const dir = await tempDir();
    const bin = path.join(dir, 'bin'); await mkdir(bin);
    const vibeHit = await marker(bin, 'vibe');
    const appServerHit = await marker(bin, 'vibe-app-server');
    process.env.PATH = bin;
    const report = await runDoctor({ ...TEST_CONFIG, paths: { vibe: 'vibe', vibePinManifest: path.join(dir, 'absent-manifest.json') } });
    expect(vibeCheck(report)).toMatchObject({ ok: false, message: expect.stringContaining(path.join(bin, 'vibe-app-server')) });
    expect(existsSync(vibeHit)).toBe(false);
    expect(existsSync(appServerHit)).toBe(false);
  });

  it('uses an absolute configured path directly and never executes it', async () => {
    const dir = await tempDir();
    const vibeHit = await marker(dir, 'vibe');
    const appServerHit = await marker(dir, 'vibe-app-server');
    const report = await runDoctor({ ...TEST_CONFIG, paths: { vibe: path.join(dir, 'vibe'), vibePinManifest: path.join(dir, 'absent-manifest.json') } });
    expect(vibeCheck(report)).toMatchObject({ ok: false, message: expect.stringContaining(path.join(dir, 'vibe-app-server')) });
    expect(existsSync(vibeHit)).toBe(false);
    expect(existsSync(appServerHit)).toBe(false);
  });

  it('accepts a home-relative workspace root', async () => {
    const dir = await tempDir();
    const home = path.join(dir, 'home'); await mkdir(path.join(home, 'project'), { recursive: true });
    const savedHomeVar = process.env.HOME;
    process.env.HOME = home;
    try {
      const report = await runDoctor({ ...TEST_CONFIG, allowedWorkspaceRoots: ['~/project'], paths: { vibe: 'vibe', vibePinManifest: '/unused/manifest.json' } });
      expect(report.checks.find((check) => check.name === 'workspace-roots')).toMatchObject({ ok: true, message: expect.stringContaining('1/1') });
    } finally { if (savedHomeVar === undefined) delete process.env.HOME; else process.env.HOME = savedHomeVar; }
  });
});

describe('doctor on a fresh install without a pin manifest', () => {
  async function freshInstall() {
    const dir = await tempDir();
    const data = path.join(dir, 'data'); await mkdir(data, { mode: 0o700 });
    const workspace = path.join(dir, 'work'); await mkdir(workspace);
    const fake = await makeFakeVibeEnvironment(dir);
    const manifest = path.join(data, 'vibe-pin-manifest.json');
    const config = { ...TEST_CONFIG, allowedWorkspaceRoots: [workspace], paths: { vibe: fake.vibeShim, vibePinManifest: manifest } };
    return { data, manifest, config, site: fake.site };
  }

  it('warns and passes when no earlier pin record exists', async () => {
    const box = await freshInstall();
    const report = await runDoctor(box.config, { dataDir: box.data, configPath: path.join(box.data, 'config.toml') }, { codex: { skip: true } });
    expect(vibeCheck(report)).toMatchObject({ ok: true, status: 'warning', message: expect.stringContaining('first readiness check writes it') });
    expect(report.ok).toBe(true);
  });

  it('fails when an installed file differs from its RECORD hash, since readiness could not write the pin', async () => {
    const box = await freshInstall();
    await writeFile(path.join(box.site, 'vibe', '__init__.py'), '__version__ = "changed"\n');
    const report = await runDoctor(box.config, { dataDir: box.data, configPath: path.join(box.data, 'config.toml') }, { codex: { skip: true } });
    expect(vibeCheck(report)).toMatchObject({ ok: false, message: expect.stringContaining('the first readiness check cannot write one') });
    expect(report.ok).toBe(false);
  });

  it('fails when a preparation receipt remains beside the missing manifest', async () => {
    const box = await freshInstall();
    await writeFile(path.join(box.data, 'preparation-receipt.json'), '{}');
    const report = await runDoctor(box.config, { dataDir: box.data, configPath: path.join(box.data, 'config.toml') }, { codex: { skip: true } });
    expect(vibeCheck(report)).toMatchObject({ ok: false, message: expect.stringContaining('does not exist') });
    expect(report.ok).toBe(false);
  });

  it('fails when pin history remains beside the missing manifest', async () => {
    const box = await freshInstall();
    await mkdir(path.join(box.data, 'pin-history'));
    const report = await runDoctor(box.config, { dataDir: box.data, configPath: path.join(box.data, 'config.toml') }, { codex: { skip: true } });
    expect(vibeCheck(report)).toMatchObject({ ok: false, message: expect.stringContaining('does not exist') });
    expect(report.ok).toBe(false);
  });
});
