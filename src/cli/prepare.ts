import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { z } from 'zod';
import { loadResolvedConfig } from '../config/config.js';
import { isOwnerLockContention } from '../core/owner-lock.js';
import { candidateIdentity, packageRoot, preparationIdentity } from '../preparation/evidence.js';
import { acquirePreparationLock, preparationRunningMessage } from '../preparation/lock.js';
import { runPreparation, type PreparationResult } from '../preparation/run.js';
import { digest } from '../acceptance/schema.js';
export { failingFindings, type ReportedFinding } from '../preparation/run.js';
const manifestSchema = z.object({schema_version:z.literal(1),version:z.string(),candidate_sha256:z.string().regex(/^[a-f0-9]{64}$/),script_sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const PREPARE_USAGE = 'Usage: prepare check --config <file> [--kit <directory>]';
export interface PrepareArguments { configPath: string; kitDirectory?: string | undefined }
export function parsePrepareArguments(args: string[]): PrepareArguments {
  if(args[0] !== 'check') throw new Error(PREPARE_USAGE);
  const values = new Map<string,string>();
  for(let i=1;i<args.length;i+=2){ const key=args[i]!;const value=args[i+1];if(!['--kit','--config'].includes(key)||!value||values.has(key))throw new Error(`Invalid preparation arguments. ${PREPARE_USAGE}`);values.set(key,value); }
  const configPath = values.get('--config');
  if(!configPath)throw new Error(`A config is required. ${PREPARE_USAGE}`);
  return { configPath, ...(values.has('--kit') ? { kitDirectory: values.get('--kit')! } : {}) };
}
async function verifiedKitScript(kitDirectory: string): Promise<string> {
  const candidate=await candidateIdentity();
  const kit=await realpath(kitDirectory);
  const manifest=manifestSchema.parse(JSON.parse(await readFile(path.join(kit,'manifest.json'),'utf8')));
  const script=path.join(kit,'v2-conformance-check.mjs');
  const scriptHash=digest(await readFile(script));
  if(manifest.candidate_sha256!==candidate || scriptHash!==manifest.script_sha256 || scriptHash!==digest(await readFile(path.join(packageRoot,'scripts/v2-conformance-check.mjs'))))throw new Error('Preparation kit does not match installed candidate');
  return script;
}
export async function prepareCommand(args: string[]): Promise<PreparationResult> {
  const { configPath, kitDirectory } = parsePrepareArguments(args);
  const script = kitDirectory === undefined ? undefined : await verifiedKitScript(kitDirectory);
  const preliminary=await loadResolvedConfig({configPath,requirePinManifest:false});
  const antigravity = preliminary.config.backend === 'antigravity';
  const resolved = antigravity ? preliminary : await loadResolvedConfig({configPath,requirePinManifest:true});
  const requirePinManifest = !antigravity;
  const beforeFinalReceipt = async (written: { identity: string; candidate: string }): Promise<void> => {
    const current = await loadResolvedConfig({ configPath: resolved.configPath, requirePinManifest });
    const changed = antigravity
      ? await preparationIdentity(current.config, written.candidate) !== await preparationIdentity(resolved.config, written.candidate)
      : await preparationIdentity(current.config) !== written.identity;
    if (changed) throw new Error('Candidate or configuration changed during check');
  };
  const lock = await acquirePreparationLock(resolved.config, resolved.dataDir).catch((error: unknown) => {
    throw isOwnerLockContention(error) ? new Error(preparationRunningMessage(error)) : error;
  });
  try {
    return await runPreparation({ config: resolved.config, configPath: resolved.configPath, dataDir: resolved.dataDir, stderr: 'inherit', kit: script === undefined ? 'packaged' : 'verified', ...(script === undefined ? {} : { conformanceScript: script }), beforeFinalReceipt });
  } finally { await lock.release(); }
}
