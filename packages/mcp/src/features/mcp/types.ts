/**
 * MCP inventory IPC types — mirror `src-tauri/src/mcp/mod.rs` (camelCase).
 * Config and runtime are separate sections by design: "enabled in config" and
 * "connected in a session" must never be collapsed into one state.
 */

export type McpEngineId =
  | "claude"
  | "codex"
  | "kimi"
  | "grok"
  | "omp"
  | "opencode"
  | "agy"
  | "qoder"
  | "qoder-cn"
  | "dsh"
  | "codebuddy"
  | "pi";

/** Backend source ids; the UI only renders them (`mcp.source.<id>`). */
export type McpConfigSource =
  | "claude_user"
  | "claude_local"
  | "claude_project"
  | "codex_user"
  | "codex_project"
  | "kimi_user"
  | "kimi_local"
  | "kimi_project"
  | "grok_user"
  | "grok_project"
  | "omp_user"
  | "omp_project"
  | "opencode_user"
  | "opencode_project"
  | "agy_user"
  | "agy_project"
  | "qoder_user"
  | "qoder_local"
  | "qoder_project"
  | "qoder_cn_user"
  | "qoder_cn_local"
  | "qoder_cn_project"
  | "codebuddy_user"
  | "codebuddy_local"
  | "codebuddy_project"
  | "dsh_profile";

/** native (built-in support) / plugin (provided by a plugin) / none (no built-in MCP). */
export type McpEngineSupport = "native" | "plugin" | "none";

/** A file this page reads for the engine, whether or not it exists yet. */
export interface McpSourceInfo {
  source: McpConfigSource;
  path: string;
  exists: boolean;
  /** Can this source accept new servers through the app (create)? */
  creatable?: boolean;
  crudForm?: McpCrudForm;
  /** Localizable reason for unavailable configuration operations. */
  crudReasonCode?: string | null;
}

export interface McpCrudForm {
  transports: McpServerInput["transport"][];
  enabledOnCreate: boolean;
  workingDirectory: boolean;
}

export interface McpConfigEntry {
  /** Backend-generated id (`source:name`); the UI only echoes it back. */
  id: string;
  engine: McpEngineId;
  name: string;
  source: McpConfigSource;
  scope: "user" | "project";
  /** The config file lives inside the workspace directory, so a cloned repo
   *  can ship it: never auto-probed, and a manual probe asks first
   *  (probe-confirm.ts). `claude_local` is project-scoped but sits in the
   *  user's own ~/.claude.json, so it is false there. */
  workspaceFile: boolean;
  path: string;
  format: "json" | "toml" | "yaml";
  enabled: boolean;
  transport: string | null;
  command: string | null;
  argsCount: number;
  /** Redacted by the backend (userinfo + sensitive query values). */
  url: string | null;
  envKeys: string[];
  headerKeys: string[];
  writable: boolean;
  readonlyReason: string | null;
  /** Localizable reason code (`mcp.readonlyReason.<code>`); absent on older
   *  sources that still ship a literal reason string. */
  readonlyReasonCode?: string | null;
  /** Content hash at read time; a mismatch on write means an external edit. */
  version: string;
  /** Launch mode: with the session (default) / only on first call (`--mcp-lazy` proxy).
   *  Stored only in thock's own settings, never written to the CLI config. */
  launchMode?: McpLaunchMode;
  /** Reason code for why on-demand launch is unavailable (`mcp.launch.unsupported.<code>`); null = selectable. */
  launchModeUnsupported?: string | null;
  /** Whether this app can edit it (update). */
  updatable?: boolean;
  /** Whether this app can delete it (delete). */
  deletable?: boolean;
  /** Reason code for why it can't be edited/deleted (`mcp.crudReason.<code>`). */
  crudReasonCode?: string | null;
  /** Version of this server definition itself; add/edit/delete compare against it, edits elsewhere in the file are not conflicts. */
  entryVersion?: string;
  /** How far the engine may go with this server in sessions started by this
   *  app; null: the chat's own permissions decide. */
  accessLevel?: McpAccessLevel | null;
  /** Why a level cannot be chosen; null = all can. With `tools_unknown` only
   *  "read" cannot. */
  accessUnsupported?: "engine" | "workspace_file" | "tools_unknown" | null;
}

/** read: tools that change something are blocked. ask: they ask first. free: nothing asks. */
export type McpAccessLevel = "read" | "ask" | "free";

export interface McpToolDetail {
  name: string;
  description: string | null;
  /** What the server declares; null = it does not say. */
  readOnly: boolean | null;
}

/** Edit form input: same shape as the backend `McpServerInput` (camelCase). */
export interface McpServerKeyValue {
  key: string;
  value: string;
}

export interface McpServerInput {
  name: string;
  transport: "stdio" | "http" | "sse";
  command: string;
  args: string[];
  cwd: string;
  env: McpServerKeyValue[];
  url: string;
  headers: McpServerKeyValue[];
  /** Only honoured by create; update ignores it (enable/disable goes through setEnabled). */
  enabled: boolean;
}

export type McpLaunchMode = "eager" | "onDemand";

export interface McpSourceError {
  source: string;
  path: string;
  message: string;
}

export interface McpConfigSection {
  entries: McpConfigEntry[];
  errors: McpSourceError[];
}

export type McpRuntimeStatus =
  | "ready"
  | "no_session"
  | "session_ended"
  | "unsupported"
  | "unavailable";

export interface McpRuntimeEntry {
  name: string;
  status: string | null;
  toolNames: string[];
  resourcesCount: number;
  templatesCount: number;
  toolDetails?: McpToolDetail[];
}

export interface McpRuntimeSection {
  status: McpRuntimeStatus;
  reason: string | null;
  workspace: string | null;
  sessionId: string | null;
  collectedAt: number | null;
  entries: McpRuntimeEntry[];
}

export interface McpEngineInventory {
  id: McpEngineId;
  available: boolean;
  support: McpEngineSupport;
  /** Sources this page reads (missing files included). */
  sources: McpSourceInfo[];
  config: McpConfigSection;
  runtime: McpRuntimeSection;
}

export interface McpInventory {
  engines: McpEngineInventory[];
  collectedAt: number;
}

export type McpErrorCode =
  | "consent_required"
  | "readonly"
  | "conflict"
  | "not_found"
  | "format"
  | "permission"
  | "invalid_input"
  | "unsupported"
  | "internal";

/** Connection result of a "check run by this app": expressed separately from the runtime state reported by CLI sessions. */
export type McpProbeStatus = "connected" | "needs_auth" | "failed" | "unsupported";

/** What a probe would run (`mcp_probe_plan`), shown before probing a
 *  workspace server. Env / header values are never included, only keys; the
 *  URL is redacted and `${ENV}` is left unexpanded. */
export interface McpProbePlan {
  kind: "stdio" | "http" | "unknown";
  command: string | null;
  args: string[];
  cwd: string | null;
  envKeys: string[];
  url: string | null;
  headerKeys: string[];
  /** Hash of the full target; the backend runs a workspace server only
   *  when the probe carries the fingerprint of the plan the user saw. */
  fingerprint: string;
}

export interface McpProbeResult {
  status: McpProbeStatus;
  message: string | null;
  /** Tool names (at most 40, for the detail list). */
  tools: string[];
  /** Total tools declared by `tools/list`: counts use this, unaffected by list truncation. */
  toolCount: number;
  toolDetails?: McpToolDetail[];
  serverName: string | null;
  protocolVersion: string | null;
  elapsedMs: number;
}

/** How a sign-in, or a sign-out, started from the app ended. */
export interface McpLoginResult {
  status: "connected" | "signedOut" | "cancelled" | "failed";
  message: string | null;
}

/** Display state of one check: result + capture time + the config version it belongs to. */
export interface McpProbeState {
  result: McpProbeResult;
  checkedAt: number;
  /** Hash of the config contents; if the config is changed externally the old result is dropped as stale. */
  version: string;
}
