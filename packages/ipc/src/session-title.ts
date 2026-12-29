import type { SessionMeta } from "./ipc";

/** Whether an empty name brings back the engine's own title. */
export function canResetTitle(engine: string): boolean {
  return engine === "claude";
}

/** The display fallback belongs to the current locale, never to the stored title. */
export function sessionTitle(
  session: Pick<SessionMeta, "customTitle" | "title">,
  fallback: string,
): string {
  return session.customTitle?.trim() || session.title?.trim() || fallback;
}
