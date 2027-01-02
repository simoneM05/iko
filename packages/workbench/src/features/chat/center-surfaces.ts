/**
 * Clear the non-chat surfaces of the center area (diff, file editor, release notes).
 *
 * Only one surface may be visible in the center at a time, but "visible" is a set of booleans owned by each store,
 * and mutual exclusion is entirely up to callers (the tab strip's selector use-chat-tabs clears everything). Entry points such as the sidebar,
 * shortcuts and the file tree that clear only some of them end up with "the session/tab
 * already switched, but the screen still shows the previous surface" (see the visibility check in
 * ChatCenterPane.centerSurfaces). Chat is the fallback surface with no activation flag of its own: after clearing, the caller activates its own
 * surface (startNewChat / selectSession / openFile / openTab…).
 *
 * Registro delle superfici (biglietto #53): ogni dominio che possiede una
 * superficie del centro (git: diff, files: editor, update: note di rilascio)
 * la registra qui quando il suo store viene caricato. Così workbench non
 * importa i domini sopra di lui. Una superficie il cui store non è mai stato
 * caricato non può essere in vista, quindi non serve chiuderla.
 */

/** `by` is the surface that takes the place; none when it is the chat. */
type Dismiss = (by?: string) => void;
const surfaces = new Map<string, Dismiss>();

/** Registra (o sostituisce, stesso id) la funzione che chiude una superficie. */
export function registerCenterSurface(id: string, dismiss: Dismiss): () => void {
  surfaces.set(id, dismiss);
  return () => {
    if (surfaces.get(id) === dismiss) surfaces.delete(id);
  };
}

/** Chiude tutte le superfici registrate; `except` lascia aperta quella di chi
 *  sta per prendersi il centro (es. l'editor dei file che apre un file). */
export function dismissCenterSurfaces(options?: { except?: string }): void {
  for (const [id, dismiss] of Array.from(surfaces.entries())) {
    if (id !== options?.except) dismiss(options?.except);
  }
}
