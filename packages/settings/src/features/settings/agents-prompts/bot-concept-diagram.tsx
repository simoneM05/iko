import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import Bot from "lucide-react/dist/esm/icons/bot";
import Clock from "lucide-react/dist/esm/icons/clock";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import MessageSquarePlus from "lucide-react/dist/esm/icons/message-square-plus";
import Monitor from "lucide-react/dist/esm/icons/monitor";
import Users from "lucide-react/dist/esm/icons/users";
import { Chip } from "@thock/ui/components/base/chips/chip";
import { cx } from "@thock/ui/utils/cx";
import { BotAvatarView } from "@thock/agents/features/bots/bot-avatar";
import type { BotAvatar } from "@thock/ipc";
import { type PlannedTabId } from "./bot-concept-model";

/**
 * Concept diagrams for the four "Coming soon" sections: abstract flowcharts
 * (boxes + arrows) whose nodes share the task canvas nodes' look (radius,
 * border, type scale, status color tokens), so they read
 * like our own UI rather than a generic pasted-in flowchart.
 *
 * All read-only: no buttons, no inputs, no hover or click states. Until a
 * feature exists we draw
 * nothing clickable — a switch that looks pressable is more likely to be
 * taken for a bug than a "Coming soon" line.
 * So no real controls like `Switch` here either; only `Chip` (without
 * `onClick` it is
 * a display-only `<span>`) to show limits and states.
 *
 * The tab list and copy live in `bot-concept-model.ts`; this file only draws.
 */

/** One step in the flowchart: icon + title + a one-line description. */
function Step({
  icon,
  title,
  note,
  className,
}: {
  icon: ReactNode;
  title: ReactNode;
  note?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex items-center gap-2.5 rounded-lg border border-border-button-default bg-background-secondary-default px-3 py-2.5",
        className,
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-background-primary-default text-text-tertiary">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body-2-medium text-text-primary">{title}</span>
        {note && (
          <span className="mt-0.5 block text-caption-1-regular text-text-tertiary">
            {note}
          </span>
        )}
      </span>
    </div>
  );
}

/** Downward arrow between steps. `pl-[19px]` aligns it with the icon column
 *  of the card above (card padding
 *  12px + half the 28px icon − half the 14px arrow), so it reads as one
 *  vertical line running down. */
function Down({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-1.5 py-1 pl-[19px]">
      <ArrowDown className="size-3.5 shrink-0 text-text-quaternary" aria-hidden />
      {label && (
        <span className="text-caption-1-regular text-text-quaternary">{label}</span>
      )}
    </div>
  );
}

/** Enumeration card: the parallel cases within one step (three backends /
 *  two ledgers / several sub-bots).
 *  The leading dot shows readiness: filled = available, hollow = not yet. */
function Options({
  title,
  rows,
  footer,
}: {
  title: string;
  rows: Array<{ label: string; note: string; ready: boolean }>;
  footer?: string;
}) {
  return (
    <div className="rounded-lg border border-border-button-default bg-background-secondary-default px-3 py-2.5">
      <p className="text-body-2-medium text-text-primary">{title}</p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {rows.map((row) => (
          <li key={row.label} className="flex items-start gap-2">
            <span
              aria-hidden
              className={cx(
                "mt-[5px] size-1.5 shrink-0 rounded-full",
                row.ready
                  ? "bg-status-green-text"
                  : "border border-border-button-default",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="text-body-2-regular text-text-secondary">{row.label}</span>
              <span className="ml-2 text-caption-1-regular text-text-tertiary">
                {row.note}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {footer && (
        <p className="mt-2 border-t border-separator-border pt-2 text-caption-1-regular text-text-quaternary">
          {footer}
        </p>
      )}
    </div>
  );
}

/** Two steps side by side (two write paths / two ledgers / several
 *  sub-bots). */
function Pair({ children }: { children: ReactNode }) {
  return <div className="flex items-stretch gap-2">{children}</div>;
}

/** A narrow node for side-by-side use: centered title, no icon column. */
function Mini({ icon, label, note }: { icon: ReactNode; label: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg border border-border-button-default bg-background-secondary-default px-2 py-2.5 text-center">
      <span className="text-text-tertiary">{icon}</span>
      <span className="text-body-2-regular text-text-primary">{label}</span>
      {note && (
        <span className="text-caption-1-regular text-text-tertiary">{note}</span>
      )}
    </div>
  );
}

const ICON = "size-4";

/** Runtime backends: one persona, three backends, results return to the
 *  same session. */
function RuntimeConcept({ avatar, name }: ConceptBot) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col">
      <Step
        icon={<BotAvatarView avatar={avatar} seed={name} size={18} />}
        title={name}
        note={t("settings.botConceptRuntimeIdentity")}
      />
      <Down label={t("settings.botConceptRuntimePick")} />
      <Options
        title={t("settings.botConceptRuntimeBackends")}
        footer={t("settings.botConceptRuntimeDetect")}
        rows={[
          {
            label: t("settings.botConceptRuntimeDirect"),
            note: t("settings.botConceptRuntimeDirectNote"),
            ready: true,
          },
          {
            label: "Claude Code",
            note: t("settings.botConceptRuntimeCliNote"),
            ready: true,
          },
          {
            label: "Codex",
            note: t("settings.botConceptRuntimeMissingNote"),
            ready: false,
          },
        ]}
      />
      <Down label={t("settings.botConceptRuntimeSame")} />
      <Step
        icon={<MessageSquare className={ICON} aria-hidden />}
        title={t("settings.botConceptRuntimeSink")}
        note={t("settings.botConceptRuntimeSinkNote")}
      />
    </div>
  );
}

/** Scheduled tasks: the time comes, the client is online or not, one run,
 *  the result goes back to the chat. */
function RoutinesConcept() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col">
      <Step
        icon={<Clock className={ICON} aria-hidden />}
        title={t("settings.botConceptRoutineTick")}
        note={t("settings.botConceptRoutineTickNote")}
      />
      <Down />
      <Step
        icon={<Monitor className={ICON} aria-hidden />}
        title={t("settings.botConceptRoutineRunning")}
        note={t("settings.botConceptRoutineRunningNote")}
      />
      <Down label={t("settings.botConceptRoutineRun")} />
      <Step
        icon={<MessageSquarePlus className={ICON} aria-hidden />}
        title={t("settings.botConceptRoutineSession")}
        note={t("settings.botConceptRoutineSessionNote")}
      />
      <Down />
      <Step
        icon={<MessageSquare className={ICON} aria-hidden />}
        title={t("settings.botConceptRoutineResult")}
        note={t("settings.botConceptRoutineResultNote")}
      />
    </div>
  );
}

/** Collaboration: delegate out, the sub-bot works on its own, results return
 *  to the main bot; plus group chat. */
function CollabConcept() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col">
      <Step
        icon={<Bot className={ICON} aria-hidden />}
        title={t("settings.botConceptCollabMain")}
        note={t("settings.botConceptCollabMainNote")}
      />
      <Down label="delegate_task" />
      <Pair>
        <Mini icon={<Bot className={ICON} aria-hidden />} label={t("settings.botConceptCollabChild")} />
        <Mini icon={<Bot className={ICON} aria-hidden />} label={t("settings.botConceptCollabChild")} />
        <Mini icon={<Bot className={ICON} aria-hidden />} label={t("settings.botConceptCollabChild")} />
      </Pair>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-3.5">
        <span className="text-caption-1-regular text-text-tertiary">
          {t("settings.botConceptCollabChildNote")}
        </span>
        <Chip>{t("settings.botConceptCollabLimits")}</Chip>
      </div>
      <Down label={t("settings.botConceptCollabReturn")} />
      <Step
        icon={<MessageSquare className={ICON} aria-hidden />}
        title={t("settings.botConceptCollabReturnTitle")}
        note={t("settings.botConceptCollabReturnNote")}
      />
      <div className="my-2 h-px bg-separator-border" />
      <Step
        icon={<Users className={ICON} aria-hidden />}
        title={t("settings.botConceptCollabGroup")}
        note={t("settings.botConceptCollabGroupNote")}
      />
    </div>
  );
}

interface ConceptBot {
  avatar?: BotAvatar | null;
  name: string;
}

/** Concept diagrams for the four sections. `runtime` starts the flow from the
 *  avatar of the agent being edited. */
export function BotConceptDiagram({
  tab,
  avatar,
  name,
}: ConceptBot & { tab: PlannedTabId }) {
  switch (tab) {
    case "runtime":
      return <RuntimeConcept avatar={avatar} name={name} />;
    case "routines":
      return <RoutinesConcept />;
    case "collab":
      return <CollabConcept />;
  }
}
