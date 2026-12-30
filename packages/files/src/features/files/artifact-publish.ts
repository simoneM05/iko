import { create } from "zustand";
import { ipc, type ArtifactFileInfo, type ArtifactPublished, type ArtifactSync } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { listenArtifactProgress, type ArtifactStage } from "@thock/ipc/events";
import { newId } from "@thock/ipc/id";

/**
 * "Publish as artifact": confirm → hidden Claude session → link. Started
 * only by the user's click (agents publish through app_link.rs); one page at a
 * time, so it may wait for an agent's. The dialog is mounted once in
 * App.tsx (ArtifactPublishDialog), so every file menu shares it.
 */

const PUBLISHABLE_RE = /\.(?:html?|md)$/i;

/** Desktop only: over web access the host would publish to its own account. */
export function canPublishArtifact(name: string, isDesktop: boolean): boolean {
  return isDesktop && PUBLISHABLE_RE.test(name);
}

export interface ArtifactError {
  /** `PublishError` in crates/thock-terminal/src/artifact/mod.rs; `other` for
   *  plain-text failures (access refused, IPC). */
  code: string;
  detail: string;
  /** With a file that is too large: what in it weighs the most. */
  size?: TooLarge;
}

/** `TooLarge` there. */
export interface TooLarge {
  bytes: number;
  limit: number;
  embedded: { mime: string; line: number; bytes: number }[];
}

export type ArtifactPublishState =
  | { phase: "closed" }
  | { phase: "confirm"; file: ArtifactFileInfo; asNew: boolean; sync?: ArtifactSync }
  | { phase: "running"; file: ArtifactFileInfo; jobId: string; stage: ArtifactStage; cancelling: boolean }
  | { phase: "done"; name: string; page: ArtifactPublished }
  | { phase: "error"; name: string; error: ArtifactError };

interface ArtifactPublishStore {
  state: ArtifactPublishState;
  /** Menu action: look at the file, then ask. Never publishes by itself. */
  request: (path: string, sync?: ArtifactSync) => Promise<void>;
  setAsNew: (asNew: boolean) => void;
  confirm: () => Promise<void>;
  cancel: () => void;
  /** Close, unless a run is in progress (only Cancel stops that). */
  close: () => void;
}

function toError(error: unknown): ArtifactError {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code, detail } = error as { code: unknown; detail?: unknown };
    const size = typeof detail === "object" && detail !== null && "embedded" in detail ? (detail as TooLarge) : undefined;
    return { code: String(code), detail: typeof detail === "string" ? detail : "", size };
  }
  return { code: "other", detail: errorText(error) };
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const useArtifactPublish = create<ArtifactPublishStore>((set, get) => ({
  state: { phase: "closed" },

  request: async (path, sync) => {
    if (get().state.phase === "running") return;
    try {
      const file = await ipc.artifactInspect(path);
      if (get().state.phase === "running") return;
      if (sync && file.path !== path) throw { code: "invalidFile", detail: "moved" };
      set({ state: { phase: "confirm", file, asNew: false, sync: sync && { ...sync, destination: file.existingUrl } } });
    } catch (error) {
      if (get().state.phase === "running") return;
      set({ state: { phase: "error", name: baseName(path), error: toError(error) } });
    }
  },

  setAsNew: (asNew) => {
    const { state } = get();
    if (state.phase === "confirm") set({ state: { ...state, asNew } });
  },

  confirm: async () => {
    const { state } = get();
    if (state.phase !== "confirm") return;
    const { file, asNew } = state;
    const jobId = newId();
    set({ state: { phase: "running", file, jobId, stage: "starting", cancelling: false } });
    let unlisten: (() => void) | undefined;
    try {
      // Progress is a nicety: without it the run still goes on.
      unlisten = await listenArtifactProgress((event) => {
        const now = get().state;
        if (event.jobId === jobId && now.phase === "running" && now.jobId === jobId) {
          set({ state: { ...now, stage: event.stage } });
          // Cancelled before the run was known there: now it is.
          if (now.cancelling) void ipc.artifactCancel(jobId).catch(() => {});
        }
      }).catch(() => undefined);
      // Cancelled meanwhile: there is no run to stop yet, so none starts.
      const now = get().state;
      if (now.phase === "running" && now.cancelling) {
        set({ state: { phase: "closed" } });
        return;
      }
      const page = state.sync
        ? await ipc.artifactPublish(jobId, file.path, false, state.sync)
        : await ipc.artifactPublish(jobId, file.path, asNew);
      set({ state: { phase: "done", name: file.name, page } });
    } catch (error) {
      const failure = toError(error);
      set({
        state:
          failure.code === "cancelled"
            ? { phase: "closed" }
            : { phase: "error", name: file.name, error: failure },
      });
    } finally {
      unlisten?.();
    }
  },

  cancel: () => {
    const { state } = get();
    if (state.phase !== "running") return;
    set({ state: { ...state, cancelling: true } });
    // The run settles `confirm` with "cancelled" once its process is gone.
    void ipc.artifactCancel(state.jobId).catch(() => {});
  },

  close: () => {
    if (get().state.phase !== "running") set({ state: { phase: "closed" } });
  },
}));
