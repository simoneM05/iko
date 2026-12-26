import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import Check from "@thock/ui/icons/check";
import Copy from "@thock/ui/icons/copy";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { Lead, PILL, Quiet } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { relativeTime } from "@thock/i18n/relative-time";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { useTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import { ipc, type McpServerInfo } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { listen } from "@thock/ipc/transport";
import { CopyField, PrefCard, PrefGroup, PrefPage, SteadyText } from "./pref-rows";

/** The tools the server offers, in its order (src-tauri/src/mcp_server/tools.rs). */
const TOOLS = [
  "open_pr_worktree",
  "start_session",
  "send_message",
  "wait_session",
  "stop_session",
] as const;

/** Settings → MCP server: toggle, address, credentials, one-click config
 *  copy, exposed tools, connected apps. */
export function McpServerSection() {
  const { t } = useTranslation();
  if (isWeb) return <LocalOnlyNotice message={t("settings.mcpServerLocalOnly")} />;
  return <McpServerPane />;
}

function McpServerPane() {
  const { t } = useTranslation();
  const server = useMcpServer();
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const info = server.info;
  const error = server.error ?? (info && !info.running && info.startError ? startErrorText(info.startError, t) : null);
  return (
    <PrefPage error={error && `${t("common.error")}: ${error}`}>
      <div>
        <Lead>
          {t("pages.simple.network.server")} <Quiet>{t("pages.simple.network.serverMore")}</Quiet>
        </Lead>
        <PrefCard>
          <SettingsRow label={t("settings.mcpServerEnable")} description={t("settings.mcpServerEnableDesc")}>
            <Switch
              aria-label={t("settings.mcpServerEnable")}
              isSelected={info?.running ?? false}
              isDisabled={!info || server.busy}
              onChange={(enabled) => void server.setEnabled(enabled)}
            />
          </SettingsRow>
          {info?.running && (
            <>
              <SettingsRow label={t("settings.mcpServerUrl")}>
                <div data-wide className="min-w-0">
                  <CopyField mono value={info.url} label={t("settings.mcpServerCopyUrl")} />
                </div>
              </SettingsRow>
              <SettingsRow label={t("settings.mcpServerToken")} description={t("settings.mcpServerTokenDesc")}>
                <div data-wide className="flex items-center gap-2">
                  <CopyField
                    mono
                    value={info.token}
                    shown={`••••••••${info.token.slice(-4)}`}
                    label={t("settings.mcpServerCopyToken")}
                  />
                  <button type="button" disabled={server.busy} onClick={() => setConfirmingRotate(true)} className={PILL}>
                    {t("settings.mcpServerRotate")}
                  </button>
                </div>
              </SettingsRow>
              <SettingsRow label={t("settings.mcpServerConfig")} description={t("pages.simple.network.serverConfigDesc")}>
                <CopyConfigButton info={info} />
              </SettingsRow>
            </>
          )}
        </PrefCard>
      </div>
      {info?.running && (
        <>
          <PrefGroup title={t("settings.mcpServerClients")}>
            <PrefCard>
              {info.clients.length === 0 ? (
                <p className="px-4 py-4 text-ui text-muted-foreground">{t("settings.mcpServerNoClients")}</p>
              ) : (
                info.clients.map((client) => (
                  <SettingsRow
                    key={client.name}
                    label={client.version ? `${client.name} ${client.version}` : client.name}
                    description={t("settings.mcpServerClientSeen", { time: relativeTime(client.lastSeenAt) })}
                  />
                ))
              )}
            </PrefCard>
          </PrefGroup>
          <PrefGroup title={t("settings.mcpServerTools")}>
            <PrefCard>
              {TOOLS.map((tool) => (
                <SettingsRow key={tool} label={t(`settings.mcpServerTool.${tool}`)}>
                  <code className="shrink-0 font-mono text-small text-muted-foreground max-sm:hidden">{tool}</code>
                </SettingsRow>
              ))}
            </PrefCard>
            <p className="text-small text-muted-foreground">{t("settings.mcpServerFootnote")}</p>
          </PrefGroup>
        </>
      )}
      {confirmingRotate && (
        <ConfirmDialog
          danger
          message={t("settings.mcpServerRotateConfirm")}
          confirmLabel={t("settings.mcpServerRotate")}
          onCancel={() => setConfirmingRotate(false)}
          onConfirm={() => {
            setConfirmingRotate(false);
            void server.rotate();
          }}
        />
      )}
    </PrefPage>
  );
}

function useMcpServer() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<McpServerInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    void ipc
      .mcpServerStatus()
      .then(setInfo)
      .catch((cause: unknown) => setError(String(cause)));
  }, []);

  useEffect(refresh, [refresh]);
  // A client connecting changes the Connected apps list.
  useTauriEvent(() => listen("mcp-server://changed", refresh));

  const run = useCallback(
    async (action: () => Promise<McpServerInfo>) => {
      setBusy(true);
      setError(null);
      try {
        setInfo(await action());
      } catch (cause) {
        setError(startErrorText(String(cause), t));
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  return {
    info,
    busy,
    error,
    setEnabled: (enabled: boolean) => run(() => ipc.mcpServerSetEnabled(enabled)),
    rotate: () => run(() => ipc.mcpServerRotateToken()),
  };
}

function startErrorText(message: string, t: TFunction): string {
  return message.includes("port_in_use") ? t("settings.mcpServerPortInUse") : message;
}

/** The mcpServers entry other apps paste; the key `thock` is what Nengyong
 *  Bot's connector directory matches its Thock entry by. */
export function mcpServerConfig(info: Pick<McpServerInfo, "url" | "token">): string {
  const entry = { type: "http", url: info.url, headers: { Authorization: `Bearer ${info.token}` } };
  return JSON.stringify({ mcpServers: { thock: entry } }, null, 2);
}

function CopyConfigButton({ info }: { info: McpServerInfo }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  const labels = [t("settings.mcpServerCopyConfig"), t("common.copied")];
  return (
    <button type="button" onClick={() => copy(mcpServerConfig(info))} className={PILL}>
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      <SteadyText all={labels}>{labels[copied ? 1 : 0]!}</SteadyText>
    </button>
  );
}
