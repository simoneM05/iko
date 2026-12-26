import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { Lead, PILL, Quiet } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc, type AppSettings } from "@thock/ipc";
import { PrefCard, PrefPage, ROW_FIELD } from "./pref-rows";

/** Shown as the draft when no proxy URL has been configured yet. */
export const DEFAULT_PROXY_URL = "http://127.0.0.1:7890";

type ProxyPatch = Pick<AppSettings, "systemProxyEnabled" | "systemProxyUrl">;

/**
 * Network proxy page: master switch (persists immediately, applies to new
 * requests) plus the proxy URL (draft until Save). The backend applies the
 * saved values to the app process env, so every engine/terminal spawned
 * afterwards inherits HTTP(S)_PROXY/ALL_PROXY; in-flight turns are untouched.
 */
export function ProxySection() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [enabledDraft, setEnabledDraft] = useState(false);
  const [urlDraft, setUrlDraft] = useState(DEFAULT_PROXY_URL);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .getAppSettings()
      .then((s) => {
        if (cancelled) return;
        setSettings(s);
        setEnabledDraft(s.systemProxyEnabled ?? false);
        setUrlDraft(s.systemProxyUrl ?? DEFAULT_PROXY_URL);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Success notice auto-dismisses; errors stay until the next edit.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Read-modify-write onto a fresh read (same as use-app-settings) so a
  // whole-object persist never clobbers concurrent edits from other pages.
  // Returns false on failure after rolling the drafts back to `rollback`.
  const persist = useCallback(
    async (
      patch: ProxyPatch,
      successMessage: string,
      rollback: { enabled: boolean; url: string },
    ) => {
      setSaving(true);
      setError(null);
      setNotice(null);
      try {
        const latest = await ipc.getAppSettings();
        const next = { ...latest, ...patch };
        await ipc.updateAppSettings(next);
        setSettings(next);
        setNotice(successMessage);
        return true;
      } catch (e) {
        setEnabledDraft(rollback.enabled);
        setUrlDraft(rollback.url);
        setError(String(e));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const persistedEnabled = settings?.systemProxyEnabled ?? false;
  const persistedUrl = settings?.systemProxyUrl ?? DEFAULT_PROXY_URL;

  // The switch applies immediately; the URL only rides along when it is valid.
  const onToggle = (checked: boolean) => {
    if (saving || !settings) return;
    const trimmed = urlDraft.trim();
    if (checked && !trimmed) {
      setError(t("settings.proxyRequired"));
      return;
    }
    setEnabledDraft(checked);
    setError(null);
    setNotice(null);
    void persist(
      { systemProxyEnabled: checked, systemProxyUrl: trimmed || null },
      checked
        ? t("settings.proxyEnabledSuccess")
        : t("settings.proxyDisabledSuccess"),
      { enabled: persistedEnabled, url: persistedUrl },
    );
  };

  const onUrlChange = (value: string) => {
    setUrlDraft(value);
    setError(null);
  };

  const onSave = () => {
    if (saving || !settings) return;
    const trimmed = urlDraft.trim();
    if (enabledDraft && !trimmed) {
      setError(t("settings.proxyRequired"));
      return;
    }
    void persist(
      { systemProxyEnabled: enabledDraft, systemProxyUrl: trimmed || null },
      t("settings.proxySaved"),
      { enabled: persistedEnabled, url: persistedUrl },
    );
  };

  const dirty =
    persistedEnabled !== enabledDraft || persistedUrl !== urlDraft;

  return (
    <PrefPage>
      <div>
        <Lead>
          {t("pages.simple.network.proxy")} <Quiet>{t("pages.simple.network.proxyMore")}</Quiet>
        </Lead>
        <PrefCard>
          <SettingsRow anchor="proxyEnabled" label={t("pages.simple.network.proxyOn")}>
            <Switch
              aria-label={t("pages.simple.network.proxyOn")}
              isSelected={enabledDraft}
              isDisabled={!settings || saving}
              onChange={onToggle}
            />
          </SettingsRow>
          <SettingsRow anchor="proxyAddress" label={t("pages.simple.network.proxyAddress")}>
            <form
              data-wide
              className="flex min-w-0 items-center gap-2 max-sm:w-full"
              onSubmit={(event) => {
                event.preventDefault();
                if (dirty) onSave();
              }}
            >
              <input
                aria-label={t("pages.simple.network.proxyAddress")}
                className={cn(ROW_FIELD, "w-64 font-mono max-sm:flex-1")}
                autoComplete="off"
                spellCheck={false}
                value={urlDraft}
                placeholder={DEFAULT_PROXY_URL}
                onChange={(event) => onUrlChange(event.target.value)}
              />
              <button type="submit" disabled={!settings || saving || !dirty} className={PILL}>
                {t("pages.simple.network.proxySave")}
              </button>
            </form>
          </SettingsRow>
        </PrefCard>
        {/* What just happened takes the place of the hint: nothing moves. */}
        <p role={error ? "alert" : "status"} className={cn("mt-3 text-small", error ? "text-error" : notice ? "text-foreground" : "text-muted-foreground")}>
          {error ?? notice ?? t("pages.simple.network.proxyHint")}
        </p>
      </div>
    </PrefPage>
  );
}
