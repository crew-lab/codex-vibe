import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { BackendCallbacks, BackendRunHandle, BackendStartResult, StartRunInput, SupervisorBackend } from "../../src/contracts.js";
import { loadConfig } from "../../src/config/config.js";
import { selectedConfigPolicy } from "../../src/config/policy.js";
import { RunManager } from "../../src/core/run-manager.js";

const exec = promisify(execFile);
const canonicalTmp = await realpath(tmpdir());
const scratch: string[] = [];
const managers: RunManager[] = [];

afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.shutdown().catch(() => undefined)));
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

class IdleBackend implements SupervisorBackend {
  readonly kind = "app-server" as const;
  starts = 0;
  async probe() { return { available: true, backend: this.kind }; }
  async start(input: StartRunInput, _callbacks: BackendCallbacks): Promise<BackendStartResult> {
    this.starts += 1;
    const handle: BackendRunHandle = { runId: input.runId, backend: this.kind, opaque: {} };
    return { handle, initialState: "running" };
  }
  async cancel() {}
  async close() {}
}

async function sandbox() {
  const parent = await mkdtemp(path.join(canonicalTmp, "vsup-readiness-start-")); scratch.push(parent);
  const alpha = path.join(parent, "alpha");
  await mkdir(alpha, { recursive: true });
  await writeFile(path.join(alpha, "a.txt"), "one\n");
  await exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "init", "-q"], { cwd: alpha });
  await exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "add", "a.txt"], { cwd: alpha });
  await exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-qm", "init"], { cwd: alpha });
  const settings = path.join(parent, "settings"); await mkdir(settings, { mode: 0o700 });
  const configPath = path.join(settings, "config.toml");
  await writeFile(configPath, `version = 1\nallowed_workspace_roots = [${JSON.stringify(alpha)}]\npaths = { vibe_pin_manifest = "/unused/vibe-pin-manifest.json" }\n`, { mode: 0o600 });
  const data = path.join(parent, "data"); await mkdir(data, { mode: 0o700 });
  return { alpha, configPath, data };
}

describe("readiness points straight at the start", () => {
  it("carries no task authorize command and tells the coordinator to start with the request and the receipt", async () => {
    const box = await sandbox();
    const backend = new IdleBackend();
    const manager = new RunManager(await loadConfig({ configPath: box.configPath }), box.data, [backend], undefined, { policy: selectedConfigPolicy(box.configPath) });
    managers.push(manager);
    await manager.initialize();
    const report = await manager.status({ workspace: box.alpha, operation: "review" }) as Record<string, unknown> & { readiness_receipt?: string; next_action: string };
    expect(report).not.toHaveProperty("task_authorize");
    expect(JSON.stringify(report)).not.toContain("task authorize");
    expect(report.eligible, JSON.stringify(report.blockers)).toBe(true);
    expect(report.next_action).toBe("Start the review with the request and readiness_receipt before receipt_expires_at on this same connection. The receipt proves preparation only; it does not guarantee provider availability.");
    const started = await manager.reviewStart({ task: "Read only a.txt.", cwd: box.alpha, readiness_receipt: report.readiness_receipt! });
    expect(started.run_id).toEqual(expect.any(String));
  });
});
