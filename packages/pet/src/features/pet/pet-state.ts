import type { ChatStore } from "@thock/chat/features/chat/store/types";
import type { SessionState } from "@thock/chat/features/chat/store/stream";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import type { PetStatus } from "./pet-atlas";

export type PetActivity =
  | "idle"
  | "thinking"
  | "tool"
  | "command"
  | "waiting"
  | "failed"
  | "completed";

export interface PetStateSnapshot {
  /** Stable identity used by the runtime when several sessions are active. */
  sessionKey: string | null;
  /** customTitle first, then the generated/session title; null for unnamed workbench runs. */
  sessionName: string | null;
  status: PetStatus;
  lookDirection: number;
  activity: PetActivity;
}

/** Optional signals added by PR #1266. Keep the pet feature buildable against
 * the v1.0.8 baseline while still consuming those signals when that PR lands. */
interface PetTaskSignal {
  status?: string;
  taskType?: string;
  description?: string;
  progress?: string;
  lastTool?: string;
}

interface PetSessionCompatibility {
  backgroundActive?: boolean;
  awaitingTasks?: boolean;
  tasks?: PetTaskSignal[];
}

type PetChatState = Pick<ChatStore, "bySession"> &
  Partial<Pick<ChatStore, "sessions">>;

const COMMAND_SIGNAL = /\b(command|shell|terminal|powershell|bash|cmd|exec|run)\b/i;

function petSignals(session: SessionState): PetSessionCompatibility {
  return session as SessionState & PetSessionCompatibility;
}

function isCommandTask(task: PetTaskSignal): boolean {
  return [task.taskType, task.description, task.progress, task.lastTool]
    .filter((value): value is string => Boolean(value))
    .some((value) => COMMAND_SIGNAL.test(value));
}

function runningActivity(sessions: SessionState[]): PetActivity {
  const runningTasks = sessions.flatMap((session) =>
    (petSignals(session).tasks ?? []).filter((task) => task.status === "running"),
  );
  if (runningTasks.some(isCommandTask)) return "command";

  const hasLiveThinking = sessions.some((session) =>
    session.messages.some((message) => message.role === "thinking" && message.live),
  );
  if (hasLiveThinking) return "thinking";

  const hasToolMessage = sessions.some((session) => {
    const last = session.messages[session.messages.length - 1];
    return last?.role === "tool";
  });
  if (hasToolMessage || runningTasks.length > 0) return "tool";
  return "thinking";
}

function taskIsFailed(status: string): boolean {
  return status === "failed" || status === "cancelled" || status === "interrupted";
}

function sessionNameFromState(session: SessionState): string | null {
  const firstUser = session.messages?.find(
    (message) => message.role === "user" && message.text.trim(),
  );
  const title = firstUser?.text.replace(/\s+/g, " ").trim().slice(0, 40);
  return title || null;
}

function stateForSession(
  key: string,
  session: SessionState,
  sessionName: string | null,
): PetStateSnapshot | null {
  const base = {
    sessionKey: key,
    sessionName,
    lookDirection: 0,
  } as const;
  const signals = petSignals(session);
  if (session.streaming || signals.backgroundActive === true) {
    return { ...base, status: "running", activity: runningActivity([session]) };
  }
  if (
    session.error ||
    (signals.tasks ?? []).some((task) => task.status && taskIsFailed(task.status))
  ) {
    return { ...base, status: "failed", activity: "failed" };
  }
  if (signals.awaitingTasks === true) {
    return { ...base, status: "waiting", activity: "waiting" };
  }
  return null;
}

/** Derive one status per active session so the overlay can distinguish them. */
export function derivePetStates(
  chat: PetChatState,
): PetStateSnapshot[] {
  const metadataByKey = new Map(
    (chat.sessions ?? []).map((meta) => [
      sessionKey(meta.engine, meta.sessionId, meta.workspacePath),
      meta,
    ]),
  );
  const keys = [
    ...(chat.sessions ?? []).map((meta) =>
      sessionKey(meta.engine, meta.sessionId, meta.workspacePath),
    ),
    ...Object.keys(chat.bySession),
  ].filter((key, index, all) => all.indexOf(key) === index);

  const states: PetStateSnapshot[] = [];
  for (const key of keys) {
    const session = chat.bySession[key];
    if (!session) continue;
    const meta = metadataByKey.get(key);
    const sessionName =
      meta?.customTitle?.trim() || meta?.title?.trim() || sessionNameFromState(session);
    const state = stateForSession(key, session, sessionName || null);
    if (state) states.push(state);
  }

  return states;
}
