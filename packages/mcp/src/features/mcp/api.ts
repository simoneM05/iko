/**
 * MCP transport: `mcp_inventory` / `mcp_set_enabled` with normalized errors.
 * Both commands are desktop-only (the web bridge does not dispatch them), so
 * the page shows a local-management notice under `isWeb`.
 */
import { invoke } from "@thock/ipc/transport";
import type {
  McpAccessLevel,
  McpConfigEntry,
  McpConfigSource,
  McpErrorCode,
  McpInventory,
  McpLaunchMode,
  McpLoginResult,
  McpProbePlan,
  McpProbeResult,
  McpServerInput,
} from "./types";

export class McpHubError extends Error {
  readonly code: McpErrorCode;
  constructor(code: McpErrorCode, message: string) {
    super(message);
    this.name = "McpHubError";
    this.code = code;
  }
}

function normalize(error: unknown): McpHubError {
  if (error instanceof McpHubError) return error;
  if (typeof error === "object" && error !== null) {
    const record = error as { code?: unknown; message?: unknown };
    return new McpHubError(
      typeof record.code === "string" ? (record.code as McpErrorCode) : "internal",
      typeof record.message === "string" ? record.message : String(error),
    );
  }
  return new McpHubError("internal", String(error));
}

/** Add/edit/delete compare per-entry versions: edits elsewhere in the file (e.g. Claude Code rewriting ~/.claude.json) are not conflicts. */
const crudVersion = (entry: McpConfigEntry) => entry.entryVersion || entry.version;

export const mcpApi = {
  inventory: async (workspace: string | null): Promise<McpInventory> => {
    try {
      return await invoke<McpInventory>("mcp_inventory", { workspace });
    } catch (error) {
      throw normalize(error);
    }
  },
  setEnabled: async (
    entry: McpConfigEntry,
    enabled: boolean,
    workspace: string | null,
  ): Promise<McpConfigEntry> => {
    try {
      return await invoke<McpConfigEntry>("mcp_set_enabled", {
        request: {
          entryId: entry.id,
          enabled,
          version: entry.version,
          workspace,
        },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** The launch mode only writes thock settings (settings.json), never the CLI config file. */
  setLaunchMode: async (
    entry: McpConfigEntry,
    mode: McpLaunchMode,
    workspace: string | null,
  ): Promise<McpConfigEntry> => {
    try {
      return await invoke<McpConfigEntry>("mcp_set_launch_mode", {
        request: { entryId: entry.id, mode, workspace },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Stored in this app's settings and applied when it starts the engine; the CLI config is not touched. */
  setAccess: async (entry: McpConfigEntry, level: McpAccessLevel | null, workspace: string | null): Promise<McpConfigEntry> => {
    try {
      return await invoke<McpConfigEntry>("mcp_set_access", { request: { entryId: entry.id, level, workspace } });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Confirmation info before a check: the full command / URL, only key names for env and headers; nothing is executed. */
  probePlan: async (
    entry: McpConfigEntry,
    workspace: string | null,
  ): Promise<McpProbePlan> => {
    try {
      return await invoke<McpProbePlan>("mcp_probe_plan", {
        request: { entryId: entry.id, workspace },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Explicit connection check: the backend starts or connects once with the real command/URL from the config and handshakes. */
  probe: async (
    entry: McpConfigEntry,
    workspace: string | null,
    planFingerprint?: string,
  ): Promise<McpProbeResult> => {
    try {
      return await invoke<McpProbeResult>("mcp_probe", {
        request: { entryId: entry.id, workspace, planFingerprint },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Sign in to a remote server: Claude Code opens the browser and keeps the token; answers when it is over. */
  login: async (entry: McpConfigEntry, workspace: string | null, planFingerprint?: string): Promise<McpLoginResult> => {
    try {
      return await invoke<McpLoginResult>("mcp_login", { request: { entryId: entry.id, workspace, planFingerprint } });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Claude Code forgets the token it kept for this server. */
  logout: async (entry: McpConfigEntry, workspace: string | null, planFingerprint?: string): Promise<McpLoginResult> => {
    try {
      return await invoke<McpLoginResult>("mcp_logout", { request: { entryId: entry.id, workspace, planFingerprint } });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** The address of the sign-in under way, for when no browser opened; null: there is none (yet). */
  loginLink: async (entry: McpConfigEntry, workspace: string | null): Promise<string | null> => {
    try {
      return await invoke<string | null>("mcp_login_link", { request: { entryId: entry.id, workspace } });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** The address the browser ended on. It holds the access code: only to the CLI, never kept. */
  loginAnswer: async (entry: McpConfigEntry, workspace: string | null, address: string): Promise<void> => {
    try {
      await invoke<void>("mcp_login_answer", { request: { entryId: entry.id, workspace }, address });
    } catch (error) {
      throw normalize(error);
    }
  },
  cancelLogin: async (entry: McpConfigEntry, workspace: string | null): Promise<void> => {
    try {
      await invoke<void>("mcp_login_cancel", { request: { entryId: entry.id, workspace } });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Raw values for the edit form, read from the file (env / headers are not redacted, they only go to the form). */
  getRawEntry: async (
    entry: McpConfigEntry,
    workspace: string | null,
    confirmedPath: string | null,
  ): Promise<McpServerInput> => {
    try {
      return await invoke<McpServerInput>("mcp_get_raw_entry", {
        request: { entryId: entry.id, version: crudVersion(entry), workspace, confirmedPath },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Add a server config. */
  createEntry: async (
    source: McpConfigSource,
    input: McpServerInput,
    workspace: string | null,
  ): Promise<McpConfigEntry> => {
    try {
      return await invoke<McpConfigEntry>("mcp_create_entry", {
        request: { source, entry: input, workspace },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Edit a server config: version check → atomic replace. */
  updateEntry: async (
    entry: McpConfigEntry,
    input: McpServerInput,
    workspace: string | null,
  ): Promise<McpConfigEntry> => {
    try {
      return await invoke<McpConfigEntry>("mcp_update_entry", {
        request: { entryId: entry.id, version: crudVersion(entry), entry: input, workspace },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
  /** Delete a server config: version check → atomic replace. */
  deleteEntry: async (
    entry: McpConfigEntry,
    workspace: string | null,
  ): Promise<void> => {
    try {
      await invoke<void>("mcp_delete_entry", {
        request: { entryId: entry.id, version: crudVersion(entry), workspace },
      });
    } catch (error) {
      throw normalize(error);
    }
  },
};
