import { useEffect } from "react";
import { create } from "zustand";
import i18n from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { reportActionError } from "@thock/workbench/session";
import type { TaskRun } from "./store/tasks";

/** The agent whose work is open beside the chat, and in which conversation. */
export type AgentPanel = { sessionKey: string; callId: string };

interface AgentPanelStore {
  panel: AgentPanel | null;
  /** Tasks stopped from here, to say who did it. */
  stopped: ReadonlySet<string>;
  /** Opens an agent; the same one again closes it. */
  toggle: (panel: AgentPanel) => void;
  close: () => void;
  stop: (task: TaskRun) => void;
}

const same = (a: AgentPanel | null, b: AgentPanel) =>
  a?.sessionKey === b.sessionKey && a.callId === b.callId;

export const useAgentPanel = create<AgentPanelStore>((set, get) => ({
  panel: null,
  stopped: new Set(),
  toggle: (panel) => set((s) => ({ panel: same(s.panel, panel) ? null : panel })),
  close: () => { if (get().panel) set({ panel: null }); },
  // Its end arrives as an event of the engine: nothing is marked stopped here.
  stop: (task) => {
    set((s) => ({ stopped: new Set(s.stopped).add(task.id) }));
    void ipc.stopTask(task.runId, task.id).catch((error: unknown) => {
      set((s) => ({ stopped: new Set([...s.stopped].filter((id) => id !== task.id)) }));
      reportActionError(i18n.t("chat.agentWork.stopFailed", { reason: errorText(error) }));
    });
  },
}));

/** A panel over the chat closes on a press anywhere else and on Esc. What
 *  opens or belongs to one carries `data-agent-pop`. */
export function useDismiss(open: boolean, close: () => void, inside = "[data-agent-pop]"): void {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(inside)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      close();
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, close, inside]);
}
