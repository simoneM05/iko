import { createContext, useContext, type ReactNode } from "react";
import { useChatStore } from "../store";
import { sessionKey, type ActiveSession } from "../store/persistence";

/**
 * Session scope of one chat pane (when split, one per pane).
 *
 * Timeline cards (grants, questions, plan review) and the overlays below the composer used to derive
 * their sessionKey from the global `active` - when split that crosses wires: a question card in an unfocused pane would
 * submit its answer to the focused pane's session. They now read the scoped session here; without a provider
 * they fall back to the global active, so single-pane behavior is unchanged.
 *
 * `undefined` = no provider (fall back to global active), `null` = this pane really has no session.
 */
const SessionScopeContext = createContext<ActiveSession | null | undefined>(undefined);

export function SessionScope({
  session,
  children,
}: {
  session: ActiveSession | null;
  children: ReactNode;
}) {
  return <SessionScopeContext.Provider value={session}>{children}</SessionScopeContext.Provider>;
}

/** Session of the current pane; outside any scope it resolves to the globally active session. */
export function useScopedSession(): ActiveSession | null {
  const scoped = useContext(SessionScopeContext);
  const active = useChatStore((s) => s.active);
  return scoped === undefined ? active : scoped;
}

/** Session key of the current pane; empty string when there is no session. */
export function useScopedSessionKey(): string {
  const session = useScopedSession();
  return session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : "";
}
