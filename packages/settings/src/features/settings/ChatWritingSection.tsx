import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowDownToLine from "lucide-react/dist/esm/icons/arrow-down-to-line";
import Brain from "lucide-react/dist/esm/icons/brain";
import Clock from "lucide-react/dist/esm/icons/clock";
import ListTree from "lucide-react/dist/esm/icons/list-tree";
import MessageSquarePlus from "lucide-react/dist/esm/icons/message-square-plus";
import PencilLine from "lucide-react/dist/esm/icons/pencil-line";
import Receipt from "lucide-react/dist/esm/icons/receipt";
import StickyNote from "lucide-react/dist/esm/icons/sticky-note";
import { IS_MAC } from "@thock/ipc/platform";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { filterEngineOptions } from "@thock/chat/features/chat/components/engine-options";
import { useChatStore } from "@thock/chat/features/chat/store";
import { PickCards, PrefCard, PrefGroup, PrefPage, SelectRow, SwitchRow } from "./pref-rows";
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
      <PrefGroup title={t("prefs.chat.send")}>
        <PickCards
          anchor="sendShortcut"
          label={t("prefs.chat.send")}
          value={settings.composerSendShortcut === "cmdEnter" ? "cmdEnter" : "enter"}
          height="h-[116px]"
          cards={[
            {
              value: "enter",
              label: t("prefs.chat.sendEnter"),
              picture: <Gestures sends={[enter]} breaks={[t("prefs.chat.shift"), enter]} />,
            },
            {
              value: "cmdEnter",
              label: t("prefs.chat.sendCtrl", { mod }),
              picture: <Gestures sends={[mod, enter]} breaks={[enter]} />,
            },
          ]}
          onChange={app.onSendShortcutChange}
        />
      </PrefGroup>

      <PrefGroup title={t("prefs.chat.newChats")}>
        <PrefCard>
          <SelectRow
            anchor="newChatEngine"
            icon={MessageSquarePlus}
            label={t("prefs.chat.startWith")}
            description={t("prefs.chat.startWithDesc")}
            value={chosen}
            options={[{ id: "", label: t("prefs.chat.lastEngine") }, ...usable]}
            onChange={(id) => setUiPref("newChatEngine", id)}
          />
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.chat.typing")}>
        <PrefCard>
          <SwitchRow
            anchor="keepDrafts"
            icon={PencilLine}
            label={t("prefs.chat.drafts")}
            description={t("prefs.chat.draftsDesc")}
            isSelected={prefs.keepDrafts}
            onChange={(on) => setUiPref("keepDrafts", on)}
          />
          <SwitchRow
            anchor="foldPastedText"
            icon={StickyNote}
            label={t("prefs.chat.fold")}
            description={t("prefs.chat.foldDesc")}
            isSelected={prefs.foldPastedText}
            onChange={(on) => setUiPref("foldPastedText", on)}
          />
          <PromptHistoryToggleRow />
          <PastMessagesRow />
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.chat.replies")}>
        <PrefCard>
          <SelectRow
            anchor="toolRows"
            icon={ListTree}
            label={t("prefs.chat.tools")}
            value={prefs.toolRows}
            options={[
              { id: "folded", label: t("prefs.chat.toolsFolded") },
              { id: "open", label: t("prefs.chat.toolsOpen") },
            ]}
            onChange={(id) => setUiPref("toolRows", id as UiPrefs["toolRows"])}
          />
          <SwitchRow
            anchor="messageTime"
            icon={Clock}
            label={t("prefs.chat.time")}
            isSelected={prefs.messageTime}
            onChange={(on) => setUiPref("messageTime", on)}
          />
          <SwitchRow
            anchor="messageCost"
            icon={Receipt}
            label={t("prefs.chat.cost")}
            description={t("prefs.chat.costDesc")}
            isSelected={prefs.messageCost}
            onChange={(on) => setUiPref("messageCost", on)}
          />
          <SwitchRow
            anchor="followReply"
            icon={ArrowDownToLine}
            label={t("prefs.chat.follow")}
            description={t("prefs.chat.followDesc")}
            isSelected={prefs.followReply}
            onChange={(on) => setUiPref("followReply", on)}
          />
          <SwitchRow
            anchor="thinkingAutoCollapse"
            icon={Brain}
            label={t("prefs.chat.thinking")}
            description={t("prefs.chat.thinkingDesc")}
            isSelected={settings.thinkingAutoCollapse ?? true}
            onChange={app.onThinkingAutoCollapseChange}
          />
        </PrefCard>
      </PrefGroup>
    </PrefPage>
  );
}

const nameOf = (engine: string) => (CLI_DISPLAY_NAMES as Record<string, string>)[engine] ?? engine;

/** What the keys do with this choice. */
function Gestures({ sends, breaks }: { sends: string[]; breaks: string[] }) {
  const { t } = useTranslation();
  return (
    <span className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-3 text-ui text-fg-2">
      <Keys keys={sends} />
      <span>{t("prefs.chat.sends")}</span>
      <Keys keys={breaks} />
      <span>{t("prefs.chat.newLine")}</span>
    </span>
  );
}

function Keys({ keys }: { keys: string[] }): ReactNode {
  return (
    <span className="flex items-center gap-1.5">
      {keys.map((key) => (
        <kbd
          key={key}
          className="flex h-7 items-center rounded-lg border border-line-strong bg-frame px-2.5 font-sans text-small text-fg-1"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}
