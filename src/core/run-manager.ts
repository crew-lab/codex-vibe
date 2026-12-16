import { captureVerification, verifySaved } from "../acceptance/verify.js";
import { canonical, contractDigest, digest, verificationSummary, type AcceptanceContract, type AssessmentInput } from "../acceptance/schema.js";
import { readOwnedFile } from "../reporting/private-files.js";
import { createHash, randomUUID } from "node:crypto";
import { open, readFile, readdir, realpath, rename, rm, lstat, stat, unlink } from "node:fs/promises";
import path from "node:path";
import type {
  AdmissionStage, ApprovalLedgerSnapshot, BackendAdmission, BackendCallbacks, BackendKind, ExclusionScope, BackendRunHandle, BackendStateUpdate,
  ReviewStartToolInput, EditStartToolInput, StatusToolInput,
  ResultToolInput, WaitOptions, CloseToolInput, StartRunInput, RunLimits, RunMode, RunRecord, RunState, SupervisorBackend,
  ReviewIntegrity, RuntimeCheck, SupervisorConfig, SupervisorError, SupervisorErrorCode, SupervisorEvent,
  FindingsArtifact, ContextReads
} from "../contracts.js";
import { APP_VERSION } from "../version.js";
import { REASON_REMEDIATION, SCHEMA_VERSION, supervisorError } from "../contracts.js";
import { closeSchema, dispatchRequestSchemas, editStartSchema, resultSchema, reviewStartSchema, statusSchema } from "../mcp/schemas.js";
import { atomicWriteJson, sanitizeForPersistence } from "../persistence/atomic.js";
import { readNdjsonRecovering } from "../persistence/ndjson.js";
import { EventLog } from "../persistence/event-log.js";
import { asStorageError, storageErrorDetails } from "../persistence/storage-error.js";
import { describeFailure, reportBackgroundFailure, writeDiagnostic } from "../diagnostics/background.js";
import { WorkspacePathError, createPrivateDir, expandHome, resolveAdmittedWorkspace, resolveCanonicalRoot, resolveContextFile, isPathWithinRoot } from "../security/paths.js";
import { excludedWithinWorkspace, exclusionScopesForWorkspace } from "./exclusions.js";
import { redactSecrets } from "../security/redaction.js";
import { assertNotSupervisorChild } from "../security/environment.js";
import { createDetachedWorktree, exportDirtySnapshot, GitOperationError, removeVerifiedWorktree, resolveBaseCommit, resolveGitRoot } from "../git/worktree.js";
import { fixedPolicy, readCurrentPolicy } from "../config/policy.js";
import type { CurrentPolicy, PolicySource } from "../config/policy.js";
import { ReadinessReceipts, receiptMismatch, receiptRejected } from "./readiness-receipt.js";
import type { OpenedReceipt } from "./readiness-receipt.js";
import { assertNoProjectAntigravityExtensions, assertNoProjectVibeExtensions, assertSimpleGlobRoot } from "../security/workspace-guard.js";
import { PRIVATE_DIRECTORY_NAMES } from "../backends/app-server/session-config.js";
import { PinCheckError } from "../backends/app-server/pin.js";
import { sessionModel } from "../backends/app-server/model.js";
import { turnBackstop } from "../backends/app-server/usage.js";
import { NO_FINAL_MESSAGE_WARNING } from "../backends/app-server/outcome.js";
import { approvalsToWire, eventFromWire, eventToWire, integrityToWire, runFromWire, runToWire, usageToWire } from "./serialization.js";
import { assertTransition, isTerminal } from "./run-state.js";
import { canonicalBudgets, checkBudgetAdmission } from "./usage-ledger.js";
import { changedSinceSnapshot, parseManifest, serializeManifest, snapshotWorkspace } from "./workspace-snapshot.js";
import type { ManifestEntry, WorkspaceSnapshot } from "./workspace-snapshot.js";
import { extractFindingsJsonBlock, validateFindings } from "./findings.js";
import { workspaceAnchors } from "../security/globs.js";
import { acquireOwnerLock, isOwnerLockContention } from "./owner-lock.js";
import type { OwnerLock } from "./owner-lock.js";
import { DispatchGrants, registrationStorageError } from "./dispatch-grants.js";
import { bindingMismatchError, dispatchBinding, type DispatchBinding } from "./dispatch-binding.js";
import { candidateEntrypoint, taskAuthorizeCommand } from "./dispatch-command.js";
import { candidateIdentity, type NewBundledSkills, type PreparationFacts, type PreparationStatus, type SettingsChange } from "../preparation/evidence.js";
import { inspectPreparationLock } from "../preparation/lock.js";
import { agyBinaryChangedWithoutVersion, decideRefresh, defaultWorkerRefreshDependencies, hasEarlierPinRecords, installIdentity, isUnsettledReadinessPinReason, pinFileLists, refreshHold, refreshSummary, refreshWarning, runWorkerRefresh, settingsChangeNote, workerDisplayName, workerUnreadableAfterRunWarning, workerUpdatedDuringRunWarning, type RefreshAction, type RefreshHold, type RefreshOutcome, type RefreshStage, type WorkerRefreshDependencies } from "../preparation/worker-refresh.js";
import { verifyTaskInputs, taskInputManifestSchema, type TaskInputManifest } from "../preparation/task-inputs.js";

function assertPreparedManifestScope(manifest: TaskInputManifest, contract: AcceptanceContract | undefined): void {
  if (!contract || manifest.contract_sha256 !== contractDigest(contract) || manifest.allowed_output_paths.some((relative) => !contract.allowed_changed_paths.includes(relative))) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared inputs do not bind the frozen acceptance contract and output scope.", { role: "prepared_inputs", reason: "scope" });
  if (manifest.files.some((file) => file.provenance !== "committed" && manifest.allowed_output_paths.includes(file.path))) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared input overlaps an editable output with dirty source bytes; re-prepare from the worker base or select read-only context files.", { role: "prepared_inputs", reason: "dirty_output" });
}

interface Runtime {
  record: RunRecord;
  directory: string;
  task: string;
  contextFiles: string[];
  handle?: BackendRunHandle;
  closedHandles: Set<BackendRunHandle>;
  starting?: Promise<unknown>;
  backend?: SupervisorBackend;
  events: SupervisorEvent[];
  eventSeq: number;
  eventBytes: number;
  eventLog?: EventLog;
  loading?: Promise<void> | undefined;
  transcript: string;
  serial: Promise<void>;
  timer?: NodeJS.Timeout;
  deadlineAt?: number;
  slot: boolean;
  cancelRequested: boolean;
  started: boolean;
  promptSent?: boolean;
  eventsDropped?: boolean;
  sourceSnapshot?: string;
  sourceManifest?: Map<string, ManifestEntry>;
  snapshotFailed?: boolean;
  verifiedPatch?: { patchPath: string; sha256: string };
  baseRef?: string;
  progressTimer?: NodeJS.Timeout;
  progressArmedAt?: number;
  lastActivity?: { at: number; kind: string };
  transcriptOverflow: boolean;
  requestedOutcome?: RequestedOutcome;
  approvals?: ApprovalLedgerSnapshot;
  storageDegraded?: { code: string; directory: string };
  storageHealed?: { meta: boolean; event: boolean };
  reportedEventFailures?: Set<string>;
  manifestWrite?: Promise<void>;
  logUnavailable?: { kind: "content" | "filesystem"; reason: string; code?: string };
  persistChain: Promise<void>;
  closeChain: Promise<void>;
  preparedInputDirectory?: string;
  dispatchBinding?: DispatchBinding;
  waiters: Set<() => void>;
  refreshWarning?: string;
  providerRetry?: ProviderRetry;
  providerRetrySeen?: ProviderRetry;
  modelAnswered?: boolean;
}

interface ProviderRetry { category: string; detail?: string }
const MAX_PROVIDER_TEXT = 200;
interface ProviderRefusal { model: string; at: string; message: string }

type SettleOutcome = { state: "completed" | "failed" | "cancelled"; error?: SupervisorError };
type RequestedOutcome = { state: "failed" | "cancelled"; error?: SupervisorError };

type StartResult = {
  supervisor_version: string | null;
  run_id: string;
  policy_revision: string;
  state: RunState;
  backend: BackendKind;
  mode: RunMode;
  source_workspace: string;
  worker_workspace: string;
  created_at: string;
  next_action: string;
  base_ref?: string;
  error?: SupervisorError;
  result?: Record<string, unknown>;
};

const DEFAULT_BACKEND_KIND: BackendKind = "app-server";
const START_ENVELOPE_RESERVE_CHARS = 1500;
const STATUS_RESULT_RESERVE_CHARS = 100;
const MAX_META_BYTES = 1_048_576;
const MAX_MANIFEST_BYTES = 192 * 1024 * 1024;
const LAUNCH_MANIFEST_FILE = "launch-manifest.json";
const APPROVALS_FILE = "approvals.json";
const MAX_INLINE_TRANSCRIPT = 32_768;
const COMPACT_TRANSCRIPT_CHARS = 4000;
const COMPACT_PATCH_BYTES = 4000;
const COMPACT_DIFF_STAT_CHARS = 2000;
const COMPACT_CHANGED_FILES = 50;
const COORDINATOR_ACTION_STATES: ReadonlySet<RunState> = new Set<RunState>(["awaiting_validation", "completed", "failed", "cancelled", "closed"]);
const SETTLED_RESULT_STATES: ReadonlySet<RunState> = new Set<RunState>(["awaiting_validation", "completed", "failed", "cancelled"]);
const DAY_MS = 86_400_000;
const RETENTION_FIRST_DELAY_MS = 5000;
const RETENTION_INTERVAL_MS = DAY_MS;
const SHUTDOWN_DEADLINE_MS = 10_000;
const SHUTDOWN_TERMINATE_MS = 10_000;
const SHUTDOWN_START_DRAIN_MS = 180_000;
const BACKEND_RELEASE_DEADLINE_MS = 7_500;
const START_PREPARATION_DEADLINE_MS = 30_000;
const RECOVERY_WORKER_WINDOW_MS = 6000;
const RECOVERY_REAPER_DEADLINE_SLACK_MS = 15_000 + START_PREPARATION_DEADLINE_MS;
const CLEANABLE_STATES: ReadonlySet<RunState> = new Set<RunState>(["failed", "cancelled", "closed"]);
const STATUS_TEXT_EVENT_TYPES: ReadonlySet<string> = new Set(["diagnostic", "review_integrity", "timeout", "permission_denied_by_policy"]);
const STATUS_TEXT_CHARS = 400;
const MAX_RETAINED_REASON_CHARS = 400;
const DEFAULT_REMEDIATION = "Inspect the run status and supervisor diagnostics, then retry if safe.";
const REFRESH_RETRY_SECONDS = 30;
const UNSETTLED_RETRY_SECONDS = 15;
const UNSETTLED_LIMIT_MS = 120_000;
const BOOT_BUILD_ATTEMPTS = 3;
const BOOT_BUILD_RETRY_MS = 200;
const UNKNOWN_BUILD_WARNING = "The identity of the running supervisor build could not be read when this server started, so a replaced build cannot be detected and expected_candidate cannot match; restart the server to restore the check.";
const LOCK_POLL_MS = 500;
const INSTALL_POLL_MS = 1000;
const WORKER_IDENTITY_DEADLINE_MS = 5000;
const MAX_BLOCKER_FINDINGS = 5;
const PIN_FAILURE_MEMORY_MS = 60_000;
const PIN_RECHECK_NOTE = "Kept for 60 seconds, or until the installed version or its RECORD changes; the next readiness check after that re-pins again, so fixing the files needs no restart.";
const START_UNSETTLED_HINT = "The worker install is incomplete. A readiness check (vibe_status with workspace and operation) reports whether it is still updating or looks damaged; check readiness before starting again.";
const START_REFRESH_HINT = "A readiness check (vibe_status with workspace and operation) writes the worker pin and runs the no-inference preparation when they are due; check readiness, then start again. If readiness cannot do it, run `vibe-supervisor prepare check --config <the server's configuration>`; readiness gives the exact command in prepare_check when the configuration path is known.";

export interface RunManagerOptions {
  policy?: PolicySource;
  sessionId?: string;
  recoveryWorkerWindowMs?: number;
  preparationDataDir?: string;
  usageDataDir?: string;
  buildIdentity?: () => Promise<string>;
  workerRefresh?: Partial<WorkerRefreshDependencies>;
  now?: () => number;
}

interface ActiveRefresh {
  backend: BackendKind;
  action: RefreshAction;
  stage: "pinning" | "preparing";
  from?: string | undefined;
  to?: string | undefined;
  startedAt: string;
  controller: AbortController;
  done: Promise<void>;
  recheck: boolean;
}

interface ReadinessEvaluation {
  body: Record<string, unknown>;
  waitFor?: ReadinessWait;
}

type ReadinessWait = "refresh" | "lock" | "install";

type StartOptions = {
  authorizationId: string;
  attemptId: string;
  maxTurns: number;
  timeoutSeconds: number;
  contextFiles?: string[];
  output?: "text" | "findings";
  baseRef?: string;
  readinessReceipt?: string;
  acceptanceContract?: AcceptanceContract;
  preparedInputs?: { directory: string; manifestSha256: string };
  allowedWritePaths?: string[];
};

export class RunManager {
  private readonly runRoot: string;
  private readonly backends = new Map<BackendKind, SupervisorBackend>();
  private readonly runs = new Map<string, Runtime>();
  private readonly persisted = new Map<string, RunRecord>();
  private initializePromise: Promise<void> | undefined;
  private ownerLock: OwnerLock | undefined;
  private initialized = false;
  private stopping = false;
  private activeSlots = 0;
  private readonly startPreparations = new Set<Promise<void>>();
  private retentionTimer: NodeJS.Timeout | undefined;
  private terminationRetryTimer: NodeJS.Timeout | undefined;
  private retentionRun: Promise<void> = Promise.resolve();
  private shutdownDrain: Promise<void> | undefined;
  private readonly unverifiedWorktrees = new Map<string, string>();
  private readonly unreadableRecords = new Set<string>();
  private readonly policy: PolicySource;
  private readonly preparationDataDir: string | undefined;
  private readonly usageDataDir: string;
  private readonly sessionId: string | undefined;
  private readonly recoveryWorkerWindowMs: number;
  private workerWindowEndsAt: number | undefined;
  private readonly receipts = new ReadinessReceipts();
  private readonly buildIdentity: () => Promise<string>;
  private bootBuild: string | undefined;
  private readonly refreshDependencies: WorkerRefreshDependencies;
  private workerRefresh: ActiveRefresh | undefined;
  private lastRefresh: { outcome: RefreshOutcome; reported: boolean; at: number; action: RefreshAction } | undefined;
  private providerRefusal: ProviderRefusal | undefined;
  private readonly retriedRequests = new Map<string, string>();
  private pinFailure: { identity: string; error: SupervisorError; at: number } | undefined;
  private unsettled: { reason: string; identity: string | null; files: Record<string, unknown>; since: number; checkedAt: number; seenAt: number } | undefined;
  private readonly now: () => number;

  constructor(private readonly config: SupervisorConfig, private readonly dataDir: string, backends: readonly SupervisorBackend[] = [], preAcquiredLock?: OwnerLock, options: RunManagerOptions = {}) {
    this.ownerLock = preAcquiredLock;
    this.policy = options.policy ?? fixedPolicy(config);
    this.preparationDataDir = options.preparationDataDir ?? (this.policy.configPath ? path.dirname(this.policy.configPath) : path.resolve(dataDir));
    this.usageDataDir = path.resolve(options.usageDataDir ?? dataDir);
    this.sessionId = options.sessionId;
    this.recoveryWorkerWindowMs = options.recoveryWorkerWindowMs ?? RECOVERY_WORKER_WINDOW_MS;
    this.buildIdentity = options.buildIdentity ?? (() => candidateIdentity());
    this.now = options.now ?? Date.now;
    this.refreshDependencies = { ...defaultWorkerRefreshDependencies, ...options.workerRefresh };
    this.runRoot = path.join(path.resolve(dataDir), "runs");
    for (const backend of backends) this.backends.set(backend.kind, backend);
  }

  private get activeBackendKind(): BackendKind {
    return this.config.backend ?? DEFAULT_BACKEND_KIND;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.stopping) throw codedError("VSUP_INVALID_STATE", "The supervisor is shutting down.");
    if (this.initializePromise) return this.initializePromise;
    this.initializePromise = this.initializeInternal();
    try { await this.initializePromise; }
    catch (error) { this.initializePromise = undefined; await this.releaseOwnerLock(); throw error; }
  }

  private async initializeInternal(): Promise<void> {
    assertNotSupervisorChild();
    await createPrivateDir(this.dataDir);
    await createPrivateDir(this.runRoot);
    this.ownerLock ??= await acquireOwnerLock(this.dataDir);
    this.bootBuild = await this.bootBuildIdentity();
    if (this.backends.size === 0) await this.loadDefaultBackends();
    const entries = await readdir(this.runRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !UUID_V4.test(entry.name)) continue;
      const directory = path.join(this.runRoot, entry.name);
      try {
        const file = path.join(directory, "meta.json");
        const info = await lstat(file);
        if (info.isSymbolicLink() || !info.isFile() || info.size > MAX_META_BYTES) continue;
        const raw = JSON.parse(await readFile(file, "utf8"));
        const record = runFromWire(raw);
        if (record.runId !== entry.name || !isPathWithinRoot(this.runRoot, path.resolve(directory))) continue;
        const runtime = this.makeRuntime(record, directory, "", [], true);
        if (record.workspaceSnapshotSha256) runtime.sourceSnapshot = record.workspaceSnapshotSha256;
        if (isTerminal(record.state)) {
          this.runs.set(record.runId, runtime); this.persisted.set(record.runId, record); continue;
        }
        if (record.state === "completed") {
          const completedBackend = this.backends.get(record.backend);
          if (completedBackend) runtime.backend = completedBackend;
          this.runs.set(record.runId, runtime); continue;
        }
        const backend = this.backends.get(record.backend);
        if (backend) runtime.backend = backend;
        this.runs.set(record.runId, runtime);
        await this.settleRecovered(runtime);
        if (isTerminal(runtime.record.state)) this.persisted.set(record.runId, runtime.record);
      } catch {}
    }
    this.initialized = true;
  }

  async reviewStart(value: ReviewStartToolInput, wait?: WaitOptions): Promise<StartResult> {
    const input = parseInput(reviewStartSchema, value);
    const started = await this.start("review", input.task, input.cwd, {
      authorizationId: input.authorization_id, attemptId: input.attempt_id,
      maxTurns: input.max_turns ?? this.config.limits.maxTurnsReview, timeoutSeconds: input.timeout_seconds ?? this.config.limits.reviewTimeoutSeconds,
      contextFiles: input.context_files, output: input.output, ...(input.readiness_receipt === undefined ? {} : { readinessReceipt: input.readiness_receipt })
    });
    return this.awaitStartOutcome(started, input.wait_seconds, wait?.signal);
  }

  async editStart(value: EditStartToolInput, wait?: WaitOptions): Promise<StartResult> {
    const input = parseInput(editStartSchema, value);
    if (input.prepared_inputs && this.activeBackendKind !== "app-server") throw codedError("VSUP_INVALID_STATE", "Prepared task inputs are supported only by the app-server backend.");
    if (input.prepared_inputs && !input.acceptance_contract) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared inputs require an acceptance_contract to bind their output scope before dispatch.");
    const started = await this.start("edit", input.task, input.cwd, {
      authorizationId: input.authorization_id, attemptId: input.attempt_id,
      maxTurns: input.max_turns ?? this.config.limits.maxTurnsEdit, timeoutSeconds: input.timeout_seconds ?? this.config.limits.editTimeoutSeconds,
      ...(input.acceptance_contract ? { acceptanceContract: input.acceptance_contract } : {}),
      baseRef: input.base_ref, ...(input.prepared_inputs ? { preparedInputs: { directory: input.prepared_inputs.directory, manifestSha256: input.prepared_inputs.manifest_sha256 } } : {}), ...(input.allowed_write_paths ? { allowedWritePaths: input.allowed_write_paths } : {}), ...(input.readiness_receipt === undefined ? {} : { readinessReceipt: input.readiness_receipt })
    });
    return this.awaitStartOutcome(started, input.wait_seconds, wait?.signal);
  }

  async authorizeDispatch(mode: RunMode, value: Omit<ReviewStartToolInput | EditStartToolInput, "authorization_id" | "attempt_id">, ownerReference: string, expiresAt: string): Promise<{ authorization_id: string; attempt_id: string; request_sha256: string; expires_at: string }> {
    if (this.stopping) throw codedError("VSUP_INVALID_STATE", "The supervisor is shutting down.");
    const request = { ...value };
    delete request.wait_seconds;
    delete request.readiness_receipt;
    const parsed = mode === "review" ? parseInput(dispatchRequestSchemas.review, request) : parseInput(dispatchRequestSchemas.edit, request);
    const deadline = Date.now() + START_PREPARATION_DEADLINE_MS;
    const policy = await withDeadline(this.admissionPolicy(), deadline - Date.now(), "Authorization policy validation exceeded its deadline.");
    const contextFiles = "context_files" in parsed ? parsed.context_files : [];
    const admitted = await this.validateAdmission(mode, parsed.cwd, contextFiles, policy, deadline);
    const baseCommit = mode === "edit" ? await this.editBaseCommit(admitted.workspace, "base_ref" in parsed ? parsed.base_ref : "HEAD", deadline) : undefined;
    const acceptanceContract = "acceptance_contract" in parsed ? parsed.acceptance_contract : undefined;
    const preparedInputs = "prepared_inputs" in parsed ? parsed.prepared_inputs : undefined;
    const allowedWritePaths = "allowed_write_paths" in parsed ? parsed.allowed_write_paths : undefined;
    if (preparedInputs) {
      if (!acceptanceContract) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared inputs require an acceptance contract.");
      await this.assertPreparedInputAdmission({ directory: preparedInputs.directory, manifestSha256: preparedInputs.manifest_sha256 }, acceptanceContract, admitted, baseCommit, policy, deadline);
    }
    const limits = this.dispatchLimits(mode, parsed.max_turns, parsed.timeout_seconds);
    const binding = await withDeadline(dispatchBinding({ config: policy.config, policyRevision: policy.revision, mode, workspace: admitted.workspace, task: parsed.task, ...(baseCommit ? { baseCommit } : {}), contextFiles, ...("output" in parsed ? { output: parsed.output } : {}), ...(acceptanceContract ? { acceptanceContract } : {}), ...(preparedInputs ? { preparedManifestSha256: preparedInputs.manifest_sha256 } : {}), ...(allowedWritePaths ? { allowedWritePaths } : {}), limits }), deadline - Date.now(), "Authorization binding exceeded its deadline.");
    try { await createPrivateDir(this.usageDataDir); }
    catch (error) { throw registrationStorageError(error, 'prepare_directory'); }
    try { return await new DispatchGrants(path.join(this.usageDataDir, "dispatch-grants")).issue({ requestSha256: binding.requestSha256, binding: binding.fields, ownerReference, expiresAt }); }
    catch (error) {
      if ((error as { code?: string }).code === 'VSUP_AUTHORIZATION_INVALID') throw error;
      throw registrationStorageError(error, 'write_grant');
    }
  }

  private dispatchLimits(mode: RunMode, maxTurns?: number, timeoutSeconds?: number): RunLimits {
    const turns = maxTurns ?? (mode === "review" ? this.config.limits.maxTurnsReview : this.config.limits.maxTurnsEdit);
    return { timeoutSeconds: timeoutSeconds ?? (mode === "review" ? this.config.limits.reviewTimeoutSeconds : this.config.limits.editTimeoutSeconds), maxTurns: turns, maxEventBytes: this.config.limits.maxEventBytes, maxTranscriptBytes: this.config.limits.maxTranscriptBytes, maxArtifactBytes: this.config.limits.maxArtifactBytes, ...(this.config.limits.maxTokens === undefined ? {} : { maxTokens: this.config.limits.maxTokens }), ...(this.config.limits.maxCostUsd === undefined ? {} : { maxCostUsd: this.config.limits.maxCostUsd }), maxModelCalls: turnBackstop(turns) };
  }

  private async assertPreparedInputAdmission(prepared: { directory: string; manifestSha256: string }, contract: AcceptanceContract | undefined, admitted: { workspace: string; exclusions: readonly ExclusionScope[] }, baseCommit: string | undefined, policy: CurrentPolicy, deadline: number): Promise<TaskInputManifest> {
    if (this.activeBackendKind !== "app-server") throw codedError("VSUP_INVALID_STATE", "Prepared task inputs are supported only by the app-server backend.");
    const verify = async (): Promise<TaskInputManifest> => {
      const verified = await verifyTaskInputs(prepared.directory, { allowedRoots: policy.config.allowedWorkspaceRoots, exclusions: admitted.exclusions });
      const bytes = await readOwnedFile(path.join(prepared.directory, "manifest.json"), 256 * 1024);
      let value: unknown;
      try {
        value = JSON.parse(bytes.toString("utf8"));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw codedError("VSUP_INVALID_ARGUMENT", "Prepared input manifest is not valid JSON; prepare the task context again.", { role: "prepared_inputs", reason: "manifest_invalid" });
      }
      const parsed = taskInputManifestSchema.safeParse(value);
      if (!parsed.success) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared input manifest does not match its required schema; prepare the task context again.", { role: "prepared_inputs", reason: "manifest_invalid" });
      const manifest = parsed.data;
      const { manifest_sha256: selected, ...body } = manifest;
      if (verified.manifest_sha256 !== prepared.manifestSha256 || selected !== prepared.manifestSha256 || digest(canonical(body)) !== selected) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared input manifest digest differs from the selected start request.", { role: "prepared_inputs", reason: "manifest" });
      if (!baseCommit || manifest.base_commit !== baseCommit || manifest.source !== admitted.workspace) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared inputs are stale for this edit source or base; prepare them again from the current base.", { role: "prepared_inputs", reason: "base" });
      assertPreparedManifestScope(manifest, contract);
      return manifest;
    };
    return withDeadline(verify(), deadline - Date.now(), "Prepared input verification exceeded its preparation deadline.");
  }

  private async awaitStartOutcome(started: StartResult, waitSeconds: number, signal?: AbortSignal): Promise<StartResult> {
    if (waitSeconds <= 0) return started;
    const runtime = this.requireRun(started.run_id);
    await this.waitUntil(runtime, () => COORDINATOR_ACTION_STATES.has(runtime.record.state), waitSeconds, signal);
    const record = runtime.record;
    const settled = SETTLED_RESULT_STATES.has(record.state);
    return {
      ...started, state: record.state, backend: record.backend, worker_workspace: record.workerWorkspace,
      next_action: this.nextAction(record, record.state),
      ...(record.error ? { error: record.error } : {}),
      ...(settled ? { result: await this.compactResult(runtime, false, START_ENVELOPE_RESERVE_CHARS) } : {}),
      ...await this.retryAuthorization(runtime)
    };
  }

  private waitUntil(runtime: Runtime, ready: () => boolean, seconds: number, signal?: AbortSignal): Promise<void> {
    if (seconds <= 0 || this.stopping || signal?.aborted || ready()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        runtime.waiters.delete(check);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const check = (): void => { if (this.stopping || ready()) finish(); };
      const timer = setTimeout(finish, seconds * 1000);
      runtime.waiters.add(check);
      signal?.addEventListener("abort", finish, { once: true });
    });
  }

  private notify(runtime: Runtime): void {
    for (const check of [...runtime.waiters]) check();
  }

  private async start(mode: RunMode, task: string, cwd: string, options: StartOptions): Promise<StartResult> {
    await this.ready();
    if (this.stopping) throw codedError("VSUP_INVALID_STATE", "The supervisor is shutting down.");
    const receipt = options.readinessReceipt === undefined ? undefined : this.receipts.open(options.readinessReceipt);
    if (this.activeSlots >= 1) throw codedError("VSUP_LIMIT_EXCEEDED", "One run is already active for this supervisor.");
    if (this.workerRefresh) throw this.refreshingError(this.workerRefresh, { attempt_consumed: false });
    this.activeSlots += 1;
    let finishPreparation!: () => void;
    const preparation = new Promise<void>((resolve) => { finishPreparation = resolve; });
    this.startPreparations.add(preparation);
    const preparationDeadline = Date.now() + START_PREPARATION_DEADLINE_MS;
    let runtime: Runtime | undefined;
    try {
      const policy = await withDeadline(this.admissionPolicy(), preparationDeadline - Date.now(), "Configuration reread exceeded its preparation deadline.");
      const admitted = await this.validateAdmission(mode, cwd, options.contextFiles ?? [], policy, preparationDeadline);
      const source = admitted.workspace;
      const checkedBase = receipt ? await this.assertReceiptBinding(receipt, mode, source, options.baseRef ?? "HEAD", policy.revision, preparationDeadline) : undefined;
      const id = randomUUID();
      const now = new Date().toISOString();
      const workerWorkspace = mode === "edit" ? path.join(this.dataDir, "worktrees", id) : source;
      assertSimpleGlobRoot(workerWorkspace);
      if (this.stopping) throw codedError("VSUP_INVALID_STATE", "The supervisor is shutting down.");
      const limits = this.dispatchLimits(mode, options.maxTurns, options.timeoutSeconds);
      const baseCommit = mode === "edit" ? checkedBase ?? await this.editBaseCommit(source, options.baseRef ?? "HEAD", preparationDeadline) : undefined;
      if (options.preparedInputs) await this.assertPreparedInputAdmission(options.preparedInputs, options.acceptanceContract, admitted, baseCommit, policy, preparationDeadline);
      const binding = await withDeadline(dispatchBinding({ config: policy.config, policyRevision: policy.revision, mode, workspace: source, task, ...(baseCommit ? { baseCommit } : {}), contextFiles: options.contextFiles ?? [], ...(options.output ? { output: options.output } : {}), ...(options.acceptanceContract ? { acceptanceContract: options.acceptanceContract } : {}), ...(options.preparedInputs ? { preparedManifestSha256: options.preparedInputs.manifestSha256 } : {}), ...(options.allowedWritePaths ? { allowedWritePaths: options.allowedWritePaths } : {}), limits }), preparationDeadline - Date.now(), "Dispatch binding exceeded its preparation deadline.");
      const refreshNote = await this.assertBackendAdmission();
      if (this.stopping) throw codedError("VSUP_INVALID_STATE", "The supervisor is shutting down.", { attempt_consumed: false });
      await new DispatchGrants(path.join(this.usageDataDir, "dispatch-grants")).consume({ authorizationId: options.authorizationId, attemptId: options.attemptId, requestSha256: binding.requestSha256, binding: binding.fields, runId: id });
      if (this.stopping) throw codedError("VSUP_INVALID_STATE", "The supervisor stopped after consuming this attempt; it will not be replayed.");
      const record: RunRecord = {
        schemaVersion: SCHEMA_VERSION, supervisorVersion: APP_VERSION, runId: id,
        backend: this.activeBackendKind, mode, state: "starting", sourceWorkspace: source,
        ...(mode === "review" ? { contextFileCount: options.contextFiles?.length ?? 0 } : {}),
        workerWorkspace, createdAt: now, updatedAt: now,
        dispatch: { grant_id: options.authorizationId, attempt_id: options.attemptId, request_sha256: binding.requestSha256 },
        taskSha256: createHash("sha256").update(task).digest("hex"), policyRevision: policy.revision, admittedRoot: admitted.root, exclusions: admitted.exclusions, limits,
        ...(options.output ? { output: options.output } : {})
      };
      if (options.preparedInputs) record.preparedContextManifestSha256 = options.preparedInputs.manifestSha256;
      if (options.allowedWritePaths) record.allowedWritePaths = [...options.allowedWritePaths];
      if (options.acceptanceContract) { record.acceptanceContract = options.acceptanceContract; record.verification = { status: "pending", contract_sha256: contractDigest(options.acceptanceContract), checks: [] }; }
      runtime = this.makeRuntime(record, path.join(this.runRoot, id), task, options.contextFiles ?? []);
      runtime.dispatchBinding = binding;
      if (refreshNote) runtime.refreshWarning = refreshNote;
      if (options.preparedInputs) runtime.preparedInputDirectory = options.preparedInputs.directory;
      runtime.slot = true;
      if (mode === "edit") runtime.baseRef = baseCommit!;
      this.runs.set(id, runtime);
      await createPrivateDir(runtime.directory);
      await this.persist(runtime);
      const admittedBackend = this.backends.get(this.activeBackendKind);
      runtime.starting = this.launch(runtime).finally(() => admittedBackend?.releaseAdmission?.());
      runtime.starting.catch((error: unknown) => this.reportBackground(runtime, "launch", error));
      return {
        supervisor_version: runtime.record.supervisorVersion ?? null, run_id: id, policy_revision: policy.revision,
        state: runtime.record.state, backend: runtime.record.backend, mode,
        source_workspace: source, worker_workspace: workerWorkspace, created_at: now,
        next_action: this.nextAction(runtime.record, runtime.record.state),
        ...(mode === "edit" ? { base_ref: options.baseRef ?? "HEAD", ...(checkedBase ? { base_commit: checkedBase } : {}) } : {})
      };
    } catch (error) {
      this.backends.get(this.activeBackendKind)?.releaseAdmission?.();
      if (runtime) { this.runs.delete(runtime.record.runId); this.releaseSlot(runtime); await rm(runtime.directory, { recursive: true, force: true }).catch(() => undefined); }
      else this.activeSlots = Math.max(0, this.activeSlots - 1);
      throw error instanceof Error && "code" in error ? error : asStorageError(error, runtime?.directory ?? this.dataDir);
    } finally {
      this.startPreparations.delete(preparation);
      finishPreparation();
    }
  }

  private async bootBuildIdentity(): Promise<string | undefined> {
    for (let attempt = 1; attempt <= BOOT_BUILD_ATTEMPTS; attempt += 1) {
      const identity = await this.buildIdentity().catch(() => undefined);
      if (identity !== undefined || attempt === BOOT_BUILD_ATTEMPTS) return identity;
      await new Promise((resolve) => setTimeout(resolve, BOOT_BUILD_RETRY_MS));
    }
    return undefined;
  }

  private async currentPolicy(): Promise<ServingPolicy> {
    let policy: CurrentPolicy;
    try { policy = await readCurrentPolicy(this.policy, this.config); }
    catch (error) {
      const detail = supervisorErrorOf(error)?.message ?? (error instanceof Error ? error.message : String(error));
      throw codedError("VSUP_CONFIG_INVALID", `The selected configuration ${this.policy.configPath ?? "(in-memory)"} could not be reread and validated; no earlier snapshot or default is used. ${detail}`.slice(0, 2000), { configPath: this.policy.configPath });
    }
    if (this.bootBuild === undefined) return { ...policy, buildUnreadable: false };
    const current = await this.buildIdentity().catch(() => undefined);
    if (current === undefined) return { ...policy, buildUnreadable: true };
    return current === this.bootBuild ? { ...policy, buildUnreadable: false } : { ...policy, bootDrift: [...policy.bootDrift, "build"], buildUnreadable: false };
  }

  private async admissionPolicy(): Promise<CurrentPolicy> {
    const policy = await this.currentPolicy();
    if (policy.bootDrift.length) throw restartRequired(policy.bootDrift);
    if (policy.buildUnreadable) throw buildUnreadable({ attempt_consumed: false });
    return policy;
  }

  private async validateAdmission(mode: RunMode, cwd: string, contextFiles: readonly string[], policy: CurrentPolicy, deadline: number): Promise<{ workspace: string; root: string; exclusions: ExclusionScope[] }> {
    let admitted: { workspace: string; root: string };
    try { admitted = await withDeadline(resolveAdmittedWorkspace(cwd, policy.config.allowedWorkspaceRoots), deadline - Date.now(), "Workspace validation exceeded its preparation deadline."); }
    catch (error) {
      if (!(error instanceof WorkspacePathError)) throw error;
      const requested = path.resolve(expandHome(cwd));
      const requestedReal = await realpath(requested).catch(() => requested);
      const lost = policy.unavailableRoots.find((root) => isPathWithinRoot(root.path, requested) || isPathWithinRoot(root.path, requestedReal));
      if (!lost) throw error;
      throw codedError("VSUP_WORKSPACE_INVALID", `The allowed root ${lost.root} that contains this workspace is unavailable (${lost.reason}); restore the directory or correct allowed_workspace_roots in the selected config.`, { unavailable_root: lost.root });
    }
    const source = admitted.workspace;
    const exclusions = await withDeadline(exclusionScopesForWorkspace(policy.config, source), deadline - Date.now(), "Exclusion lookup exceeded its preparation deadline.");
    for (const file of contextFiles) {
      const resolved = await withDeadline(resolveContextFile(source, file), deadline - Date.now(), "Context validation exceeded its preparation deadline.");
      if (excludedWithinWorkspace(exclusions, source, [resolved, path.resolve(source, file)])) {
        throw codedError("VSUP_WORKSPACE_INVALID", `context_files entry ${file} matches excluded_globs of an allowed root that contains this workspace; remove it from context_files, because an excluded file never reaches the worker.`, { context_file: file });
      }
    }
    if (mode === "edit") await withDeadline(assertEditAtRepositoryRoot(source), deadline - Date.now(), "Git workspace validation exceeded its preparation deadline.");
    assertSimpleGlobRoot(source);
    await withDeadline(assertNoProjectVibeExtensions(source), deadline - Date.now(), "Project extension validation exceeded its preparation deadline.");
    const rootBudget = (await withDeadline(canonicalBudgets(policy.config), deadline - Date.now(), "Budget lookup exceeded its preparation deadline.")).get(admitted.root);
    if ((policy.config.backend ?? this.activeBackendKind) === "antigravity") {
      await withDeadline(assertNoProjectAntigravityExtensions(source), deadline - Date.now(), "Project extension validation exceeded its preparation deadline.");
      if (policy.config.limits.maxCostUsd !== undefined) {
        throw codedError(
          "VSUP_BACKEND_ERROR",
          "Antigravity CLI does not report USD pricing in headless stream-json output, so max_cost_usd cannot be enforced.",
          { reason: "price_unavailable", ceiling_usd: policy.config.limits.maxCostUsd }
        );
      }
      if (policy.config.limits.maxTokens !== undefined) {
        throw codedError(
          "VSUP_BACKEND_ERROR",
          "Antigravity CLI only reports token usage in the terminal result envelope after execution, so max_tokens cannot be enforced during execution.",
          { reason: "token_ceiling_unsupported", ceiling_tokens: policy.config.limits.maxTokens }
        );
      }
      if (rootBudget?.maxCostUsdPerDay !== undefined) {
        throw codedError(
          "VSUP_BACKEND_ERROR",
          "Antigravity CLI does not report USD pricing in headless stream-json output, so budgets.<root>.max_cost_usd_per_day cannot be enforced.",
          { reason: "price_unavailable", admitted_root: admitted.root, max_cost_usd_per_day: rootBudget.maxCostUsdPerDay }
        );
      }
    }
    if (rootBudget?.maxCostUsdPerDay !== undefined) {
      const budgetCheck = await withDeadline(
        checkBudgetAdmission({
          dataDir: this.usageDataDir,
          admittedRoot: admitted.root,
          budget: rootBudget
        }),
        deadline - Date.now(),
        "Budget validation exceeded its preparation deadline."
      );
      if (!budgetCheck.allowed) {
        throw codedError(
          "VSUP_BUDGET_EXCEEDED",
          `The 24-hour cost limit of $${budgetCheck.limitCostUsd.toFixed(2)} for allowed root ${admitted.root} has been reached (current rolling 24h usage is $${budgetCheck.currentCostUsd.toFixed(2)}).`,
          { admitted_root: admitted.root, current_cost_usd: budgetCheck.currentCostUsd, max_cost_usd_per_day: budgetCheck.limitCostUsd }
        );
      }
    }
    return { ...admitted, exclusions };
  }

  private async editBaseCommit(source: string, baseRef: string, deadline: number): Promise<string> {
    const resolution = resolveBaseCommit(source, baseRef).then((commit) => ({ commit }), (error: unknown) => {
      if (error instanceof GitOperationError && error.kind !== "failed" && error.kind !== "not_repository") throw error;
      return { commit: undefined };
    });
    const { commit } = await withDeadline(resolution, deadline - Date.now(), "Edit base resolution exceeded its preparation deadline.");
    if (commit === undefined) throw codedError("VSUP_WORKTREE_CREATE_FAILED", `base_ref ${baseRef} does not resolve to a commit in ${source}; use the Git repository root and an existing ref.`, { reason: "base_ref_unresolved" });
    return commit;
  }

  private async assertReceiptBinding(receipt: OpenedReceipt, mode: RunMode, source: string, baseRef: string, revision: string, deadline: number): Promise<string | undefined> {
    const edit = mode === "edit";
    const mismatch = receiptMismatch(receipt, { revision, operation: mode, workspace: source, baseRef: edit ? baseRef : null, baseCommit: receipt.baseCommit });
    if (mismatch) throw receiptRejected(mismatch);
    if (!edit) return undefined;
    let commit: string;
    try { commit = await this.editBaseCommit(source, baseRef, deadline); }
    catch (error) {
      if (supervisorErrorOf(error)?.code === "VSUP_WORKTREE_CREATE_FAILED") throw receiptRejected("base_ref_unresolved");
      throw error;
    }
    if (commit !== receipt.baseCommit) throw receiptRejected("base_commit");
    return commit;
  }

  private async runtimeCheck(): Promise<RuntimeCheck | { status: "not_reported" }> {
    const backend = this.backends.get(this.activeBackendKind);
    if (!backend?.runtimeCheck) return { status: "not_reported" };
    return backend.runtimeCheck();
  }

  private async backendAdmission(stage: AdmissionStage, deadline?: number): Promise<BackendAdmission | undefined> {
    const backend = this.backends.get(this.activeBackendKind);
    if (!backend?.admissionCheck) return undefined;
    const admission = backend.admissionCheck(stage);
    return deadline === undefined ? admission : withDeadline(admission, deadline - Date.now(), "The backend admission check exceeded its preparation deadline.");
  }

  private async preparationFacts(): Promise<{ status: PreparationStatus | undefined; facts: PreparationFacts | undefined }> {
    const backend = this.backends.get(this.activeBackendKind);
    if (backend?.preparationFacts) {
      const facts = await backend.preparationFacts();
      return { status: facts.status, facts };
    }
    return { status: await backend?.preparationCheck?.(), facts: undefined };
  }

  private async assertBackendAdmission(): Promise<string | undefined> {
    const backend = this.backends.get(this.activeBackendKind);
    const admission = await this.backendAdmission("start");
    const { status, facts } = await this.preparationFacts();
    const pinBlocker = pinBlockerOf(admission);
    const unprepared = admission?.blockers.length ? undefined : preparationBlocker(status);
    const blocker = admission?.blockers[0] ?? unprepared;
    if (!blocker) return this.refreshWarningFor(facts);
    backend?.releaseAdmission?.();
    const workerVersion = await backend?.workerVersion?.().catch(() => null) ?? null;
    const action = await this.refreshActionFor(this.activeBackendKind, pinBlocker, facts ?? null, workerVersion);
    const unsettled = blocker === pinBlocker && isUnsettledReadinessPinReason(pinReasonOf(pinBlocker));
    const repairable = (blocker === pinBlocker && action === "repin") || (action === "prepare" && blocker === unprepared);
    const hint = unsettled ? START_UNSETTLED_HINT : repairable ? START_REFRESH_HINT : undefined;
    throw codedError(blocker.code, blocker.message, { ...blocker.details, ...(hint ? { worker_refresh: hint } : {}), attempt_consumed: false });
  }

  private async refreshWarningFor(facts: PreparationFacts | undefined): Promise<string | undefined> {
    const refreshed = refreshedFacts(facts);
    if (!refreshed) return undefined;
    const version = await this.backends.get(this.activeBackendKind)?.workerVersion?.().catch(() => null) ?? null;
    return refreshWarning(this.activeBackendKind, refreshed.from, version, refreshed.settings, refreshed.skills);
  }

  private async refreshActionFor(backend: BackendKind, pinBlocker: SupervisorError | undefined, facts: PreparationFacts | null, workerVersion: string | null): Promise<RefreshAction> {
    const pinReason = pinReasonOf(pinBlocker);
    const earlierPinRecords = pinReason === "manifest-missing" ? await hasEarlierPinRecords(this.config, this.preparationDataDir ?? path.resolve(this.dataDir)) : undefined;
    return decideRefresh({ backend, pinReason, facts, workerVersion, earlierPinRecords });
  }

  private refreshingError(refresh: Pick<ActiveRefresh, "stage" | "from" | "to">, extra: Record<string, unknown> = {}): Error {
    const name = workerDisplayName(this.activeBackendKind);
    const span = refresh.from || refresh.to ? ` ${refresh.from ?? "unknown"} -> ${refresh.to ?? "unknown"}` : "";
    const doing = refresh.stage === "pinning" ? "pinning the worker manifest" : "running the no-inference preparation";
    return this.preparingError(refresh.stage, `${name}${span}: the supervisor is ${doing}. Check readiness again.`, { ...(refresh.from ? { from: refresh.from } : {}), ...(refresh.to ? { to: refresh.to } : {}), ...extra }, REFRESH_RETRY_SECONDS);
  }

  private preparingError(stage: RefreshStage, message: string, details: Record<string, unknown>, retryAfterSeconds: number): Error {
    return codedError("VSUP_PREPARING", message, { backend: this.activeBackendKind, stage, ...details, retry_after_seconds: retryAfterSeconds }, true);
  }

  private prepareCheckCommand(): Record<string, string> {
    const configPath = this.policy.configPath;
    if (!configPath) return {};
    return { prepare_check: [process.execPath, candidateEntrypoint, "prepare", "check", "--config", configPath].map((word) => /^[A-Za-z0-9_.,:=+@%/-]+$/.test(word) ? word : shellQuote(word)).join(" ") };
  }

  private async beginRefresh(action: RefreshAction, pinTarget: import("../contracts.js").WorkerPinTarget | undefined, recheck = false): Promise<{ stage: RefreshStage; from?: string | undefined; to?: string | undefined; ownerPid?: number; error?: SupervisorError } | undefined> {
    if (this.workerRefresh) return this.workerRefresh;
    if (this.stopping || this.activeSlots > 0 || this.startPreparations.size > 0 || !this.policy.configPath) return undefined;
    const configPath = this.policy.configPath;
    const kind = this.activeBackendKind;
    const backend = this.backends.get(kind);
    if (!backend) return undefined;
    let finish!: () => void;
    const state: ActiveRefresh = { backend: kind, action, stage: action === "repin" ? "pinning" : "preparing", startedAt: new Date().toISOString(), controller: new AbortController(), done: new Promise<void>((resolve) => { finish = resolve; }), recheck };
    this.workerRefresh = state;
    let lock: OwnerLock;
    try { lock = await this.refreshDependencies.acquireLock(this.config, this.preparationDataDir ?? path.resolve(this.dataDir)); }
    catch (error) {
      if (this.workerRefresh === state) this.workerRefresh = undefined;
      finish();
      if (isOwnerLockContention(error)) {
        const ownerPid = (error as { details?: { owner_pid?: unknown } }).details?.owner_pid;
        return { stage: "locked", ...(typeof ownerPid === "number" ? { ownerPid } : {}) };
      }
      this.finishRefresh(state, { kind: "failed", error: supervisorErrorOf(error) ?? supervisorError("VSUP_INTERNAL", "The preparation lock could not be taken for the worker refresh.") });
      return undefined;
    }
    if (this.stopping) {
      await lock.release().catch(() => undefined);
      if (this.workerRefresh === state) this.workerRefresh = undefined;
      finish();
      return undefined;
    }
    void runWorkerRefresh({
      backend: kind, config: this.config, configPath, dataDir: this.preparationDataDir ?? path.resolve(this.dataDir), signal: state.controller.signal, pinTarget,
      workerVersion: async () => await backend.workerVersion?.().catch(() => null) ?? null,
      assess: async () => {
        const admission = backend.admissionCheck ? await backend.admissionCheck("readiness") : undefined;
        const facts = backend.preparationFacts ? await backend.preparationFacts() : null;
        const workerVersion = await backend.workerVersion?.().catch(() => null) ?? null;
        return { action: await this.refreshActionFor(kind, pinBlockerOf(admission), facts, workerVersion), facts };
      },
      onStage: (stage, from, to) => { state.stage = stage; state.from = from; state.to = to; }
    }, lock, this.refreshDependencies).then((outcome) => { this.finishRefresh(state, outcome); }, (error: unknown) => {
      this.finishRefresh(state, { kind: "failed", error: supervisorError("VSUP_INTERNAL", `The worker refresh failed: ${describeFailure(error)}`) });
    }).finally(finish);
    return state;
  }

  private finishRefresh(state: ActiveRefresh, outcome: RefreshOutcome): void {
    if (this.workerRefresh === state) this.workerRefresh = undefined;
    if (outcome.kind === "not_needed") return;
    this.lastRefresh = { outcome, reported: false, at: this.now(), action: state.action };
    if (outcome.kind === "pin_failed" && outcome.identity) this.pinFailure = { identity: outcome.identity, at: this.now(), error: { ...outcome.error, details: { ...outcome.error.details, rechecked_when: PIN_RECHECK_NOTE } } };
    if (outcome.kind === "prepared" || outcome.kind === "repinned") { this.pinFailure = undefined; this.unsettled = undefined; }
    if (outcome.kind === "install_unsettled") this.trackUnsettled(outcome.reason, outcome.identity, outcome.files);
    const line = refreshSummary(state.backend, outcome);
    if (line) writeDiagnostic(line);
  }

  private async waitForRefresh(kind: ReadinessWait, seconds: number, signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + seconds * 1000;
    const remaining = (): number => deadline - Date.now();
    const pause = (milliseconds: number): Promise<void> => new Promise<void>((resolve) => {
      if (signal?.aborted) { resolve(); return; }
      const done = (): void => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, Math.max(0, milliseconds));
      signal?.addEventListener("abort", done, { once: true });
    });
    if (kind === "refresh") {
      const running = this.workerRefresh;
      if (!running) return;
      let timer: NodeJS.Timeout | undefined;
      let onAbort: (() => void) | undefined;
      try {
        await Promise.race([
          running.done,
          new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, remaining())); }),
          new Promise<void>((resolve) => { if (signal?.aborted) { resolve(); return; } onAbort = resolve; signal?.addEventListener("abort", onAbort, { once: true }); })
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        if (onAbort) signal?.removeEventListener("abort", onAbort);
      }
      return;
    }
    if (kind === "install") {
      const backend = this.backends.get(this.activeBackendKind);
      while (remaining() > 0 && !signal?.aborted && !this.stopping) {
        await pause(Math.min(INSTALL_POLL_MS, remaining()));
        const admission = await backend?.admissionCheck?.("readiness").catch(() => undefined);
        if (!isUnsettledReadinessPinReason(pinReasonOf(pinBlockerOf(admission)))) return;
      }
      return;
    }
    while (remaining() > 0 && !signal?.aborted && !this.stopping) {
      const status = await inspectPreparationLock(this.config, this.preparationDataDir ?? path.resolve(this.dataDir)).catch(() => undefined);
      if (!status || !status.held || status.owner !== "alive") return;
      await pause(Math.min(LOCK_POLL_MS, remaining()));
    }
  }

  private async readiness(input: { workspace: string; operation: RunMode; base_ref?: string | undefined; expected_candidate?: string | undefined }, waitSeconds = 0, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const earlier = this.lastRefresh;
    const first = await this.readinessOnce(input, earlier);
    if (waitSeconds <= 0 || !first.waitFor || this.stopping || signal?.aborted) return first.body;
    await this.waitForRefresh(first.waitFor, waitSeconds, signal);
    return (await this.readinessOnce(input, earlier, false)).body;
  }

  private async readinessOnce(input: { workspace: string; operation: RunMode; base_ref?: string | undefined; expected_candidate?: string | undefined }, earlier: RunManager["lastRefresh"], firstPass = true): Promise<ReadinessEvaluation> {
    await this.ready();
    const deadline = Date.now() + START_PREPARATION_DEADLINE_MS;
    const blockers: SupervisorError[] = [];
    const block = (error: unknown): void => { blockers.push(supervisorErrorOf(error) ?? normalizeError(error)); };
    if (this.stopping) blockers.push(supervisorError("VSUP_INVALID_STATE", "The supervisor is shutting down."));
    let policy: ServingPolicy | undefined;
    try { policy = await withDeadline(this.currentPolicy(), deadline - Date.now(), "Configuration reread exceeded its preparation deadline."); }
    catch (error) { block(error); }
    if (policy?.bootDrift.length) block(restartRequired(policy.bootDrift));
    if (policy?.buildUnreadable) block(buildUnreadable());
    const baseRef = input.operation === "edit" ? input.base_ref ?? "HEAD" : undefined;
    let workspace: string | null = null;
    let baseCommit: string | null = null;
    if (policy) {
      try { workspace = (await this.validateAdmission(input.operation, input.workspace, [], policy, deadline)).workspace; }
      catch (error) { block(error); }
      if (workspace && baseRef) {
        try { baseCommit = await this.editBaseCommit(workspace, baseRef, deadline); }
        catch (error) { block(error); }
      }
    }
    const busy = this.activeSlots >= 1;
    if (busy) blockers.push(supervisorError("VSUP_LIMIT_EXCEEDED", "One run is already active for this supervisor."));
    const runtime = await this.runtimeCheck().catch((error: unknown) => { block(error); return { status: "not_reported" as const }; });
    if ("executable_found" in runtime && !runtime.executable_found) {
      const isAntigravity = this.activeBackendKind === "antigravity";
      blockers.push(supervisorError(isAntigravity ? "VSUP_ANTIGRAVITY_NOT_FOUND" : "VSUP_VIBE_NOT_FOUND", `The configured ${isAntigravity ? "Antigravity" : "Vibe"} executable ${runtime.executable} was not found.`));
    }
    const workspaceEligible = blockers.length === 0 && policy !== undefined && workspace !== null;
    const executableFound = !("executable_found" in runtime) || runtime.executable_found;
    const admission = executableFound ? await this.backendAdmission("readiness", deadline).catch((error: unknown) => { block(error); return undefined; }) : undefined;
    if (admission) blockers.push(...admission.blockers);
    const { status: preparation, facts } = await this.preparationFacts();
    const servingCandidate = this.bootBuild ?? null;
    if (input.expected_candidate && servingCandidate !== input.expected_candidate) blockers.push(supervisorError("VSUP_INVALID_STATE", "Connected candidate differs from expected_candidate."));
    const unprepared = preparationBlocker(preparation);
    if (unprepared) blockers.push(unprepared);
    const backend = this.backends.get(this.activeBackendKind);
    const workerVersion = await backend?.workerVersion?.().catch(() => null) ?? null;
    const refresh = await this.readinessRefresh({ firstPass, earlier, policy, executableFound, admission, facts, unprepared, blockers, workerVersion });
    const eligible = blockers.length === 0 && policy !== undefined && workspace !== null;
    const issued = eligible ? this.receipts.issue({ revision: policy!.revision, operation: input.operation, workspace: workspace!, baseRef: baseRef ?? null, baseCommit }) : undefined;
    const taskAuthorize = this.policy.configPath ? await taskAuthorizeCommand({ configPath: this.policy.configPath, operation: input.operation, workspace: workspace ?? input.workspace, baseRef }) : null;
    const limits = this.dispatchLimits(input.operation);
    const refreshed = refreshedFacts(facts);
    const warnings = [...(refreshed ? [refreshWarning(this.activeBackendKind, refreshed.from, workerVersion, refreshed.settings, refreshed.skills)] : []), ...(this.bootBuild === undefined ? [UNKNOWN_BUILD_WARNING] : []), ...this.providerRefusalWarning()];
    const body = {
      server_version: APP_VERSION,
      supervisor_runtime: { node: process.version, executable: await realpath(process.execPath), platform: process.platform, arch: process.arch },
      server_instance_id: this.receipts.instanceId,
      session_id: this.sessionId ?? null,
      policy_path: this.policy.configPath,
      policy_revision: policy?.revision ?? null,
      backend: this.activeBackendKind,
      backend_experimental: this.activeBackendKind === "antigravity",
      ...(this.activeBackendKind === "antigravity" ? { antigravity_permission_layer: this.config.experimental?.antigravitySkipPermissions === true ? "bypassed" : "enforced" } : {}),
      correctable_sessions: { enabled: false, reason: "Continuation is deferred; stable runs are one-shot." },
      restart_required: (policy?.bootDrift.length ?? 0) > 0,
      boot_drift: policy?.bootDrift ?? [],
      operation: input.operation,
      requested_workspace: input.workspace,
      workspace,
      ...(baseRef === undefined ? {} : { base_ref: baseRef, base_commit: baseCommit }),
      eligible,
      workspace_eligible: workspaceEligible,
      candidate: { version: APP_VERSION, sha256: servingCandidate },
      preparation: preparation ?? { status: "not_reported" },
      admission: admission ? { credential: admission.credential, pin: admission.pin } : { status: "not_reported" },
      worker: { backend: this.activeBackendKind, version: workerVersion, ...(this.activeBackendKind === "app-server" ? { model: sessionModel(this.config.vibeModel) } : {}), ...(refreshed ? { refreshed: { at: refreshed.at, from: refreshed.from, ...(refreshed.settings ? { settings: refreshed.settings } : {}) } } : {}) },
      ...(refresh.field ? { worker_refresh: refresh.field } : {}),
      effective_limits: { max_turns: limits.maxTurns, timeout_seconds: limits.timeoutSeconds },
      blockers: blockers.map((error) => ({ code: error.code, message: error.message, remediation: error.remediation, retryable: error.retryable, ...(error.details ? { details: error.details } : {}) })),
      ...(warnings.length ? { warnings } : {}),
      active_slot: { busy },
      runtime,
      ...(issued ? { readiness_receipt: issued.receipt, receipt_expires_at: issued.expiresAt } : {}),
      task_authorize: taskAuthorize,
      next_action: eligible
        ? `Write the exact ${input.operation} request from task_authorize.request_template plus its task to a private file, run task_authorize.argv with the file and an owner reference in place of the placeholders, then start the ${input.operation} with the same request, the returned authorization_id and attempt_id, and readiness_receipt before receipt_expires_at on this same connection. The receipt proves preparation only; it does not authorize the task or guarantee provider availability.`
        : refresh.waitFor
          ? "The supervisor is writing its worker records (pin manifest and no-inference preparation) after an install or update. Call vibe_status again with the same workspace and operation and wait_seconds up to 300; repeat while VSUP_PREPARING is returned."
          : "Resolve every blocker and check again. This is a preparation failure, not a Vibe run result; do not substitute another implementer automatically."
    };
    return { body, ...(refresh.waitFor ? { waitFor: refresh.waitFor } : {}) };
  }

  private async readinessRefresh(observed: { firstPass: boolean; earlier: RunManager["lastRefresh"]; policy: ServingPolicy | undefined; executableFound: boolean; admission: BackendAdmission | undefined; facts: PreparationFacts | undefined; unprepared: SupervisorError | undefined; blockers: SupervisorError[]; workerVersion: string | null }): Promise<{ field?: Record<string, unknown>; waitFor?: ReadinessWait }> {
    const { blockers, unprepared } = observed;
    const pinBlocker = pinBlockerOf(observed.admission);
    const action = observed.executableFound ? await this.refreshActionFor(this.activeBackendKind, pinBlocker, observed.facts ?? null, observed.workerVersion) : "none";
    const repaired = (replacement: SupervisorError): void => {
      for (const target of [action === "repin" ? pinBlocker : undefined, unprepared]) {
        const index = target ? blockers.indexOf(target) : -1;
        if (index >= 0) blockers.splice(index, 1);
      }
      blockers.push(replacement);
    };
    const replace = (target: SupervisorError | undefined, replacement: SupervisorError): void => {
      const index = target ? blockers.indexOf(target) : -1;
      if (index >= 0) blockers[index] = replacement; else blockers.push(replacement);
    };
    const running = this.workerRefresh;
    const damaged = this.damagedTracked();
    if (running?.recheck && damaged) {
      damaged.seenAt = this.now();
      replace(pinBlocker, this.damagedInstallError(damaged.reason, damaged.files, damaged.since));
      return { field: { status: "install_damaged", reason: damaged.reason, ...damaged.files, recheck: "running" }, waitFor: "refresh" };
    }
    if (running) {
      repaired(normalizeError(this.refreshingError(running)));
      return { field: { status: "running", stage: running.stage, ...(running.from ? { from: running.from } : {}), ...(running.to ? { to: running.to } : {}), started_at: running.startedAt }, waitFor: "refresh" };
    }
    const pinReason = pinReasonOf(pinBlocker);
    if (!pinBlocker) this.unsettled = undefined;
    if (observed.executableFound && this.activeBackendKind === "app-server" && pinReason !== null && isUnsettledReadinessPinReason(pinReason)) {
      const target = await this.backends.get(this.activeBackendKind)?.pinTarget?.().catch(() => undefined);
      const identity = target ? await installIdentity(target) : null;
      const files = pinFileLists(pinBlocker?.details);
      const answer = this.unsettledAnswer(pinReason, identity, files, {});
      replace(pinBlocker, answer);
      return { field: { status: answer.retryable ? "install_unsettled" : "install_damaged", reason: pinReason, ...files }, ...(answer.retryable ? { waitFor: "install" as const } : {}) };
    }
    if (action === "none") {
      this.annotatePreparationBlocker(unprepared, observed.facts, replace, observed.workerVersion, !blockers.some((blocker) => blocker.code === "VSUP_VIBE_VERSION_UNSUPPORTED"));
      return {};
    }
    const hold: RefreshHold | null = !observed.policy ? "config_unreadable" : observed.policy.buildUnreadable ? "build_unreadable" : refreshHold({ stopping: this.stopping, bootDrift: observed.policy.bootDrift, configPath: this.policy.configPath, busy: this.activeSlots > 0 || this.startPreparations.size > 0 });
    if (hold === "busy") return { field: { status: "pending", reason: "busy", action } };
    if (hold) return { field: { status: "held", reason: hold, action } };
    const last = this.lastRefresh;
    if (last && last.outcome.kind === "failed" && (!last.reported || (last.action === action && this.now() - last.at < PIN_FAILURE_MEMORY_MS))) {
      last.reported = true;
      blockers.push(last.outcome.error);
      if (unprepared) replace(unprepared, { ...unprepared, details: { ...unprepared.details, ...this.prepareCheckCommand() } });
      return { field: { status: "failed", action } };
    }
    if (last && !last.reported && action === "repin" && last.outcome.kind === "pin_failed" && last.outcome.identity === null) {
      last.reported = true;
      replace(pinBlocker, last.outcome.error);
      return { field: { status: "refused", action, reason: last.outcome.error.details?.reason, ...pinFileLists(last.outcome.error.details) } };
    }
    if (!observed.firstPass && last && last !== observed.earlier && last.outcome.kind === "install_unsettled") {
      last.reported = true;
      const outcome = last.outcome;
      const answer = this.unsettledAnswer(outcome.reason, outcome.identity, outcome.files, { ...(outcome.from ? { from: outcome.from } : {}), ...(outcome.to ? { to: outcome.to } : {}) });
      if (answer.retryable) repaired(answer); else replace(pinBlocker, answer);
      return { field: { status: answer.retryable ? "install_unsettled" : "install_damaged", reason: outcome.reason, ...outcome.files } };
    }
    let pinTarget: import("../contracts.js").WorkerPinTarget | undefined;
    if (action === "repin") {
      pinTarget = await this.backends.get(this.activeBackendKind)?.pinTarget?.().catch(() => undefined);
      if (!pinTarget) return {};
      if (this.pinFailure) {
        const identity = await installIdentity(pinTarget);
        if (identity !== null && identity === this.pinFailure.identity && this.now() - this.pinFailure.at < PIN_FAILURE_MEMORY_MS) {
          replace(pinBlocker, this.pinFailure.error);
          return { field: { status: "refused", action, reason: this.pinFailure.error.details?.reason, ...pinFileLists(this.pinFailure.error.details) } };
        }
        this.pinFailure = undefined;
      }
      const tracked = this.damagedTracked();
      if (tracked) {
        if (await installIdentity(pinTarget) === tracked.identity) {
          tracked.seenAt = this.now();
          replace(pinBlocker, this.damagedInstallError(tracked.reason, tracked.files, tracked.since));
          const field = { status: "install_damaged", reason: tracked.reason, ...tracked.files };
          if (this.now() - tracked.checkedAt < PIN_FAILURE_MEMORY_MS) return { field };
          const begun = await this.beginRefresh(action, pinTarget, true);
          const rechecking = begun !== undefined && begun.stage !== "locked";
          return { field: { ...field, recheck: rechecking ? "running" : "not_started" }, ...(rechecking ? { waitFor: "refresh" as const } : {}) };
        }
        this.unsettled = undefined;
      }
    }
    const begun = await this.beginRefresh(action, pinTarget);
    if (!begun) return {};
    if (begun.stage === "locked") {
      repaired(normalizeError(this.preparingError("locked", "Another process holds the preparation lock and is refreshing or preparing the worker records. Check readiness again.", typeof begun.ownerPid === "number" ? { owner_pid: begun.ownerPid } : {}, REFRESH_RETRY_SECONDS)));
      return { field: { status: "locked", action }, waitFor: "lock" };
    }
    repaired(normalizeError(this.refreshingError({ stage: begun.stage === "pinning" ? "pinning" : "preparing", from: begun.from, to: begun.to })));
    const active = this.workerRefresh;
    return { field: { status: "running", stage: begun.stage, ...(active ? { started_at: active.startedAt } : {}) }, waitFor: "refresh" };
  }

  private trackUnsettled(reason: string, identity: string | null, files: Record<string, unknown>): { since: number } {
    const now = this.now();
    const tracked = this.unsettled;
    if (tracked && tracked.reason === reason && tracked.identity === identity && now - tracked.seenAt <= UNSETTLED_LIMIT_MS) {
      tracked.files = files; tracked.checkedAt = now; tracked.seenAt = now;
      return tracked;
    }
    this.unsettled = { reason, identity, files, since: now, checkedAt: now, seenAt: now };
    return this.unsettled;
  }

  private damagedTracked(): NonNullable<RunManager["unsettled"]> | undefined {
    const tracked = this.unsettled;
    const now = this.now();
    return tracked && now - tracked.since >= UNSETTLED_LIMIT_MS && now - tracked.seenAt <= UNSETTLED_LIMIT_MS ? tracked : undefined;
  }

  private unsettledAnswer(reason: string, identity: string | null, files: Record<string, unknown>, extra: Record<string, unknown>): SupervisorError {
    const tracked = this.trackUnsettled(reason, identity, files);
    if (this.now() - tracked.since >= UNSETTLED_LIMIT_MS) return this.damagedInstallError(reason, files, tracked.since);
    return normalizeError(this.preparingError("install_unsettled", `The ${workerDisplayName(this.activeBackendKind)} install is still changing (${reason}); nothing was written. Check readiness again once the update has finished.`, { reason, ...files, ...extra }, UNSETTLED_RETRY_SECONDS));
  }

  private damagedInstallError(reason: string, files: Record<string, unknown>, since: number): SupervisorError {
    const name = workerDisplayName(this.activeBackendKind);
    return {
      ...supervisorError("VSUP_VIBE_VERSION_UNSUPPORTED", `The ${name} install has stayed incomplete or inconsistent (${reason}) for over ${Math.round(UNSETTLED_LIMIT_MS / 1000)} seconds; it looks damaged rather than still updating.`, { reason, ...files, unsettled_since: new Date(since).toISOString() }),
      remediation: `Reinstall ${name} so that every installed file matches its RECORD (the files named in details are the ones at fault), then check readiness again; the supervisor re-pins and re-prepares on its own once the install is complete.`
    };
  }

  private annotatePreparationBlocker(unprepared: SupervisorError | undefined, facts: PreparationFacts | undefined, replace: (target: SupervisorError | undefined, replacement: SupervisorError) => void, workerVersion: string | null, offerPrepareCheck: boolean): void {
    if (!unprepared || !facts) return;
    const command = offerPrepareCheck ? this.prepareCheckCommand() : {};
    const status = facts.status.status;
    const last = this.lastRefresh?.outcome;
    if (status === "failed" && !facts.interrupted) {
      const failedRefresh = last?.kind === "prepared" && !last.passed ? last : undefined;
      const settingsNote = settingsChangeNote(this.activeBackendKind, failedRefresh?.settings ?? facts.settings_change);
      const report = { ...(failedRefresh ? { report_path: failedRefresh.reportPath, findings: failedRefresh.findings.slice(0, MAX_BLOCKER_FINDINGS) } : {}), ...(settingsNote ? { settings_change: settingsNote } : {}) };
      replace(unprepared, { ...unprepared, details: { ...unprepared.details, ...report, ...command } });
      return;
    }
    if (status !== "missing" && status !== "stale") return;
    const binaryChanged = agyBinaryChangedWithoutVersion({ backend: this.activeBackendKind, pinReason: null, facts, workerVersion });
    replace(unprepared, { ...unprepared, details: { ...unprepared.details, ...(binaryChanged ? { worker_change: agyChangeDescription(facts.worker_version, workerVersion) } : {}), ...command } });
  }

  async status(value: StatusToolInput, wait?: WaitOptions): Promise<Record<string, unknown>> {
    const input = parseInput(statusSchema, value);
    if (input.workspace !== undefined) return this.readiness({ workspace: input.workspace, operation: input.operation ?? "review", base_ref: input.base_ref, expected_candidate: input.expected_candidate }, input.wait_seconds, wait?.signal);
    const runtime = this.requireRun(input.run_id ?? "");
    await this.ensureLoaded(runtime);
    this.assertLogReadable(runtime);
    if (runtime.storageDegraded) await this.flushQuietly(runtime);
    const initialState = runtime.record.state;
    await this.waitUntil(runtime, () => runtime.eventSeq > input.after_seq || runtime.record.state !== initialState || COORDINATOR_ACTION_STATES.has(runtime.record.state), input.wait_seconds, wait?.signal);
    const events = runtime.events.filter((event) => event.seq > input.after_seq).slice(0, input.max_events).map((event) => ({
      seq: event.seq, type: event.type,
      ...statusText(event),
      ...(typeof event.data.title === "string" ? { title: event.data.title } : {}),
      ...(typeof event.data.kind === "string" ? { kind: event.data.kind } : {}),
      ...(typeof event.data.status === "string" ? { status: event.data.status } : {})
    }));
    const nextAfterSeq = events.at(-1)?.seq ?? input.after_seq;
    const body = {
      supervisor_version: runtime.record.supervisorVersion ?? null, run_id: runtime.record.runId, state: runtime.record.state, backend: runtime.record.backend,
      last_seq: runtime.eventSeq, next_after_seq: nextAfterSeq, events,
      ...(runtime.record.sessionMode === "correctable" ? { candidate_revision: runtime.record.candidateRevision ?? null, patch_sha256: runtime.record.candidatePatchSha256 ?? null, max_corrections: runtime.record.maxCorrections ?? 0 } : {}),
      next_action: this.nextAction(runtime.record, runtime.record.state, nextAfterSeq),
      ...(runtime.record.error ? { error: runtime.record.error } : {}),
      ...(runtime.storageDegraded ? { warnings: [`Run state could not be saved (${runtime.storageDegraded.code} in ${runtime.storageDegraded.directory}); progress recorded since may be lost if the supervisor restarts.`] } : {}),
      ...await this.retryAuthorization(runtime)
    };
    if (!SETTLED_RESULT_STATES.has(runtime.record.state)) return body;
    return { ...body, result: await this.compactResult(runtime, false, JSON.stringify(body).length + STATUS_RESULT_RESERVE_CHARS) };
  }

  async result(value: ResultToolInput): Promise<Record<string, unknown>> {
    const input = parseInput(resultSchema, value); const runtime = this.requireRun(input.run_id); const record = runtime.record;
    await this.ensureLoaded(runtime);
    this.assertLogReadable(runtime);
    await this.flushQuietly(runtime);
    const result = record.result;
    if (input.detail === "compact") return { ...await this.compactResult(runtime, input.include_transcript), ...await this.retryAuthorization(runtime) };
    const next_action = this.nextAction(record, record.state);
    const retry = await this.retryAuthorization(runtime);
    if (!result) return { supervisor_version: record.supervisorVersion ?? null, run_id: record.runId, state: record.state, backend: record.backend, summary: "Run has not produced a result yet.", artifacts: [], changed_files: [], warnings: [], ...(record.error ? { error: record.error } : {}), next_action, ...retry };
    const output: Record<string, unknown> = {
      schema_version: 1, supervisor_version: record.supervisorVersion ?? null, run_id: record.runId, state: record.state, backend: record.backend,
      ...(record.executionState ? { execution_state: record.executionState } : {}),
      ...(result.stopReason ? { stop_reason: result.stopReason } : {}),
      summary: result.summary ?? "",
      ...(record.preparedContextManifestSha256 ? { prepared_context_manifest_sha256: record.preparedContextManifestSha256 } : {}), ...(record.allowedWritePaths ? { allowed_write_paths: record.allowedWritePaths } : {}),
      verification: record.verification ?? { status: "not_requested", checks: [] },
      assessments: record.assessments ?? [],
      workspace: { source: record.sourceWorkspace, worker: record.workerWorkspace },
      artifacts: (result.artifacts ?? []).map(artifactToWire),
      changed_files: result.changedFiles ?? [], ...(record.usage ? { usage: usageToWire(record.usage) } : {}), warnings: result.warnings ?? [], ...(result.integrity ? { integrity: integrityToWire(result.integrity) } : {}), ...(result.contextReads ? { context_reads: contextReadsToWire(result.contextReads) } : {}), answer_present: result.answerPresent === true, ...(record.error ? { error: record.error } : {}),
      next_action,
      ...retry
    };
    if (input.include_transcript) {
      const transcriptPath = path.join(runtime.directory, "transcript.md");
      try {
        const info = await lstat(transcriptPath);
        if (info.isFile() && !info.isSymbolicLink() && info.size <= MAX_INLINE_TRANSCRIPT) output.transcript = await readFile(transcriptPath, "utf8");
      } catch {}
    }
    return output;
  }

  /** Internal cancellation used by close and lifecycle coordinators; MCP exposes only close. */
  async cancel(value: { run_id: string }): Promise<Record<string, unknown>> {
    const runtime = this.requireRun(value.run_id);
    if (isTerminal(runtime.record.state) || runtime.record.state === "completed" || runtime.record.state === "closing") {
      return { run_id: value.run_id, state: runtime.record.state, next_action: this.nextAction(runtime.record, runtime.record.state) };
    }
    runtime.cancelRequested = true;
    const outcome = this.requestOutcome(runtime, { state: "cancelled" });
    await this.cancelBackendSession(runtime);
    await this.serial(runtime, () => this.settle(runtime, outcome));
    return { run_id: value.run_id, state: runtime.record.state, next_action: this.nextAction(runtime.record, runtime.record.state) };
  }

  private async compactResult(runtime: Runtime, includeTranscript: boolean, reserveChars = 0): Promise<Record<string, unknown>> {
    const record = runtime.record; const result = record.result;
    const output: Record<string, unknown> = { supervisor_version: record.supervisorVersion ?? null, run_id: record.runId, state: record.state, backend: record.backend, ...(record.executionState ? { execution_state: record.executionState } : {}), verification: verificationSummary(record.verification), assessment: record.assessments?.at(-1)?.decision ?? "unassessed" };
    if (!result) {
      output.summary = "Run has not produced a result yet.";
      output.warnings = [];
      if (record.error) output.error = record.error;
      output.next_action = this.nextAction(record, record.state);
      return output;
    }
    const artifacts = result.artifacts ?? []; const files = result.changedFiles ?? [];
    if (result.stopReason) output.stop_reason = result.stopReason;
    output.summary = result.summary ?? "";
    output.answer_present = result.answerPresent === true;
    output.warnings = result.warnings ?? [];
    output.next_action = this.nextAction(record, record.state);
    if (result.integrity) output.integrity = integrityToWire(result.integrity);
    if (result.contextReads) {
      const reads = result.contextReads;
      output.context_reads = contextReadsToWire(boundedContextReads(reads, COMPACT_CHANGED_FILES));
    }
    const toolCalls = record.usage?.toolCalls;
    if (toolCalls) output.usage = { tool_calls: { executed: toolCalls.executed, denied_by_handler: toolCalls.deniedByHandler, denied_by_policy: toolCalls.deniedByPolicy } };
    if (record.error) output.error = record.error;
    if (record.mode === "edit") output.worker = record.workerWorkspace;
    output.changed_files = files.slice(0, COMPACT_CHANGED_FILES);
    output.changed_files_total = files.length;
    const stat = artifacts.find((artifact) => artifact.name === "diff.stat");
    const statText = stat ? await this.readArtifactText(runtime, stat.path, MAX_META_BYTES) : undefined;
    if (statText) output.diff_stat = statText.slice(0, COMPACT_DIFF_STAT_CHARS);
    output.artifacts = artifacts.map((artifact) => ({ name: artifact.name, path: artifact.path }));
    if (includeTranscript) {
      const transcriptPath = path.join(runtime.directory, "transcript.md");
      const text = await this.readArtifactText(runtime, transcriptPath, record.limits.maxTranscriptBytes);
      if (text !== undefined) {
        output.transcript = text.length > COMPACT_TRANSCRIPT_CHARS ? text.slice(-COMPACT_TRANSCRIPT_CHARS) : text;
        if (text.length > COMPACT_TRANSCRIPT_CHARS) output.transcript_truncated = true;
        output.transcript_path = transcriptPath;
      }
    }
    const patch = artifacts.find((artifact) => artifact.name === "diff.patch");
    if (patch && patch.bytes > 0) {
      const patchText = patch.bytes <= COMPACT_PATCH_BYTES ? await this.readArtifactText(runtime, patch.path, COMPACT_PATCH_BYTES) : undefined;
      const patchCost = patchText === undefined ? Infinity : JSON.stringify(patchText).length + '"patch":,'.length;
      if (patchText !== undefined && JSON.stringify(output).length + patchCost + reserveChars <= this.config.limits.maxMcpResultChars) output.patch = patchText;
      else { output.patch_path = patch.path; output.patch_bytes = patch.bytes; }
    }
    return output;
  }

  private async readArtifactText(runtime: Runtime, file: string, maxBytes: number): Promise<string | undefined> {
    try {
      const resolved = path.resolve(file);
      if (!isPathWithinRoot(runtime.directory, resolved)) return undefined;
      const info = await lstat(resolved);
      if (info.isSymbolicLink() || !info.isFile() || info.size > maxBytes) return undefined;
      return await readFile(resolved, "utf8");
    } catch { return undefined; }
  }

  async close(value: CloseToolInput): Promise<Record<string, unknown>> {
    const input = parseInput(closeSchema, value); const runtime = this.requireRun(input.run_id);
    const next = runtime.closeChain.then(async () => {
      if (input.assessment) await this.recordAssessment(runtime, input.assessment);
      return this.closeRun(runtime, input.cleanup_worktree === true);
    });
    runtime.closeChain = next.then(() => undefined, () => undefined);
    return next;
  }

  private async recordAssessment(runtime: Runtime, input: AssessmentInput): Promise<void> {
    if (runtime.record.mode !== "edit" || !COORDINATOR_ACTION_STATES.has(runtime.record.state) || (runtime.record.sessionMode === "correctable" && runtime.record.state !== "awaiting_validation")) throw codedError("VSUP_INVALID_STATE", "Assess only the latest exported candidate of an edit.");
    const record = runtime.record;
    const contract = record.acceptanceContract;
    const artifact = record.result?.artifacts?.find((item) => item.name === "diff.patch");
    if (!contract || input.contract_sha256 !== contractDigest(contract) || input.patch_sha256 !== artifact?.sha256 || (record.sessionMode === "correctable" && (input.patch_sha256 !== record.candidatePatchSha256 || input.candidate_revision !== record.candidateRevision))) throw codedError("VSUP_INVALID_ARGUMENT", "Assessment does not match the frozen contract and latest candidate revision and patch.");
    const verification = await verifySaved(runtime.directory, contract, record.limits.maxArtifactBytes);
    if (input.decision === "accepted" && (verification.status !== "passed" || verification.patch_sha256 !== input.patch_sha256 || contract.required_validations.some((id) => !input.validations.some((item) => item.id === id && item.status === "passed")))) throw codedError("VSUP_INVALID_STATE", "Acceptance requires automated PASS and all required coordinator validations.");
    if ((record.assessments?.length ?? 0) >= 100) throw codedError("VSUP_OUTPUT_LIMIT", "Assessment history is full.");
    await this.serial(runtime, async () => {
      record.verification = verification;
      record.assessments = [...(record.assessments ?? []), { ...input, assessed_at: new Date().toISOString() }];
      await this.persist(runtime);
      await atomicWriteJson(path.join(runtime.directory, "result.json"), this.resultWire(runtime, record.state));
    });
  }

  private async closeRun(runtime: Runtime, cleanupWanted: boolean): Promise<Record<string, unknown>> {
    const record = runtime.record;
    if (record.state === "closed") return this.closeOutcome(runtime, cleanupWanted ? await this.cleanupWorktree(runtime) : { removed: false });
    const acceptedLatest = record.state === "awaiting_validation" && record.sessionMode === "correctable" && record.assessments?.some((assessment) => assessment.decision === "accepted" && assessment.candidate_revision === record.candidateRevision && assessment.patch_sha256 === record.candidatePatchSha256);
    if (acceptedLatest) await this.setState(runtime, "completed", { executionState: "completed", finishedAt: new Date().toISOString() });
    this.clearProgress(runtime);
    if (!isTerminal(record.state)) {
      const outcome = this.requestOutcome(runtime, { state: "cancelled" });
      try { await this.cancelBackendSession(runtime); }
      catch (error) { return this.unverifiedWorkerOutcome(runtime, error); }
      await this.serial(runtime, () => this.settle(runtime, outcome));
    }
    try { await this.releaseSession(runtime); }
    catch (error) { return this.unverifiedWorkerOutcome(runtime, error); }
    if (!runtime.handle) this.releaseSlot(runtime);
    await this.setState(runtime, "closing");
    let failure: unknown;
    let cleanup: WorktreeCleanup = { removed: false };
    try {
      const handle = runtime.handle;
      if (handle && runtime.backend) await runtime.backend.close(handle);
      if (handle) delete runtime.handle;
    } catch (error) { failure = error; }
    try { if (cleanupWanted) cleanup = await this.cleanupWorktree(runtime); }
    catch (error) { failure ??= error; }
    if (cleanup.reason) await this.serial(runtime, () => this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "warning", data: { reason: "worktree_retained", message: cleanup.reason } }, true)).catch(() => undefined);
    if (failure !== undefined) await this.serial(runtime, () => this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "warning", data: { reason: "close_failed", message: describeFailure(failure) } }, true)).catch(() => undefined);
    record.cleanup = { worktree: cleanup.removed ? "removed" : !record.worktree ? "none" : cleanupWanted ? "retained" : "not_requested", checked_at: new Date().toISOString(), ...(cleanup.reason ? { reason: cleanup.reason } : {}) };
    try { await this.setState(runtime, "closed", { finishedAt: record.finishedAt ?? new Date().toISOString() }); }
    catch (error) {
      failure ??= error;
      const now = new Date().toISOString();
      record.state = "closed"; record.updatedAt = now; record.finishedAt ??= now;
      this.persisted.set(record.runId, record);
      this.notify(runtime);
    }
    return { ...this.closeOutcome(runtime, cleanup), ...(failure === undefined ? {} : { error: normalizeError(failure) }) };
  }

  private unverifiedWorkerOutcome(runtime: Runtime, cause: unknown): Record<string, unknown> {
    const error = supervisorError("VSUP_BACKEND_ERROR", "Worker termination could not be verified. The run remains active and its slot, handle, workspace and owner lock are retained so the owned handle can be retried safely.");
    this.reportBackground(runtime, "worker-termination-unverified", cause);
    return { ...this.closeOutcome(runtime, { removed: false }), state: runtime.record.state, worker_termination_unverified: true, error };
  }

  private closeOutcome(runtime: Runtime, cleanup: WorktreeCleanup): Record<string, unknown> {
    const retainedPath = runtime.record.worktree ? path.resolve(runtime.record.worktree.path) : undefined;
    const retainedReason = cleanup.reason ?? (retainedPath && !cleanup.removed ? "Worktree retained because verified cleanup was not requested." : undefined);
    return { supervisor_version: runtime.record.supervisorVersion ?? null, run_id: runtime.record.runId, state: runtime.record.state, next_action: this.nextAction(runtime.record, runtime.record.state), worktree_removed: cleanup.removed, ...(retainedReason ? { worktree_retained_reason: retainedReason } : {}), ...(retainedPath && !cleanup.removed ? { worktree_retained_path: retainedPath } : {}) };
  }

  async runsList(): Promise<Record<string, unknown>[]> {
    await this.ready();
    return [...this.runs.values()].map((runtime) => ({
      run_id: runtime.record.runId, mode: runtime.record.mode, backend: runtime.record.backend,
      state: runtime.record.state, created_at: runtime.record.createdAt, updated_at: runtime.record.updatedAt,
      source_workspace: runtime.record.sourceWorkspace, worker_workspace: runtime.record.workerWorkspace
    })).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }

  async cleanup(runId?: string): Promise<Record<string, unknown>> {
    await this.ready();
    if (runId) {
      const runtime = this.requireRun(runId);
      if (!CLEANABLE_STATES.has(runtime.record.state)) return { run_id: runId, worktree_removed: false, worktree_retained_reason: `The run is ${runtime.record.state}; only the worktree of a failed, cancelled or closed run can be removed. Close the run first.` };
      const cleanup = await this.cleanupWorktree(runtime);
      return { run_id: runId, worktree_removed: cleanup.removed, ...(cleanup.reason ? { worktree_retained_reason: cleanup.reason, ...(runtime.record.worktree ? { worktree_retained_path: path.resolve(runtime.record.worktree.path) } : {}) } : {}) };
    }
    const removed = await this.pruneRuns(false);
    const unverified = [...this.unverifiedWorktrees].map(([run_id, worktreePath]) => ({ run_id, path: worktreePath }));
    const retained = [...this.runs.values()].filter((runtime) => runtime.record.worktree).map((runtime) => {
      const retainedPath = path.resolve(runtime.record.worktree!.path);
      return { run_id: runtime.record.runId, state: runtime.record.state, path: retainedPath, manual_command: `git -C ${shellQuote(runtime.record.sourceWorkspace)} worktree remove ${shellQuote(retainedPath)}` };
    });
    return { removed_run_ids: removed, ...(unverified.length ? { unverified_worktrees: unverified } : {}), ...(retained.length ? { retained_worktrees: retained } : {}) };
  }

  startAutomaticRetention(options: { firstDelayMs?: number; intervalMs?: number } = {}): void {
    if (this.retentionTimer || this.stopping) return;
    const firstDelay = options.firstDelayMs ?? RETENTION_FIRST_DELAY_MS;
    const interval = options.intervalMs ?? RETENTION_INTERVAL_MS;
    const schedule = (delay: number): void => {
      if (this.stopping) return;
      this.retentionTimer = setTimeout(() => {
        this.retentionTimer = undefined;
        this.retentionRun = this.pruneRuns(true, (error) => reportBackgroundFailure("retention", error))
          .then(() => undefined, (error: unknown) => reportBackgroundFailure("retention", error))
          .then(() => schedule(interval));
      }, delay);
      this.retentionTimer.unref?.();
    };
    this.ready().then(() => schedule(firstDelay), () => undefined);
  }

  private async pruneRuns(closeCompleted: boolean, onError?: (error: unknown) => void): Promise<string[]> {
    const cutoff = Date.now() - this.config.retention.days * DAY_MS;
    const removed: string[] = [];
    for (const runtime of [...this.runs.values()]) {
      if (this.stopping && closeCompleted) break;
      try { if (await this.pruneRun(runtime, cutoff, closeCompleted)) removed.push(runtime.record.runId); }
      catch (error) { if (!onError) throw error; onError(error); }
    }
    if (!(this.stopping && closeCompleted)) {
      try { removed.push(...await this.pruneUnloadedRuns(cutoff)); }
      catch (error) { if (!onError) throw error; onError(error); }
    }
    return removed;
  }

  private async pruneUnloadedRuns(cutoff: number): Promise<string[]> {
    const removed: string[] = [];
    const owner = typeof process.getuid === "function" ? process.getuid() : undefined;
    for (const entry of await readdir(this.runRoot, { withFileTypes: true })) {
      if (this.stopping) break;
      if (!entry.isDirectory() || !UUID_V4.test(entry.name) || this.runs.has(entry.name)) continue;
      const directory = path.join(this.runRoot, entry.name);
      const info = await lstat(directory).catch(() => undefined);
      if (!info || info.isSymbolicLink() || !info.isDirectory() || (owner !== undefined && info.uid !== owner) || (info.mode & 0o077) !== 0) continue;
      if (info.mtimeMs > cutoff) continue;
      if (!await isDiscardableRecord(path.join(directory, "meta.json"))) {
        if (!this.unreadableRecords.has(entry.name)) writeDiagnostic(`run ${entry.name} has a record this release cannot load; it was left in place`);
        this.unreadableRecords.add(entry.name);
        continue;
      }
      const worktree = path.join(this.dataDir, "worktrees", entry.name);
      const owned = await lstat(worktree).then(() => true, (error: NodeJS.ErrnoException) => error.code !== "ENOENT");
      if (owned) {
        if (!this.unverifiedWorktrees.has(entry.name)) writeDiagnostic(`run ${entry.name} has an unreadable record and still owns the worktree ${worktree}; it was left in place and must be removed manually`);
        this.unverifiedWorktrees.set(entry.name, worktree);
        continue;
      }
      this.unverifiedWorktrees.delete(entry.name);
      await rm(directory, { recursive: true, force: false });
      removed.push(entry.name);
    }
    for (const runId of [...this.unverifiedWorktrees.keys()]) {
      if (!await lstat(path.join(this.dataDir, "worktrees", runId)).then(() => true, () => false)) this.unverifiedWorktrees.delete(runId);
    }
    return removed;
  }

  private async pruneRun(runtime: Runtime, cutoff: number, closeCompleted: boolean): Promise<boolean> {
    const record = runtime.record;
    const completed = record.state === "completed";
    if (!isTerminal(record.state) && !(closeCompleted && completed)) return false;
    if (runtime.slot || runtime.handle) return false;
    // A saved worktree reference must pass the same ownership checks as explicit
    // cleanup. Retention never treats a missing or redirected path as safe to forget.
    if (record.worktree) return false;
    const expectedWorktree = path.join(path.resolve(this.dataDir), "worktrees", record.runId);
    const expectedPathExists = await lstat(expectedWorktree).then(() => true, (error: NodeJS.ErrnoException) => error.code !== "ENOENT");
    if (expectedPathExists) return false;
    const completedCutoff = Math.min(cutoff, Date.now() - DAY_MS);
    if (Date.parse(record.updatedAt) > (completed ? completedCutoff : cutoff) || record.worktree) return false;
    if (record.state === "failed") return false;
    if (completed) {
      await this.close({ run_id: record.runId });
      if (!isTerminal(record.state) || record.worktree) return false;
    }
    runtime.eventLog?.dispose();
    await rm(runtime.directory, { recursive: true, force: false });
    this.runs.delete(record.runId); this.persisted.delete(record.runId);
    return true;
  }

  async shutdown(deadlineMs = SHUTDOWN_DEADLINE_MS): Promise<{ timedOut: boolean; terminationUnverified?: boolean }> {
    const graceful = this.shutdownGracefully();
    graceful.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<"expired">((resolve) => { timer = setTimeout(() => resolve("expired"), deadlineMs); });
    try {
      const winner = await Promise.race([graceful.then(() => "done" as const, () => "failed" as const), expired]);
      if (winner === "done") {
        const terminationUnverified = [...this.runs.values()].some((runtime) => runtime.slot || Boolean(runtime.handle));
        if (terminationUnverified) this.scheduleTerminationRetry();
        return { timedOut: false, ...(terminationUnverified ? { terminationUnverified: true } : {}) };
      }
    } finally { if (timer) clearTimeout(timer); }
    writeDiagnostic(`shutdown exceeded ${deadlineMs} ms; terminating owned workers and waiting for bounded start and cleanup work before releasing the storage lock`);
    await this.terminateOwnedWorkers();
    // Keep the owner lock until every start operation that can still persist
    // state or finish creating a worktree has reached its bounded disposition.
    const pendingStarts = Promise.all([
      ...(this.initializePromise ? [this.initializePromise] : []),
      ...(this.workerRefresh ? [this.workerRefresh.done] : []),
      ...this.startPreparations,
      ...[...this.runs.values()].map((runtime) => runtime.starting).filter((starting): starting is Promise<unknown> => Boolean(starting))
    ].map((pending) => Promise.resolve(pending).catch(() => undefined)));
    if (!await settlesWithin(pendingStarts, SHUTDOWN_START_DRAIN_MS)) {
      writeDiagnostic("shutdown could not verify that start or Git worktree creation has stopped; the owner lock remains held");
      return { timedOut: true };
    }
    const gracefulFinished = await settlesWithin(graceful, SHUTDOWN_TERMINATE_MS + BACKEND_RELEASE_DEADLINE_MS);
    if (!gracefulFinished) writeDiagnostic("shutdown cleanup is still waiting on storage; the owner lock remains held until those writes finish");
    const terminationUnverified = [...this.runs.values()].some((runtime) => runtime.slot || Boolean(runtime.handle));
    if (terminationUnverified) this.scheduleTerminationRetry();
    // The CLI may exit immediately for a timed-out shutdown. Keep it alive when
    // owned workers remain unverified so its retry timer and owner lock survive.
    return { timedOut: !terminationUnverified, ...(terminationUnverified ? { terminationUnverified: true } : {}) };
  }

  private scheduleTerminationRetry(): void {
    if (this.terminationRetryTimer) return;
    this.terminationRetryTimer = setInterval(() => {
      void this.shutdownGracefully().then(() => {
        if (![...this.runs.values()].some((runtime) => runtime.slot || Boolean(runtime.handle))) {
          if (this.terminationRetryTimer) clearInterval(this.terminationRetryTimer);
          this.terminationRetryTimer = undefined;
        }
      }).catch((error: unknown) => writeDiagnostic(`shutdown retry retained the owner lock: ${describeFailure(error)}`));
    }, 1000);
  }

  private async terminateOwnedWorkers(): Promise<void> {
    const terminations = [...this.runs.values()].flatMap((runtime) => {
      const backend = runtime.backend; const handle = runtime.handle;
      if (runtime.timer) clearTimeout(runtime.timer);
      if (runtime.progressTimer) clearTimeout(runtime.progressTimer);
      if (!backend || !handle) return [];
      return [Promise.resolve().then(() => (backend.terminateNow ? backend.terminateNow(handle) : backend.cancel(handle)))];
    });
    let timer: NodeJS.Timeout | undefined;
    const cap = new Promise<void>((resolve) => { timer = setTimeout(resolve, SHUTDOWN_TERMINATE_MS); });
    try { await Promise.race([Promise.allSettled(terminations), cap]); } finally { if (timer) clearTimeout(timer); }
  }

  private shutdownGracefully(): Promise<void> {
    if (this.shutdownDrain) return this.shutdownDrain;
    const wrapped = this.performShutdownGracefully().finally(() => { this.shutdownDrain = undefined; });
    this.shutdownDrain = wrapped;
    return wrapped;
  }

  private async performShutdownGracefully(): Promise<void> {
    this.stopping = true;
    if (this.retentionTimer) clearTimeout(this.retentionTimer);
    this.retentionTimer = undefined;
    const refresh = this.workerRefresh;
    refresh?.controller.abort();
    await this.initializePromise?.catch(() => undefined);
    await refresh?.done;
    await Promise.all([...this.startPreparations]);
    await this.retentionRun;
    for (const runtime of this.runs.values()) this.notify(runtime);
    const active = [...this.runs.values()].filter((runtime) => runtime.slot || Boolean(runtime.handle));
    await Promise.all(active.map(async (runtime) => {
      await runtime.serial;
      runtime.cancelRequested = true;
      try { await this.cancelBackendSession(runtime, BACKEND_RELEASE_DEADLINE_MS); }
      catch (error) { this.reportBackground(runtime, "shutdown-termination-unverified", error); return; }
      if (!isTerminal(runtime.record.state) && runtime.record.state !== "completed") await this.serial(runtime, () => this.settle(runtime, { state: "failed", error: supervisorError("VSUP_BACKEND_CRASHED", "The supervisor shut down before this one-shot run completed; the task will not be resumed or replayed.") })).catch(() => undefined);
      try { await this.releaseSession(runtime); }
      catch (error) { this.reportBackground(runtime, "shutdown-close-unverified", error); return; }
      if (runtime.timer) clearTimeout(runtime.timer);
      if (runtime.progressTimer) clearTimeout(runtime.progressTimer);
      if (!runtime.handle) this.releaseSlot(runtime);
    }));
    if ([...this.runs.values()].some((runtime) => runtime.slot || Boolean(runtime.handle))) return;
    await Promise.all([...this.runs.values()].map(async (runtime) => {
      try { await runtime.eventLog?.flush(); } catch (error) { this.noteEventFailure(runtime, error); }
      runtime.eventLog?.dispose();
    }));
    await Promise.all([...this.runs.values()].map((runtime) => runtime.manifestWrite));
    await this.releaseOwnerLock();
  }

  private ensureLoaded(runtime: Runtime): Promise<void> {
    runtime.loading ??= this.loadRuntime(runtime).catch((error: unknown) => { runtime.loading = undefined; throw error; });
    return runtime.loading;
  }

  private async loadRuntime(runtime: Runtime): Promise<void> {
    const record = runtime.record;
    const eventsPath = path.join(runtime.directory, "events.ndjson");
    let events: SupervisorEvent[] = [];
    try {
      const wireEvents = await readNdjsonRecovering<unknown>(eventsPath, { maxBytes: record.limits.maxEventBytes, truncatePartial: true });
      events = wireEvents.map(eventFromWire).filter((event, index) => event.runId === record.runId && event.seq === index + 1);
    } catch (error) { runtime.logUnavailable = describeUnreadableLog(error); }
    let transcript = "";
    try {
      const transcriptPath = path.join(runtime.directory, "transcript.md");
      const transcriptInfo = await lstat(transcriptPath);
      if (transcriptInfo.isFile() && !transcriptInfo.isSymbolicLink() && transcriptInfo.size <= record.limits.maxTranscriptBytes) transcript = await readFile(transcriptPath, "utf8");
    } catch {}
    const eventBytes = runtime.logUnavailable ? 0 : await lstat(eventsPath).then((info) => info.size, () => 0);
    runtime.events = events; runtime.eventSeq = events.at(-1)?.seq ?? 0; runtime.eventBytes = eventBytes; runtime.transcript = transcript;
  }

  private assertLogReadable(runtime: Runtime): void {
    const unavailable = runtime.logUnavailable;
    if (!unavailable) return;
    const message = `The event log of this run cannot be read (${unavailable.reason}); the file was left untouched. Close the run to discard it.`;
    if (unavailable.kind === "filesystem") throw codedError("VSUP_STORAGE_ERROR", message, { code: unavailable.code ?? "UNKNOWN", directory: runtime.directory });
    throw codedError("VSUP_ARTIFACT_ERROR", message);
  }

  private logFor(runtime: Runtime): EventLog {
    runtime.eventLog ??= new EventLog(path.join(runtime.directory, "events.ndjson"), {
      maxBytes: runtime.record.limits.maxEventBytes, initialBytes: runtime.eventBytes,
      onFailure: (error) => this.noteEventFailure(runtime, error),
      onFlushed: () => this.noteStorageSuccess(runtime, "event")
    });
    return runtime.eventLog;
  }

  private async flushQuietly(runtime: Runtime): Promise<void> {
    try { await runtime.eventLog?.flush(); } catch (error) { this.noteEventFailure(runtime, error); }
  }

  private async ready(): Promise<void> { if (!this.initialized) await this.initialize(); }

  private async releaseOwnerLock(): Promise<void> {
    const lock = this.ownerLock;
    this.ownerLock = undefined;
    await lock?.release();
  }

  private makeRuntime(record: RunRecord, directory: string, task: string, contextFiles: string[], lazy = false): Runtime {
    return { record, directory, task, contextFiles, events: [], eventSeq: 0, eventBytes: 0, ...(lazy ? {} : { loading: Promise.resolve() }), transcript: "", serial: Promise.resolve(), slot: false, cancelRequested: false, started: false, closedHandles: new Set(), transcriptOverflow: false, persistChain: Promise.resolve(), closeChain: Promise.resolve(), waiters: new Set() };
  }

  private async loadDefaultBackends(): Promise<void> {
    const { AppServerBackend } = await import("../backends/app-server.js");
    this.backends.set("app-server", new AppServerBackend(this.config, {
      ...(this.preparationDataDir ? { dataDir: this.preparationDataDir } : {})
    }));
    const { AntigravityBackend } = await import("../backends/antigravity.js");
    this.backends.set("antigravity", new AntigravityBackend(this.config, {
      ...(this.preparationDataDir ? { dataDir: this.preparationDataDir } : {})
    }));
  }

  private async launch(runtime: Runtime): Promise<void> {
    if (this.stopping || runtime.cancelRequested || isTerminal(runtime.record.state)) { this.releaseSlot(runtime); return; }
    runtime.record.launchedAt = new Date().toISOString();
    this.armDeadline(runtime, runtime.record.limits.timeoutSeconds * 1000);
    let snapshotTask: Promise<void> | undefined;
    try {
      let workerWorkspace = runtime.record.sourceWorkspace;
      let baseRef: string | undefined;
      if (runtime.record.mode !== "edit") snapshotTask = this.captureLaunchSnapshot(runtime);
      if (runtime.record.mode === "edit") {
        const worktree = await createDetachedWorktree(runtime.record.sourceWorkspace, runtime.record.workerWorkspace, runtime.baseRef ?? "HEAD");
        runtime.record.worktree = worktree; runtime.record.workerWorkspace = worktree.path; workerWorkspace = worktree.path; baseRef = worktree.baseRef;
        await this.persist(runtime);
      }
      if (runtime.cancelRequested || isTerminal(runtime.record.state)) return;
      const backendKind = runtime.record.backend;
      const backend = this.backends.get(backendKind);
      if (!backend) throw codedError("VSUP_BACKEND_CRASHED", `The ${backendKind} backend is unavailable.`);
      runtime.backend = backend;
      await snapshotTask;
      if (snapshotTask) await this.persist(runtime);
      if (runtime.cancelRequested || isTerminal(runtime.record.state)) return;
      const contextFiles = runtime.contextFiles.map((file) => path.resolve(runtime.record.sourceWorkspace, file));
      let preparedContextFiles: NonNullable<StartRunInput["preparedContextFiles"]> | undefined;
      if (runtime.preparedInputDirectory) {
        const selectedPolicy = await this.admissionPolicy();
        if (selectedPolicy.revision !== runtime.record.policyRevision || !baseRef) throw codedError("VSUP_READINESS_RECEIPT_INVALID", "Prepared input authorization or edit base changed before dispatch.");
        const manifestSha256 = runtime.record.preparedContextManifestSha256;
        if (!manifestSha256) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared inputs have no recorded manifest digest; prepare the task context again.", { role: "prepared_inputs", reason: "manifest" });
        const launchAdmissionDeadline = Math.min(Date.now() + START_PREPARATION_DEADLINE_MS, runtime.deadlineAt ?? Number.POSITIVE_INFINITY);
        const manifest = await this.assertPreparedInputAdmission({ directory: runtime.preparedInputDirectory, manifestSha256 }, runtime.record.acceptanceContract, { workspace: runtime.record.sourceWorkspace, exclusions: runtime.record.exclusions ?? [] }, baseRef, selectedPolicy, launchAdmissionDeadline);
        preparedContextFiles = [];
        for (const file of manifest.files) {
          const content = await readOwnedFile(path.join(runtime.preparedInputDirectory, "context", file.path), 128 * 1024);
          if (content.length !== file.bytes || digest(content) !== file.sha256) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared context changed before worker launch; prepare the task context again.", { role: "prepared_inputs", reason: "copy_changed" });
          const text = content.toString("utf8");
          if (!Buffer.from(text, "utf8").equals(content)) throw codedError("VSUP_INVALID_ARGUMENT", "Prepared context is not valid UTF-8 text.");
          preparedContextFiles.push({ ...file, content: text });
        }
      }
      const limits = runtime.record.limits;
      const input = {
        runId: runtime.record.runId, mode: runtime.record.mode, task: runtime.task,
        ...(runtime.record.acceptanceContract ? { acceptanceContract: runtime.record.acceptanceContract } : {}),
        cwd: runtime.record.sourceWorkspace, workerWorkspace, runDirectory: runtime.directory,
        ...(baseRef ? { baseRef } : {}), ...(contextFiles.length ? { contextFiles } : {}),
        ...(runtime.record.output ? { output: runtime.record.output } : {}),
        ...(preparedContextFiles ? { preparedContextManifestSha256: runtime.record.preparedContextManifestSha256, preparedContextFiles } : {}),
        ...(runtime.record.allowedWritePaths ? { allowedWritePaths: runtime.record.allowedWritePaths } : {}),
        exclusions: runtime.record.exclusions ?? [],
        limits
      };
      if (runtime.cancelRequested || isTerminal(runtime.record.state)) return;
      const currentPolicy = await this.admissionPolicy();
      if (currentPolicy.revision !== runtime.record.policyRevision) throw codedError("VSUP_AUTHORIZATION_INVALID", "The dispatch policy changed after attempt consumption.");
      const launch = await dispatchBinding({ config: currentPolicy.config, policyRevision: currentPolicy.revision, mode: runtime.record.mode, workspace: runtime.record.sourceWorkspace, task: runtime.task, ...(baseRef ? { baseCommit: baseRef } : {}), contextFiles: runtime.contextFiles, ...(runtime.record.output ? { output: runtime.record.output } : {}), ...(runtime.record.acceptanceContract ? { acceptanceContract: runtime.record.acceptanceContract } : {}), ...(runtime.record.preparedContextManifestSha256 ? { preparedManifestSha256: runtime.record.preparedContextManifestSha256 } : {}), ...(runtime.record.allowedWritePaths ? { allowedWritePaths: runtime.record.allowedWritePaths } : {}), limits });
      if (launch.requestSha256 !== runtime.record.dispatch?.request_sha256) throw runtime.dispatchBinding ? bindingMismatchError(runtime.dispatchBinding.fields, launch.fields, "Dispatch inputs changed after attempt consumption, so this attempt will not be replayed. They changed") : codedError("VSUP_AUTHORIZATION_INVALID", "Dispatch inputs changed after attempt consumption; this attempt will not be replayed.");
      if (runtime.cancelRequested || isTerminal(runtime.record.state)) return;
      const result = await backend.start(input, this.callbacks(runtime));
      if (runtime.cancelRequested || isTerminal(runtime.record.state) || runtime.record.state === "closing" || SETTLED_RESULT_STATES.has(runtime.record.state)) {
        runtime.handle ??= result.handle;
        if (runtime.record.state !== "completed") await this.cancelBackendSession(runtime, BACKEND_RELEASE_DEADLINE_MS, false);
        await this.releaseSession(runtime);
        if (!runtime.handle) this.releaseSlot(runtime);
        return;
      }
      runtime.handle = result.handle;
      if (result.process) runtime.record.process = result.process;
      runtime.started = true;
      if (runtime.cancelRequested || runtime.record.state === "cancelled" || SETTLED_RESULT_STATES.has(runtime.record.state)) {
        if (runtime.record.state !== "completed") await this.cancelBackendSession(runtime, BACKEND_RELEASE_DEADLINE_MS, false);
        await this.releaseSession(runtime);
        if (!runtime.handle) this.releaseSlot(runtime);
        return;
      }
      if (!isTerminal(runtime.record.state) && runtime.record.state === "starting") await this.setState(runtime, "running", { startedAt: runtime.record.startedAt ?? new Date().toISOString() });
    } catch (error) {
      await snapshotTask;
      if (runtime.cancelRequested || runtime.record.state === "cancelled") return;
      const failure = normalizeError(error);
      const neverStarted = !runtime.started && runtime.promptSent !== true;
      if (neverStarted) runtime.record.executionState = "not_started";
      const outcome: SettleOutcome = { state: "failed", error: neverStarted ? launchFailure(failure) : failure };
      await this.serial(runtime, async () => {
        await this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "error", data: { reason: "launch_failed", message: describeFailure(error) } }).catch(() => undefined);
        await this.settle(runtime, outcome);
      });
    }
  }

  private async captureLaunchSnapshot(runtime: Runtime): Promise<void> {
    try {
      const snapshot = await snapshotWorkspace(runtime.record.sourceWorkspace);
      runtime.sourceSnapshot = snapshot.sha256; runtime.sourceManifest = snapshot.manifest;
      runtime.record.workspaceSnapshotSha256 = snapshot.sha256;
      runtime.manifestWrite = this.atomicWriteText(path.join(runtime.directory, LAUNCH_MANIFEST_FILE), serializeManifest(snapshot)).catch((error: unknown) => reportBackgroundFailure("launch-manifest", error));
    } catch {
      delete runtime.sourceSnapshot; delete runtime.sourceManifest; delete runtime.record.workspaceSnapshotSha256;
      runtime.snapshotFailed = true;
    }
  }

  private callbacks(runtime: Runtime): BackendCallbacks {
    return {
      onEvent: (event) => {
        if (this.stopping) return undefined;
        noteProviderRetry(runtime, event);
        if (event.source === "vibe" || event.source === "antigravity") this.noteActivity(runtime, `${event.source}:${String(event.type).slice(0, 64)}`);
        return this.serial(runtime, async () => this.appendEvent(runtime, event)).catch((error: unknown) => this.noteEventFailure(runtime, error));
      },
      onActivity: (kind) => { this.noteActivity(runtime, kind); },
      onPromptSent: () => { runtime.promptSent = true; },
      onSpawn: (handle) => {
        if (runtime.cancelRequested || isTerminal(runtime.record.state) || runtime.record.state === "closing" || SETTLED_RESULT_STATES.has(runtime.record.state)) {
          // Keep the live handle attached. launch() owns cancellation after start() resolves.
          runtime.handle ??= handle;
          return;
        }
        runtime.handle ??= handle;
      },
      onState: (state, update) => {
        if (this.stopping) return undefined;
        if (state === "running") this.noteActivity(runtime, `state:${state}`);
        else this.clearProgress(runtime);
        return this.serial(runtime, async () => this.applyBackendState(runtime, state, update)).catch((error: unknown) => this.recordIgnoredTransition(runtime, state, error));
      }
    };
  }

  private async recordIgnoredTransition(runtime: Runtime, reportedState: RunState, error: unknown): Promise<void> {
    if ((error as { code?: unknown } | null)?.code !== "VSUP_INVALID_STATE") throw error;
    const message = redactSecrets(error instanceof Error ? error.message : "Invalid run state transition.").slice(0, 512);
    await this.serial(runtime, async () => this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "warning", data: { reason: "ignored_backend_state_transition", backend_state: reportedState, run_state: runtime.record.state, message } }, true)).catch(() => undefined);
  }

  private async appendEvent(runtime: Runtime, event: Parameters<BackendCallbacks["onEvent"]>[0], allowTerminal = false): Promise<void> {
    if (isTerminal(runtime.record.state) && !allowTerminal) return;
    await this.ensureLoaded(runtime);
    if (runtime.logUnavailable || (isTerminal(runtime.record.state) && !allowTerminal)) { if (runtime.logUnavailable) runtime.eventsDropped = true; return; }
    const type = redactSecrets(String(event.type).slice(0, 128));
    let data = event.data ?? {};
    if (/reasoning|thought/i.test(type)) {
      const omitted = Buffer.byteLength(JSON.stringify(data));
      data = { present: true, bytes_omitted: omitted };
    } else {
      data = sanitizeForPersistence(data) as Record<string, unknown>;
      if (type === "agent_message" || type === "assistant_message" || type === "message") {
        const text = typeof data.text === "string" ? data.text : "";
        if (text && !this.appendTranscript(runtime, text)) {
          runtime.transcriptOverflow = true;
          queueMicrotask(() => { this.fail(runtime, supervisorError("VSUP_OUTPUT_LIMIT", "The transcript reached its configured byte limit.")).catch((failure: unknown) => this.reportBackground(runtime, "output-limit", failure)); });
        }
      }
    }
    const full: SupervisorEvent = {
      schemaVersion: SCHEMA_VERSION,
      seq: runtime.eventSeq + 1,
      timestamp: new Date().toISOString(),
      runId: runtime.record.runId,
      backend: runtime.record.backend,
      source: event.source,
      type,
      severity: event.severity,
      data
    };
    try { if (!this.logFor(runtime).append(eventToWire(full))) { runtime.eventsDropped = true; return; } }
    catch (error) {
      runtime.eventsDropped = true;
      if (error instanceof RangeError) {
        runtime.cancelRequested = true;
        queueMicrotask(() => { this.fail(runtime, supervisorError("VSUP_OUTPUT_LIMIT", "The event log reached its configured byte limit.")).catch((failure: unknown) => this.reportBackground(runtime, "output-limit", failure)); });
        return;
      }
      throw asStorageError(error, runtime.directory, { eventLog: true });
    }
    runtime.events.push(full); runtime.eventSeq = full.seq;
    this.notify(runtime);
  }

  private endTranscriptTurn(runtime: Runtime): void {
    if (runtime.transcript && !runtime.transcript.endsWith("\n")) runtime.transcript += "\n";
  }

  private appendTranscript(runtime: Runtime, text: string): boolean {
    const safe = String(text);
    const next = `${runtime.transcript}${safe}`;
    if (Buffer.byteLength(next) > runtime.record.limits.maxTranscriptBytes) return false;
    runtime.transcript = next;
    return true;
  }

  private async applyBackendState(runtime: Runtime, state: RunState, update?: BackendStateUpdate): Promise<void> {
    if (isTerminal(runtime.record.state) || runtime.record.state === "closing") return;
    const { approvals, ...recordUpdate } = update ?? {};
    if (approvals) runtime.approvals = approvals;
    const outcome = this.reportedOutcome(runtime, state, recordUpdate.error);
    if (outcome && runtime.record.state === "completed") { await this.settle(runtime, outcome); return; }
    if (state === "awaiting_validation") {
      await this.settle(runtime, { state: "failed", error: supervisorError("VSUP_INVALID_STATE", "A one-shot backend cannot retain a session for continuation.") });
      return;
    }
    if (recordUpdate.preparation) runtime.record.preparation = recordUpdate.preparation;
    if (recordUpdate.modelObservations) runtime.record.modelObservations = recordUpdate.modelObservations;
    if (recordUpdate.usage) runtime.record.usage = recordUpdate.usage;
    if (recordUpdate.result) recordUpdate.result = { ...recordUpdate.result, answerPresent: hasText(recordUpdate.result.summary) };
    if (recordUpdate.result) runtime.record.result = recordUpdate.result;
    if (recordUpdate.process) runtime.record.process = recordUpdate.process;
    if (recordUpdate.pin) runtime.record.pin = recordUpdate.pin;
    if (outcome) { await this.settle(runtime, outcome); return; }
    await this.setState(runtime, state, {
      ...recordUpdate,
      ...(state === "running" && !runtime.record.startedAt ? { startedAt: new Date().toISOString() } : {})
    });
  }

  private reportedOutcome(runtime: Runtime, state: RunState, error: SupervisorError | undefined): SettleOutcome | undefined {
    if (state !== "completed" && state !== "failed" && state !== "cancelled") return undefined;
    if (state === "completed" && runtime.requestedOutcome?.error?.code === "VSUP_TIMEOUT") return { state };
    if (runtime.requestedOutcome) return runtime.requestedOutcome;
    if (state === "completed") return { state };
    if (state === "failed" && error?.code === "VSUP_BACKEND_CRASHED" && runtime.deadlineAt !== undefined && Date.now() >= runtime.deadlineAt) {
      return { state, error: supervisorError("VSUP_TIMEOUT", "The run exceeded its configured timeout.") };
    }
    return state === "failed" && error ? { state, error } : { state };
  }

  private requestOutcome(runtime: Runtime, outcome: RequestedOutcome): RequestedOutcome {
    runtime.cancelRequested = true;
    runtime.requestedOutcome ??= outcome;
    this.clearProgress(runtime);
    return runtime.requestedOutcome;
  }

  private async cancelBackendSession(runtime: Runtime, deadlineMs = BACKEND_RELEASE_DEADLINE_MS, waitForStartup = true): Promise<void> {
    const backend = runtime.backend; const handle = runtime.handle;
    if (backend && handle) {
      const cancellation = Promise.resolve().then(() => backend.cancel(handle, runtime.requestedOutcome?.error?.code));
      if (!await settlesWithin(cancellation, deadlineMs)) {
        this.reportBackground(runtime, "backend-cancel", new Error("Worker cancellation exceeded its shutdown deadline."));
        const terminateNow = backend.terminateNow;
        if (terminateNow) {
          const emergencyTermination = Promise.resolve().then(() => terminateNow.call(backend, handle));
          if (!await settlesWithin(emergencyTermination, SHUTDOWN_TERMINATE_MS)) throw new Error("Owned worker termination exceeded its bounded deadline; termination remains unverified.");
          await emergencyTermination;
        } else throw new Error("Owned worker cancellation exceeded its bounded deadline; termination remains unverified.");
      } else {
        await cancellation;
      }
    }
    if (waitForStartup) await runtime.starting;
  }

  private async settle(runtime: Runtime, requested: SettleOutcome): Promise<void> {
    const current = runtime.record.state;
    if (isTerminal(current) || current === "closing") return;
    if (current === "completed") return;
    let outcome = withProviderRetry(requested, runtime.providerRetry);
    if (outcome.state === "completed") { noteRetryBeforeProviderError(runtime); this.retriedRequests.delete(retryRequestKey(runtime.record)); }
    try {
      await this.ensureLoaded(runtime);
      this.endTranscriptTurn(runtime);
      try { await this.releaseSession(runtime); }
      catch (error) {
        const workerError = supervisorError("VSUP_BACKEND_ERROR", "Worker termination could not be verified. The run is retained with its active slot and owned handle for safe retry.");
        outcome = { state: "failed", error: workerError };
        runtime.record.error = workerError;
        await this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "error", data: { reason: "worker_termination_unverified", message: describeFailure(error) } }, true).catch(() => undefined);
      }
      if (outcome.error) runtime.record.error = outcome.error;
      await this.assessReviewIntegrity(runtime, outcome.state);
      try { await this.finalizeArtifacts(runtime, outcome.state); }
      catch (error) {
        if (outcome.state === "completed") outcome = { state: "failed", error: isCodedFailure(error) ? normalizeError(error) : supervisorError("VSUP_ARTIFACT_ERROR", "Could not finish and verify the run artifacts.") };
        else await this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "warning", data: { reason: "artifact_finalization_failed", message: describeFailure(error) } }, true).catch(() => undefined);
        if (outcome.error) runtime.record.error = outcome.error;
        await this.writeFallbackResult(runtime, outcome.state);
      }
      await this.setState(runtime, outcome.state, { ...(outcome.error ? { error: outcome.error } : {}), finishedAt: new Date().toISOString() });
      this.noteProviderRefusal(runtime, outcome);
      delete runtime.requestedOutcome;
    } finally {
      if (!runtime.handle) this.releaseSlot(runtime);
      this.notify(runtime);
    }
  }

  private async settleRecovered(runtime: Runtime): Promise<void> {
    const record = runtime.record;
    const previous = record.state;
    if (isTerminal(previous) || previous === "completed") return;
    const now = new Date().toISOString();
    const lastSeen = [record.createdAt, record.updatedAt, record.launchedAt];
    record.state = "failed";
    record.executionState = "failed";
    record.error = supervisorError("VSUP_BACKEND_CRASHED", "The supervisor restarted while this one-shot run was active. The task was not resumed or replayed.");
    record.updatedAt = now; record.finishedAt = now;
    const leftover = await this.removeLeftoverPrivateState(runtime, lastSeen);
    const restartWarning = "The supervisor restarted while the run was active; no worker was resumed or task replayed.";
    await this.writeFallbackResult(runtime, "failed", leftover.removed ? restartWarning : `${restartWarning} ${PRIVATE_STATE_RETAINED_WARNING}`);
    try { await this.persist(runtime); }
    catch (error) { if (!this.degrade(runtime, error)) throw error; }
  }

  private async awaitWorkerWindow(record: RunRecord, lastSeen: ReadonlyArray<string | undefined>): Promise<void> {
    if (this.recoveryWorkerWindowMs <= 0) return;
    const latest = Math.max(...lastSeen.map((stamp) => (stamp === undefined ? 0 : Date.parse(stamp) || 0)));
    const reaperDeadline = latest + record.limits.timeoutSeconds * 1000 + RECOVERY_REAPER_DEADLINE_SLACK_MS;
    if (Date.now() >= reaperDeadline + this.recoveryWorkerWindowMs) return;
    this.workerWindowEndsAt ??= Date.now() + this.recoveryWorkerWindowMs;
    const remaining = this.workerWindowEndsAt - Date.now();
    if (remaining > 0) await new Promise<void>((resolve) => { setTimeout(resolve, remaining); });
  }

  private async removeLeftoverPrivateState(runtime: Runtime, lastSeen: ReadonlyArray<string | undefined>): Promise<{ removed: boolean }> {
    const names = [...Object.values(PRIVATE_DIRECTORY_NAMES), "antigravity-home", "antigravity-tmp"];
    const present = await Promise.all(names.map((name) => lstat(path.join(runtime.directory, name)).then(() => true, () => false)));
    if (present.some(Boolean)) await this.awaitWorkerWindow(runtime.record, lastSeen);
    await unlink(path.join(runtime.directory, "antigravity-home", "Library", "Keychains")).catch(() => undefined);
    const results = await Promise.allSettled(names.map((name) => rm(path.join(runtime.directory, name), { recursive: true, force: true, maxRetries: 2 })));
    const failed = results.some((result) => result.status === "rejected");
    if (failed) reportBackgroundFailure("recovery-private-state", new Error(`Private Vibe state of run ${runtime.record.runId} could not be deleted.`));
    return { removed: !failed };
  }

  private reportBackground(runtime: Runtime | undefined, context: string, error: unknown): void {
    reportBackgroundFailure(context, error);
    if (!runtime || this.stopping) return;
    this.serial(runtime, () => this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "warning", data: { reason: "background_failure", context, message: describeFailure(error) } }, true)).catch(() => undefined);
  }

  private noteEventFailure(runtime: Runtime, error: unknown): void {
    if (this.degrade(runtime, asStorageError(error, runtime.directory, { eventLog: true }))) return;
    const description = describeFailure(error);
    runtime.reportedEventFailures ??= new Set();
    if (runtime.reportedEventFailures.has(description)) return;
    runtime.reportedEventFailures.add(description);
    reportBackgroundFailure("event", error);
  }

  private degrade(runtime: Runtime, error: unknown): boolean {
    const fault = storageErrorDetails(error);
    if (!fault) return false;
    if (!runtime.storageDegraded) { runtime.storageDegraded = fault; reportBackgroundFailure("storage", error); }
    runtime.storageHealed = { meta: false, event: false };
    return true;
  }

  private noteStorageSuccess(runtime: Runtime, kind: "meta" | "event"): void {
    const healed = runtime.storageHealed;
    if (!runtime.storageDegraded || !healed) return;
    healed[kind] = true;
    if (healed.meta && healed.event) { delete runtime.storageDegraded; delete runtime.storageHealed; }
  }

  private async finalizeArtifacts(runtime: Runtime, resultState: RunState = runtime.record.state): Promise<void> {
    try { await this.writeArtifacts(runtime, resultState); }
    catch (error) { throw asStorageError(error, runtime.directory); }
  }

  private async writeFallbackResult(runtime: Runtime, resultState: RunState, warning = ARTIFACTS_INCOMPLETE_WARNING): Promise<void> {
    const previous = runtime.record.result;
    const warnings = withoutStopReasonWarnings(previous?.warnings ?? []);
    runtime.record.result = {
      ...(previous?.stopReason ? { stopReason: previous.stopReason } : {}),
      summary: hasText(previous?.summary) ? previous.summary : runtime.record.executionState === "not_started" ? NOT_STARTED_SUMMARY : "Vibe run ended before normal completion.",
      artifacts: previous?.artifacts ?? [],
      changedFiles: previous?.changedFiles ?? [],
      warnings: warnings.includes(warning) ? warnings : [...warnings, warning],
      ...(previous?.integrity ? { integrity: previous.integrity } : {}),
      ...(previous?.contextReads ? { contextReads: previous.contextReads } : {}),
      answerPresent: previous?.answerPresent === true
    };
    await atomicWriteJson(path.join(runtime.directory, "result.json"), this.resultWire(runtime, resultState)).catch((error: unknown) => this.degrade(runtime, asStorageError(error, runtime.directory)));
  }

  private resultWire(runtime: Runtime, resultState: RunState): Record<string, unknown> {
    const record = runtime.record; const result = record.result;
    return {
      schema_version: 1, supervisor_version: record.supervisorVersion ?? null, run_id: record.runId, state: resultState, backend: record.backend,
      ...(result?.stopReason ? { stop_reason: result.stopReason } : {}),
      ...(record.sessionMode === "correctable" ? { candidate_revision: record.candidateRevision ?? null, candidate_patch_sha256: record.candidatePatchSha256 ?? null, candidate_revisions: record.candidateRevisions ?? [] } : {}),
      ...(record.preparedContextManifestSha256 ? { prepared_context_manifest_sha256: record.preparedContextManifestSha256 } : {}), ...(record.allowedWritePaths ? { allowed_write_paths: record.allowedWritePaths } : {}),
      summary: result?.summary ?? "",
      verification: record.verification ?? { status: "not_requested", checks: [] },
      assessments: record.sessionMode === "correctable" ? (record.assessments ?? []).filter((assessment) => assessment.candidate_revision === record.candidateRevision && assessment.patch_sha256 === record.candidatePatchSha256) : record.assessments ?? [],
      workspace: { source: record.sourceWorkspace, worker: record.workerWorkspace },
      artifacts: (result?.artifacts ?? []).map(artifactToWire), changed_files: result?.changedFiles ?? [],
      ...(record.error ? { error: record.error } : {}),
      ...(record.usage ? { usage: usageToWire(record.usage) } : {}), warnings: result?.warnings ?? [],
      ...(result?.integrity ? { integrity: integrityToWire(result.integrity) } : {}),
      ...(result?.findings ? { findings: result.findings } : {}),
      ...(result?.contextReads ? { context_reads: contextReadsToWire(result.contextReads) } : {}),
      answer_present: result?.answerPresent === true
    };
  }

  private async workerUpdatedWarning(runtime: Runtime): Promise<string | undefined> {
    const launched = runtime.record.pin;
    const backend = runtime.backend ?? this.backends.get(runtime.record.backend);
    if (!launched || !backend?.workerIdentity) return undefined;
    try {
      const current = await withDeadline(backend.workerIdentity(), WORKER_IDENTITY_DEADLINE_MS, "Worker identity re-read exceeded its deadline.");
      if (current.digest === launched.recordSha256 && (current.version === null || current.version === launched.vibeVersion)) return undefined;
      return workerUpdatedDuringRunWarning(runtime.record.backend, { version: launched.vibeVersion, digest: launched.recordSha256 }, current);
    } catch (error) {
      if (supervisorErrorOf(error)?.code === "VSUP_PREPARATION_TIMEOUT") return undefined;
      const reason = error instanceof PinCheckError ? error.reason : (error as { code?: unknown } | null)?.code;
      return workerUnreadableAfterRunWarning(runtime.record.backend, typeof reason === "string" ? reason : "unreadable");
    }
  }

  private async writeArtifacts(runtime: Runtime, resultState: RunState): Promise<void> {
    await this.ensureLoaded(runtime);
    const workerUpdated = await this.workerUpdatedWarning(runtime);
    const artifactDir = path.join(runtime.directory, "artifacts");
    await createPrivateDir(artifactDir);
    let patchInfo: { patchPath: string; statPath: string; sha256: string; bytes: number; changedFiles: string[] } | undefined;
    if (runtime.record.mode === "edit" && runtime.record.worktree) {
      patchInfo = await exportDirtySnapshot(runtime.record.workerWorkspace, artifactDir, runtime.record.worktree.baseRef, runtime.record.limits.maxArtifactBytes);
      runtime.verifiedPatch = { patchPath: patchInfo.patchPath, sha256: patchInfo.sha256 };
      await this.atomicWriteText(path.join(artifactDir, "changed-files.json"), JSON.stringify({ schema_version: 1, changed_files: patchInfo.changedFiles }, null, 2) + "\n");
    }
    await this.atomicWriteText(path.join(runtime.directory, "transcript.md"), runtime.transcript.slice(0, runtime.record.limits.maxTranscriptBytes));
    const eventsPath = path.join(runtime.directory, "events.ndjson");
    try { await runtime.eventLog?.flush(); } catch (error) { throw asStorageError(error, runtime.directory, { eventLog: true }); }
    if (!runtime.logUnavailable) try {
      const info = await lstat(eventsPath);
      if (!info.isFile()) throw asStorageError(Object.assign(new Error("Unsafe event log"), { code: info.isSymbolicLink() ? "ELOOP" : info.isDirectory() ? "EISDIR" : "ENOTSUP", path: eventsPath }), runtime.directory, { eventLog: true });
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") await this.atomicWriteText(eventsPath, ""); else throw error; }
    const artifacts: NonNullable<RunRecord["result"]>["artifacts"] = [];
    if (patchInfo) {
      artifacts.push(await describeArtifact("diff.patch", patchInfo.patchPath, "text/x-diff"));
      artifacts.push(await describeArtifact("diff.stat", patchInfo.statPath, "text/plain"));
      const changedPath = path.join(artifactDir, "changed-files.json");
      artifacts.push(await describeArtifact("changed-files.json", changedPath, "application/json"));
    }
    artifacts.push(await describeArtifact("transcript.md", path.join(runtime.directory, "transcript.md"), "text/markdown"));
    if (!runtime.logUnavailable) artifacts.push(await describeArtifact("events.ndjson", path.join(runtime.directory, "events.ndjson"), "application/x-ndjson"));
    if (runtime.approvals) {
      const approvalsPath = path.join(artifactDir, APPROVALS_FILE);
      await this.atomicWriteText(approvalsPath, JSON.stringify(sanitizeForPersistence(approvalsToWire(runtime.record.runId, runtime.approvals)), null, 2) + "\n");
      artifacts.push(await describeArtifact(APPROVALS_FILE, approvalsPath, "application/json"));
    }
    let findingsSummary: FindingsArtifact["summary"] | undefined;
    let findingsMissing = false;
    if (runtime.record.mode === "review" && runtime.record.output === "findings") {
      if (runtime.sourceSnapshot && !runtime.sourceManifest) await this.loadLaunchManifest(runtime);
      const snapshot: WorkspaceSnapshot | undefined = runtime.sourceSnapshot && runtime.sourceManifest
        ? { sha256: runtime.sourceSnapshot, manifest: runtime.sourceManifest }
        : undefined;
      const extracted = extractFindingsJsonBlock(runtime.transcript)
        ?? (runtime.record.result?.summary ? extractFindingsJsonBlock(runtime.record.result.summary) : null);
      const findingsArtifact: FindingsArtifact = extracted === null
        ? {
            version: 1,
            findings: [],
            rejected: [{ raw: null, reason: "schema_invalid" }],
            summary: { total: 0, errors: 0, warnings: 0, info: 0, hints: 0, rejected: 1 }
          }
        : await validateFindings({
            rawFindings: extracted.findings,
            workspace: runtime.record.sourceWorkspace,
            snapshot,
            excluded: workspaceAnchors(runtime.record.exclusions ?? [], runtime.record.sourceWorkspace)
          });
      const findingsPath = path.join(artifactDir, "findings.json");
      await this.atomicWriteText(findingsPath, JSON.stringify(sanitizeForPersistence(findingsArtifact), null, 2) + "\n");
      artifacts.push(await describeArtifact("findings.json", findingsPath, "application/json"));
      findingsSummary = findingsArtifact.summary;
      findingsMissing = extracted === null;
    }
    const artifactBytes = artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0);
    if (artifactBytes > runtime.record.limits.maxArtifactBytes) throw codedError("VSUP_OUTPUT_LIMIT", "Run artifacts exceeded the configured byte limit.");
    const stopReason = runtime.record.result?.stopReason;
    const recordedSummary = runtime.record.result?.summary;
    const reviewWithoutAnswer = runtime.record.mode === "review" && resultState === "completed" && !hasText(recordedSummary) && (stopReason === undefined || stopReason === "end_turn");
    const summary = hasText(recordedSummary) ? recordedSummary : runtime.record.executionState === "not_started" ? NOT_STARTED_SUMMARY : reviewWithoutAnswer ? NO_ANSWER_SUMMARY : resultState === "completed" ? completedSummary(stopReason, runtime.record.backend) : "Vibe run ended before normal completion.";
    const stopWarning = resultState === "completed" ? stopReasonWarning(stopReason) : undefined;
    const carriedWarnings = withoutStopReasonWarnings(runtime.record.result?.warnings ?? []).filter((warning) => !(reviewWithoutAnswer && warning === NO_FINAL_MESSAGE_WARNING));
    if (runtime.logUnavailable) carriedWarnings.push(`${UNREADABLE_LOG_WARNING} (${runtime.logUnavailable.reason})`);
    const computedReads = runtime.record.result?.contextReads ?? await this.contextReads(runtime);
    const contextReads = computedReads === "undetermined" ? undefined : computedReads;
    const warnings = stopWarning ? [...carriedWarnings, stopWarning] : carriedWarnings;
    const addWarning = (warning: string | undefined): void => { if (warning && !warnings.includes(warning)) warnings.push(warning); };
    if (reviewWithoutAnswer) addWarning(NO_ANSWER_WARNING);
    if (findingsMissing) addWarning(FINDINGS_MISSING_WARNING);
    if (contextReads) addWarning(contextReadsWarning(contextReads));
    if (computedReads === "undetermined") addWarning(READS_UNDETERMINED_WARNING);
    addWarning(runtime.refreshWarning);
    addWarning(workerUpdated);
    runtime.record.result = {
      ...(stopReason ? { stopReason } : {}),
      summary,
      artifacts,
      changedFiles: patchInfo?.changedFiles ?? [],
      warnings,
      ...(runtime.record.result?.integrity ? { integrity: runtime.record.result.integrity } : {}),
      ...(findingsSummary ? { findings: findingsSummary } : {}),
      ...(contextReads ? { contextReads } : {}),
      answerPresent: runtime.record.result?.answerPresent === true
    };
    if (runtime.record.acceptanceContract && !patchInfo) runtime.record.verification = { status: "incomplete", checks: [{ id: "$artifacts", status: "incomplete", reason: "patch-unavailable" }] };
    if (runtime.record.acceptanceContract && patchInfo && runtime.record.worktree) {
      try {
        const patch = await readOwnedFile(patchInfo.patchPath, runtime.record.limits.maxArtifactBytes);
        runtime.record.verification = await captureVerification({ directory: runtime.directory, source: runtime.record.sourceWorkspace, base: runtime.record.worktree.baseRef, patch, contract: runtime.record.acceptanceContract, executionState: runtime.record.executionState === "not_started" ? "not_started" : resultState === "completed" ? "completed" : resultState === "cancelled" ? "cancelled" : "failed", ...(stopReason ? { stopReason } : {}), backend: runtime.record.backend, maxBytes: runtime.record.limits.maxArtifactBytes - artifactBytes });
      } catch {
        runtime.record.verification = { status: "incomplete", contract_sha256: contractDigest(runtime.record.acceptanceContract), checks: [{ id: "$artifacts", status: "incomplete", reason: "verification-inputs-unavailable" }] };
      }
    }
    await atomicWriteJson(path.join(runtime.directory, "result.json"), this.resultWire(runtime, resultState));
    await this.persist(runtime);
  }

  private async atomicWriteText(file: string, value: string): Promise<void> {
    const directory = path.dirname(file); await createPrivateDir(directory);
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    const handle = await open(temp, "wx", 0o600);
    try {
      await handle.writeFile(value, "utf8"); await handle.sync(); await handle.close();
      await rename(temp, file);
      const dir = await open(directory, "r"); try { await dir.sync(); } finally { await dir.close(); }
    } catch (error) { await handle.close().catch(() => undefined); await rm(temp, { force: true }).catch(() => undefined); throw error; }
  }

  private savedPatchExport(runtime: Runtime): { patchPath: string; sha256: string } | undefined {
    if (runtime.verifiedPatch) return runtime.verifiedPatch;
    const artifact = runtime.record.result?.artifacts?.find((candidate) => candidate.name === "diff.patch");
    if (!artifact?.sha256 || !artifact.path || path.resolve(artifact.path) !== path.join(runtime.directory, "artifacts", "diff.patch")) return undefined;
    return { patchPath: path.resolve(artifact.path), sha256: artifact.sha256 };
  }

  private async cleanupWorktree(runtime: Runtime): Promise<WorktreeCleanup> {
    const worktree = runtime.record.worktree;
    if (!worktree) return { removed: false };
    if (!worktree.createdBySupervisor) return { removed: false, reason: "The worktree was not created by the supervisor." };
    const expectedPath = path.join(path.resolve(this.dataDir), "worktrees", runtime.record.runId);
    if (path.resolve(worktree.path) !== expectedPath || path.resolve(runtime.record.workerWorkspace) !== expectedPath) {
      return { removed: false, reason: `The saved worktree identity does not match the run-owned path ${expectedPath}.` };
    }
    const admittedRoot = runtime.record.admittedRoot;
    if (admittedRoot) {
      const canonicalSource = await realpath(runtime.record.sourceWorkspace).catch(() => undefined);
      if (canonicalSource !== runtime.record.sourceWorkspace) return { removed: false, reason: "The saved source workspace no longer resolves to its canonical path." };
      if (!isPathWithinRoot(admittedRoot, canonicalSource)) return { removed: false, reason: "The saved source workspace is outside the root it was admitted under." };
    } else {
      try {
        const canonicalSource = await resolveCanonicalRoot(runtime.record.sourceWorkspace, this.config.allowedWorkspaceRoots);
        if (canonicalSource !== runtime.record.sourceWorkspace) return { removed: false, reason: "The saved source workspace no longer matches its canonical allowed path." };
      } catch { return { removed: false, reason: "The saved source workspace is no longer an allowed canonical path." }; }
    }
    if (!worktree.baseRef) return { removed: false, reason: "The saved worktree base reference is incomplete." };
    let verified = this.savedPatchExport(runtime);
    if (!verified) {
      try { await this.finalizeArtifacts(runtime, await this.settledResultState(runtime)); }
      catch (error) { return { removed: false, reason: redactSecrets(error instanceof Error ? error.message : "The worktree could not be exported before removal.").slice(0, MAX_RETAINED_REASON_CHARS) }; }
      verified = this.savedPatchExport(runtime);
    }
    if (!verified) return { removed: false, reason: "No verified patch export is available for this worktree." };
    try { await removeVerifiedWorktree(runtime.record.sourceWorkspace, worktree, verified, expectedPath, runtime.record.limits.maxArtifactBytes); }
    catch (error) { return { removed: false, reason: redactSecrets(error instanceof Error ? error.message : "Worktree cleanup was refused.").slice(0, MAX_RETAINED_REASON_CHARS) }; }
    delete runtime.record.worktree;
    runtime.record.cleanup = { worktree: "removed", checked_at: new Date().toISOString() };
    try { await this.persist(runtime); }
    catch (error) { if (!this.degrade(runtime, error)) throw error; }
    return { removed: true };
  }

  private async settledResultState(runtime: Runtime): Promise<RunState> {
    const text = await this.readArtifactText(runtime, path.join(runtime.directory, "result.json"), MAX_META_BYTES);
    try {
      const state = (JSON.parse(text ?? "") as { state?: unknown }).state;
      if (typeof state === "string" && SETTLED_RESULT_STATES.has(state as RunState)) return state as RunState;
    } catch {}
    return "cancelled";
  }

  private noteActivity(runtime: Runtime, kind: string): void {
    if (this.stopping) return;
    runtime.lastActivity = { at: Date.now(), kind };
    this.watchProgress(runtime);
  }

  private clearProgress(runtime: Runtime): void {
    if (runtime.progressTimer) clearTimeout(runtime.progressTimer);
    delete runtime.progressTimer;
  }

  private watchProgress(runtime: Runtime): void {
    this.clearProgress(runtime);
    const seconds = this.config.limits.workerProgressTimeoutSeconds;
    if (this.stopping || !(seconds > 0) || runtime.record.state !== "running" || runtime.requestedOutcome) return;
    runtime.progressArmedAt = Date.now();
    runtime.progressTimer = setTimeout(() => { this.noProgress(runtime, seconds).catch((error: unknown) => this.reportBackground(runtime, "progress-watchdog", error)); }, seconds * 1000);
    runtime.progressTimer.unref?.();
  }

  private async noProgress(runtime: Runtime, seconds: number): Promise<void> {
    delete runtime.progressTimer;
    if (this.stopping || runtime.requestedOutcome || runtime.record.state !== "running") return;
    const since = runtime.lastActivity?.at ?? runtime.progressArmedAt ?? Date.now() - seconds * 1000;
    const silence = Math.max(1, Math.round((Date.now() - since) / 1000));
    const lastKind = runtime.lastActivity?.kind ?? "none";
    this.requestOutcome(runtime, { state: "failed", error: supervisorError("VSUP_NO_PROGRESS", `The worker produced no output for ${seconds} seconds.`) });
    await this.serial(runtime, async () => {
      if (runtime.record.state !== "running") return;
      await this.appendEvent(runtime, { source: "supervisor", type: "diagnostic", severity: "warning", data: { reason: "no_progress", silence_seconds: silence, last_activity_kind: lastKind, message: `The worker produced no output for ${seconds} seconds.` } }).catch(() => undefined);
    });
    await this.cancelBackendSession(runtime);
    await this.serial(runtime, async () => {
      if (runtime.record.state !== "running") return;
      await this.settle(runtime, runtime.requestedOutcome ?? { state: "failed", error: supervisorError("VSUP_NO_PROGRESS", `The worker produced no output for ${seconds} seconds.`) });
    });
  }

  private async deadline(runtime: Runtime): Promise<void> {
    if (isTerminal(runtime.record.state) || runtime.record.state === "completed") return;
    const outcome = this.requestOutcome(runtime, { state: "failed", error: supervisorError("VSUP_TIMEOUT", "The run exceeded its configured timeout.") });
    if (outcome.error?.code === "VSUP_TIMEOUT") await this.serial(runtime, async () => {
      if (isTerminal(runtime.record.state) || runtime.record.state === "completed") return;
      await this.appendEvent(runtime, { source: "supervisor", type: "timeout", severity: "warning", data: { timeout_seconds: runtime.record.limits.timeoutSeconds } }).catch(() => undefined);
    });
    await this.cancelBackendSession(runtime);
    await this.serial(runtime, async () => {
      if (isTerminal(runtime.record.state) || runtime.record.state === "completed") return;
      await this.settle(runtime, outcome);
    });
  }

  private async setState(runtime: Runtime, state: RunState, update?: Partial<Pick<RunRecord, "usage" | "result" | "error" | "process" | "modelObservations" | "preparation" | "executionState" | "candidateRevision" | "candidatePatchSha256"> & { startedAt?: string; finishedAt?: string }>): Promise<void> {
    if (isTerminal(runtime.record.state) && state !== "closing" && state !== "closed") return;
    assertTransition(runtime.record.state, state);
    if ((state === "completed" || state === "failed" || state === "cancelled") && runtime.record.executionState !== "not_started") runtime.record.executionState = state;
    if (update?.executionState) runtime.record.executionState = update.executionState;
    else if ((state === "closing" || state === "closed") && !runtime.record.executionState && (runtime.record.state === "completed" || runtime.record.state === "failed" || runtime.record.state === "cancelled")) runtime.record.executionState = runtime.record.state;
    runtime.record.state = state;
    runtime.record.updatedAt = new Date().toISOString();
    if (update?.preparation) runtime.record.preparation = update.preparation;
    if (update?.modelObservations) runtime.record.modelObservations = update.modelObservations;
    if (update?.usage) runtime.record.usage = update.usage;
    if (update?.result) runtime.record.result = update.result;
    if (update?.error) runtime.record.error = update.error;
    if (update?.process) runtime.record.process = update.process;
    if (update?.candidateRevision !== undefined) runtime.record.candidateRevision = update.candidateRevision;
    if (update?.candidatePatchSha256) runtime.record.candidatePatchSha256 = update.candidatePatchSha256;
    if (update?.startedAt) runtime.record.startedAt = update.startedAt;
    if (update?.finishedAt) runtime.record.finishedAt = update.finishedAt;
    if ((isTerminal(state) || state === "completed") && runtime.timer) clearTimeout(runtime.timer);
    if (state === "running") delete runtime.lastActivity;
    this.watchProgress(runtime);
    try { await this.persist(runtime); }
    catch (error) { if (!this.degrade(runtime, error)) throw error; }
    if (isTerminal(state)) this.persisted.set(runtime.record.runId, runtime.record);
    this.notify(runtime);
  }

  private async persist(runtime: Runtime): Promise<void> {
    try { await runtime.eventLog?.flush(); }
    catch (error) { if (!this.degrade(runtime, asStorageError(error, runtime.directory, { eventLog: true }))) throw error; }
    const write = runtime.persistChain.then(() => atomicWriteJson(path.join(runtime.directory, "meta.json"), runToWire(runtime.record)));
    runtime.persistChain = write.then(() => undefined, () => undefined);
    try { await write; }
    catch (error) { throw asStorageError(error, runtime.directory); }
    this.noteStorageSuccess(runtime, "meta");
  }

  private serial<T>(runtime: Runtime, fn: () => Promise<T>): Promise<T> {
    const next = runtime.serial.then(fn, fn);
    runtime.serial = next.then(() => undefined, () => undefined);
    return next;
  }

  private releaseSlot(runtime: Runtime): void {
    if (runtime.slot) { runtime.slot = false; this.activeSlots = Math.max(0, this.activeSlots - 1); }
    if (runtime.timer) clearTimeout(runtime.timer);
    if (runtime.progressTimer) clearTimeout(runtime.progressTimer);
    delete runtime.progressTimer;
  }

  private async releaseSession(runtime: Runtime): Promise<void> {
    const backend = runtime.backend; const handle = runtime.handle;
    if (backend && handle) {
      await this.closeBackendHandle(runtime, backend, handle);
      if (runtime.handle === handle) delete runtime.handle;
    }
  }

  private async closeBackendHandle(runtime: Runtime, backend: SupervisorBackend, handle: BackendRunHandle): Promise<void> {
    if (runtime.closedHandles.has(handle)) return;
    const closing = Promise.resolve().then(() => backend.close(handle));
    if (!await settlesWithin(closing, BACKEND_RELEASE_DEADLINE_MS)) throw new Error("Worker cleanup exceeded its bounded deadline; termination remains unverified.");
    await closing;
    runtime.closedHandles.add(handle);
  }

  private armDeadline(runtime: Runtime, milliseconds: number): void {
    if (runtime.timer) clearTimeout(runtime.timer);
    runtime.deadlineAt = Date.now() + milliseconds;
    runtime.timer = setTimeout(() => { this.deadline(runtime).catch((error: unknown) => this.reportBackground(runtime, "deadline", error)); }, milliseconds);
    runtime.timer.unref?.();
  }

  private async loadLaunchManifest(runtime: Runtime): Promise<void> {
    const text = await this.readArtifactText(runtime, path.join(runtime.directory, LAUNCH_MANIFEST_FILE), MAX_MANIFEST_BYTES);
    const snapshot = text === undefined ? undefined : parseManifest(text);
    if (snapshot && snapshot.sha256 === runtime.sourceSnapshot) runtime.sourceManifest = snapshot.manifest;
  }

  private async assessReviewIntegrity(runtime: Runtime, outcome: SettleOutcome["state"]): Promise<void> {
    if (runtime.record.mode !== "review" || !runtime.record.launchedAt || runtime.record.result?.integrity) return;
    if (outcome !== "completed" && !runtime.sourceSnapshot && !runtime.snapshotFailed) return;
    const writeToolObserved = runtime.events.some(isWriteEvidence);
    let integrity: ReviewIntegrity;
    if (runtime.sourceSnapshot && !runtime.sourceManifest) await this.loadLaunchManifest(runtime);
    if (!runtime.sourceSnapshot) {
      integrity = { status: "unverified", writeToolObserved, reason: runtime.snapshotFailed ? "The launch snapshot failed: the workspace is too large or unreadable." : "No launch snapshot is available for this run." };
    } else if (!runtime.sourceManifest) {
      integrity = { status: "unverified", writeToolObserved, reason: "The launch manifest was not saved or could not be read (the run predates manifest persistence or the file is damaged), so the source workspace cannot be compared after the restart." };
    } else {
      try {
        const paths = await changedSinceSnapshot(runtime.record.sourceWorkspace, runtime.sourceManifest);
        if (paths.length === 0) integrity = { status: "verified", writeToolObserved };
        else {
          integrity = {
            status: "changed", writeToolObserved,
            changedPaths: paths.slice(0, MAX_INTEGRITY_PATHS), changedPathsTotal: paths.length,
            reason: `The source workspace content changed between the launch snapshot and the end of the run (${paths.length} paths).`
          };
        }
      } catch {
        integrity = { status: "unverified", writeToolObserved, reason: "The end-of-run snapshot failed: the workspace is too large or unreadable." };
      }
    }
    const warning = integrity.status === "changed" ? (writeToolObserved ? CHANGED_WITH_WRITE_WARNING : CHANGED_WARNING) : integrity.status === "unverified" ? UNVERIFIED_WARNING : undefined;
    const warnings = runtime.record.result?.warnings ?? [];
    runtime.record.result = { ...runtime.record.result, warnings: warning && !warnings.includes(warning) ? [...warnings, warning] : warnings, integrity };
    if (integrity.status !== "verified" || writeToolObserved) {
      await this.appendEvent(runtime, { source: "supervisor", type: "review_integrity", severity: integrity.status === "changed" && writeToolObserved ? "error" : "warning", data: integrityToWire(integrity) }).catch((error: unknown) => this.reportBackground(runtime, "review-integrity-event", error));
    }
  }

  private async contextReads(runtime: Runtime): Promise<ContextReads | "undetermined" | undefined> {
    const record = runtime.record;
    if (record.mode !== "review" || record.backend !== "app-server" || !runtime.started) return undefined;
    if (runtime.eventsDropped || runtime.logUnavailable || runtime.contextFiles.length !== (record.contextFileCount ?? 0)) return "undetermined";
    const root = await realpath(record.workerWorkspace).catch(() => record.workerWorkspace);
    const fileIn = async (base: string, file: string): Promise<string | undefined> => {
      const absolute = path.resolve(base, file);
      const real = await realpath(absolute).catch(() => absolute);
      if (!isPathWithinRoot(root, real) || real === root) return undefined;
      const info = await stat(real).catch(() => undefined);
      return info?.isFile() ? path.relative(root, real).split(path.sep).join("/") : undefined;
    };
    const resolvedNamed = await Promise.all(runtime.contextFiles.map((file) => fileIn(record.sourceWorkspace, file)));
    if (resolvedNamed.some((file) => file === undefined)) return "undetermined";
    const named = [...new Set(resolvedNamed as string[])];
    const readPaths = runtime.events.filter(isExecutedRead).map((event) => event.data.path as string);
    const read = new Set((await Promise.all([...new Set(readPaths)].map((file) => fileIn(record.workerWorkspace, file)))).filter((file): file is string => file !== undefined));
    return boundedContextReads({
      named: named.length,
      read: named.filter((file) => read.has(file)),
      unread: named.filter((file) => !read.has(file)),
      extra: [...read].filter((file) => !named.includes(file)).sort()
    }, MAX_CONTEXT_READ_PATHS);
  }

  private async fail(runtime: Runtime, error: SupervisorError): Promise<void> {
    if (isTerminal(runtime.record.state) || runtime.record.state === "completed" || runtime.record.state === "closing") return;
    const outcome = this.requestOutcome(runtime, { state: "failed", error });
    await this.cancelBackendSession(runtime);
    await this.serial(runtime, () => this.settle(runtime, outcome));
  }

  private neverSent(record: RunRecord): boolean {
    return record.executionState === "not_started" && (record.state === "failed" || record.state === "cancelled");
  }

  private sentAndFailed(record: RunRecord): boolean {
    return record.state === "failed" && record.executionState !== "not_started" && this.runs.get(record.runId)?.promptSent === true;
  }

  private noteProviderRefusal(runtime: Runtime, outcome: SettleOutcome): void {
    if (runtime.record.backend !== "app-server") return;
    const model = sessionModel(this.config.vibeModel);
    const details = outcome.error?.details;
    if (details?.reason === "provider_refused") {
      this.providerRefusal = { model: typeof details.model === "string" ? details.model : model, at: new Date().toISOString(), message: typeof details.message === "string" ? details.message.slice(0, MAX_PROVIDER_TEXT) : "" };
      return;
    }
    if (runtime.modelAnswered && this.providerRefusal?.model === model) this.providerRefusal = undefined;
  }

  private providerRefusalWarning(): string[] {
    const refusal = this.providerRefusal;
    if (!refusal || this.activeBackendKind !== "app-server" || refusal.model !== sessionModel(this.config.vibeModel)) return [];
    const reason = refusal.message ? ` ("${refusal.message}")` : "";
    return [`provider_refused: the model provider refused model ${refusal.model} at ${refusal.at} for a reason other than the API key${reason}, and no later run on it has had a model answer. A new run on this model is likely refused the same way unless the account's plan has changed; set vibe_model to a model the account can use, or start only if the plan has changed.`];
  }

  private async retryAuthorization(runtime: Runtime): Promise<{ task_authorize?: Awaited<ReturnType<typeof taskAuthorizeCommand>>; retry_after_seconds?: number }> {
    const record = runtime.record;
    const retryAfter = this.automaticRetry(record).after;
    const offered = this.neverSent(record) || retryAfter !== undefined;
    const wait = retryAfter === undefined ? {} : { retry_after_seconds: retryAfter };
    if (!offered || !this.policy.configPath) return wait;
    const baseRef = record.mode === "edit" ? record.worktree?.baseRef ?? runtime.baseRef ?? "HEAD" : undefined;
    try { return { task_authorize: await taskAuthorizeCommand({ configPath: this.policy.configPath, operation: record.mode, workspace: record.sourceWorkspace, baseRef }), ...wait }; }
    catch { return wait; }
  }

  private automaticRetry(record: RunRecord): RetryDecision {
    if (record.state !== "failed" || record.error?.retryable !== true) return {};
    if (!this.neverSent(record) && (!this.sentAndFailed(record) || !noChangedFiles(record))) return {};
    const request = retryRequestKey(record);
    const first = this.retriedRequests.get(request);
    if (first !== undefined && first !== record.runId) return { alreadyRetried: true };
    this.retriedRequests.set(request, record.runId);
    return { after: retryWaitSeconds(record.error) };
  }

  private nextAction(record: RunRecord, state: RunState, afterSeq?: number): string {
    if (this.neverSent(record) && record.state === state) return notSentNextAction(this.automaticRetry(record));
    switch (state) {
      case "awaiting_validation": return "This historical correction record cannot continue; inspect its preserved artifacts and close it.";
      case "completed": return record.result?.stopReason === STOP_REASON_PROVIDER_ERROR ? PROVIDER_ERROR_NEXT_ACTION : "Check stop_reason and warnings before trusting the result; call vibe_close when done.";
      case "failed": return record.state === state && this.sentAndFailed(record) ? spentGrantNextAction(record, this.automaticRetry(record)) : FAILED_NEXT_ACTION;
      case "cancelled": return FAILED_NEXT_ACTION;
      case "closing":
      case "closed": return "The run is closed; start a new run for more work.";
      default: return afterSeq === undefined
        ? "Call vibe_status with wait_seconds 120-300 until the run needs action."
        : `Call vibe_status again with after_seq=${afterSeq} and wait_seconds 120-300 until the run needs action.`;
    }
  }

  private requireRun(id: string): Runtime {
    if (!UUID_V4.test(id)) throw codedError("VSUP_NOT_FOUND", "Run was not found.");
    const runtime = this.runs.get(id);
    if (!runtime) throw codedError("VSUP_NOT_FOUND", "Run was not found.");
    return runtime;
  }
}

const NOT_STARTED_SUMMARY = "The worker never started, so the run never reached inference; read error for the launch failure.";

const FAILED_NEXT_ACTION = "Read error and warnings; call vibe_close when done.";
const STOP_REASON_PROVIDER_ERROR = "provider_error";
const PROVIDER_ERROR_NEXT_ACTION = "The model provider failed the turn after the worker's audited writes, so the patch may be unfinished. The acceptance contract and your checks judge it: read verification and warnings, run the focused checks, and if they fail, start a correction that continues from this patch rather than a rerun from the base. Call vibe_close when done.";
const PROVIDER_RETRY_STOPS: ReadonlySet<string> = new Set(["VSUP_TIMEOUT", "VSUP_NO_PROGRESS"]);

const RATE_LIMIT_RETRY_SECONDS = 300;
const TRANSIENT_RETRY_SECONDS = 60;
const HTTP_TOO_MANY_REQUESTS = 429;
const ONCE_MORE_FAILS = "if that attempt fails as well, report it rather than retrying again";

function retryWaitSeconds(error: SupervisorError): number {
  const given = error.details?.retry_after_seconds;
  if (typeof given === "number" && Number.isFinite(given) && given > 0) return Math.ceil(given);
  const rateLimited = error.code === "VSUP_RATE_LIMITED" || error.details?.retry_category === "rate_limited" || error.details?.http_status === HTTP_TOO_MANY_REQUESTS;
  return rateLimited ? RATE_LIMIT_RETRY_SECONDS : TRANSIENT_RETRY_SECONDS;
}

function hasPatch(record: RunRecord): boolean {
  return record.result?.artifacts?.some((artifact) => artifact.name === "diff.patch") === true;
}

function noChangedFiles(record: RunRecord): boolean {
  return record.mode !== "edit" || (hasPatch(record) && (record.result?.changedFiles?.length ?? 0) === 0);
}

interface RetryDecision { after?: number; alreadyRetried?: true }

function retryRequestKey(record: RunRecord): string {
  return record.dispatch?.request_sha256 ?? `${record.mode}\0${record.sourceWorkspace}\0${record.taskSha256}`;
}

const ALREADY_RETRIED = "this request already failed once on this server and was allowed its one retry, so report this failure and do not start it again by yourself";

function notSentNextAction(retry: RetryDecision): string {
  const cause = retry.after !== undefined
    ? `error.retryable is true, so wait ${retry.after} seconds (retry_after_seconds), then authorize the same request once more`
    : retry.alreadyRetried
      ? `error.retryable is true, but ${ALREADY_RETRIED}; after the owner agrees, authorize the same request again`
      : "Read error and fix its cause, then authorize the same request again";
  const once = retry.after === undefined ? "" : ` once; ${ONCE_MORE_FAILS}`;
  return `The task was never sent to the worker, so nothing ran. ${cause} (task_authorize, when present, is the command for this run's workspace, operation and base) and start it with the new authorization_id and attempt_id${once}; this run's grant stays spent. Call vibe_close on this run when done.`;
}

function spentGrantNextAction(record: RunRecord, retry: RetryDecision): string {
  const changed = record.mode === "edit" && (record.result?.changedFiles?.length ?? 0) > 0 && hasPatch(record);
  const advice = retry.after !== undefined
    ? ` error.retryable is true and ${record.mode === "edit" ? "the exported patch lists no changed files" : "a review writes nothing"}, so wait ${retry.after} seconds (retry_after_seconds), then authorize the same request once more (task_authorize, when present, is the command) and start it once; ${ONCE_MORE_FAILS}.`
    : retry.alreadyRetried
      ? ` error.retryable is true, but ${ALREADY_RETRIED}.`
      : changed
        ? " The worker's changed files are preserved in diff.patch: inspect and report them, and do not start this task again by yourself."
        : record.error?.retryable === true
          ? " error.retryable is true, but the worker's writes could not be ruled out (no diff.patch was exported), so report this run and do not start it again by yourself."
          : " error.retryable is false, so change what error.remediation names before authorizing again.";
  return `Read error and warnings. The task reached the worker, so this run's grant is spent: another attempt is a new task authorize and a full rerun from the base, never a continuation.${advice} Call vibe_close on this run when done.`;
}

function noteProviderRetry(runtime: Runtime, event: Parameters<BackendCallbacks["onEvent"]>[0]): void {
  const reason = event.type === "diagnostic" ? event.data.reason : undefined;
  if (event.source === "vibe" || reason === "model_output") { delete runtime.providerRetry; runtime.modelAnswered = true; return; }
  if (reason !== "turn_retrying") return;
  runtime.providerRetry = { category: typeof event.data.category === "string" ? event.data.category : "unknown", ...(typeof event.data.detail === "string" ? { detail: event.data.detail.slice(0, MAX_PROVIDER_TEXT) } : {}) };
  runtime.providerRetrySeen = runtime.providerRetry;
}

function noteRetryBeforeProviderError(runtime: Runtime): void {
  const result = runtime.record.result;
  const retry = runtime.providerRetrySeen;
  if (!retry || result?.stopReason !== STOP_REASON_PROVIDER_ERROR) return;
  const warning = `Vibe retried the turn after a provider failure (${retry.category}) before the provider failed it.`;
  const warnings = result.warnings ?? [];
  if (!warnings.includes(warning)) runtime.record.result = { ...result, warnings: [...warnings, warning] };
}

function withProviderRetry(outcome: SettleOutcome, retry: ProviderRetry | undefined): SettleOutcome {
  const error = outcome.error;
  if (!retry || outcome.state !== "failed" || !error || !PROVIDER_RETRY_STOPS.has(error.code)) return outcome;
  const stop = error.code === "VSUP_TIMEOUT" ? "reached its timeout" : "stopped making progress";
  const message = `The run ${stop} while the model provider was failing: Vibe was retrying the turn (${retry.category}${retry.detail ? `: ${retry.detail}` : ""}).`;
  const details = { ...error.details, reason: "provider_retrying", retry_category: retry.category, ...(retry.detail ? { retry_detail: retry.detail } : {}) };
  return { ...outcome, error: supervisorError(error.code, message, details, true, REASON_REMEDIATION.provider_retrying) };
}

function launchFailure(error: SupervisorError): SupervisorError {
  return { ...error, message: `${error.message} The worker never started, so the run never reached inference.`, details: { ...error.details, launch_failed: true } };
}

function agyChangeDescription(recorded: string | undefined, current: string | null): string {
  if (!recorded) return "The agy binary changed and the receipt was written before it recorded the worker version, so the change cannot be told from a same-version swap; run `vibe-supervisor prepare check --config <the server's configuration>` if this binary is intended; prepare_check gives the exact command when the configuration path is known.";
  if (current === null) return `The agy binary changed and its current version could not be read (the receipt recorded ${recorded}); it is not re-prepared automatically. Check readiness again, or run \`vibe-supervisor prepare check --config <the server's configuration>\` if this binary is intended; prepare_check gives the exact command when the configuration path is known.`;
  return `The agy binary changed while its version stayed ${recorded}; it is not re-prepared automatically. Run \`vibe-supervisor prepare check --config <the server's configuration>\` if this binary is intended; prepare_check gives the exact command when the configuration path is known.`;
}

function pinBlockerOf(admission: BackendAdmission | undefined): SupervisorError | undefined {
  return admission?.pin === "failed" ? admission.blockers[0] : undefined;
}

function pinReasonOf(blocker: SupervisorError | undefined): string | null {
  if (!blocker) return null;
  const reason = blocker.details?.reason;
  return typeof reason === "string" ? reason : blocker.code;
}

function refreshedFacts(facts: PreparationFacts | undefined): { from: string; at: string; settings?: SettingsChange; skills?: NewBundledSkills } | undefined {
  if (!facts || facts.status.status !== "passed" || facts.origin !== "automatic" || !facts.previous_worker_version || !facts.checked_at) return undefined;
  return { from: facts.previous_worker_version, at: facts.checked_at, ...(facts.settings_change ? { settings: facts.settings_change } : {}), ...(facts.new_bundled_skills ? { skills: facts.new_bundled_skills } : {}) };
}

function preparationBlocker(preparation: PreparationStatus | undefined): SupervisorError | undefined {
  return preparation && preparation.status !== "passed" ? supervisorError("VSUP_INVALID_STATE", "Matching candidate conformance is required before dispatch.", { preparation }) : undefined;
}

function hasText(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

async function isDiscardableRecord(file: string): Promise<boolean> {
  let text: string;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_DISCARDABLE_RECORD_BYTES) return false;
    text = await readFile(file, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
  if (!text.trim()) return true;
  try { JSON.parse(text); return false; } catch { return true; }
}

function statusText(event: SupervisorEvent): { text?: string } {
  if (event.type === "tool_denied") {
    const tool = typeof event.data.tool === "string" ? event.data.tool : "tool";
    const reason = typeof event.data.reason === "string" ? event.data.reason : "denied";
    return { text: redactSecrets(`${tool}: ${reason}`).slice(0, STATUS_TEXT_CHARS) };
  }
  if (event.source !== "supervisor" || !STATUS_TEXT_EVENT_TYPES.has(event.type)) return {};
  for (const key of ["text", "message", "reason"]) {
    const value = event.data[key];
    if (typeof value === "string" && value.trim()) return { text: redactSecrets(value).slice(0, STATUS_TEXT_CHARS) };
  }
  return {};
}

interface WorktreeCleanup { removed: boolean; reason?: string }

function describeUnreadableLog(error: unknown): NonNullable<Runtime["logUnavailable"]> {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string" && !code.startsWith("VSUP_")) return { kind: "filesystem", code, reason: `file system error ${code}` };
  if (error instanceof RangeError) return { kind: "content", reason: "the file is larger than the configured event byte limit" };
  if (error instanceof SyntaxError) return { kind: "content", reason: "an event record is not valid JSON" };
  return { kind: "content", reason: "the file is not a valid event log" };
}

const MAX_DISCARDABLE_RECORD_BYTES = 1024 * 1024;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

type ServingPolicy = CurrentPolicy & { buildUnreadable: boolean };

function buildUnreadable(extra: Record<string, unknown> = {}): Error {
  return codedError("VSUP_INVALID_STATE", "The installed supervisor files could not be read, so the running build cannot be compared with them; new starts are refused. Check readiness again shortly, and restart the server if the build was replaced or removed.", { reason: "build_unreadable", ...extra }, true);
}

function restartRequired(drift: readonly string[]): Error {
  const settings = drift.filter((entry) => entry !== "build");
  const build = drift.includes("build");
  const message = !build
    ? `The selected configuration changed boot-bound settings since this server started (${settings.join(", ")}); new starts are refused until the server is restarted or the settings are reverted.`
    : settings.length === 0
      ? "The installed supervisor files changed since this server started; new starts are refused until the server is restarted so that it runs the installed build."
      : `The selected configuration changed boot-bound settings since this server started (${settings.join(", ")}) and the installed supervisor files changed; new starts are refused until the server is restarted.`;
  return codedError("VSUP_RESTART_REQUIRED", message, { boot_drift: [...drift] });
}

function supervisorErrorOf(error: unknown): SupervisorError | undefined {
  if (!error || typeof error !== "object") return undefined;
  const value = error as { supervisor?: unknown; code?: unknown };
  if (value.supervisor && typeof value.supervisor === "object" && "code" in value.supervisor) return value.supervisor as SupervisorError;
  return typeof value.code === "string" && value.code.startsWith("VSUP_") ? normalizeError(error) : undefined;
}

function parseInput<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try { return schema.parse(value); }
  catch (error) { throw codedError("VSUP_INVALID_ARGUMENT", error instanceof Error ? error.message : "Invalid tool input."); }
}

async function withDeadline<T>(operation: Promise<T>, milliseconds: number, message: string): Promise<T> {
  if (milliseconds <= 0) throw codedError("VSUP_PREPARATION_TIMEOUT", message);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => { timer = setTimeout(() => reject(codedError("VSUP_PREPARATION_TIMEOUT", message)), milliseconds); })
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

async function settlesWithin(operation: Promise<unknown>, milliseconds: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation.then(() => true, () => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), milliseconds); })
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

function codedError(code: SupervisorErrorCode, message: string, details?: Record<string, unknown>, retryable = false): Error & { code: SupervisorErrorCode; remediation: string; retryable: boolean } {
  const normalized = supervisorError(code, message, details, retryable);
  return Object.assign(new Error(message), normalized);
}

function isCodedFailure(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && error.code.startsWith("VSUP_");
}

function normalizeError(error: unknown): SupervisorError {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && error.code.startsWith("VSUP_")) {
    const code = error.code as SupervisorErrorCode;
    const message = "message" in error && typeof error.message === "string" ? error.message : code;
    const details = "details" in error && typeof error.details === "object" && error.details !== null && !Array.isArray(error.details) ? error.details as Record<string, unknown> : undefined;
    const remediation = "remediation" in error && typeof error.remediation === "string" ? error.remediation : undefined;
    return supervisorError(code, message, details, "retryable" in error && error.retryable === true, remediation);
  }
  return { code: "VSUP_BACKEND_ERROR", message: "The backend failed. Check the run diagnostics for details.", remediation: DEFAULT_REMEDIATION, retryable: false };
}

function artifactToWire(artifact: NonNullable<RunRecord["result"]>["artifacts"] extends (infer A)[] | undefined ? A : never): Record<string, unknown> {
  return { name: artifact.name, path: artifact.path, sha256: artifact.sha256, bytes: artifact.bytes, media_type: artifact.mediaType };
}

async function describeArtifact(name: string, file: string, mediaType: string): Promise<NonNullable<RunRecord["result"]>["artifacts"] extends (infer A)[] | undefined ? A : never> {
  const info = await lstat(file);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error("Unsafe artifact output");
  const bytes = await readFile(file);
  return { name, path: file, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength, mediaType } as NonNullable<RunRecord["result"]>["artifacts"] extends (infer A)[] | undefined ? A : never;
}

const UNREADABLE_LOG_WARNING = "The event log of this run could not be read and was left untouched; it is not included in the artifacts";
const ARTIFACTS_INCOMPLETE_WARNING = "Run artifacts could not be finalized; the listed artifacts may be missing or incomplete.";
const CHANGED_WITH_WRITE_WARNING = "Possible read-only boundary violation: the review worker issued a write-capable tool call and the source workspace changed. Inspect the changed paths before trusting the review.";
const PRIVATE_STATE_RETAINED_WARNING = "Private Vibe state left by the interrupted run could not be deleted and remains in the run directory.";
const STOP_WARNING_PREFIX = "Vibe stopped with stop reason ";
const MAX_STOP_REASON_CHARS = 64;

function printableStopReason(reason: string): string {
  const cleaned = reason.replace(/[^\x20-\x7e]/g, "?");
  return cleaned.length > MAX_STOP_REASON_CHARS ? `${cleaned.slice(0, MAX_STOP_REASON_CHARS)}...` : cleaned;
}

function completedSummary(stopReason: string | undefined, _backend: RunRecord["backend"]): string {
  switch (stopReason) {
    case undefined:
    case "end_turn": return "Vibe completed the delegated task.";
    case "turn_limit": return "Vibe stopped at the turn limit before giving a final answer. Inspect the artifacts and stop_reason before trusting the result; start a fresh run from a reviewed base if more work is needed.";
    case "token_limit": return "Vibe stopped at the token limit before giving a final answer. Inspect the artifacts and stop_reason before trusting the result; start a fresh run from a reviewed base if more work is needed.";
    case "price_limit": return "Vibe stopped at the configured cost limit before giving a final answer. Inspect the artifacts and stop_reason before trusting the result; start a fresh run from a reviewed base if more work is needed.";
    case "refusal": return "Vibe declined the request. Inspect the artifacts and stop_reason before trusting the result.";
    case "cancelled": return "The Vibe task was cancelled before it finished. Inspect the artifacts and stop_reason before starting a fresh run.";
    case STOP_REASON_PROVIDER_ERROR: return "The model provider failed the turn after Vibe's audited writes. The patch may be unfinished; the acceptance contract and checks judge it.";
    default: return `Vibe stopped with reason ${printableStopReason(stopReason)} instead of a normal final answer. Inspect the artifacts and stop_reason before trusting the result.`;
  }
}

function stopReasonWarning(stopReason: string | undefined): string | undefined {
  if (!stopReason || stopReason === "end_turn") return undefined;
  return `${STOP_WARNING_PREFIX}${printableStopReason(stopReason)} instead of end_turn; the result may be incomplete.`;
}

function withoutStopReasonWarnings(warnings: string[]): string[] {
  return warnings.filter((warning) => !warning.startsWith(STOP_WARNING_PREFIX));
}

const CHANGED_WARNING = "The source workspace changed during this read-only review. The changes may be your own edits or a read-only boundary violation; inspect the changed paths before trusting the review.";
const UNVERIFIED_WARNING = "The source workspace could not be snapshotted (too large or unreadable); review integrity was NOT checked, so a read-only boundary violation would go undetected.";
const MAX_INTEGRITY_PATHS = 50;

const NO_ANSWER_SUMMARY = "The review ended without a final answer: Vibe finished its turn but returned no review text. Treat this review as not done; read the transcript and events, then start a fresh review if needed.";
const NO_ANSWER_WARNING = "The review returned no final answer text, so there is no review to use.";
const FINDINGS_MISSING_WARNING = "Findings output was requested, but the answer has no findings JSON block, so findings.json lists no findings.";
const MAX_WARNING_PATHS = 20;

function contextReadsWarning(reads: ContextReads): string | undefined {
  if (reads.named === 0 || reads.unread.length === 0) return undefined;
  if (reads.read.length === 0) return `The review read none of the ${reads.named} named context files; its answer is not grounded in them.`;
  const listed = reads.unread.slice(0, MAX_WARNING_PATHS).join(", ");
  const more = reads.unread.length > MAX_WARNING_PATHS ? ` and ${reads.unread.length - MAX_WARNING_PATHS} more` : "";
  return `The review did not read ${reads.unread.length} of the ${reads.named} named context files: ${listed}${more}.`;
}

const MAX_CONTEXT_READ_PATHS = 200;
const READS_UNDETERMINED_WARNING = "Which files the review read could not be determined (an event was not recorded or a named context file no longer resolves), so context_reads is left out.";

function boundedContextReads(reads: ContextReads, limit: number): ContextReads {
  const cut = [reads.read, reads.unread, reads.extra].some((paths) => paths.length > limit);
  return { named: reads.named, read: reads.read.slice(0, limit), unread: reads.unread.slice(0, limit), extra: reads.extra.slice(0, limit), ...(cut || reads.truncated ? { truncated: true as const } : {}) };
}

function contextReadsToWire(reads: ContextReads): Record<string, unknown> {
  return { named: reads.named, read: reads.read, unread: reads.unread, extra: reads.extra, ...(reads.truncated ? { truncated: true } : {}) };
}

function isExecutedRead(event: SupervisorEvent): boolean {
  return event.type === "tool_call" && event.data.outcome === "executed" && event.data.kind === "read" && typeof event.data.path === "string" && event.data.path.length > 0;
}

function isWriteEvidence(event: SupervisorEvent): boolean {
  if (event.type !== "tool_call" && event.type !== "tool_call_update") return false;
  const kind = typeof event.data.kind === "string" ? event.data.kind.toLowerCase().replace(/[^a-z]/g, "") : "";
  if (kind === "edit" || kind === "delete" || kind === "move") return true;
  return [event.data.title, event.data.name].some((value) => typeof value === "string" && /^\s*(?:write_file|edit)(?![a-z0-9])/i.test(value));
}

async function assertEditAtRepositoryRoot(source: string): Promise<void> {
  let root: string;
  try { root = await realpath(await resolveGitRoot(source)); }
  catch { return; }
  if (root !== source) throw codedError("VSUP_WORKSPACE_INVALID", `Edit runs must start at the git repository root because the worker receives the whole repository; use cwd ${root} instead of ${source}.`);
}
