import { useTranslation } from "react-i18next";
import { IS_MAC } from "@thock/ipc/platform";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { filterEngineOptions } from "@thock/chat/features/chat/components/engine-options";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ChoiceCards, ChoiceText, Keys, PrefCard, PrefGroup, PrefPage, SegmentRow, SelectRow, SwitchRow } from "./pref-rows";
import { PastMessagesRow, PromptHistoryToggleRow } from "./PromptHistorySettings";
import { useAppSettings } from "./use-app-settings";

/** General › Chat and writing. */
export function ChatWritingSection() {
  const { t } = useTranslation();
  const app = useAppSettings();
  const prefs = useUiPrefs();
  const engines = useChatStore((s) => s.engines);
  const { settings } = app;
  if (!settings) return <PrefPage error={app.error}>{null}</PrefPage>;

  const usable = filterEngineOptions(engines, t).map(({ id }) => ({ id, label: nameOf(id) }));
  // An engine switched off since then stays readable; new chats fall back to
  // the last one used until it returns.
  const chosen = prefs.newChatEngine;
  if (chosen && !usable.some((option) => option.id === chosen)) usable.push({ id: chosen, label: nameOf(chosen) });

  const enter = t("prefs.chat.enter");
  const mod = IS_MAC ? "⌘" : "Ctrl";

  return (
    <PrefPage error={app.error}>
      <PrefGroup title={t("pages.simple.chat.send")}>
        <ChoiceCards
          anchor="sendShortcut"
          label={t("pages.simple.chat.send")}
          value={settings.composerSendShortcut === "cmdEnter" ? "cmdEnter" : "enter"}
          className="grid-cols-1 min-[480px]:grid-cols-2"
          cardClassName="gap-2.5 px-[18px] py-5"
          cards={[
            {
              value: "enter",
              color: "#4c8dff",
              content: <Gestures name={t("pages.simple.chat.withEnter")} sends={[enter]} breaks={[t("prefs.chat.shift"), enter]} />,
            },
            {
              value: "cmdEnter",
              color: "#4c8dff",
              content: <Gestures name={t("pages.simple.chat.withMod", { mod })} sends={[mod, enter]} breaks={[enter]} />,
            },
          ]}
          onChange={app.onSendShortcutChange}
        />
      </PrefGroup>

      <PrefGroup title={t("prefs.chat.typing")}>
        <PrefCard>
          <SelectRow
            anchor="newChatEngine"
            label={t("prefs.chat.startWith")}
            description={t("prefs.chat.startWithDesc")}
            value={chosen}
            options={[{ id: "", label: t("pages.simple.chat.lastEngine") }, ...usable]}
            onChange={(id) => setUiPref("newChatEngine", id)}
          />
          <SwitchRow
            anchor="keepDrafts"
            label={t("prefs.chat.drafts")}
            description={t("prefs.chat.draftsDesc")}
            isSelected={prefs.keepDrafts}
            onChange={(on) => setUiPref("keepDrafts", on)}
          />
          <SwitchRow
            anchor="foldPastedText"
            label={t("prefs.chat.fold")}
            description={t("pages.simple.chat.foldDesc")}
            isSelected={prefs.foldPastedText}
            onChange={(on) => setUiPref("foldPastedText", on)}
          />
          <PromptHistoryToggleRow />
          <PastMessagesRow />
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.chat.replies")}>
        <PrefCard>
          <SegmentRow
            anchor="toolRows"
            label={t("prefs.chat.tools")}
            value={prefs.toolRows}
            options={[
              { id: "folded", label: t("pages.simple.chat.toolsFolded") },
              { id: "open", label: t("prefs.chat.toolsOpen") },
            ]}
            onChange={(id) => setUiPref("toolRows", id)}
          />
          <SwitchRow
            anchor="messageTime"
            label={t("prefs.chat.time")}
            isSelected={prefs.messageTime}
            onChange={(on) => setUiPref("messageTime", on)}
          />
          <SwitchRow
            anchor="messageCost"
            label={t("prefs.chat.cost")}
            description={t("pages.simple.chat.costDesc")}
            isSelected={prefs.messageCost}
            onChange={(on) => setUiPref("messageCost", on)}
          />
          <SwitchRow
            anchor="followReply"
            label={t("prefs.chat.follow")}
            description={t("prefs.chat.followDesc")}
            isSelected={prefs.followReply}
            onChange={(on) => setUiPref("followReply", on)}
          />
          <SwitchRow
            anchor="thinkingAutoCollapse"
            label={t("prefs.chat.thinking")}
            description={t("pages.simple.chat.thinkingDesc")}
            isSelected={settings.thinkingAutoCollapse ?? true}
            onChange={app.onThinkingAutoCollapseChange}
          />
        </PrefCard>
      </PrefGroup>
    </PrefPage>
  );
}

const nameOf = (engine: string) => (CLI_DISPLAY_NAMES as Record<string, string>)[engine] ?? engine;

/** The choice by its name, then what the keys do with it. */
function Gestures({ name, sends, breaks }: { name: string; sends: string[]; breaks: string[] }) {
  const { t } = useTranslation();
  const line = "flex flex-wrap items-center gap-1.5 text-small text-foreground/70";
  return (
    <>
      <span className="mb-1.5">
        <ChoiceText name={name} />
      </span>
      <span className={line}>
        <Keys keys={sends} /> {t("prefs.chat.sends")}
      </span>
      <span className={line}>
        <Keys keys={breaks} /> {t("prefs.chat.newLine")}
      </span>
    </>
  );
}
