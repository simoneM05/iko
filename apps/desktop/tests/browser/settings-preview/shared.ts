/** What several settings pages read: engines, projects, the settings file. */
const engine = (id: string, available: boolean, enabled: boolean) => ({ id, available, enabled, supportsImages: true, permissions: ["auto", "manual", "plan"] });
export const engines = [
  engine("claude", true, true), engine("codex", true, true), engine("kimi", true, true), engine("opencode", true, false), engine("agy", true, false),
  ...["grok", "qoder", "dsh", "minimax", "codebuddy", "pi", "omp", "qoder-cn", "local"].map((id) => engine(id, false, false)),
];
export const workspaceGroups = [{ id: "g1", name: "Lavoro", sortOrder: 0 }, { id: "g2", name: "Personale", sortOrder: 1 }];
const project = (id: string, name: string, icon: string | null, groupId: string | null, days: number, pinned = false) => ({
  id, path: `/home/ada/progetti/${id}`, name, icon, groupId, pinned, lastOpenedAt: Date.now() - days * 86_400_000, sortOrder: null,
});
export const workspaces = [
  project("negozio", "Negozio", "shopping-cart", "g1", 0, true),
  project("sito-web", "Sito", "globe", "g1", 1),
  project("app-ordini", "App ordini", "smartphone", "g1", 3),
  project("foto-viaggi", "Foto viaggi", "camera", "g2", 7),
  project("appunti", "Appunti", "book", "g2", 32),
  project("prova-3", "prova-3", null, null, 60),
];
export const answers = {
  get_app_settings: { theme: "system", workspaceGroups, language: "it", sidebarThreadLimit: 5 },
  list_workspaces: workspaces,
  detect_engines: engines,
  terminal_shells: [],
  autostart_get: true,
  tray_available: true,
  set_window_theme: null,
  "plugin:event|listen": 1,
  "plugin:event|unlisten": null,
  "plugin:window|is_maximized": false,
};
