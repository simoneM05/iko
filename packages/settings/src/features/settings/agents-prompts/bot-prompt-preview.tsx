import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@thock/ui/components/base/buttons/button";
import { cx } from "@thock/ui/utils/cx";
import type { BotConfig } from "@thock/ipc";
import {
  PROSE_LIMIT,
  assembleBotPrompt,
  type PromptBlock,
} from "@thock/agents/features/bots/bot-prompt";
import { skillIndexFor } from "@thock/agents/features/bots/bot-block";
import { renderMemory, useMemoryStore } from "@thock/agents/features/bots/memory";

/** Per-block ceiling shown next to the count. SOUL and AGENTS share one
 *  budget (the editor's own bar tracks it), so neither carries a trailing
 *  limit here — a slash followed by a number that belongs to both blocks
 *  reads as a per-block ceiling it is not. */
function limitLabel(block: PromptBlock): string | null {
  if (block.id === "soul" || block.id === "instructions") return null;
  return block.limit ? `/ ${block.limit}` : null;
}

/**
 * Assembly preview: the blocks this bot contributes, in the order the model reads
 * them, with each block's size and opening line. It is assembled from the
 * live editor state — the point is to show the *consequence* of an edit
 * before the next session freezes it.
 *
 * A block that is empty is listed as omitted rather than hidden: the user
 * needs to see that leaving Work rules blank is a deliberate "nothing here",
 * not a silent drop.
 */
export function BotPromptPreview({
  bot,
  onRefreshContext,
}: {
  bot: BotConfig;
  /** Drops the frozen block of this bot's open sessions (reassembled on the next send). */
  onRefreshContext?: () => void;
}) {
  const { t } = useTranslation();
  const [skills, setSkills] = useState<{ name: string; description: string }[] | null>(null);
  const [refreshed, setRefreshed] = useState(false);
  const refreshMemory = useMemoryStore((s) => s.refresh);
  const memoryView = useMemoryStore((s) => (s.botId === bot.id ? s.view : null));

  useEffect(() => {
    void refreshMemory(bot.id);
  }, [bot.id, refreshMemory]);

  const skillsKey = bot.capabilities.skills.join(",");
  useEffect(() => {
    let cancelled = false;
    void skillIndexFor(bot)
      .then((entries) => {
        if (!cancelled) setSkills(entries);
      })
      .catch(() => {
        if (!cancelled) setSkills([]);
      });
    return () => {
      cancelled = true;
    };
    // Re-resolve when the capability list changes, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skillsKey]);

  // The memory block renders the ledger as of when the preview opened. Tool
  // availability depends on the engine (Claude Code /
  // Codex / omp); the preview cannot know which engine the next session
  // picks, so it assumes "memory on means the
  // instructions are there"; the Memory tab explains which engines can
  // actually write.
  const assembled = useMemo(
    () =>
      assembleBotPrompt({
        bot,
        skills: skills ?? [],
        user: memoryView ? renderMemory(memoryView.user.entries) : "",
        memory: memoryView?.memory ? renderMemory(memoryView.memory.entries) : "",
        memoryAvailable: bot.memory.enabled !== false,
      }),
    [bot, skills, memoryView],
  );

  const proseChars = assembled.blocks
    .filter((block) => block.id === "soul" || block.id === "instructions")
    .reduce((sum, block) => sum + block.chars, 0);

  return (
    <section aria-label={t("settings.botPreviewTitle")} className="flex flex-col">
      <p className="mb-3 text-ui text-muted-foreground">{t("settings.botPreviewFrozen")}</p>
      <div className="flex flex-col gap-2">
        {assembled.blocks.map((block, index) => {
          const over = block.id === "soul" || block.id === "instructions"
            ? proseChars > PROSE_LIMIT
            : block.limit !== undefined && block.chars > block.limit;
          const near = !over && block.limit !== undefined && block.chars > block.limit * 0.8;
          const limit = limitLabel(block);
          return (
            <div
              key={block.id}
              className={cx(
                "rounded-[14px] px-4 py-3",
                block.omitted ? "ring-1 ring-border ring-inset" : "bg-muted dark:bg-[oklch(0.185_0_0)]",
              )}
            >
              <div className="flex items-center gap-2">
                {index > 0 && !block.external && (
                  <span className="font-mono text-caption-1-regular text-text-quaternary">
                    {index}
                  </span>
                )}
                <span
                  className={cx(
                    "text-caption-1-medium",
                    block.omitted ? "text-text-quaternary" : "text-text-secondary",
                  )}
                >
                  {block.external ? block.title : `# ${block.title}`}
                </span>
                <span
                  className={cx(
                    "ml-auto shrink-0 font-mono text-caption-1-regular",
                    over
                      ? "text-text-error-primary"
                      : near
                        ? "text-text-warning-primary"
                        : "text-text-tertiary",
                  )}
                >
                  {block.external
                    ? t("settings.botPreviewHostPrompt")
                    : block.planned !== undefined
                      ? t("settings.botComingSoon")
                      : block.omitted
                        ? t("settings.botPreviewOmitted")
                        : `${block.chars.toLocaleString()} ${limit ?? ""}`.trim()}
                </span>
              </div>
              {!block.omitted && (
                <p className="mt-1.5 truncate font-mono text-caption-1-regular text-text-quaternary">
                  {block.preview || "…"}
                </p>
              )}
            </div>
          );
        })}
        <div className="rounded-[14px] bg-muted px-4 py-3 dark:bg-[oklch(0.185_0_0)]">
          <div className="flex items-center gap-2 text-caption-1-regular text-text-secondary">
            <span>{t("settings.botPreviewTotal")}</span>
            <span className="ml-auto font-mono text-text-tertiary">
              {assembled.totalChars.toLocaleString()} ·{" "}
              {t("settings.botPreviewTokens", {
                count: Math.round(assembled.totalChars / 1.6),
                formatted: Math.round(assembled.totalChars / 1.6),
              })}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-caption-1-regular text-text-tertiary">
            <span>{t("settings.botProseUsageLabel")}</span>
            <span
              className={cx(
                "font-mono",
                proseChars > PROSE_LIMIT ? "text-text-error-primary" : "text-text-secondary",
              )}
            >
              {proseChars.toLocaleString()} / {PROSE_LIMIT.toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          size="small"
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(assembled.text).catch(() => {});
          }}
        >
          {t("settings.botPreviewCopy")}
        </Button>
        {onRefreshContext && (
          <Button
            size="small"
            variant="ghost"
            onClick={() => {
              onRefreshContext();
              setRefreshed(true);
            }}
          >
            {t("settings.botPreviewRefreshContext")}
          </Button>
        )}
        <span role="status" className="ml-auto text-caption-1-regular text-text-quaternary">
          {refreshed
            ? t("settings.botPreviewRefreshed")
            : t("settings.botPreviewRefreshHint")}
        </span>
      </div>
    </section>
  );
}
