/** The skills page: the installed list, and what Claude Code says about it. */
const day = 86_400_000;
const target = (id: string, label: string, available = true) => ({ id, label, path: `/home/ada/.${id}/skills`, readonly: false, available });
const targets = [
  target("claude", "Claude"), target("codex", "Codex"), target("kimi", "Kimi"), target("opencode", "OpenCode"), target("agy", "Antigravity"),
  ...["grok", "pi", "omp", "dsh", "gemini", "qoder", "qoder-cn", "hermes"].map((id) => target(id, id, false)),
];
const skill = (name: string, description: string, on: string[], extra: Record<string, unknown> = {}) => ({
  id: `local:${name}`, key: `local:${name}`, name, description, directory: name, readmeUrl: null, repoOwner: null, repoName: null, repoBranch: null,
  installedAt: null, managed: false, sourceKind: "local", readonly: false, targets: on,
  targetStates: Object.fromEntries(targets.map(({ id }) => [id, on.includes(id) ? "synced" : "off"])),
  targetPaths: Object.fromEntries(on.map((id) => [id, `/home/ada/.${id}/skills/${name}`])),
  ...extra,
});
const managed = { managed: true, sourceKind: "managed", repoOwner: "ada", repoName: "skills", repoBranch: "main", readmeUrl: "https://example.com" };
const off: string[] = ["prototype", "claude-api"];
let skills = [
  skill("tdd", "Prima il test, poi il codice. Scrive la prova che deve riuscire, poi il codice che la fa riuscire.", ["claude", "codex"], managed),
  skill("diagnosing-bugs", "Trova la causa di un errore, con calma e una cosa alla volta.", ["claude", "codex"], { ...managed, id: "ada/skills:diagnosing-bugs" }),
  skill("code-review", "Rilegge le modifiche e dice cosa non va.", ["claude"]),
  skill("prototype", "Prove veloci da buttare.", ["claude"]),
  skill("research", "Ricerche con le fonti.", ["codex"], { targetStates: { codex: "synced", kimi: "orphan" } }),
  skill("handoff", "Riassume per un’altra chat.", []),
  skill("thock-skill-creator", "Crea nuove skill.", ["claude", "codex"], { sourceKind: "builtin", readonly: true }),
  skill("imagegen", "Generate or edit raster images.", [], { sourceKind: "system", readonly: true, targetPaths: { "system:/home/ada/.codex/skills/.system": "/home/ada/.codex/skills/.system/imagegen" } }),
];
const arriving = (names: Record<string, string>, directory = (name: string) => `x/${name}`) => Object.entries(names).map(([name, description]) => ({ name, description, directory: directory(name) }));
const claude = {
  available: true, error: null as string | null, off,
  usage: { tdd: { count: 48, lastUsedAt: Date.now() }, "diagnosing-bugs": { count: 31, lastUsedAt: Date.now() - day }, "code-review": { count: 22, lastUsedAt: Date.now() - 3 * day }, prototype: { count: 9, lastUsedAt: Date.now() - 7 * day } },
  bundled: { on: true, skills: arriving(Object.fromEntries(["batch", "claude-api", "dataviz", "debug", "design", "doctor", "loop", "run", "simplify", "update-config", "verify"].map((name) => [name, ""])), () => "") },
  account: { on: true, skills: arriving({ docx: "Crea e modifica documenti Word.", xlsx: "Legge e scrive fogli di calcolo.", pdf: "Unisce, divide e compila PDF. Use it whenever a PDF is involved.", pptx: "Prepara presentazioni." }) },
  plugins: [
    { id: "sito@mkt", name: "sito", on: true, skills: arriving({ "design-page": "Disegna una pagina e la controlla.", charts: "Grafici chiari, leggibili da tutti.", a11y: "Controlla che la pagina la possano usare tutti." }) },
    { id: "metodo@mkt", name: "metodo", on: false, skills: arriving(Object.fromEntries(["ask", "brainstorming", "grilling", "implement", "plan", "review", "teach", "tickets", "triage", "wizard"].map((name) => [name, "Un passo del metodo."]))) },
  ],
};
const text = "---\nname: prova\n---\n# Quando usarla\n\nQuando c’è qualcosa da costruire e vuoi che resti giusto.\n\n## Come procede\n\n1. Legge il codice che c’è già.\n2. Fa un passo alla volta e **controlla**.\n3. Alla fine dice cosa ha fatto.\n\n```sh\npnpm test\n```\n";

export const answers = {
  skills_hub_query: ({ mode, params }: { mode?: string; params?: { directory?: string } }) => {
    if (mode === "installed") return { targets, skills: structuredClone(skills), generatedAt: Date.now() };
    if (mode === "arriving") return structuredClone(claude);
    if (mode === "updates") return { updates: { "ada/skills:diagnosing-bugs": true }, checkedAt: Date.now(), cached: false };
    return { directory: params?.directory, path: `/home/ada/${params?.directory}/SKILL.md`, markdown: text, truncated: false };
  },
  skills_hub_mutate: ({ action, payload }: { action?: string; payload?: Record<string, never> }) => {
    const data = (payload ?? {}) as { kind?: string; id?: string; names?: string[]; enabled?: boolean; targets?: string[]; directory?: string };
    if (action === "set_claude") {
      for (const name of data.names ?? []) {
        if (data.enabled) off.splice(0, off.length, ...off.filter((other) => other !== name));
        else off.push(name);
      }
      if (data.kind === "bundled") claude.bundled.on = data.enabled!;
      if (data.kind === "account") claude.account.on = data.enabled!;
      for (const plugin of claude.plugins) if (plugin.id === data.id) plugin.on = data.enabled!;
      return { ok: true };
    }
    if (action === "uninstall" || action === "delete_local") {
      skills = skills.filter((item) => item.id !== data.id && item.directory !== data.directory);
      return { ok: true, trashed: action === "uninstall", restoreId: data.id ?? null };
    }
    if (action === "set_targets" || action === "import_local") {
      skills = skills.map((item) => item.id === data.id || item.directory === data.directory
        ? { ...item, managed: true, sourceKind: "managed", targets: data.targets!, targetStates: Object.fromEntries(targets.map(({ id }) => [id, data.targets!.includes(id) ? "synced" : "off"])) }
        : item);
    }
    return { ok: true, targetResults: [] };
  },
};
