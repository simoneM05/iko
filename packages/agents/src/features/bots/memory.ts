/**
 * Frontend entry for memory: the injection render rule (must match Rust `memory::render`; the usage bar in the UI
 * is the number of characters the model actually reads), localization of write errors, engine capability checks, and the
 * read-only store shared by the Memory tab and the prompt preview.
 *
 * Writes have no frontend validation: scanning and the capacity gate live only in the backend (memory/mcp.rs); the UI
 * only turns its structured errors into plain language. That way the panel, the MCP tool and the future review share one set of
 * rules, with no "the UI can save it but the tool can't" split.
 */
import { create } from "zustand";
import i18n from "@thock/i18n";
import { errorText } from "@thock/ipc/errors";
import { isWeb, pickSavePath } from "@thock/ipc/platform";
import {
  ipc,
  type EngineInfo,
  type MemoryEntry,
  type MemoryErrorPayload,
  type MemoryReviewOutcome,
  type MemoryView,
} from "@thock/ipc";

/** Entries → injected lines. Same rule as `memory::render`: one line per entry, `- ` prefix. */
export function renderMemory(entries: MemoryEntry[]): string {
  return entries.map((entry) => `- ${entry.content}`).join("\n");
}

/** Whether the `memory` tool can be mounted for this engine (backend `supportsMemory`, a capability that depends on whether it
 *  has an MCP mounting channel). When false the prompt omits "How to use memory" — you can't teach the model to call
 *  a tool that doesn't exist. */
export function engineSupportsMemory(engines: EngineInfo[], engine: string): boolean {
  return engines.find((entry) => entry.id === engine)?.supportsMemory === true;
}

function asPayload(error: unknown): MemoryErrorPayload | null {
  if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as MemoryErrorPayload;
      return parsed && typeof parsed.code === "string" ? parsed : null;
    } catch {
      return null;
    }
  }
  if (error && typeof error === "object" && typeof (error as MemoryErrorPayload).code === "string") {
    return error as MemoryErrorPayload;
  }
  return null;
}

/** Backend MemoryError → displayable text. Scan details are appended verbatim in parentheses: they say what matched
 *  (with only the category, the user wouldn't know what to change). */
export function memoryErrorMessage(error: unknown): string {
  const payload = asPayload(error);
  if (!payload) return errorText(error);
  switch (payload.code) {
    case "limit":
      return i18n.t("settings.memoryErrorLimit", {
        used: payload.used ?? payload.limit ?? 0,
        limit: payload.limit ?? 0,
      });
    case "scan": {
      const kind =
        payload.kind === "secret"
          ? i18n.t("settings.memoryErrorScanSecret")
          : payload.kind === "invisible"
            ? i18n.t("settings.memoryErrorScanInvisible")
            : i18n.t("settings.memoryErrorScanInjection");
      return `${kind}（${payload.message}）`;
    }
    case "empty":
      return i18n.t("settings.memoryErrorEmpty");
    case "stale":
      return i18n.t("settings.memoryErrorStale");
    case "not_found":
      return i18n.t("settings.memoryErrorMissing");
    default:
      return payload.message || errorText(error);
  }
}

interface MemoryStore {
  /** Which Bot's view is currently loaded; used to drop stale responses when they come back. */
  botId: string | null;
  view: MemoryView | null;
  loading: boolean;
  error: string | null;
  /** Result of the most recent background review (shown filtered by Bot; in memory, cleared on restart). */
  lastReview: { botId: string; outcome: MemoryReviewOutcome } | null;
  /** Re-fetch a Bot's two ledgers (only USER when botId=null). On failure keep the old
   *  view and record the error, so one failed query never makes the panel's entries disappear. */
  refresh: (botId: string | null) => Promise<void>;
  /** Record a review result (called by features/bots/memory-review.ts). */
  setReview: (botId: string, outcome: MemoryReviewOutcome) => void;
}

export const useMemoryStore = create<MemoryStore>()((set, get) => ({
  botId: null,
  view: null,
  loading: false,
  error: null,
  lastReview: null,
  refresh: async (botId) => {
    set({ botId, loading: true });
    try {
      const view = await ipc.memoryList(botId);
      if (get().botId !== botId) return;
      set({ view, error: null, loading: false });
    } catch (error) {
      if (get().botId !== botId) return;
      set({ error: memoryErrorMessage(error), loading: false });
    }
  },
  setReview: (botId, outcome) => set({ lastReview: { botId, outcome } }),
}));

/** This Bot's latest review result for the panel; other Bots' results are not shown. */
export function useMemoryReview(botId: string): MemoryReviewOutcome | null {
  return useMemoryStore((state) =>
    state.lastReview?.botId === botId ? state.lastReview.outcome : null,
  );
}

/** This Bot's view for the panel: a stale query result is not shown (the store still belongs to another Bot). */
export function useMemoryView(botId: string): MemoryView | null {
  return useMemoryStore((state) => (state.botId === botId ? state.view : null));
}

/** Export as markdown: `- content` lines, the same shape injected into the prompt, easy to compare. */
export function memoryMarkdown(title: string, entries: MemoryEntry[]): string {
  return `# ${title}\n\n${renderMemory(entries)}\n`;
}

/** One-click export: a save dialog on desktop, a download on the web. Same handling as the
 *  performance report export (lib/performance-export.ts). */
export async function exportMemoryLedger(
  title: string,
  filename: string,
  entries: MemoryEntry[],
): Promise<"saved" | "downloaded" | "cancelled"> {
  const content = memoryMarkdown(title, entries);
  if (!isWeb) {
    const path = await pickSavePath(title, filename);
    if (!path) return "cancelled";
    await ipc.writeFile(path, content);
    return "saved";
  }
  const url = URL.createObjectURL(new Blob([content], { type: "text/markdown" }));
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    return "downloaded";
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
