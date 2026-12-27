/** Settings › Engines. */
const section = (current: string | null = null, providers: Record<string, unknown> = {}) => ({ current, providers });
const config: Record<string, ReturnType<typeof section>> = {
  claude: section(null, {
    prova: { name: "Canale di prova", baseUrl: "https://api.esempio.it", apiKey: "x", model: "claude-sonnet-4-5" },
    ufficio: { name: "Ufficio", remark: "Solo per lavoro", baseUrl: "https://ai.ufficio.it/v1", apiKey: "x" },
  }),
  codex: section(), kimi: section(), grok: section(), pi: section(), omp: section(), dsh: section(),
  agy: section("__disabled__"), opencode: section("__disabled__"), qoder: section(), "qoder-cn": section(), minimax: section(), codebuddy: section(), local: section(),
};
const VERSIONS: Record<string, [string, string]> = { claude: ["2.1.358 (Claude Code)", "2.1.358"], codex: ["0.98.0", "0.99.1"], kimi: ["1.4.2", "1.4.2"], opencode: ["1.2.10", "1.2.10"], agy: ["0.9.1", "0.9.4"] };

/** The limits come with the answers of a chat: here, as the page opens. */
async function sendLimits() {
  const { useUsageLimitsStore } = await import("@thock/chat/features/chat/usage-limits");
  if (Object.keys(useUsageLimitsStore.getState().byEngine).length > 0) return;
  const at = (hours: number) => Math.floor(Date.now() / 1000) + hours * 3600;
  const plan = (engine: string, five: [number, number], week: [number, number]) => ({
    engine, receivedAt: Date.now(),
    windows: [{ id: "five_hour", usedPercent: five[0], resetsAt: at(five[1]) }, { id: "seven_day", usedPercent: week[0], resetsAt: at(week[1]) }],
  });
  useUsageLimitsStore.setState({ byEngine: { claude: plan("claude", [72, 2.5], [61, 60]), codex: plan("codex", [18, 4], [27, 90]) } });
}

export const answers = {
  get_cli_config: () => {
    void sendLimits();
    return structuredClone(config);
  },
  set_engine_enabled: ({ engine, enabled }: Record<string, unknown>) => { config[engine as string].current = enabled ? null : "__disabled__"; return null; },
  set_current_provider: ({ engine, id, providerId }: Record<string, unknown>) => { config[engine as string].current = (id ?? providerId) as string; return null; },
  cli_version_status: ({ engine }: Record<string, unknown>) => {
    const [local, latest] = VERSIONS[engine as string] ?? [null, null];
    return { engine, installed: local !== null, localVersion: local, latestVersion: latest, updateAvailable: local !== null && !local.startsWith(latest), updateKind: engine === "grok" ? null : "npm" };
  },
  cli_update_plan: ({ engine }: Record<string, unknown>) => ({
    engine, action: VERSIONS[engine as string] ? "update" : "install", kind: "npm", command: ["npm", "install", "-g", `@esempio/${engine}@latest`],
    manualCommand: `npm install -g @esempio/${engine}@latest`, terminalCommand: null, canRun: true, blockers: [], platform: "linux",
  }),
  cli_update: () => new Promise(() => {}),
  pi_family_auth_list: { providers: [], oauthProviders: [], store: { path: "~/.pi/agent/auth.json", kind: "authJson", exists: true } },
  pi_family_models_config_read: { file: { path: "~/.pi/agent/models.json", format: "json", exists: false }, text: null, template: "{}", providers: [] },
  dsh_host_status: { installed: false, version: null, host: "127.0.0.1", port: 3080, origin: "http://127.0.0.1:3080", autoStart: true, running: false, ownership: null, describe: null },
};
