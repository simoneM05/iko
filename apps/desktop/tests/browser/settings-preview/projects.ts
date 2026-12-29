/** Projects, archive, allowed folders: chats of made-up projects. */
const DAY = 86_400_000;
const chat = (id: string, folder: string, title: string, engine: string, days: number) => ({
  engine, sessionId: id, workspacePath: `/home/ada/progetti/${folder}`, filePath: "", fileSize: 1, fileMtimeMs: 0, title, preview: title,
  createdAt: null, updatedAt: Date.now() - days * DAY, messageCount: 4, pinned: false, customTitle: null,
});
const last: [string, string, string, number, number][] = [
  ["negozio", "Pagina dell’ordine", "claude", 0, 12],
  ["sito-web", "Testi della home", "codex", 1, 5],
  ["app-ordini", "Notifiche push", "claude", 3, 8],
  ["foto-viaggi", "Ordina per data", "claude", 8, 3],
  ["appunti", "Riassunto del libro", "kimi", 45, 2],
];
const sessions = last.flatMap(([folder, title, engine, days, count]) =>
  Array.from({ length: count }, (_, i) => chat(`${folder}-${i}`, folder, i === 0 ? title : `Chat ${i}`, engine, days + i)));
const projectState = { sessions, workspaceDefaultEngines: { negozio: "claude", "sito-web": "codex", appunti: "kimi" }, workspaceAliases: {} };

const old: [string, string, string, number][] = [
  ["Prova del carrello", "negozio", "claude", 34], ["Sconti di Natale", "negozio", "claude", 40], ["Colori del menu", "sito-web", "codex", 51],
  ["Errore sul pagamento", "negozio", "codex", 58], ["Icone nuove", "app-ordini", "claude", 63], ["Vecchia home", "sito-web", "claude", 70],
  ["Prime idee", "progetto-tolto", "codex", 190],
];
const many = new URLSearchParams(location.search).has("many");
let archived = (many ? Array.from({ length: 400 }, (_, i) => old[i % old.length]) : old).map(([title, folder, engine, days], i) => chat(`old-${i}`, folder, title, engine, days));
const take = ({ sessionId }: Record<string, unknown>) => { archived = archived.filter((item) => item.sessionId !== sessionId); return null; };
let granted = ["/home/ada/Documenti", "/dati/listini"];

export const answers = {
  list_sessions: sessions,
  list_archived_sessions: () => archived,
  restore_session: take,
  delete_session: take,
  apply_to_sessions: ({ sessions: chosen }: Record<string, unknown>) =>
    (chosen as { engine: string; sessionId: string }[]).map((one) => { take(one); return { engine: one.engine, sessionId: one.sessionId }; }),
  list_granted_roots: () => granted,
  revoke_granted_root: ({ path, dir }: Record<string, unknown>) => { granted = granted.filter((item) => item !== (path ?? dir)); return null; },
  set_workspace_default_engine: ({ workspaceId, engine }: Record<string, unknown>) => ({ ...projectState.workspaceDefaultEngines, [workspaceId as string]: engine }),
};

void import("@thock/chat/features/chat/store").then(({ useChatStore }) => useChatStore.setState(projectState as never));
