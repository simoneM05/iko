import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Ban from "@thock/ui/icons/ban";
import Brain from "@thock/ui/icons/brain";
import Hand from "@thock/ui/icons/hand";
import ListChecks from "@thock/ui/icons/list-checks";
import Pencil from "@thock/ui/icons/pencil";
import Zap from "@thock/ui/icons/zap";
import { INK } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { IS_LINUX, IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import type { ComposerPermission } from "@thock/chat/components/application/ai-chat/permission-menu";
import { COMPOSER_PERMISSIONS } from "@thock/chat/components/application/ai-chat/composer-permissions";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ChoiceCards, ChoiceText, PrefCard, PrefGroup, PrefPage, SegmentRow, SelectRow, SwitchRow } from "./pref-rows";
import { switchesAre } from "@thock/workbench/features/agent-requests";
import { useReaders } from "@thock/workbench/features/site/readers";

/** How each permission mode is drawn, from the most careful to the freest. */
const LOOKS: Record<ComposerPermission, { icon: typeof Hand; color: string }> = {
  plan: { icon: ListChecks, color: "#a58bf0" },
  manual: { icon: Hand, color: "#4c8dff" },
  acceptEdits: { icon: Pencil, color: "#3fb27f" },
  auto: { icon: Brain, color: "#22b8cd" },
  dontAsk: { icon: Ban, color: "#8e98a6" },
  bypass: { icon: Zap, color: "#d9635b" },
};

/** General › Agents at work. */
export function AgentsWorkSection() {
  const { t } = useTranslation();
  const prefs = useUiPrefs();
  const permission = useChatStore((s) => s.permission);
  const setPermission = useChatStore((s) => s.setPermission);

  return (
    <PrefPage>
      <PrefGroup title={t("prefs.work.freedom")}>
        <ChoiceCards
          anchor="permission"
          label={t("prefs.work.freedom")}
          value={permission}
          className="grid-cols-1 min-[480px]:grid-cols-2 min-[900px]:grid-cols-3"
          cardClassName="min-h-[132px] max-[480px]:min-h-0"
          cards={COMPOSER_PERMISSIONS.map(({ id }) => {
            const { icon: Mark, color } = LOOKS[id];
            const name = t(`pages.simple.work.mode.${id}.name`);
            const line = t(`pages.simple.work.mode.${id}.desc`);
            return {
              value: id,
              name,
              line,
              color,
              content: (
                <>
                  <Mark className={cn("size-[26px]", id === permission ? INK : "text-muted-foreground")} aria-hidden />
                  <span className="mt-auto flex flex-col pt-5">
                    <ChoiceText name={name} line={line} />
                  </span>
                </>
              ),
            };
          })}
          onChange={setPermission}
        />
      </PrefGroup>

      <PrefGroup title={t("prefs.work.during")}>
        <PrefCard>
          <SegmentRow
            anchor="whileRunning"
            label={t("prefs.work.typing")}
            description={t(prefs.whileRunning === "interrupt" ? "prefs.work.typingInterrupt" : "prefs.work.typingQueue")}
            value={prefs.whileRunning}
            options={[
              { id: "queue", label: t("prefs.work.queue") },
              { id: "interrupt", label: t("prefs.work.interrupt") },
            ]}
            onChange={(id) => setUiPref("whileRunning", id)}
          />
          <SelectRow
            anchor="maxRunning"
            label={t("prefs.work.together")}
            description={t("prefs.work.togetherDesc")}
            value={String(prefs.maxRunning)}
            options={[
              ...["2", "4", "8"].map((id) => ({ id, label: id })),
              { id: "0", label: t("prefs.work.noLimit") },
            ]}
            onChange={(id) => setUiPref("maxRunning", Number(id) as UiPrefs["maxRunning"])}
          />
          <SelectRow
            anchor="chatSpendCap"
            label={t("prefs.work.spend")}
            description={t("prefs.work.spendDesc")}
            value={String(prefs.chatSpendCap)}
            options={[
              { id: "0", label: t("prefs.never") },
              ...["2", "5", "10"].map((id) => ({ id, label: `$${id}` })),
            ]}
            onChange={(id) => setUiPref("chatSpendCap", Number(id) as UiPrefs["chatSpendCap"])}
          />
          {!isWeb && <AppControlRows />}
          {!isWeb && (IS_LINUX || IS_WINDOWS) && (
            <SwitchRow
              anchor="keepAwake"
              label={t("prefs.work.awake")}
              description={t("prefs.work.awakeDesc")}
              isSelected={prefs.keepAwake}
              onChange={(on) => setUiPref("keepAwake", on)}
            />
          )}
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.work.stuck")}>
        <PrefCard>
          <SwitchRow
            anchor="resumeAtLimit"
            label={t("prefs.work.resume")}
            description={t("pages.simple.work.resumeDesc")}
            isSelected={prefs.resumeAtLimit}
            onChange={(on) => setUiPref("resumeAtLimit", on)}
          />
          <SegmentRow
            anchor="autoCompact"
            label={t("prefs.work.compact")}
            description={t("pages.simple.work.compactDesc")}
            value={prefs.autoCompact ? "self" : "engine"}
            options={[
              { id: "self", label: t("pages.simple.work.compactSelf") },
              { id: "engine", label: t("pages.simple.work.compactEngine") },
            ]}
            onChange={(id) => setUiPref("autoCompact", id === "self")}
          />
          {prefs.autoCompact && (
            <SegmentRow
              anchor="autoCompactAt"
              label={t("pages.simple.work.compactAt")}
              description={t("pages.simple.work.compactAtDesc")}
              value={String(prefs.autoCompactAt)}
              options={([50, 60, 70, 80, 90] as const).map((at) => ({ id: String(at), label: `${at}%` }))}
              onChange={(id) => setUiPref("autoCompactAt", Number(id) as UiPrefs["autoCompactAt"])}
            />
          )}
        </PrefCard>
      </PrefGroup>
    </PrefPage>
  );
}

type AppControlChoice = "app" | "pages" | "uses";

/** The tools of the agents for Kitsubi's window: the same choice as the question at
 *  the first start (AppControlOffer.tsx), and whether they read its pages and use
 *  them too, where it draws pages of the web. Desktop only. */
function AppControlRows() {
  const { t } = useTranslation();
  const [stored, setStored] = useState<Record<AppControlChoice, boolean> | null>(null);
  const [error, setError] = useState<{ of: AppControlChoice; text: string } | null>(null);
  useEffect(() => {
    void ipc.getAppSettings().then(
      (settings) => setStored({ app: settings?.appControl === true, pages: settings?.appReadPages !== false, uses: settings?.appUsePages !== false }),
      (e) => setError({ of: "app", text: errorText(e) }),
    );
  }, []);
  const change = async (of: AppControlChoice, next: boolean) => {
    const put = (on: boolean) => setStored((all) => all && { ...all, [of]: on });
    setError(null);
    put(next);
    try {
      await { app: ipc.setAppControl, pages: ipc.setAppReadPages, uses: ipc.setAppUsePages }[of](next);
      const now = { ...stored, [of]: next };
      switchesAre({ app: now.app === true, read: now.pages === true, use: now.uses === true });
      if (next) return;
      const { forget, forgetUses } = useReaders.getState();
      (of === "uses" ? forgetUses : forget)();
    } catch (e) {
      put(!next);
      setError({ of, text: errorText(e) });
    }
  };
  const failed = (of: AppControlChoice) => (error?.of === of ? error.text : null);
  return (
    <>
      <SwitchRow
        anchor="appControl"
        label={t("prefs.work.app.name")}
        description={failed("app") ?? t("prefs.work.app.desc")}
        isSelected={stored?.app === true}
        isDisabled={stored === null}
        onChange={(next) => void change("app", next)}
      />
      {IS_LINUX && (
        <>
          <SwitchRow
            anchor="appReadPages"
            label={t("prefs.work.readPages.name")}
            description={failed("pages") ?? t("prefs.work.readPages.desc")}
            isSelected={stored?.app === true && stored.pages}
            isDisabled={!stored?.app}
            onChange={(next) => void change("pages", next)}
          />
          <SwitchRow
            anchor="appUsePages"
            label={t("prefs.work.usePages.name")}
            description={failed("uses") ?? t("prefs.work.usePages.desc")}
            isSelected={stored?.app === true && stored.pages && stored.uses}
            isDisabled={!stored?.app || !stored.pages}
            onChange={(next) => void change("uses", next)}
          />
        </>
      )}
    </>
  );
}
