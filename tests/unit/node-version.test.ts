import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MINIMUM_NODE, nodeVersionAtLeast } from '../../src/runtime/node-version.js';
import { nodeRuntimeCheck } from '../../src/diagnostics/doctor.js';

describe('minimum Node engine check', () => {
  it('compares across patch, minor and major versions', () => {
    expect(nodeVersionAtLeast('24.23.9', '24.24.0')).toBe(false);
    expect(nodeVersionAtLeast('24.24.0', '24.24')).toBe(true);
    expect(nodeVersionAtLeast('24.23.9', '24.24')).toBe(false);
    expect(nodeVersionAtLeast('24.24.0', '24.24.0')).toBe(true);
    expect(nodeVersionAtLeast('24.24.1', '24.24.0')).toBe(true);
    expect(nodeVersionAtLeast('26.0.0', '24.24.0')).toBe(true);
    expect(nodeVersionAtLeast('20.19.0', '24.24.0')).toBe(false);
  });

  it('rejects malformed version strings rather than treating them as supported', () => {
    expect(nodeVersionAtLeast('24.24', '24.24.0')).toBe(false);
    expect(nodeVersionAtLeast('unknown', '24.24.0')).toBe(false);
  });

  it('declares one minimum in the source and in the package', () => {
    const engines = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { engines: { node: string } }).engines;
    expect(engines.node).toBe(`>=${MINIMUM_NODE}`);
  });

  it('makes doctor refuse Node 20 and accept the minimum and newer', () => {
    expect(nodeRuntimeCheck('24.22.1').ok).toBe(false);
    expect(nodeRuntimeCheck('20.19.0')).toMatchObject({ ok: false, message: `Node.js ${MINIMUM_NODE} or newer is required.` });
    expect(nodeRuntimeCheck(MINIMUM_NODE)).toMatchObject({ ok: true, message: `Supported Node.js runtime (${MINIMUM_NODE} or newer).` });
    expect(nodeRuntimeCheck('26.14.0').ok).toBe(true);
  });
});
