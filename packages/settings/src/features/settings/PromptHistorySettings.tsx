import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import History from "lucide-react/dist/esm/icons/history";
import Search from "lucide-react/dist/esm/icons/search";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import WandSparkles from "lucide-react/dist/esm/icons/wand-sparkles";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { Input } from "@thock/ui/components/base/input/input";
import { Collapsible } from "@thock/ui/components/application/collapsible/collapsible";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { kx } from "@thock/ui/kit/primitives";
import {
  clearPromptHistory,
  deletePrompt,
  getPromptHistoryWithCounts,
  isPromptHistoryEnabled,
  setPromptHistoryEnabled,
  subscribePromptHistory,
} from "@thock/chat/features/chat/prompt-history";
import { ConfirmButton } from "./ConfirmButton";
import { SwitchRow } from "./pref-rows";

/** Settings › General › Chat: whether the message box completes from the past
 *  messages, and the messages themselves. */
export function PromptHistoryToggleRow() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(isPromptHistoryEnabled);
  return (
    <SwitchRow
      anchor="promptHistory"
      icon={WandSparkles}
      label={t("prefs.chat.complete")}
      description={t("prefs.chat.completeDesc")}
      isSelected={enabled}
      onChange={(next) => {
        setPromptHistoryEnabled(next);
        setEnabled(next);
      }}
    />
  );
}

/** Row with the count that opens, in place, on the list: find, delete one,
 *  delete all. */
export function PastMessagesRow() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // The list is drawn from the first opening on, then kept so closing can animate.
  const [seen, setSeen] = useState(false);
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState(getPromptHistoryWithCounts);
  // A message sent while the page is open is recorded at once: follow it.
  useEffect(() => subscribePromptHistory(() => setEntries(getPromptHistoryWithCounts())), []);

  const wanted = query.trim().toLowerCase();
  const shown = wanted ? entries.filter((entry) => entry.text.toLowerCase().includes(wanted)) : entries;

  return (
    <>
      <SettingsRow
        anchor="promptHistoryManage"
        icon={History}
        label={t("prefs.chat.past")}
        description={t("prefs.chat.pastDesc")}
      >
        <PlainButton
          aria-expanded={open}
          aria-label={`${t("prefs.chat.past")}, ${entries.length}`}
          onClick={() => {
            setSeen(true);
            setOpen(!open);
          }}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-ui text-fg-1 hover:bg-hover"
        >
          {entries.length}
          <ChevronDown
            aria-hidden
            className={kx("size-4 text-fg-2 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
          />
        </PlainButton>
      </SettingsRow>
      <Collapsible open={open} seconds={0.2}>
        {seen && <div className="flex flex-col gap-2 px-3 pt-1 pb-3">
          {entries.length === 0 ? (
            <p className="py-2 text-ui text-fg-2">{t("prefs.chat.none")}</p>
          ) : (
            <>
              <Input
                aria-label={t("prefs.chat.find")}
                placeholder={t("prefs.chat.find")}
                leadingIcon={Search}
                value={query}
                onChange={setQuery}
              />
              {shown.length === 0 && <p className="py-2 text-ui text-fg-2">{t("prefs.chat.noneFound")}</p>}
              <ul className="flex max-h-72 flex-col overflow-y-auto">
                {shown.map((entry) => (
                  <li key={entry.text} className="flex items-center gap-2 rounded-lg py-1 pr-1 pl-2 hover:bg-hover">
                    <span title={entry.text} className="min-w-0 flex-1 truncate text-ui text-fg-1">
                      {entry.text}
                    </span>
                    <ToolButton
                      aria-label={`${t("prefs.chat.remove")}: ${entry.text.slice(0, 80)}`}
                      title={t("prefs.chat.remove")}
                      onClick={() => deletePrompt(entry.text)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </ToolButton>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-4 border-t border-line pt-3 pl-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="text-ui text-fg-1">{t("prefs.chat.clear")}</p>
                  <p className="text-small text-fg-2">{t("prefs.chat.clearDesc")}</p>
                </div>
                <ConfirmButton
                  label={t("prefs.chat.clearDo")}
                  sure={t("prefs.chat.clearSure")}
                  onConfirm={() => {
                    clearPromptHistory();
                    setQuery("");
                  }}
                />
              </div>
            </>
          )}
        </div>}
      </Collapsible>
    </>
  );
}
