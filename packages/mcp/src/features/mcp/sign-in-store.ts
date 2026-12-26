/**
 * Sign-ins to remote servers started from here. Claude Code does all of it
 * (`claude mcp login`): it opens the browser and keeps the token; this app only
 * knows that it is under way and how it ended. That it worked is remembered
 * between launches, because a connection check cannot see the CLI's sign-in.
 */
import { create } from "zustand";
import { mcpApi } from "./api";
import type { SignIns } from "./blocks";
import type { McpConfigEntry, McpLoginResult } from "./types";

const KEY = "iko.mcp.signedIn";

function remembered(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(Object.entries(saved).filter(([, at]) => typeof at === "number"));
  } catch {
    return {};
  }
}

interface SignInStore extends SignIns {
  /** Entry id → why the last sign-in did not work ("" = no reason given). */
  errors: Record<string, string>;
  signIn: (entry: McpConfigEntry, workspace: string | null) => Promise<McpLoginResult["status"]>;
  cancel: (entry: McpConfigEntry, workspace: string | null) => Promise<void>;
  /** The server was removed: a new one of the same name starts afresh. */
  forget: (id: string) => void;
}

const without = <T,>(map: Record<string, T>, id: string): Record<string, T> => {
  const rest = { ...map };
  delete rest[id];
  return rest;
};

export const useSignInStore = create<SignInStore>((set, get) => {
  const remember = (done: Record<string, number>) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(done));
    } catch {
      // Not remembered: the page asks for the sign-in again next time.
    }
    set({ done });
  };
  return {
    waiting: {},
    done: remembered(),
    errors: {},
    signIn: async (entry, workspace) => {
      if (get().waiting[entry.id]) return "cancelled";
      set((state) => ({ waiting: { ...state.waiting, [entry.id]: true }, errors: without(state.errors, entry.id) }));
      try {
        const result = await mcpApi.login(entry, workspace);
        if (result.status === "connected") remember({ ...get().done, [entry.id]: Date.now() });
        else if (result.status === "failed") set((state) => ({ errors: { ...state.errors, [entry.id]: result.message ?? "" } }));
        return result.status;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set((state) => ({ errors: { ...state.errors, [entry.id]: message } }));
        return "failed";
      } finally {
        set((state) => ({ waiting: without(state.waiting, entry.id) }));
      }
    },
    cancel: async (entry, workspace) => {
      try {
        await mcpApi.cancelLogin(entry, workspace);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        set((state) => ({ errors: { ...state.errors, [entry.id]: message } }));
      }
    },
    forget: (id) => {
      remember(without(get().done, id));
      set((state) => ({ errors: without(state.errors, id) }));
    },
  };
});

/** Only Claude Code has a sign-in this app can start; never for a server that
 *  came with the project, nor one that already sends its own key. */
export function canSignIn(entry: McpConfigEntry): boolean {
  return (
    entry.engine === "claude" &&
    Boolean(entry.url) &&
    !entry.workspaceFile &&
    !entry.headerKeys.some((key) => key.toLowerCase() === "authorization")
  );
}
