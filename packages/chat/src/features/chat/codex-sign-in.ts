/**
 * Sign-in to Codex with the ChatGPT subscription, shared by the chat and the
 * settings. Codex does it (codex_login.rs); here is only where it stands.
 */
import { create } from "zustand";
import { ipc, type CodexAccount } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { listenCodexLogin } from "@thock/ipc/events";
import { newId } from "@thock/ipc/id";
import { openExternal } from "@thock/ipc/platform";
import { PSEUDO_LOCAL, notifyCliConfigChanged } from "@thock/workbench/features/settings/providers";

export type CodexSignInPhase =
  | { name: "idle" }
  | { name: "starting"; jobId: string }
  | { name: "waiting"; jobId: string; url: string; code: string | null }
  | { name: "done" }
  | { name: "failed"; reason: string; deviceCode: boolean };

interface CodexSignInStore {
  phase: CodexSignInPhase;
  /** undefined: not known yet, or Codex could not say. */
  account: CodexAccount | undefined;
  checking: boolean;
  /** Asks Codex who is signed in. A sign-in under way goes on. */
  check: () => Promise<void>;
  signIn: (deviceCode: boolean) => Promise<void>;
  cancel: () => void;
}

const isOpen = (phase: CodexSignInPhase) => phase.name === "starting" || phase.name === "waiting";

export const useCodexSignIn = create<CodexSignInStore>((set, get) => ({
  phase: { name: "idle" },
  account: undefined,
  checking: false,

  check: async () => {
    if (isOpen(get().phase)) return;
    set({ phase: { name: "idle" }, checking: true });
    try {
      const account = await ipc.codexAccount();
      set({ account });
    } catch (error) {
      // Signing in is still possible, and says by itself what is wrong.
      console.error("[codex] could not read the account:", errorText(error));
      set({ account: undefined });
    } finally {
      set({ checking: false });
    }
  },

  signIn: async (deviceCode) => {
    const jobId = newId();
    const isMine = () => {
      const { phase } = get();
      return isOpen(phase) && "jobId" in phase && phase.jobId === jobId;
    };
    set({ phase: { name: "starting", jobId } });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listenCodexLogin((prompt) => {
        if (prompt.jobId !== jobId || !isMine()) return;
        set({ phase: { name: "waiting", jobId, url: prompt.url, code: prompt.code } });
        openExternal(prompt.url);
      });
      if (!isMine()) return;
      const account = await ipc.codexLogin(jobId, deviceCode);
      if (!isMine()) return;
      if (!account) {
        set({ phase: { name: "idle" } });
        return;
      }
      // Signed in to use it: a channel would keep answering in its place.
      const current = (await ipc.getCliConfig()).codex?.current;
      if (current && current !== PSEUDO_LOCAL) await ipc.setCurrentProvider("codex", PSEUDO_LOCAL);
      notifyCliConfigChanged();
      set({ account, phase: { name: "done" } });
    } catch (error) {
      if (isMine()) set({ phase: { name: "failed", reason: errorText(error), deviceCode } });
    } finally {
      unlisten?.();
    }
  },

  cancel: () => {
    const { phase } = get();
    if (phase.name !== "starting" && phase.name !== "waiting") return;
    set({ phase: { name: "idle" } });
    void ipc.codexLoginCancel(phase.jobId).catch((error) => console.error("[codex] cancel sign-in:", errorText(error)));
  },
}));

/** "plus" → "Plus". */
export const planName = (plan: string) => plan.charAt(0).toUpperCase() + plan.slice(1);
