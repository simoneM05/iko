/** Pieces the open cards share: the way back, the instructions, the foot. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "@thock/ui/icons/arrow-left";
import ChevronRight from "@thock/ui/icons/chevron-right";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import X from "@thock/ui/icons/x";
import { INK, PILL, PILL_QUIET, SWITCH } from "@thock/ui/components/application/settings/page-kit";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { DialogTitle } from "@thock/ui/shadcn/dialog";
import { cn } from "@thock/ui/shadcn/utils";
import { MarkdownPreview } from "@thock/files/features/files/MarkdownPreview";
import { skillsHubApi } from "./api";
import type { SkillLook } from "./looks";
import type { SkillContentResult } from "./types";

export const SOFT = "text-foreground/70";
export const ROUND =
  "grid size-8 cursor-pointer place-items-center rounded-full outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4";
export const BODY = "min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-2";
export const FOOT = "flex shrink-0 flex-wrap items-center gap-2 px-5 pt-3 pb-[18px]";

export const Mark = ({ look, size = 26 }: { look: SkillLook; size?: number }) => {
  const Icon = look.icon;
  return <Icon width={size} height={size} className="text-current" aria-hidden />;
};

/** The switch of a tile, a card or a group; one that cannot be used says why. */
export function SkillSwitch({ label, on, disabled, why, onChange }: { label: string; on: boolean; disabled: boolean; why?: string; onChange: (on: boolean) => void }) {
  return (
    <span title={why} className="flex">
      <Switch
        aria-label={label}
        isSelected={on}
        isDisabled={disabled || why !== undefined}
        onChange={onChange}
        className={SWITCH}
      />
    </span>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return <button type="button" aria-label={t("common.close")} className={cn(ROUND, "-mr-1.5")} onClick={onClick}><X aria-hidden /></button>;
}

export function CardHead({ look, lit, title, children, note }: { look: SkillLook; lit: boolean; title: string; children: ReactNode; note?: string }) {
  return (
    <div className="shrink-0 px-5 pt-4 pb-2.5">
      <div className="flex items-start justify-between">
        <span className={cn("pt-1 text-muted-foreground", lit && INK)}><Mark look={look} /></span>
        <div className="flex items-center gap-2">{children}</div>
      </div>
      <DialogTitle className="mt-4 text-[21px] leading-[27px] font-semibold wrap-anywhere">{title}</DialogTitle>
      {note ? <p className={cn("mt-0.5 text-small", SOFT)}>{note}</p> : null}
    </div>
  );
}

/** A second page of the card: its title is the way back. */
export function CardPage({ title, onBack, onClose, children }: { title: string; onBack: () => void; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-2">
        <button
          type="button"
          autoFocus
          aria-label={t("pages.skills.backTo", { name: title })}
          onClick={onBack}
          className="-ml-2 flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-full pr-3 pl-2 text-[15px] font-semibold outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ArrowLeft className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{title}</span>
        </button>
        <CloseButton onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
    </>
  );
}

export function ReadButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onClick} className={cn("-ml-2 flex cursor-pointer items-center gap-1 rounded-[9px] px-2 py-1.5 text-small outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50", SOFT)}>
      {t("pages.skills.read")}
      <ChevronRight className="size-3.5" aria-hidden />
    </button>
  );
}

/** Asks once more before it removes; leaving the button takes the question back. */
export function RemoveButton({ confirming, disabled, onAsk, onRemove }: { confirming: boolean; disabled: boolean; onAsk: (asking: boolean) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      disabled={disabled}
      onBlur={() => onAsk(false)}
      onClick={() => (confirming ? onRemove() : onAsk(true))}
      className={cn(PILL, PILL_QUIET, "min-w-[104px] justify-center font-normal", SOFT, confirming && "bg-foreground/8 font-medium text-foreground")}
    >
      {t(confirming ? "pages.skills.confirmRemove" : "pages.skills.remove")}
    </button>
  );
}

/** The instructions alone: the heading above them is for the engines. */
const withoutHeading = (markdown: string) => markdown.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");

/** SKILL.md, read when it is asked for and never with the list. */
export function Instructions({ directory, plugin }: { directory: string; plugin?: string }) {
  const { t } = useTranslation();
  const [content, setContent] = useState<SkillContentResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    skillsHubApi.content(directory, plugin).then(
      (next) => { if (live) setContent(next); },
      (failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)); },
    );
    return () => { live = false; };
  }, [directory, plugin, attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((count) => count + 1);
  }, []);

  if (error !== null) {
    return (
      <div className="flex items-center gap-3">
        <p role="alert" className="min-w-0 flex-1 text-ui wrap-anywhere">{t("pages.skills.cannotRead")} {error}</p>
        <button type="button" className={PILL} onClick={retry}>{t("pages.skills.retry")}</button>
      </div>
    );
  }
  if (!content) return <p role="status" className={cn("flex items-center gap-2 py-4 text-ui", SOFT)}><LoaderCircle className="size-4 animate-spin" aria-hidden />{t("pages.skills.reading")}</p>;
  return (
    <div className="text-ui">
      <MarkdownPreview path={content.path} draft={withoutHeading(content.markdown)} />
      {content.truncated ? <p className={cn("mt-2 text-small", SOFT)}>{t("pages.skills.cut")}</p> : null}
    </div>
  );
}
