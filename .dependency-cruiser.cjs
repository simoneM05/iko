// Guardia dell'architettura a pacchetti del frontend (biglietto #53).
//
// Ogni file appartiene a un pacchetto @thock/* (la prima regola di PACKAGES che
// combacia vince). Un pacchetto può importare solo i pacchetti che stanno sotto
// di lui lungo ALLOW (chiusura transitiva). Le violazioni già note stanno in
// .dependency-cruiser-known-violations.json: `pnpm check:deps` fallisce solo su
// quelle NUOVE. Quando una violazione sparisce, rigenerare la baseline con
// `pnpm check:deps:baseline` (la baseline deve solo scendere, mai crescere).
//
// I file di test (*.test.*, test-setup.ts) non sono controllati.

/** Cartella sorgente dell'app desktop, relativa alla radice del repo. */
const APP = "apps/desktop/src/";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const A = esc(APP);

// [regex sul percorso, pacchetto]: la prima che combacia vince.
const PACKAGES = [
  // pacchetti già estratti in packages/<nome>/
  ...["i18n", "ui", "ipc", "themes", "workbench", "files", "browser", "mcp", "mission", "git", "terminal", "agents", "chat", "pet", "settings"].map(
    (p) => [`^packages/${p}/`, p],
  ),
  // spostamenti di file previsti (mosse senza riscrittura)
  [`^${A}components/application/settings/(settings-rows|local-only-notice)\\.tsx$`, "ui"],
  [`^${A}components/application/ai-chat/(workspace-sortable-list|create-root-cache-store)\\.tsx?$`, "ui"],
  [`^${A}lib/i18n\\.ts$`, "i18n"],
  [`^${A}hooks/(use-tauri-event|use-remote-control|use-copied|use-throttled|throttled-text)\\.ts$`, "ipc"],
  [`^${A}features/chat/center-surfaces\\.ts$`, "workbench"],
  [`^${A}features/update/(notes-tab\\.ts|ReleaseNotesPane\\.tsx)$`, "workbench"],
  [`^${A}features/settings/providers\\.ts$`, "workbench"],
  [`^${A}features/settings/(titlebar|font|interface-typography)\\.ts$`, "workbench"],
  [`^${A}features/shortcuts/(runtime|store|shortcuts|actions)\\.ts$`, "workbench"],
  // pulsanti della finestra: usano @tauri-apps/api, quindi non sono primitive di ui
  [`^${A}components/application/window-controls\\.tsx$`, "workbench"],
  // facciate dei temi (il codice è in packages/themes)
  [`^${A}features/settings/(theme|thock-themes)\\.ts$`, "themes"],
  // pacchetti
  [`^${A}i18n/`, "i18n"],
  [`^${A}(utils|styles|assets|types)/`, "ui"],
  [`^${A}hooks/`, "ui"],
  [`^${A}components/(base|foundations)/`, "ui"],
  [`^${A}components/(context-menu|dialogs)\\.tsx$`, "ui"],
  [`^${A}components/application/(collapsible|agent-avatar|agent-thinking|agent-log|task-list|multi-agent-chat|theme)/`, "ui"],
  [`^${A}(lib|version)/`, "ipc"],
  [`^${A}features/files/`, "files"],
  [`^${A}features/(git|worktree)/`, "git"],
  [`^${A}features/(terminal|launch-script|open-app)/`, "terminal"],
  [`^${A}features/(bots|skills|prompts)/`, "agents"],
  [`^${A}features/mcp/`, "mcp"],
  [`^${A}features/(chat|commands)/`, "chat"],
  [`^${A}components/application/(ai-chat|agent-limits)/`, "chat"],
  [`^${A}features/companion/`, "pet"],
  [`^${A}features/(settings|shortcuts)/`, "settings"],
  [`^${A}components/application/settings/`, "settings"],
  [`^${A}`, "app"], // App.tsx, main, bootstrap, crash, app-status-bar, mcp-server, update
];

// Dipendenze dirette ammesse (righe dipendono da colonne). Livelli:
// 0 i18n · 1 ipc, ui · 2 themes · 3 workbench · 4 browser, files, mcp, mission
// · 5 agents, git, terminal · 6 chat · 7 pet · 8 settings · 9 app
const ALLOW = {
  i18n: [],
  ui: ["i18n"],
  ipc: ["i18n"],
  themes: ["ipc"],
  workbench: ["ipc", "ui", "themes"],
  files: ["workbench"],
  browser: ["workbench"],
  mcp: ["workbench"],
  mission: ["workbench"],
  git: ["files"],
  terminal: ["files"],
  agents: ["files"],
  chat: ["git", "terminal", "agents", "mcp", "mission", "browser"],
  // l'animaletto legge lo stato delle sessioni; la sua sezione impostazioni
  // usa codici di errore e scale del pacchetto
  pet: ["chat"],
  settings: ["pet"],
  app: ["settings"],
};

function closure(p, seen = new Set()) {
  for (const q of ALLOW[p]) {
    if (!seen.has(q)) {
      seen.add(q);
      closure(q, seen);
    }
  }
  return seen;
}

// Regex esatta di appartenenza: una regola vale solo se nessuna precedente combacia.
function membership(pkg) {
  const parts = [];
  PACKAGES.forEach(([rx, p], i) => {
    if (p !== pkg) return;
    const earlier = PACKAGES.slice(0, i).map(([r]) => r.replace(/^\^/, ""));
    const guard = earlier.length ? `(?!(?:${earlier.join("|")}))` : "";
    parts.push(`${guard}${rx.replace(/^\^/, "")}`);
  });
  return `^(?:${parts.join("|")})`;
}

const TESTS = "(\\.test\\.|\\.spec\\.|test-setup\\.ts$|\\.bench\\.)";
const pkgs = Object.keys(ALLOW);

const layerRules = pkgs
  .map((p) => {
    const ok = closure(p);
    ok.add(p);
    const forbidden = pkgs.filter((q) => !ok.has(q));
    if (!forbidden.length) return null;
    return {
      name: `layer-${p}`,
      comment: `@thock/${p} può dipendere solo da: ${[...closure(p)].join(", ") || "niente"}`,
      severity: "error",
      from: { path: membership(p), pathNot: TESTS },
      to: { path: `(?:${forbidden.map(membership).join("|")})` },
    };
  })
  .filter(Boolean);

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    ...layerRules,
    {
      name: "packages-not-into-app",
      comment: "Un pacchetto in packages/ non importa mai file dell'app (alias @/… o percorsi relativi): usa solo @thock/* dichiarati nel suo package.json",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)node_modules/|(^|/)dist/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "apps/desktop/tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".d.ts"],
    },
    skipAnalysisNotInRules: true,
  },
};
