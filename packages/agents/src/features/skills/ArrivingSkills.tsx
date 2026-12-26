/**
 * The skills nobody installed by hand, as small icons on a tray per origin:
 * they cannot be taken away here, some can be switched off. Claude Code's come
 * from its own settings, the ones of the other engines only show.
 */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Cloud from "@thock/ui/icons/cloud";
import Puzzle from "@thock/ui/icons/puzzle";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { FOCUS, GroupTitle, MINI_GRID, MiniTile, PILL, toneStyle, Tray } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cn } from "@thock/ui/shadcn/utils";
import { BODY, CardHead, CardPage, CloseButton, FOOT, Instructions, Mark, ReadButton, SkillSwitch, SOFT } from "./card-parts";
import { firstSentence, lookOf } from "./looks";
import type { ArrivingSkill, ClaudeSkills, ClaudeSwitch, SkillRow, SkillTargetInfo } from "./types";

type Origin = "bundled" | "account" | "plugin" | "system" | "codexPlugin";

export interface SkillGroup {
  id: string;
  origin: Origin;
  title: string;
  skills: ArrivingSkill[];
  /** null: nothing here can be switched. */
  on: boolean | null;
  /** Names switched off one by one. */
  off: string[];
  change: ClaudeSwitch | null;
  /** Half of the width: a few skills that go together. */
  half: boolean;
}

export function claudeGroups(claude: ClaudeSkills | null, title: (key: string, name?: string) => string): SkillGroup[] {
  if (!claude) return [];
  const groups: SkillGroup[] = [];
  if (claude.bundled) groups.push({ ...claude.bundled, id: "bundled", origin: "bundled", title: title("bundled"), off: claude.off, change: { kind: "bundled", enabled: !claude.bundled.on }, half: false });
  if (claude.account) groups.push({ ...claude.account, id: "account", origin: "account", title: title("account"), off: [], change: { kind: "account", enabled: !claude.account.on }, half: true });
  for (const plugin of claude.plugins) {
    groups.push({ on: plugin.on, skills: plugin.skills, id: `plugin:${plugin.id}`, origin: "plugin", title: title("plugin", plugin.name), off: [], change: { kind: "plugin", id: plugin.id, enabled: !plugin.on }, half: true });
  }
  return groups;
}

/** What the engine ships or its plugins bring, by where its files are. */
export function engineGroups(skills: SkillRow[], target: SkillTargetInfo | undefined, title: (key: string, name?: string) => string): SkillGroup[] {
  if (!target || target.id === "claude") return [];
  const slashes = (path: string) => path.replace(/\\/g, "/");
  const home = slashes(target.path).replace(/\/skills\/?$/, "");
  const of = (kind: "system" | "plugin") =>
    skills.filter((skill) => skill.sourceKind === kind && Object.values(skill.targetPaths ?? {}).some((path) => slashes(path).startsWith(`${home}/`)));
  const name = CLI_DISPLAY_NAMES[target.id] ?? target.label;
  return ([["system", "system"], ["codexPlugin", "plugin"]] as const).flatMap(([origin, kind]) => {
    const mine = of(kind);
    return mine.length ? [{ id: `${target.id}:${kind}`, origin, title: title(origin, name), skills: mine, on: null, off: [], change: null, half: false } satisfies SkillGroup] : [];
  });
}

const isOn = (group: SkillGroup, skill: ArrivingSkill) => group.on !== false && !group.off.includes(skill.name);
const tileOf = (group: SkillGroup, skill: ArrivingSkill) => `${group.id}/${skill.directory || skill.name}`;

/** What it does; a bundled one has no file, so its sentence is ours. */
function useSays() {
  const { t } = useTranslation();
  return (group: SkillGroup, skill: ArrivingSkill) =>
    group.origin === "bundled" ? t(`pages.skills.bundled.${skill.name}`, { defaultValue: "" }) : firstSentence(skill.description);
}

function GroupTray({ group, engine, skills, searching, busy, why, onSwitch, onOpen }: {
  group: SkillGroup;
  engine: string;
  skills: ArrivingSkill[];
  searching: boolean;
  busy: boolean;
  why: string | undefined;
  onSwitch: (change: ClaudeSwitch) => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const cap = group.half ? 8 : 16;
  const shown = all || searching || skills.length <= cap ? skills : skills.slice(0, cap - 1);
  const count = group.skills.filter((skill) => isOn(group, skill)).length;
  const mark: ReactNode = group.origin === "account" ? <Cloud className="size-6" /> : group.origin === "plugin" || group.origin === "codexPlugin" ? <Puzzle className="size-6" /> : <EngineIcon engine={engine} size={26} />;
  const line = group.on === null ? "" : `${t("pages.skills.countOn", { count })} `;
  return (
    <Tray data-tray="" className={group.half ? undefined : "sm:col-span-2"}>
      {/* From the top: a second line of text must not move the switch. */}
      <div className="flex items-start gap-3.5">
        <span className="grid h-9 w-[38px] shrink-0 place-items-center" aria-hidden>{mark}</span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] leading-5 font-medium" title={group.title}>{group.title}</h3>
          <p className="text-small text-muted-foreground">{line}{t(`pages.skills.origin.${group.origin}.${group.on === false ? "off" : "line"}`)}</p>
        </div>
        {group.change ? <div className="flex h-9 items-center"><SkillSwitch label={group.title} on={group.on === true} disabled={busy} why={why} onChange={() => onSwitch(group.change!)} /></div> : null}
      </div>
      {shown.length > 0 ? (
        <div className={MINI_GRID}>
          {shown.map((skill) => {
            const look = lookOf(skill.name, skill.description);
            return <MiniTile key={tileOf(group, skill)} id={tileOf(group, skill)} color={look.color} state={isOn(group, skill) ? "on" : "off"} mark={<Mark look={look} size={22} />} name={skill.name} aria-haspopup="dialog" onClick={() => onOpen(tileOf(group, skill))} />;
          })}
          {shown.length < skills.length ? (
            <button type="button" onClick={() => setAll(true)} className={cn("group flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-[14px] px-1 pt-2.5 pb-2 text-[12.5px] leading-4 text-muted-foreground hover:text-foreground", FOCUS)}>
              <span className="grid size-[50px] place-items-center rounded-[14px] bg-foreground/8 text-ui font-medium transition-colors group-hover:bg-foreground/15">+{skills.length - shown.length}</span>
              {t("pages.skills.show")}
            </button>
          ) : null}
        </div>
      ) : null}
    </Tray>
  );
}

function ArrivingCard({ group, skill, busy, why, error, onSwitch, onClosed }: {
  group: SkillGroup;
  skill: ArrivingSkill;
  busy: boolean;
  why: string | undefined;
  error: string | null;
  onSwitch: (change: ClaudeSwitch) => void;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const says = useSays();
  const [reading, setReading] = useState(false);
  const look = lookOf(skill.name, skill.description);
  const on = isOn(group, skill);
  const plugin = group.change?.kind === "plugin" ? group.change.id : undefined;
  return (
    <GrowingCard tileId={tileOf(group, skill)} label={skill.name} lit={on} style={toneStyle(look.color)} view={reading ? "read" : "main"} width={reading ? 560 : undefined} onClosed={onClosed}>
      {(close) => {
        const shut = () => close();
        if (reading) return <CardPage title={skill.name} onBack={() => setReading(false)} onClose={shut}><Instructions directory={skill.directory} plugin={plugin} /></CardPage>;
        return (
          <>
            <CardHead look={look} lit={on} title={skill.name}>
              {group.origin === "bundled" ? (
                <SkillSwitch
                  label={t("pages.skills.toggle", { name: skill.name })}
                  on={on}
                  disabled={busy}
                  why={why ?? (group.on === false ? t("pages.skills.groupOff") : undefined)}
                  onChange={(enabled) => onSwitch({ kind: "skill", names: [skill.name], enabled })}
                />
              ) : null}
              <CloseButton onClick={shut} />
            </CardHead>
            <div className={BODY}>
              <p className="text-[17px] leading-[25px] text-pretty wrap-anywhere">
                {says(group, skill)} <span className="text-foreground/66">{t(`pages.skills.origin.${group.origin}.${on || group.on === null ? "why" : "whyOff"}`)}</span>
              </p>
              {error ? <p role="alert" className="mt-3 text-small wrap-anywhere">{error}</p> : null}
            </div>
            <div className={FOOT}>
              {skill.directory ? <ReadButton onClick={() => setReading(true)} /> : null}
              <span className="flex-1" />
              {group.change && group.origin !== "bundled" ? (
                <button type="button" title={why} disabled={busy || why !== undefined} className={PILL} onClick={() => onSwitch(group.change!)}>
                  {/* As wide as the longer of the two: it must not move under the pointer. */}
                  <span className="grid text-center">
                    {([true, false] as const).map((on) => <span key={String(on)} aria-hidden={on !== group.on} className={cn("col-start-1 row-start-1", on !== group.on && "invisible")}>{t(on ? "pages.skills.groupTurnOff" : "pages.skills.groupTurnOn")}</span>)}
                  </span>
                </button>
              ) : null}
              {!skill.directory && !group.half ? <button type="button" className={PILL} onClick={shut}>{t("pages.skills.done")}</button> : null}
            </div>
            <span className={cn("sr-only", SOFT)} role="status">{busy ? t("pages.skills.saving") : ""}</span>
          </>
        );
      }}
    </GrowingCard>
  );
}

export function ArrivingSkills({ groups, engine, query, busy, why, error, openId, onOpen, onSwitch, otherwise }: {
  groups: SkillGroup[];
  engine: string;
  query: string;
  busy: boolean;
  /** Why nothing can be switched, when it cannot. */
  why: string | undefined;
  error: string | null;
  openId: string | null;
  onOpen: (id: string | null) => void;
  onSwitch: (change: ClaudeSwitch) => void;
  /** Shown when no group has what was searched. */
  otherwise: ReactNode;
}) {
  const { t } = useTranslation();
  const says = useSays();
  const found = groups
    .map((group) => ({ group, skills: group.skills.filter((skill) => !query || `${skill.name} ${says(group, skill)} ${skill.description}`.toLowerCase().includes(query)) }))
    .filter(({ skills }) => !query || skills.length > 0);
  if (found.length === 0) return otherwise;
  const open = openId === null ? null : groups.flatMap((group) => group.skills.map((skill) => ({ group, skill }))).find(({ group, skill }) => tileOf(group, skill) === openId);
  return (
    <>
      <GroupTitle>{t("pages.skills.arrive", { engine: engine === "claude" ? "Claude" : CLI_DISPLAY_NAMES[engine] ?? engine })}</GroupTitle>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {found.map(({ group, skills }) => (
          <GroupTray key={group.id} group={group} engine={engine} skills={skills} searching={query !== ""} busy={busy} why={why} onSwitch={onSwitch} onOpen={onOpen} />
        ))}
      </div>
      {open ? <ArrivingCard key={openId} group={open.group} skill={open.skill} busy={busy} why={why} error={error} onSwitch={onSwitch} onClosed={() => onOpen(null)} /> : null}
    </>
  );
}
