import { useCallback, useEffect, useMemo, useState, type HTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import Smartphone from "@thock/ui/icons/smartphone";
import TriangleAlert from "@thock/ui/icons/triangle-alert";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { INK, Lead, LIT, OFF, PILL, PILL_PRIMARY, PILL_QUIET, Quiet, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc, type WebAccessBindOptions, type WebAccessInfo } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { readStoredBool, writeStored } from "@thock/ipc/storage";
import {
  WEB_ACCESS_ALL_INTERFACES,
  WEB_ACCESS_AUTO_START_KEY,
  WEB_ACCESS_BIND_AUTO,
  WEB_ACCESS_SELECTED_IP_KEY,
} from "./web-access-keys";
import { CopyField, PrefCard, PrefGroup, PrefPage, ROW_FIELD, ROW_SELECT, SteadyText } from "./pref-rows";

/** The addresses keep one width, whichever is chosen. */
const SELECT_TRIGGER = `${ROW_SELECT} w-56`;

/** Shortest accepted custom access token — generated tokens are 64 hex chars. */
const MIN_CUSTOM_TOKEN_LENGTH = 16;

/**
 * Mobile/web access page: starts the LAN bridge (src-tauri/src/web.rs) and
 * shows the token-bearing URL as text + QR. Start/stop are desktop-only —
 * the bridge does not route them, so on web this page is a read-only status.
 *
 * The page is a thin composition: `useWebAccess` owns state and IPC,
 * `LinkCard` the switch and the link, `ConnectionCard` how it connects.
 */
export function WebAccessSection() {
  const { t } = useTranslation();
  const model = useWebAccess();
  return (
    <PrefPage error={model.error && `${t("common.error")}: ${model.error}`}>
      <div>
        <Lead>
          {t("pages.simple.network.web")} <Quiet>{t("pages.simple.network.webMore")}</Quiet>
        </Lead>
        <LinkCard model={model} />
      </div>
      <ConnectionCard model={model} />
    </PrefPage>
  );
}

/** WebAccess state and IPC. Kept as one hook so the components below stay
 *  render-only. */
function useWebAccess() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<WebAccessInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoStart, setAutoStart] = useState(() =>
    readStoredBool(WEB_ACCESS_AUTO_START_KEY, false),
  );
  const [selectedIp, setSelectedIp] = useState<string | null>(() => {
    try {
      return localStorage.getItem(WEB_ACCESS_SELECTED_IP_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    let cancelled = false;
    ipc
      .webAccessStatus()
      .then((status) => {
        if (!cancelled) setInfo(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [configuredPort, setConfiguredPort] = useState<number | null>(null);
  const [portDraft, setPortDraft] = useState<string>("");
  const [configuredToken, setConfiguredToken] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState<string>("");
  const [rotatingToken, setRotatingToken] = useState(false);
  // Listen address: null = automatic; undefined until settings are read.
  const [configuredBind, setConfiguredBind] = useState<string | null | undefined>(undefined);
  const [bindOptions, setBindOptions] = useState<WebAccessBindOptions | null>(null);

  const refreshBindOptions = useCallback(() => {
    if (isWeb) return;
    ipc
      .webAccessBindOptions()
      .then(setBindOptions)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshBindOptions();
  }, [refreshBindOptions]);

  useEffect(() => {
    if (!isWeb) {
      ipc
        .getAppSettings()
        .then((s) => {
          if (typeof s.webAccessAutoStart === "boolean") {
            setAutoStart(s.webAccessAutoStart);
            writeStored(
              WEB_ACCESS_AUTO_START_KEY,
              s.webAccessAutoStart ? "1" : "0",
            );
          }
          if (typeof s.webAccessPort === "number" && s.webAccessPort > 0) {
            setConfiguredPort(s.webAccessPort);
            setPortDraft(String(s.webAccessPort));
          } else {
            setConfiguredPort(null);
            setPortDraft("");
          }
          if (s.webAccessToken) {
            setConfiguredToken(s.webAccessToken);
            setTokenDraft(s.webAccessToken);
          }
          setConfiguredBind(s.webAccessBindAddress || null);
        })
        .catch(() => {});
    }
  }, []);

  const handleAutoStartChange = useCallback((enabled: boolean) => {
    setAutoStart(enabled);
    writeStored(WEB_ACCESS_AUTO_START_KEY, enabled ? "1" : "0");
    if (!isWeb) {
      void ipc
        .getAppSettings()
        .then((s) => {
          void ipc.updateAppSettings({ ...s, webAccessAutoStart: enabled });
        })
        .catch((e) => setError(String(e)));
    }
  }, []);

  const commitPort = useCallback(() => {
    if (isWeb) return;
    const trimmed = portDraft.trim();
    // Empty or 0 means "auto assign a random port" per the field description —
    // never clamp 0 up to the privileged port 1.
    const parsed = parseInt(trimmed, 10);
    const nextPort = !trimmed || !parsed ? null : Math.min(65535, parsed);
    setConfiguredPort(nextPort);
    setPortDraft(nextPort ? String(nextPort) : "");
    void ipc
      .getAppSettings()
      .then((s) => {
        void ipc.updateAppSettings({ ...s, webAccessPort: nextPort });
      })
      .catch((e) => setError(String(e)));
  }, [portDraft]);

  const resetPort = useCallback(() => {
    setPortDraft("");
    setConfiguredPort(null);
    void ipc
      .getAppSettings()
      .then((s) => {
        void ipc.updateAppSettings({ ...s, webAccessPort: null });
      })
      .catch((e) => setError(String(e)));
  }, []);

  const commitToken = useCallback(() => {
    if (isWeb) return;
    const trimmed = tokenDraft.trim();
    if (!trimmed) {
      setTokenDraft(configuredToken ?? info?.token ?? "");
      return;
    }
    // A short custom token is guessable by anyone on the LAN; reject instead
    // of silently persisting a broken lock.
    if (trimmed.length < MIN_CUSTOM_TOKEN_LENGTH) {
      setError(t("settings.webAccessTokenTooShort", { min: MIN_CUSTOM_TOKEN_LENGTH }));
      return;
    }
    setConfiguredToken(trimmed);
    void ipc
      .getAppSettings()
      .then((s) => {
        void ipc.updateAppSettings({ ...s, webAccessToken: trimmed });
      })
      .catch((e) => setError(String(e)));
  }, [tokenDraft, configuredToken, info, t]);

  const handleBindChange = useCallback((key: unknown) => {
    if (isWeb || key === null || key === undefined) return;
    const next = String(key) === WEB_ACCESS_BIND_AUTO ? null : String(key);
    setConfiguredBind(next);
    void ipc
      .getAppSettings()
      .then((s) => ipc.updateAppSettings({ ...s, webAccessBindAddress: next }))
      .catch((e) => setError(String(e)));
  }, []);

  const rotateToken = useCallback(async () => {
    if (isWeb) return;
    setRotatingToken(true);
    try {
      const newToken = await ipc.webAccessRotateToken();
      setConfiguredToken(newToken);
      setTokenDraft(newToken);
    } catch (e) {
      setError(String(e));
    } finally {
      setRotatingToken(false);
    }
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    try {
      setInfo(await ipc.webAccessStart());
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      refreshBindOptions();
    }
  }, [refreshBindOptions]);

  const stop = useCallback(async () => {
    setBusy(true);
    try {
      await ipc.webAccessStop();
      setInfo(null);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const restart = useCallback(async () => {
    setBusy(true);
    try {
      await ipc.webAccessStop();
      setInfo(await ipc.webAccessStart());
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      refreshBindOptions();
    }
  }, [refreshBindOptions]);

  const needsRestart = useMemo(() => {
    if (!info) return false;
    if (configuredPort !== null && configuredPort !== info.port) return true;
    if (configuredToken !== null && configuredToken !== info.token) return true;
    if (
      configuredBind !== undefined &&
      info.bindChoice !== undefined &&
      (info.bindChoice ?? null) !== configuredBind
    ) {
      return true;
    }
    return false;
  }, [info, configuredPort, configuredToken, configuredBind]);

  /** Select entries for the listen address: automatic first, every local
   *  IPv4, then all interfaces. A saved address no longer on this computer
   *  stays listed so the choice is visible instead of silently replaced. */
  const bindChoices = useMemo(() => {
    const auto = {
      id: WEB_ACCESS_BIND_AUTO,
      label: t("settings.webAccessBindAuto", {
        address: bindOptions?.defaultAddress ?? "…",
      }),
    };
    const addresses = (bindOptions?.addresses ?? [])
      .filter((entry) => entry.ip !== WEB_ACCESS_ALL_INTERFACES)
      .map((entry) => ({ id: entry.ip, label: entry.label }));
    if (
      configuredBind &&
      configuredBind !== WEB_ACCESS_ALL_INTERFACES &&
      !addresses.some((entry) => entry.id === configuredBind)
    ) {
      addresses.push({
        id: configuredBind,
        label: t("settings.webAccessBindUnavailable", { address: configuredBind }),
      });
    }
    return [
      auto,
      ...addresses,
      { id: WEB_ACCESS_ALL_INTERFACES, label: t("settings.webAccessBindAll") },
    ];
  }, [bindOptions, configuredBind, t]);

  const bindKey = configuredBind ?? WEB_ACCESS_BIND_AUTO;
  /** Every interface, configured or still running that way: warn. */
  const listensEverywhere =
    configuredBind === WEB_ACCESS_ALL_INTERFACES ||
    info?.bindAddress === WEB_ACCESS_ALL_INTERFACES;
  /** The URL host is only a free choice when the bridge listens everywhere;
   *  bound to one address, that address is the only one that answers. */
  const hostIpSelectable =
    !!info && (info.bindAddress === undefined || info.bindAddress === WEB_ACCESS_ALL_INTERFACES);

  const availableIps = useMemo(() => {
    if (!info) return [];
    const list =
      info.availableIps && info.availableIps.length > 0
        ? [...info.availableIps]
        : [{ ip: info.lanIp, label: info.lanIp }];
    if (!list.some((item) => item.ip === info.lanIp)) {
      list.unshift({ ip: info.lanIp, label: info.lanIp });
    }
    return list;
  }, [info]);

  const activeIp = useMemo(() => {
    if (!info) return "";
    if (!hostIpSelectable) return info.lanIp;
    if (selectedIp && availableIps.some((item) => item.ip === selectedIp)) {
      return selectedIp;
    }
    return info.lanIp;
  }, [info, selectedIp, availableIps, hostIpSelectable]);

  const displayUrl = useMemo(() => {
    if (!info) return "";
    return `http://${activeIp}:${info.port}/?token=${info.token}`;
  }, [info, activeIp]);

  const handleIpChange = useCallback((key: unknown) => {
    if (key === null || key === undefined) return;
    const nextIp = String(key);
    setSelectedIp(nextIp);
    writeStored(WEB_ACCESS_SELECTED_IP_KEY, nextIp);
  }, []);

  return {
    info,
    busy,
    error,
    autoStart,
    handleAutoStartChange,
    portDraft,
    setPortDraft,
    commitPort,
    resetPort,
    tokenDraft,
    setTokenDraft,
    commitToken,
    rotateToken,
    rotatingToken,
    needsRestart,
    restart,
    start,
    stop,
    availableIps,
    activeIp,
    handleIpChange,
    hostIpSelectable,
    bindChoices,
    bindKey,
    handleBindChange,
    listensEverywhere,
    displayUrl,
  };
}

type WebAccessModel = ReturnType<typeof useWebAccess>;

/** On or off, and once on: the link, its code for the phone, and what whoever
 *  has it can do. */
function LinkCard({ model }: { model: WebAccessModel }) {
  const { t } = useTranslation();
  const { info } = model;
  const labels = [t("settings.webAccessStart"), t("settings.webAccessStop")];
  return (
    <section style={toneStyle("#4aa564")} className={cn("rounded-[18px] p-5 transition-colors duration-200", info ? LIT : OFF)}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-3">
        <span className={cn("shrink-0", info ? INK : "text-muted-foreground")}>
          <Smartphone className="size-6" aria-hidden />
        </span>
        <p role="status" className="min-w-0 flex-1 text-[15px] font-medium">
          {info ? t("settings.webAccessRunning") : t("settings.webAccessStopped")}
        </p>
        {!isWeb && (
          <button
            type="button"
            disabled={model.busy}
            onClick={() => void (info ? model.stop() : model.start())}
            className={cn(PILL, "h-9 px-4 text-ui", !info && PILL_PRIMARY)}
          >
            <SteadyText all={labels}>{labels[info ? 1 : 0]!}</SteadyText>
          </button>
        )}
      </div>
      {info && (
        <div className="mt-5 flex items-center gap-6 max-sm:flex-col-reverse max-sm:items-stretch">
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <p className="text-ui font-medium">{t("settings.webAccessUrl")}</p>
            <CopyField value={model.displayUrl} label={t("settings.webAccessCopy")} />
            <p className="text-small text-foreground/78">{t("settings.webAccessScanHint")}</p>
            <p className="flex gap-2 text-small font-medium">
              <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
              {t("settings.webAccessWarning")}
            </p>
          </div>
          <div className="shrink-0 self-center rounded-[14px] bg-white p-3">
            <QRCodeSVG value={model.displayUrl} size={156} />
          </div>
        </div>
      )}
    </section>
  );
}

/** Where the bridge listens and which key opens it. */
function ConnectionRows({ model }: { model: WebAccessModel }) {
  const { t } = useTranslation();
  return (
    <>
      <SettingsRow label={t("settings.webAccessAutoStart")} description={t("settings.webAccessAutoStartDesc")}>
        <Switch
          aria-label={t("settings.webAccessAutoStart")}
          isSelected={model.autoStart}
          onChange={model.handleAutoStartChange}
        />
      </SettingsRow>
      <SettingsRow label={t("settings.webAccessPort")} description={t("settings.webAccessPortDesc")}>
        <div data-wide className="flex items-center gap-2">
          {Boolean(model.portDraft) && (
            <button type="button" onClick={model.resetPort} className={cn(PILL, PILL_QUIET)}>
              {t("settings.webAccessPortReset")}
            </button>
          )}
          <input
            aria-label={t("settings.webAccessPort")}
            className={cn(ROW_FIELD, "w-44 text-center tabular-nums max-sm:w-56")}
            inputMode="numeric"
            placeholder={t("settings.webAccessPortAuto")}
            value={model.portDraft}
            onChange={(event) => model.setPortDraft(event.target.value.replace(/\D/g, ""))}
            onBlur={model.commitPort}
            onKeyDown={(event) => {
              if (event.key === "Enter") model.commitPort();
            }}
          />
        </div>
      </SettingsRow>
      <SettingsRow label={t("settings.webAccessToken")} description={t("settings.webAccessTokenDesc")}>
        <div data-wide className="flex min-w-0 items-center gap-2">
          <input
            aria-label={t("settings.webAccessToken")}
            className={cn(ROW_FIELD, "w-44 font-mono")}
            autoComplete="off"
            spellCheck={false}
            value={model.tokenDraft || (model.info?.token ?? "")}
            onChange={(event) => model.setTokenDraft(event.target.value)}
            onBlur={model.commitToken}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") model.commitToken();
            }}
          />
          <button
            type="button"
            disabled={model.rotatingToken}
            onClick={() => void model.rotateToken()}
            title={t("settings.webAccessRotateToken")}
            className={PILL}
          >
            <RefreshCw className={cn("size-3.5", model.rotatingToken && "animate-spin motion-reduce:animate-none")} aria-hidden />
            {t("settings.webAccessRotateTokenBtn")}
          </button>
        </div>
      </SettingsRow>
      <SettingsRow label={t("settings.webAccessBindAddress")} description={t("settings.webAccessBindAddressDesc")}>
        <div data-wide>
          <Select
            aria-label={t("settings.webAccessBindAddress")}
            selectedKey={model.bindKey}
            onSelectionChange={model.handleBindChange}
            variant="row"
            triggerClassName={SELECT_TRIGGER}
          >
            {model.bindChoices.map((entry) => (
              <SelectItem key={entry.id} id={entry.id} textValue={entry.label}>
                {entry.label}
              </SelectItem>
            ))}
        </Select>
        </div>
      </SettingsRow>
    </>
  );
}

/** A plain note inside the card, with a sign before it. */
const Note = ({ children, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div {...props} className="relative flex items-start gap-3 px-4 py-3 text-small font-medium after:absolute after:right-0 after:bottom-0 after:left-4 after:h-px after:bg-line-subtle last:after:hidden">
    <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
    {children}
  </div>
);

function ConnectionCard({ model }: { model: WebAccessModel }) {
  const { t } = useTranslation();
  // The web client only reads: without a choice of address there is no card.
  if (isWeb && !model.hostIpSelectable && !model.listensEverywhere && !model.needsRestart) return null;
  return (
    <PrefGroup title={t("pages.simple.network.webHow")}>
      <PrefCard>
        {!isWeb && <ConnectionRows model={model} />}
        {model.listensEverywhere && <Note role="alert">{t("settings.webAccessBindAllWarning")}</Note>}
        {model.needsRestart && (
          <Note>
            <span className="min-w-0 flex-1">{t("settings.webAccessRestartNotice")}</span>
            <button type="button" onClick={() => void model.restart()} disabled={model.busy} className={PILL}>
              {t("settings.webAccessRestartBtn")}
            </button>
          </Note>
        )}
        {model.hostIpSelectable && (
          <SettingsRow label={t("settings.webAccessHostIp")} description={t("settings.webAccessHostIpDesc")}>
            <div data-wide>
              <Select
                aria-label={t("settings.webAccessHostIp")}
                selectedKey={model.activeIp}
                onSelectionChange={model.handleIpChange}
                variant="row"
                triggerClassName={SELECT_TRIGGER}
              >
                {model.availableIps.map((entry) => (
                  <SelectItem key={entry.ip} id={entry.ip} textValue={entry.label}>
                    {entry.label}
                  </SelectItem>
                ))}
            </Select>
            </div>
          </SettingsRow>
        )}
      </PrefCard>
    </PrefGroup>
  );
}
