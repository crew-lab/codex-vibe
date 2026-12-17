/** Shared, versioned contracts for the supervisor, MCP surface, and backends. */
import { SUPPORTED_VIBE } from "./backends/app-server/supported-vibe.js";

import type { AcceptanceContract, Assessment, AssessmentInput, Verification } from './acceptance/schema.js';

export const SCHEMA_VERSION = 1 as const;

export const BACKEND_KINDS = ["app-server", "antigravity"] as const;
export type BackendKind = typeof BACKEND_KINDS[number];

export function isBackendKind(value: unknown): value is BackendKind {
  return typeof value === "string" && (BACKEND_KINDS as readonly string[]).includes(value);
}
export type RunMode = "review" | "edit";
export type RunState =
  | "starting" | "running" | "awaiting_validation" | "completed" | "failed"
  | "cancelled" | "closing" | "closed";
export type RunExecutionState = Extract<RunState, "completed" | "failed" | "cancelled"> | "not_started";
export type EventSeverity = "debug" | "info" | "warning" | "error";
export type EventSource = "supervisor" | "vibe" | "antigravity";

export interface RunLimits {
  timeoutSeconds: number;
  maxTurns: number;
  maxEventBytes: number;
  maxTranscriptBytes: number;
  maxArtifactBytes: number;
  maxTokens?: number;
  maxCostUsd?: number;
  maxModelCalls?: number;
}

export interface WorktreeRecord {
  path: string;
  baseRef: string;
  createdBySupervisor: boolean;
}

export interface ProcessRecord {
  pid?: number;
  executable: string;
  version?: string;
}

export interface ToolCallCounts {
  executed: number;
  deniedByHandler: number;
  deniedByPolicy: number;
}

export interface UsageState {
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number | null;
  modelCalls?: number | null;
  costSource?: "runtime-stats-prices";
  priceAvailability?: "available" | "unavailable";
  priceSource?: "runtime/read" | "unavailable";
  costAvailability?: "available" | "unavailable";
  tokensUsed?: number;
  contextSize?: number;
  cost?: { amount: number; currency: string; authoritative: false };
  toolCalls?: ToolCallCounts;
}

export interface PinIdentity {
  vibeVersion: string;
  manifestSha256: string;
  recordSha256: string;
}

export const MAX_APPROVAL_LEDGER_RECORDS = 4096;
export const MAX_RUN_EXCLUDED_GLOBS = 100;

export interface ApprovalLedgerEntry {
  callbackId: string;
  relatedEntryId: string | null;
  turnId: string | null;
  tool: string | null;
  path: string | null;
  fingerprint: string | null;
  decision: "approve" | "deny";
  reason: string | null;
}

export interface ApprovalLedgerSnapshot {
  records: ApprovalLedgerEntry[];
  truncated: boolean;
}

export interface ResultArtifact {
  name: string;
  path: string;
  sha256: string;
  bytes: number;
  mediaType: string;
}

export interface ReviewIntegrity {
  status: "verified" | "changed" | "unverified";
  writeToolObserved: boolean;
  changedPaths?: string[];
  changedPathsTotal?: number;
  reason?: string;
}

export type FindingSeverity = "error" | "warning" | "info" | "hint";

export interface FindingLocation {
  path: string;
  startLine: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
}

export interface ReviewFinding {
  id: string;
  ruleId: string;
  message: string;
  location: FindingLocation;
  severity: FindingSeverity;
}

export interface RejectedFinding {
  raw: unknown;
  reason: "file_not_found" | "line_out_of_bounds" | "path_reserved" | "path_excluded" | "path_outside_workspace" | "path_secret" | "path_symlink" | "schema_invalid";
}

export interface FindingsArtifact {
  version: 1;
  findings: ReviewFinding[];
  rejected: RejectedFinding[];
  summary: {
    total: number;
    errors: number;
    warnings: number;
    info: number;
    hints: number;
    rejected: number;
  };
}

export interface ContextReads {
  named: number;
  read: string[];
  unread: string[];
  extra: string[];
  truncated?: true;
}

export interface ResultSummary {
  stopReason?: string;
  summary?: string;
  artifacts?: ResultArtifact[];
  changedFiles?: string[];
  warnings?: string[];
  integrity?: ReviewIntegrity;
  findings?: FindingsArtifact["summary"];
  contextReads?: ContextReads;
  answerPresent?: boolean;
}

export interface SupervisorError {
  code: SupervisorErrorCode;
  message: string;
  remediation: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export type SupervisorErrorCode =
  | "VSUP_CONFIG_INVALID" | "VSUP_VIBE_NOT_FOUND"
  | "VSUP_VIBE_VERSION_UNSUPPORTED"
  | "VSUP_ANTIGRAVITY_NOT_FOUND" | "VSUP_ANTIGRAVITY_EXEC_FAILED"
  | "VSUP_AUTH_REQUIRED" | "VSUP_WORKSPACE_INVALID"
  | "VSUP_WORKTREE_CREATE_FAILED" | "VSUP_GIT_REQUIRED"
  | "VSUP_BACKEND_CRASHED" | "VSUP_TIMEOUT"
  | "VSUP_RATE_LIMITED" | "VSUP_CANCELLED" | "VSUP_OUTPUT_LIMIT"
  | "VSUP_ARTIFACT_ERROR" | "VSUP_INVALID_ARGUMENT" | "VSUP_NOT_FOUND"
  | "VSUP_BACKEND_ERROR" | "VSUP_LIMIT_EXCEEDED"
  | "VSUP_NO_PROGRESS" | "VSUP_INVALID_STATE" | "VSUP_STORAGE_ERROR" | "VSUP_INTERNAL"
  | "VSUP_RESTART_REQUIRED" | "VSUP_READINESS_RECEIPT_INVALID"
  | "VSUP_OWNER_LOCKED" | "VSUP_PREPARATION_TIMEOUT"
  | "VSUP_BUDGET_EXCEEDED" | "VSUP_AUTHORIZATION_INVALID" | "VSUP_ATTEMPT_CONSUMED"
  | "VSUP_PREPARING";

export interface RunRecord {
  /** Release that created the run; absent on records written without it. */
  supervisorVersion?: string;
  schemaVersion: typeof SCHEMA_VERSION;
  runId: string;
  backend: BackendKind;
  mode: RunMode;
  state: RunState;
  executionState?: RunExecutionState;
  sourceWorkspace: string;
  workerWorkspace: string;
  worktree?: WorktreeRecord;
  createdAt: string;
  updatedAt: string;
  launchedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  taskSha256: string;
  contextFileCount?: number;
  dispatch?: { grant_id: string; attempt_id: string; request_sha256: string };
  acceptanceContract?: AcceptanceContract;
  verification?: Verification;
  assessments?: Assessment[];
  policyRevision?: string;
  admittedRoot?: string;
  exclusions?: ExclusionScope[];
  workspaceSnapshotSha256?: string;
  process?: ProcessRecord;
  pin?: PinIdentity;
  limits: RunLimits;
  sessionMode?: "one_shot" | "correctable";
  maxCorrections?: number;
  candidateRevision?: number;
  candidatePatchSha256?: string;
  correctionMessageHashes?: string[];
  candidateRevisions?: Array<{ revision: number; patchSha256: string; contractSha256: string; artifactBytes: number; verification: Verification }>;
  preparedContextManifestSha256?: string;
  allowedWritePaths?: string[];
  usage?: UsageState;
  preparation?: import("./preparation/evidence.js").PreparationStatus;
  cleanup?: { worktree: "removed" | "retained" | "not_requested" | "none"; checked_at: string; reason?: string | undefined };
  modelObservations?: import("./reporting/telemetry.js").ModelObservation[];
  output?: "text" | "findings";
  result?: ResultSummary;
  error?: SupervisorError;
}

export interface SupervisorEvent {
  schemaVersion: typeof SCHEMA_VERSION;
  seq: number;
  timestamp: string;
  runId: string;
  backend: BackendKind;
  source: EventSource;
  type: string;
  severity: EventSeverity;
  data: Record<string, unknown>;
}

export interface RootBudget {
  maxCostUsdPerDay?: number;
}

export interface SupervisorConfig {
  version: 1;
  backend?: BackendKind;
  vibeVersion?: import("./backends/app-server/supported-vibe.js").SelectableVibeVersion;
  vibeReviewThinking?: import("./backends/app-server/thinking.js").SessionThinking;
  vibeEditThinking?: import("./backends/app-server/thinking.js").SessionThinking;
  vibeModel?: string;
  allowedWorkspaceRoots: string[];
  retention: { days: number };
  limits: {
    reviewTimeoutSeconds: number;
    editTimeoutSeconds: number;
    maxTurnsReview: number;
    maxTurnsEdit: number;
    maxEventBytes: number;
    maxTranscriptBytes: number;
    maxArtifactBytes: number;
    workerProgressTimeoutSeconds: number;
    maxMcpResultChars: number;
    maxTokens?: number;
    maxCostUsd?: number;
  };
  paths?: { vibe?: string; appServer?: string; vibePinManifest?: string; antigravity?: string };
  excludedGlobs?: Record<string, string[]>;
  budgets?: Record<string, RootBudget>;
  experimental?: { antigravity?: boolean; antigravitySkipPermissions?: boolean };
}

export interface StartRunInput {
  acceptanceContract?: AcceptanceContract;
  runId: string;
  mode: RunMode;
  task: string;
  cwd: string;
  workerWorkspace: string;
  runDirectory: string;
  baseRef?: string;
  contextFiles?: string[];
  output?: "text" | "findings";
  exclusions: ExclusionScope[];
  limits: RunLimits;
  preparedContextManifestSha256?: string;
  allowedWritePaths?: string[];
  preparedContextFiles?: Array<{ path: string; sha256: string; bytes: number; provenance: "committed" | "dirty-tracked" | "untracked"; content: string }>;
}

export interface ExclusionScope {
  root: string;
  globs: string[];
}

export interface BackendCapabilities {
  available: boolean;
  backend: BackendKind;
  executable?: string;
  version?: string;
  details?: Record<string, unknown>;
}

/** Opaque lifetime handle owned by the selected backend implementation. */
export interface BackendRunHandle {
  readonly runId: string;
  readonly backend: BackendKind;
  readonly opaque: unknown;
}

export type BackendStateUpdate = Partial<Pick<RunRecord, "usage" | "result" | "error" | "process" | "modelObservations" | "preparation" | "pin">> & {
  approvals?: ApprovalLedgerSnapshot;
};

export interface BackendCallbacks {
  onEvent(event: Omit<SupervisorEvent, "schemaVersion" | "seq" | "timestamp" | "runId" | "backend">): void | Promise<void>;
  onActivity?(kind: string): void;
  onSpawn?(handle: BackendRunHandle): void;
  onPromptSent?(): void;
  onState(state: RunState, update?: BackendStateUpdate): void | Promise<void>;
}

export interface BackendStartResult {
  handle: BackendRunHandle;
  initialState: RunState;
  process?: ProcessRecord;
}

export type CredentialAvailability = "present" | "absent" | "unknown";

export type AdmissionStage = "readiness" | "start";

export interface BackendAdmission {
  credential: { status: CredentialAvailability; source: string };
  pin: "verified" | "version_matches" | "failed" | "not_applicable";
  blockers: SupervisorError[];
}

export interface WorkerIdentity {
  version: string | null;
  digest: string;
}

export interface WorkerPinTarget {
  executable: string;
  manifestPath: string;
  minimumVersion: string;
}

export interface SupervisorBackend {
  admissionCheck?(stage: AdmissionStage): Promise<BackendAdmission>;
  releaseAdmission?(): void;
  preparationCheck?(): Promise<import("./preparation/evidence.js").PreparationStatus>;
  preparationFacts?(): Promise<import("./preparation/evidence.js").PreparationFacts>;
  workerVersion?(): Promise<string | null>;
  workerIdentity?(): Promise<WorkerIdentity>;
  pinTarget?(): Promise<WorkerPinTarget>;
  readonly kind: BackendKind;
  probe(): Promise<BackendCapabilities>;
  start(input: StartRunInput, callbacks: BackendCallbacks): Promise<BackendStartResult>;
  cancel(handle: BackendRunHandle, reason?: SupervisorErrorCode): Promise<void>;
  close(handle: BackendRunHandle): Promise<void>;
  terminateNow?(handle: BackendRunHandle): Promise<void>;
  runtimeCheck?(): Promise<RuntimeCheck>;
}

export interface RuntimeCheck {
  executable: string;
  resolved_executable: string | null;
  executable_found: boolean;
  pinned_version: string | null;
  minimum_version?: string;
  version_verified: false;
  note: string;
}

export interface StartToolInput {
  authorization_id?: string;
  attempt_id?: string;
  task: string;
  cwd: string;
  readiness_receipt?: string;
  max_turns?: number;
  timeout_seconds?: number;
  wait_seconds?: number;
}
export interface ReviewStartToolInput extends StartToolInput {
  context_files?: string[];
  output?: "text" | "findings";
}
export interface EditStartToolInput extends StartToolInput {
  acceptance_contract?: AcceptanceContract;
  base_ref?: string;
  prepared_inputs?: { directory: string; manifest_sha256: string };
  allowed_write_paths?: string[];
}
export interface StatusToolInput { expected_candidate?: string; run_id?: string; after_seq?: number; max_events?: number; wait_seconds?: number; workspace?: string; operation?: RunMode; base_ref?: string }
export interface WaitOptions { signal?: AbortSignal }
export interface ResultToolInput { run_id: string; detail?: "compact" | "full"; include_transcript?: boolean }
export interface CloseToolInput { run_id: string; cleanup_worktree?: boolean; assessment?: AssessmentInput }

export const REMEDIATION: Record<SupervisorErrorCode, string> = {
  VSUP_AUTHORIZATION_INVALID: "Read the message first; details.differing_fields, when present, names what changed or differs. With differing_fields on a start without a grant, the request's files, the configuration or the installed worker changed between the start and the launch, and nothing was sent to the worker: check readiness and start the request again. With a grant from task authorize, request fields (task, limits, context_files, review_content and the like) mean the start must repeat the registered request exactly, and runtime fields (candidate, node_executable, node_version, platform, pin_manifest, policy, backend) mean task authorize ran with a different install, Node or configuration than the MCP server; a grant that is expired, unknown or spent by a failed launch is registered again, or the request is started without one. Without differing_fields, fix what the message names (for example a review workspace with an unreadable file, or one too large to read) before starting again.",
  VSUP_ATTEMPT_CONSUMED: "This grant's attempt was already used; a grant covers one start. If a run used it, keep that run's evidence, and its result (retry_after_seconds or error.remediation) decides whether the request is started again. If the start failed before a run existed, start the request again without ids or register a new grant.",
  VSUP_CONFIG_INVALID: "Correct the reported config.toml field and try again.",
  VSUP_VIBE_NOT_FOUND: "Install Vibe or set paths.vibe to its executable; the vibe-app-server executable must sit next to it or be set as paths.app_server.",
  VSUP_VIBE_VERSION_UNSUPPORTED: `The message and details.reason name the check that failed. A version below the minimum: install a stable worker at or above it (for Vibe the minimum is vibe_version, default ${SUPPORTED_VIBE}; for agy it is built in), or set paths.vibe or paths.antigravity to its executable. A pin-manifest failure: check paths.vibe_pin_manifest and write the manifest on this machine with \`vibe-supervisor pin-manifest\`. Installed files that do not match their RECORD, or a server that reports another version than the installed one: reinstall the worker.`,
  VSUP_ANTIGRAVITY_NOT_FOUND: "Install Antigravity CLI (agy) or set paths.antigravity to its executable.",
  VSUP_ANTIGRAVITY_EXEC_FAILED: "Inspect Antigravity diagnostics and start a new run.",
  VSUP_AUTH_REQUIRED: "Sign in to Vibe or configure its supported authentication.",
  VSUP_WORKSPACE_INVALID: "Provide an existing workspace directory under an allowed_workspace_roots entry (the git repository root for an edit, without project .vibe, unsafe .agents paths or glob characters), and existing context files inside it; a real .agents directory is supported without inheriting its content. Add the workspace to the selected config with `node dist/cli.js allow --config <selected-config> <workspace>` (or the equivalent installed executable path). The connected server rereads that file before every readiness check and start, so no restart is needed; confirm with vibe_status in workspace mode.",
  VSUP_WORKTREE_CREATE_FAILED: "Check the repository state and worktree path, then retry.",
  VSUP_GIT_REQUIRED: "Install Git (the git executable must be on PATH) and use a Git repository for edit runs.",
  VSUP_BACKEND_CRASHED: "Inspect the run's diagnostic events and start a new run.",
  VSUP_TIMEOUT: "Increase the timeout or simplify the task, then start a new run. For a Git operation that exceeded its limit (30 s for queries, 5 min for worktree creation, export and cleanup), check the repository size and disk speed.",
  VSUP_RATE_LIMITED: "Wait for the service rate limit to clear and retry.",
  VSUP_CANCELLED: "Start another run if more work is needed.",
  VSUP_OUTPUT_LIMIT: "Reduce the requested output or increase the configured limit.",
  VSUP_ARTIFACT_ERROR: "Inspect the saved artifact or private directory identified by the failed operation and details.reason. Supervisor state must remain owned, private and unchanged; do not chmod or replace uncertain state automatically. Check available disk space; for a Git failure, see details.operation and the repository state.",
  VSUP_INVALID_ARGUMENT: "Correct the reported argument or selected input. For file-input failures, use an owned canonical regular file with one hard link, no group/other write access and valid bounded content; ordinary 0644 input files are supported. For details.role output, choose a new --out name under a directory you own that others cannot write to, or under a root-owned sticky directory such as /tmp. Follow details.reason, preserve the input and do not retry an unchanged failure or a consumed attempt.",
  VSUP_NOT_FOUND: "Check the run ID and try again.",
  VSUP_BACKEND_ERROR: "Inspect backend diagnostics and retry if the problem is transient.",
  VSUP_LIMIT_EXCEEDED: "Wait for the active run to finish, then start another run.",
  VSUP_NO_PROGRESS: "The worker produced no output for the configured limits.worker_progress_timeout_seconds; inspect the run diagnostics and events, then start a new run deliberately; the task is never replayed.",
  VSUP_INVALID_STATE: "The request conflicts with the current state: check the run status and use an action valid for it, or wait until a shutting-down supervisor has been restarted, or inspect the isolated session path named in the message.",
  VSUP_STORAGE_ERROR: "Check the supervisor data directory permissions and disk space.",
  VSUP_INTERNAL: "Inspect supervisor diagnostics and retry; report the error if it persists.",
  VSUP_RESTART_REQUIRED: "A boot-bound setting (paths.vibe, paths.app_server, paths.vibe_pin_manifest, retention or limits) in the selected config differs from the value this server started with, or the installed supervisor files changed since it started (build in details.boot_drift), so new starts are refused rather than partially adopted. Revert the setting, or close any active run and deliberately restart the Codex MCP server so it runs the installed build; allowed_workspace_roots changes never need a restart.",
  VSUP_OWNER_LOCKED: "Another vibe-supervisor owns this data directory, or its owner lock needs inspection. Stop the other process or give each Codex session its own VIBE_SUPERVISOR_HOME, then retry; for an unsafe or malformed lock, inspect the file named in details.lock_path.",
  VSUP_PREPARATION_TIMEOUT: "Preparation did not finish within its fixed deadline and no run was created. Check that the workspace, repository and configuration filesystems respond, then check readiness again.",
  VSUP_READINESS_RECEIPT_INVALID: "No run was created and nothing was launched. Call vibe_status with workspace and operation on this same connection, resolve any blockers, and start once with the new readiness_receipt; do not retry the start automatically.",
  VSUP_BUDGET_EXCEEDED: "Increase budgets.<root>.max_cost_usd_per_day in config.toml or wait until earlier runs age out of the 24-hour rolling window.",
  VSUP_PREPARING: "The supervisor is writing its own worker records (pin manifest and no-inference preparation) after a worker or supervisor install or update; nothing was started and no attempt was consumed. Check readiness again with vibe_status in workspace mode, passing wait_seconds up to 300 to wait for it, and repeat while this code is returned.",
};

export const REASON_REMEDIATION = {
  provider_refused: "Set vibe_model in config.toml to a model this provider account can use, restart the supervisor, then authorize and start a new run. An unchanged request on the same model is refused the same way.",
  model_not_selected: "The supervisor writes this model's entry into the run's private Vibe configuration and names it as the active model, and Vibe did not take the entry (it reports another model, or none). No setting fixes this; it needs a supervisor fix. Report the installed Vibe version and this error.",
  provider_usage_limit: "Top up the provider account behind MISTRAL_API_KEY, then authorize and start a new run. Until then every run fails the same way.",
  credential_unavailable: "No request reached the provider. Wait until the credential can be read again (for example once the computer is awake), then authorize the same request again and start a new run.",
  pricing_unavailable: "No supervisor setting causes this: the supervisor gives Vibe no price budget. Report details.message and details.error_code with the installed Vibe version; until Vibe reports a price for the model or stops applying a budget, a new run on this model fails the same way.",
  provider_retrying: "The model provider was failing when the run ended, so a longer timeout will not help. Wait for the provider to recover (details.retry_category says how it failed), then authorize the same request again and start a new run."
} as const;

export function supervisorError(code: SupervisorErrorCode, message: string, details?: Record<string, unknown>, retryable = false, remediation: string = REMEDIATION[code]): SupervisorError {
  return { code, message, remediation, retryable, ...(details ? { details } : {}) };
}
