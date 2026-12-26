import { useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import Hand from "@thock/ui/icons/hand";
import Hourglass from "@thock/ui/icons/hourglass";
import TriangleAlert from "@thock/ui/icons/triangle-alert";
import Volume2 from "@thock/ui/icons/volume-2";
import { IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { OFF, PILL } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { playNoticeSound } from "@thock/chat/features/chat/notice-sound";
import { sendTestNotification } from "@thock/chat/features/chat/notifications";
import { PrefCard, PrefGroup, PrefPage, SelectRow, SwitchRow, SwitchTile } from "./pref-rows";
import { useAppSettings } from "./use-app-settings";

const MARK = "size-[26px]";

/** General › Notifications. With the main switch off everything stays where it
 *  is, only it can no longer be pressed. */
export function NotificationsSection() {
  const { t } = useTranslation();
  const app = useAppSettings();
  const prefs = useUiPrefs();
  const { settings, onNotificationPrefChange } = app;
  if (!settings) return <PrefPage error={app.error}>{null}</PrefPage>;

  const on = settings.notificationsEnabled ?? true;
  const sound = settings.notificationSoundEnabled ?? false;

  return (
    <PrefPage error={app.error}>
      <Sample on={on} sound={sound} />

      <PrefGroup title={t("prefs.notify.what")}>
        <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
          <SwitchTile
            anchor="notifyOnCompletion"
            color="#3fb27f"
            mark={<Check className={MARK} aria-hidden />}
            title={t("prefs.notify.done")}
            line={t("pages.simple.notify.done")}
            isDisabled={!on}
            isSelected={settings.notifyOnCompletion ?? true}
            onChange={(notifyOnCompletion) => onNotificationPrefChange({ notifyOnCompletion })}
          />
          <SwitchTile
            anchor="notifyOnQuestion"
            color="#4c8dff"
            mark={<Hand className={MARK} aria-hidden />}
            title={t("prefs.notify.needs")}
            line={t("pages.simple.notify.needs")}
            isDisabled={!on}
            isSelected={settings.notifyOnQuestion ?? true}
            onChange={(notifyOnQuestion) => onNotificationPrefChange({ notifyOnQuestion })}
          />
          {/* One choice for the reader, two switches in the backend. */}
          <SwitchTile
            anchor="notifyOnError"
            color="#d9635b"
            mark={<TriangleAlert className={MARK} aria-hidden />}
            title={t("pages.simple.notify.wrong")}
            line={t("pages.simple.notify.wrongDesc")}
            isDisabled={!on}
            isSelected={(settings.notifyOnError ?? true) || (settings.notifyOnInterrupted ?? true)}
            onChange={(wrong) => onNotificationPrefChange({ notifyOnError: wrong, notifyOnInterrupted: wrong })}
          />
          <SwitchTile
            anchor="notifyLimits"
            color="#f0a53a"
            mark={<Hourglass className={MARK} aria-hidden />}
            title={t("pages.simple.notify.limit")}
            line={t("pages.simple.notify.limitDesc")}
            isDisabled={!on}
            isSelected={prefs.notifyLimits}
            onChange={(next) => setUiPref("notifyLimits", next)}
          />
        </div>
      </PrefGroup>

      <PrefGroup title={t("prefs.notify.how")}>
        <PrefCard>
          <SwitchRow
            anchor="notifications"
            label={t("prefs.notify.on")}
            isSelected={on}
            onChange={(notificationsEnabled) => onNotificationPrefChange({ notificationsEnabled })}
          />
          <SwitchRow
            anchor="notifyWhenUnfocusedOnly"
            label={t("prefs.notify.away")}
            description={t("prefs.notify.awayDesc")}
            isDisabled={!on}
            isSelected={settings.notifyWhenUnfocusedOnly ?? true}
            onChange={(notifyWhenUnfocusedOnly) => onNotificationPrefChange({ notifyWhenUnfocusedOnly })}
          />
          <SelectRow
            anchor="notificationSoundEnabled"
            label={t("pages.simple.notify.sound")}
            isDisabled={!on}
            value={sound ? prefs.notifySound : "none"}
            options={[
              { id: "none", label: t("pages.simple.notify.noSound") },
              ...(["drop", "bell", "tap"] as const).map((id) => ({ id, label: t(`prefs.notify.sounds.${id}`) })),
            ]}
            onChange={(id) => {
              if (id === "none") {
                onNotificationPrefChange({ notificationSoundEnabled: false });
                return;
              }
              const kind = id as UiPrefs["notifySound"];
              setUiPref("notifySound", kind);
              if (!sound) onNotificationPrefChange({ notificationSoundEnabled: true });
              playNoticeSound(kind);
            }}
          />
          <SelectRow
            anchor="notifyAgainAfter"
            label={t("prefs.notify.again")}
            isDisabled={!on}
            value={String(prefs.notifyAgainAfter)}
            options={[
              { id: "0", label: t("prefs.never") },
              ...[5, 15].map((count) => ({ id: String(count), label: t("prefs.notify.afterMinutes", { count }) })),
            ]}
            onChange={(id) => setUiPref("notifyAgainAfter", Number(id) as UiPrefs["notifyAgainAfter"])}
          />
          {/* Windows draws no number on the taskbar icon. */}
          {!isWeb && !IS_WINDOWS && (
            <SwitchRow
              anchor="notifyBadge"
              label={t("prefs.notify.badge")}
              description={t("prefs.notify.badgeDesc")}
              isDisabled={!on}
              isSelected={prefs.notifyBadge}
              onChange={(next) => setUiPref("notifyBadge", next)}
            />
          )}
          <SelectRow
            anchor="notifyMinSeconds"
            label={t("prefs.notify.long")}
            description={t("prefs.notify.longDesc")}
            isDisabled={!on}
            value={String(prefs.notifyMinSeconds)}
            options={[
              { id: "0", label: t("prefs.always") },
              { id: "30", label: t("prefs.notify.seconds", { count: 30 }) },
              { id: "120", label: t("prefs.notify.minutes", { count: 2 }) },
            ]}
            onChange={(id) => setUiPref("notifyMinSeconds", Number(id) as UiPrefs["notifyMinSeconds"])}
          />
          <SelectRow
            anchor="notifyQuietHours"
            label={t("prefs.notify.quiet")}
            description={t("prefs.notify.quietDesc")}
            isDisabled={!on}
            value={prefs.notifyQuietHours}
            options={[
              { id: "off", label: t("prefs.never") },
              { id: "22-8", label: "22:00 – 8:00" },
              { id: "20-9", label: "20:00 – 9:00" },
            ]}
            onChange={(id) => setUiPref("notifyQuietHours", id as UiPrefs["notifyQuietHours"])}
          />
          <TestRow disabled={!on} />
        </PrefCard>
      </PrefGroup>
    </PrefPage>
  );
}

/** What a notice looks like; the real one is drawn by the system. */
function Sample({ on, sound }: { on: boolean; sound: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={cn("grid h-[122px] place-items-center rounded-[18px] px-[18px]", OFF)}>
      {on ? (
        <div
          aria-hidden
          className="flex w-full max-w-[400px] items-center gap-3.5 rounded-2xl bg-popover px-4 py-3.5 shadow-lg ring-1 ring-border"
        >
          <EngineIcon engine="claude" size={26} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-ui font-medium">{t("prefs.notify.sampleTitle", { engine: "Claude Code" })}</span>
            <span className="truncate text-small text-muted-foreground">{t("prefs.notify.sampleBody")}</span>
          </span>
          {sound && <Volume2 className="size-4 shrink-0 text-muted-foreground" />}
        </div>
      ) : (
        <p role="status" className="text-center text-ui text-muted-foreground">
          {t("prefs.notify.off")}
        </p>
      )}
    </div>
  );
}

function TestRow({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  return (
    <SettingsRow
      anchor="notifyTest"
      label={t("prefs.notify.test")}
      description={state === "failed" ? t("prefs.notify.testFailed") : undefined}
    >
      <button
        type="button"
        className={PILL}
        disabled={disabled || state === "busy"}
        onClick={() => {
          setState("busy");
          void sendTestNotification()
            .catch(() => false)
            .then((sent) => setState(sent ? "idle" : "failed"));
        }}
      >
        {t("prefs.notify.testDo")}
      </button>
    </SettingsRow>
  );
}
