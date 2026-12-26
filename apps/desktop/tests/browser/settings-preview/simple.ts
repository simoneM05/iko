/** General, Appearance, Companion, Shortcuts, Network, About: switches and
 *  addresses that answer without touching anything. */
const TOKEN = "4d1f9c2be07a5538";
const addresses = [{ ip: "192.168.1.24", label: "192.168.1.24 (Wi-Fi)" }, { ip: "100.88.99.11", label: "100.88.99.11 (Tailscale)" }];
const bridge = {
  url: `http://192.168.1.24:14200/?token=${TOKEN}`, port: 14200, token: TOKEN, lanIp: "192.168.1.24",
  availableIps: addresses, bindAddress: "0.0.0.0", bindChoice: "0.0.0.0",
};
let web: typeof bridge | null = new URLSearchParams(location.search).has("running") ? bridge : null;
const server = {
  running: web !== null, enabled: web !== null, port: 14300, url: "http://127.0.0.1:14300/mcp", token: `${"a".repeat(28)}9f3c`, startError: null,
  clients: [{ name: "assistente", version: "1.0.0", lastSeenAt: Date.now() - 600_000 }],
};

export const answers = {
  web_access_status: () => web,
  web_access_start: () => (web = bridge),
  web_access_stop: () => { web = null; return null; },
  web_access_rotate_token: () => "77c0a1b2d3e4f501",
  web_access_bind_options: { defaultAddress: "192.168.1.24", addresses },
  mcp_server_status: () => ({ ...server }),
  mcp_server_set_enabled: ({ enabled }: Record<string, unknown>) => ({ ...server, running: enabled, enabled }),
  mcp_server_rotate_token: () => ({ ...server, running: true, token: `${"b".repeat(28)}0000` }),
  app_update_info: { currentVersion: "0.5.1", channel: "stable", supported: true },
  app_update_check: () => new Promise((resolve) => setTimeout(() => resolve(null), 900)),
  host_app_version: "0.5.1",
};
