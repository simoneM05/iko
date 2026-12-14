/**
 * "Sign in" from the conversation: run the engine CLI's own interactive login
 * in a fresh tab of the built-in terminal, the same way the settings pages do
 * (terminalLogin.ts). The CLI owns the login flow; Thock never reads its
 * credentials (AGENTS.md, security-sensitive behavior).
 */
import { ipc } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { EngineLoginLauncher } from "@thock/chat/features/chat/components/AuthRequiredCard";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import {
  ENTER,
  openDedicatedTerminalTab,
  runCliLogin,
  settleTerminalBacklog,
  shellQuote,
  waitForSession,
} from "@thock/settings/features/settings/terminalLogin";

/** How each supported CLI signs in: a TUI slash command, or a subcommand. */
const LOGIN: Record<string, { bin: "claudeBin" | "codexBin"; fallback: string; slash?: string; args?: string }> = {
  claude: { bin: "claudeBin", fallback: "claude", slash: "/login" },
  codex: { bin: "codexBin", fallback: "codex", args: "login" },
};

async function login(engine: string): Promise<boolean> {
  const spec = LOGIN[engine];
  const workspacePath = useChatStore.getState().active?.workspacePath;
  if (!spec || !workspacePath) return false;

  const id = openDedicatedTerminalTab(workspacePath);
  if (!id) return false;
  const fail = () => {
    useTerminalStore.getState().closeTab(workspacePath, id);
    return false;
  };

  let bin: string;
  try {
    const [settings, host] = await Promise.all([
      ipc.getAppSettings().catch(() => null),
      ipc.terminalHostInfo(),
    ]);
    bin = shellQuote(settings?.[spec.bin]?.trim() || spec.fallback, host);
  } catch {
    return fail();
  }

  if (!(await waitForSession(id))) return fail();
  if (spec.slash) return (await runCliLogin(id, bin, spec.slash)) || fail();
  await settleTerminalBacklog(id);
  try {
    await ipc.terminalWrite(id, `${bin} ${spec.args}${ENTER}`);
    return true;
  } catch {
    return fail();
  }
}

export const engineLogin: EngineLoginLauncher = {
  canLogin: (engine) => engine in LOGIN,
  login,
};
