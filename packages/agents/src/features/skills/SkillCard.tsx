/**
 * What is inside an open tile: what the skill does, which engines have it, how
 * much it is used. Its text and the rest are one step in.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Ellipsis from "@thock/ui/icons/ellipsis";
import ExternalLink from "@thock/ui/icons/external-link";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { CHOICE, PILL, PILL_PRIMARY, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { openExternal } from "@thock/ipc/platform";
import { BODY, CardHead, CardPage, CloseButton, FOOT, Instructions, ReadButton, RemoveButton, ROUND, SkillSwitch, SOFT } from "./card-parts";
import { firstSentence, lookOf } from "./looks";
import type { ClaudeSkills, SkillRow, SkillTargetId, SkillTargetInfo } from "./types";
import { claudeNames, isOnFor, relevantTargets, sourceKindOf, usageOf } from "./utils";

/** "today", "3 days ago", in the language of the app. */
export function ago(at: number, language: string, now = Date.now()): string {
  const days = Math.max(0, Math.floor((now - at) / 86_400_000));
  const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  if (days < 7) return relative.format(-days, "day");
  if (days < 30) return relative.format(-Math.floor(days / 7), "week");
  if (days < 365) return relative.format(-Math.floor(days / 30), "month");
  return relative.format(-Math.floor(days / 365), "year");
}

export interface SkillActions {
  toggle: (skill: SkillRow, targetId: SkillTargetId, on: boolean) => void;
  /** Why this switch cannot be used; undefined when it can. */
  locked: (skill: SkillRow, targetId: string) => string | undefined;
  update: (skill: SkillRow, force: boolean) => void;
  adopt: (skill: SkillRow) => void;
  /** Whether it is gone. */
  remove: (skill: SkillRow) => Promise<boolean>;
}

export function SkillCard({ tileId, skill, targets, engine, claude, pending, hasUpdate, changedHere, message, actions, onClosed }: {
  tileId: string;
  skill: SkillRow;
  targets: SkillTargetInfo[];
  engine: SkillTargetId;
  claude: ClaudeSkills | null;
  pending: boolean;
  hasUpdate: boolean;
  /** The update was refused: the user changed this skill by hand. */
  changedHere: boolean;
  /** What came of the last thing asked here. */
  message: { text: string; error: boolean } | null;
  actions: SkillActions;
  onClosed: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<"main" | "read" | "more">("main");
  const [confirming, setConfirming] = useState(false);
  const look = lookOf(skill.name, skill.description);
  const on = isOnFor(skill, engine, claude);
  const always = skill.readonly;
  const engines = relevantTargets(skill, targets);
  const hidden = targets.length - engines.length;
  const missing = engines.filter((target) => skill.targetStates?.[target.id] === "orphan");
  const counted = usageOf(claudeNames(skill), claude);
  // "Never used" is worth saying only of one that Claude Code has and that can go.
  const use = counted && (counted.count > 0 || (!always && isOnFor(skill, "claude", claude))) ? counted : null;
  const does = firstSentence(skill.description);
  const paths = Object.values(skill.targetPaths ?? {});
  const name = (target: SkillTargetInfo) => CLI_DISPLAY_NAMES[target.id] ?? target.label;

  return (
    <GrowingCard tileId={tileId} label={skill.name} lit={on} style={toneStyle(look.color)} view={`${view}${confirming}`} width={506} onClosed={onClosed}>
      {(close) => {
        const shut = () => close();
        const back = () => setView("main");
        if (view === "read") {
          return <CardPage title={skill.name} onBack={back} onClose={shut}><Instructions directory={skill.directory} /></CardPage>;
        }
        if (view === "more") {
          const facts: [string, string][] = [
            [t("pages.skills.folder"), skill.directory],
            ...paths.map((path): [string, string] => [t("pages.skills.where"), path]),
          ];
          return (
            <CardPage title={skill.name} onBack={back} onClose={shut}>
              {skill.description ? <p className="mb-4 text-ui wrap-anywhere">{skill.description}</p> : null}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-small">
                {skill.repoOwner && skill.repoName ? (
                  <div className="contents">
                    <dt className={SOFT}>{t("pages.skills.from")}</dt>
                    <dd className="text-right">
                      <button type="button" disabled={!skill.readmeUrl} onClick={() => skill.readmeUrl && void openExternal(skill.readmeUrl)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">
                        {skill.repoOwner}/{skill.repoName}
                        <ExternalLink className="size-3.5" aria-hidden />
                      </button>
                    </dd>
                  </div>
                ) : null}
                {facts.map(([label, value]) => (
                  <div key={value} className="contents">
                    <dt className={SOFT}>{label}</dt>
                    <dd className="text-right wrap-anywhere">{value}</dd>
                  </div>
                ))}
              </dl>
              {always ? <p className={cn("mt-4 text-small", SOFT)}>{t(`skills.readonly.${sourceKindOf(skill)}`, { defaultValue: "" })}</p> : null}
              {!skill.managed && !always ? (
                <div className="mt-4 flex items-center gap-4">
                  <p className={cn("min-w-0 flex-1 text-small", SOFT)}>{t("pages.skills.adoptHint")}</p>
                  <button type="button" disabled={pending} className={PILL} onClick={() => actions.adopt(skill)}>{t("pages.skills.adopt")}</button>
                </div>
              ) : null}
              {hidden > 0 ? <p className={cn("mt-4 text-small", SOFT)}>{t("pages.skills.hiddenEngines", { count: hidden })}</p> : null}
              {message ? <p role={message.error ? "alert" : "status"} className="mt-3 text-small">{message.text}</p> : null}
            </CardPage>
          );
        }
        return (
          <>
            <CardHead look={look} lit={on} title={skill.name} note={hasUpdate ? t("pages.skills.updateReady") : undefined}>
              {always ? null : (
                <SkillSwitch label={t("pages.skills.toggle", { name: skill.name })} on={on} disabled={pending} why={actions.locked(skill, engine)} onChange={(next) => actions.toggle(skill, engine, next)} />
              )}
              <DropdownMenu>
                <DropdownMenuTrigger aria-label={t("pages.skills.more")} className={cn(ROUND, "data-[state=open]:bg-foreground/8")}><Ellipsis aria-hidden /></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setView("more")}>{t("pages.skills.details")}</DropdownMenuItem>
                  {skill.readmeUrl ? <DropdownMenuItem onSelect={() => void openExternal(skill.readmeUrl!)}>{t("pages.skills.openRepo")}</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
              <CloseButton onClick={shut} />
            </CardHead>
            <div className={BODY}>
              <p className="text-[17px] leading-[25px] text-pretty wrap-anywhere">{does || t("pages.skills.saysNothing")}</p>
              {always ? <p className={cn("mt-3 text-ui", SOFT)}>{t("pages.skills.withKitsubi")}</p> : (
                <>
                  <h3 className={cn("mt-4 mb-2 text-small font-medium", SOFT)}>{t("pages.skills.onFor")}</h3>
                  <div className="flex flex-wrap gap-2">
                    {engines.map((target) => {
                      const isOn = isOnFor(skill, target.id, claude);
                      const why = actions.locked(skill, target.id);
                      return (
                        <button
                          key={target.id}
                          type="button"
                          aria-pressed={isOn}
                          // Not `disabled`: it would lose the focus while it saves.
                          aria-disabled={pending || why !== undefined || undefined}
                          title={why}
                          onClick={() => { if (!pending && why === undefined) actions.toggle(skill, target.id as SkillTargetId, !isOn); }}
                          className={cn(CHOICE, "aria-disabled:cursor-default")}
                        >
                          <EngineIcon engine={target.id} size={16} />
                          {name(target)}
                        </button>
                      );
                    })}
                  </div>
                  {missing.length > 0 ? <p className={cn("mt-2 text-small", SOFT)}>{t("pages.skills.copyMissing", { engine: missing.map(name).join(", ") })}</p> : null}
                </>
              )}
              {use ? (
                <>
                  <h3 className={cn("mt-4 mb-1 text-small font-medium", SOFT)}>{t("pages.skills.howMuch")}</h3>
                  <p className="text-ui">
                    {use.count > 0
                      ? t(use.lastUsedAt ? "pages.skills.usedLast" : "pages.skills.used", { count: use.count, when: use.lastUsedAt ? ago(use.lastUsedAt, i18n.language) : "" })
                      : t("pages.skills.neverUsed")}
                  </p>
                </>
              ) : null}
              {confirming ? (
                <div role="status" className="mt-4 text-small">
                  <p>{t(skill.managed ? "pages.skills.removeManaged" : "pages.skills.removeOwn")}</p>
                  {skill.managed ? null : paths.map((path) => <p key={path} className={cn("mt-0.5 wrap-anywhere", SOFT)}>{path}</p>)}
                </div>
              ) : null}
              {changedHere ? <p role="alert" className="mt-4 text-small">{t("pages.skills.changedHere")}</p> : null}
              {message ? <p role={message.error ? "alert" : "status"} className="mt-3 text-small wrap-anywhere">{message.text}</p> : null}
            </div>
            <div className={FOOT}>
              <ReadButton onClick={() => setView("read")} />
              <span className="flex-1" />
              {always ? null : <RemoveButton confirming={confirming} disabled={pending} onAsk={setConfirming} onRemove={() => void actions.remove(skill).then((gone) => { if (gone) shut(); })} />}
              {hasUpdate ? (
                <button type="button" disabled={pending} className={cn(PILL, PILL_PRIMARY)} onClick={() => actions.update(skill, changedHere)}>
                  {t(changedHere ? "pages.skills.updateAnyway" : "pages.skills.update")}
                </button>
              ) : null}
            </div>
          </>
        );
      }}
    </GrowingCard>
  );
}
