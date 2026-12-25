import { useState } from "react";
import { useTranslation } from "react-i18next";
import AlarmClock from "lucide-react/dist/esm/icons/alarm-clock";
import Badge from "lucide-react/dist/esm/icons/badge";
import Bed from "lucide-react/dist/esm/icons/bed";
import Bell from "lucide-react/dist/esm/icons/bell";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import Clock from "lucide-react/dist/esm/icons/clock";
import Gauge from "lucide-react/dist/esm/icons/gauge";
import MessageCircleQuestionMark from "lucide-react/dist/esm/icons/message-circle-question-mark";
import Moon from "lucide-react/dist/esm/icons/moon";
import Music from "lucide-react/dist/esm/icons/music";
import Play from "lucide-react/dist/esm/icons/play";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import Volume2 from "lucide-react/dist/esm/icons/volume-2";
import { IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { Button, kx } from "@thock/ui/kit/primitives";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { playNoticeSound } from "@thock/chat/features/chat/notice-sound";
import { sendTestNotification } from "@thock/chat/features/chat/notifications";
import { PrefCard, PrefGroup, PrefPage, SelectRow, SwitchRow } from "./pref-rows";
import { useAppSettings } from "./use-app-settings";

/** General › Notifications. */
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
      <div className="flex flex-col gap-3">
        <Sample dimmed={!on} sound={on && sound} />
        <PrefCard>
          <SwitchRow
            anchor="notifications"
            icon={Bell}
            label={t("prefs.notify.on")}
            description={on ? undefined : t("prefs.notify.off")}
            isSelected={on}
            onChange={(notificationsEnabled) => onNotificationPrefChange({ notificationsEnabled })}
          />
        </PrefCard>
      </div>

      {on && (
        <>
          <PrefGroup title={t("prefs.notify.what")}>
            <PrefCard>
              <SwitchRow
                anchor="notifyOnCompletion"
                icon={CircleCheck}
                label={t("prefs.notify.done")}
                description={t("prefs.notify.doneDesc")}
                isSelected={settings.notifyOnCompletion ?? true}
                onChange={(notifyOnCompletion) => onNotificationPrefChange({ notifyOnCompletion })}
              />
              <SwitchRow
                anchor="notifyOnQuestion"
                icon={MessageCircleQuestionMark}
                label={t("prefs.notify.needs")}
                description={t("prefs.notify.needsDesc")}
                isSelected={settings.notifyOnQuestion ?? true}
                onChange={(notifyOnQuestion) => onNotificationPrefChange({ notifyOnQuestion })}
              />
              {/* One choice for the reader, two switches in the backend. */}
              <SwitchRow
                anchor="notifyOnError"
                icon={TriangleAlert}
                label={t("prefs.notify.wrong")}
                description={t("prefs.notify.wrongDesc")}
                isSelected={(settings.notifyOnError ?? true) || (settings.notifyOnInterrupted ?? true)}
                onChange={(wrong) => onNotificationPrefChange({ notifyOnError: wrong, notifyOnInterrupted: wrong })}
              />
              <SwitchRow
                anchor="notifyLimits"
                icon={Gauge}
                label={t("prefs.notify.limit")}
                description={t("prefs.notify.limitDesc")}
                isSelected={prefs.notifyLimits}
                onChange={(next) => setUiPref("notifyLimits", next)}
              />
            </PrefCard>
          </PrefGroup>

          <PrefGroup title={t("prefs.notify.how")}>
            <PrefCard>
              <SwitchRow
                anchor="notifyWhenUnfocusedOnly"
                icon={Moon}
                label={t("prefs.notify.away")}
                description={t("prefs.notify.awayDesc")}
                isSelected={settings.notifyWhenUnfocusedOnly ?? true}
                onChange={(notifyWhenUnfocusedOnly) => onNotificationPrefChange({ notifyWhenUnfocusedOnly })}
              />
              <SwitchRow
                anchor="notificationSoundEnabled"
                icon={Volume2}
                label={t("prefs.notify.sound")}
                isSelected={sound}
                onChange={(notificationSoundEnabled) => {
                  onNotificationPrefChange({ notificationSoundEnabled });
                  if (notificationSoundEnabled) playNoticeSound(prefs.notifySound);
                }}
              />
              {sound && (
                <SelectRow
                  anchor="notifySound"
                  icon={Music}
                  label={t("prefs.notify.which")}
                  value={prefs.notifySound}
                  options={(["drop", "bell", "tap"] as const).map((id) => ({ id, label: t(`prefs.notify.sounds.${id}`) }))}
                  onChange={(id) => {
                    const kind = id as UiPrefs["notifySound"];
                    setUiPref("notifySound", kind);
                    playNoticeSound(kind);
                  }}
                />
              )}
              <SelectRow
                anchor="notifyAgainAfter"
                icon={AlarmClock}
                label={t("prefs.notify.again")}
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
                  icon={Badge}
                  label={t("prefs.notify.badge")}
                  description={t("prefs.notify.badgeDesc")}
                  isSelected={prefs.notifyBadge}
                  onChange={(next) => setUiPref("notifyBadge", next)}
                />
              )}
              <SelectRow
                anchor="notifyMinSeconds"
                icon={Clock}
                label={t("prefs.notify.long")}
                description={t("prefs.notify.longDesc")}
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
                icon={Bed}
                label={t("prefs.notify.quiet")}
                description={t("prefs.notify.quietDesc")}
                value={prefs.notifyQuietHours}
                options={[
                  { id: "off", label: t("prefs.never") },
                  { id: "22-8", label: "22:00 – 8:00" },
                  { id: "20-9", label: "20:00 – 9:00" },
                ]}
                onChange={(id) => setUiPref("notifyQuietHours", id as UiPrefs["notifyQuietHours"])}
              />
              <TestRow />
            </PrefCard>
          </PrefGroup>
        </>
      )}
    </PrefPage>
  );
}

/** What an announcement looks like; the real one is drawn by the system. */
function Sample({ dimmed, sound }: { dimmed: boolean; sound: boolean }) {
  const { t } = useTranslation();
  return (
    <div aria-hidden className="flex h-[138px] items-center justify-center rounded-xl border border-line bg-raised px-4">
      <div
        className={kx(
          "flex w-full max-w-[360px] items-center gap-3.5 rounded-2xl border border-line bg-sheet p-3.5 shadow-lg transition-opacity duration-(--k-dur-fast)",
          dimmed && "opacity-35",
        )}
      >
        <img src="/app-icon.png" alt="" draggable={false} className="size-9 shrink-0 rounded-lg" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-ui font-semibold text-fg-1">
            {t("prefs.notify.sampleTitle", { engine: "Claude Code" })}
          </span>
          <span className="truncate text-ui text-fg-2">{t("prefs.notify.sampleBody")}</span>
        </span>
        {sound && <Volume2 className="size-4 shrink-0 text-fg-2" />}
      </div>
    </div>
  );
}

function TestRow() {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  return (
    <SettingsRow
      anchor="notifyTest"
      icon={Play}
      label={t("prefs.notify.test")}
      description={state === "failed" ? t("prefs.notify.testFailed") : undefined}
    >
      <Button
        disabled={state === "busy"}
        onClick={() => {
          setState("busy");
          void sendTestNotification()
            .catch(() => false)
            .then((sent) => setState(sent ? "idle" : "failed"));
        }}
      >
        {t("prefs.notify.testDo")}
      </Button>
    </SettingsRow>
  );
}
