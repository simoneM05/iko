/**
 * The full editor of one agent: a view of the Agents page with a way back.
 * On top who it is (face and four fields), always in sight; below, one tab for
 * each thing it is made of, down to the text the model reads. Edits are saved
 * on their own by the draft the page hands in (use-bot-draft.ts).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "@thock/ui/icons/arrow-left";
import { clockOptions } from "@thock/ui/kit/clock";
import { FIELD, HeaderSubtitle, OFF, PILL, SEGMENT, SEGMENTS, segmentTone } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";
import { refreshBotBlocks } from "@thock/agents/features/bots/selected-bot";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { BotConfig } from "@thock/ipc";
import { BotAvatarStudio } from "./bot-avatar-studio";
import { isPlannedTab } from "./bot-concept-model";
import { CapabilitiesSection, PlannedSection, ProseSection } from "./bot-editor-sections";
import { BotPromptPreview } from "./bot-prompt-preview";
import { MemorySection } from "./memory-section";
import { SureButton } from "./sure-button";
import type { BotDraft, SaveState } from "./use-bot-draft";

/** Runtime backends / Scheduled tasks / Collaboration stay out of the tabs for
 *  now: their sections and concept diagrams still exist; once they actually
 *  work, just flip this back to true. */
const SHOW_PLANNED_TABS = false;

type TabId = "soul" | "rules" | "capabilities" | "memory" | "preview" | "runtime" | "routines" | "collab";

/** Autosave status line (saving / saved at hh:mm / error). */
function SaveIndicator({ save }: { save: SaveState }) {
  const { t } = useTranslation();
  const label =
    save.kind === "saving"
      ? t("settings.botSaving")
      : save.kind === "error"
        ? t("settings.botSaveFailed", { message: save.message })
        : save.kind === "saved"
          ? t("settings.botSaved", {
              time: new Date(save.at).toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
                ...clockOptions(),
              }),
            })
          : t("settings.botSavedIdle");
  return (
    <span
      role="status"
      className={cn(
        "min-w-0 text-small wrap-anywhere",
        save.kind === "error" ? "text-foreground" : "text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-small font-medium">{label}</label>
      {children}
      <p id={`${id}-hint`} className="mt-1 text-small text-muted-foreground">{hint}</p>
    </div>
  );
}

function Identity({ bot, onChange }: { bot: BotConfig; onChange: (patch: Partial<BotConfig>) => void }) {
  const { t } = useTranslation();
  return (
    <div className={cn("grid gap-6 rounded-[20px] p-5 min-[900px]:grid-cols-[340px_minmax(0,1fr)]", OFF)}>
      <div className="mx-auto w-full max-w-[368px] min-w-0">
        <BotAvatarStudio avatar={bot.avatar} seed={bot.id} onChange={(avatar) => onChange({ avatar })} />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <Field id="bot-name" label={t("settings.agentName")} hint={bot.name.trim() ? "\u00a0" : t("pages.agents.nameNeeded")}>
          <input id="bot-name" aria-describedby="bot-name-hint" value={bot.name} maxLength={64} onChange={(event) => onChange({ name: event.target.value })} className={FIELD} />
        </Field>
        <Field id="bot-title" label={t("pages.agents.role")} hint={t("settings.botTitleHint")}>
          <input id="bot-title" aria-describedby="bot-title-hint" value={bot.title ?? ""} maxLength={48} placeholder={t("settings.botTitlePlaceholder")} onChange={(event) => onChange({ title: event.target.value })} className={FIELD} />
        </Field>
        <Field id="bot-description" label={t("settings.botDescriptionLabel")} hint={t("settings.botDescriptionHint")}>
          <textarea id="bot-description" aria-describedby="bot-description-hint" rows={3} value={bot.description ?? ""} maxLength={200} placeholder={t("settings.botDescriptionPlaceholder")} onChange={(event) => onChange({ description: event.target.value })} className={cn(FIELD, "h-auto resize-none py-2.5")} />
        </Field>
        <Field id="bot-slug" label={t("pages.agents.handle")} hint={t("settings.botSlugHint")}>
          <input id="bot-slug" aria-describedby="bot-slug-hint" value={bot.slug} maxLength={48} autoComplete="off" spellCheck={false} onChange={(event) => onChange({ slug: event.target.value })} className={cn(FIELD, "font-mono")} />
        </Field>
      </div>
    </div>
  );
}

export function BotEditor({ bot, initialTab, onBack, onDelete }: {
  bot: BotDraft;
  initialTab?: "memory";
  onBack: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const { draft, save, edit, flush } = bot;
  const [tab, setTab] = useState<TabId>(initialTab ?? "soul");
  const engines = useChatStore((s) => s.engines);
  const tabs = useMemo(() => {
    const all: { id: TabId; label: string }[] = [
      { id: "soul", label: t("settings.botTabSoul") },
      { id: "rules", label: t("settings.botTabRules") },
      { id: "capabilities", label: t("settings.botTabCapabilities") },
      { id: "memory", label: t("settings.botTabMemory") },
      { id: "preview", label: t("settings.botPreviewToggle") },
      { id: "runtime", label: t("settings.botTabRuntime") },
      { id: "routines", label: t("settings.botTabRoutines") },
      { id: "collab", label: t("settings.botTabCollab") },
    ];
    return SHOW_PLANNED_TABS ? all : all.filter(({ id }) => !isPlannedTab(id));
  }, [t]);

  // Esc goes back to the agents, not out of the settings. On the document: it
  // comes before the shell's own listener, after any menu that is open.
  useEffect(() => {
    const back = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onBack();
    };
    document.addEventListener("keydown", back);
    return () => document.removeEventListener("keydown", back);
  }, [onBack]);

  return (
    <div className="pb-14">
      <HeaderSubtitle>{draft.name}</HeaderSubtitle>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <button type="button" autoFocus onClick={onBack} className={PILL}>
          <ArrowLeft className="size-4" aria-hidden />
          {t("pages.agents.backToAll")}
        </button>
        <span className="flex-1" />
        <SaveIndicator save={save} />
        {save.kind === "error" ? <button type="button" className={PILL} onClick={() => void flush()}>{t("pages.agents.retry")}</button> : null}
      </div>

      <Identity bot={draft} onChange={edit} />

      <div role="tablist" aria-label={draft.name} className={cn(SEGMENTS, "mt-6 mb-5")}>
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            id={`bot-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`bot-tabpanel-${id}`}
            onClick={() => setTab(id)}
            className={cn(SEGMENT, "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset", segmentTone(tab === id))}
          >
            {label}
          </button>
        ))}
      </div>

      <div id={`bot-tabpanel-${tab}`} role="tabpanel" aria-labelledby={`bot-tab-${tab}`} className="flex flex-col gap-4">
        {tab === "soul" || tab === "rules" ? <ProseSection kind={tab === "soul" ? "soul" : "instructions"} bot={draft} onChange={edit} /> : null}
        {tab === "capabilities" ? <CapabilitiesSection bot={draft} onChange={edit} /> : null}
        {tab === "memory" ? <MemorySection bot={draft} engines={engines} onChange={edit} /> : null}
        {tab === "preview" ? <BotPromptPreview bot={draft} onRefreshContext={() => refreshBotBlocks(draft.id)} /> : null}
        {isPlannedTab(tab) ? <PlannedSection tab={tab} avatar={draft.avatar} name={draft.name} /> : null}
        <p className="text-small text-muted-foreground">{t("settings.botEditorFooter")}</p>
      </div>

      <div className="mt-8 flex items-center gap-3 border-t border-border pt-4 text-small text-muted-foreground">
        <span className="mr-auto">
          {draft.source === "builtin" ? `${t("settings.botSourceBuiltIn")}. ` : null}
          {t("settings.botMetaLine", { date: new Date(draft.createdAt).toLocaleDateString() })}
        </span>
        <SureButton label={t("pages.agents.delete")} sure={t("pages.agents.confirmDelete")} title={t("pages.agents.deleteHint")} onConfirm={onDelete} />
      </div>
    </div>
  );
}
