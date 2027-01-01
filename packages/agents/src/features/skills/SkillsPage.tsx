/**
 * The Skills page of the left panel: the user's skills as tiles, lit when the
 * chosen engine has them on, and under them the ones that arrive with it. A tile grows
 * into its card (SkillCard); what goes through Claude Code's own settings is
 * in use-claude-skills.ts.
 *
 * Turning one off for Claude Code when the copy is the user's own folder uses
 * its `skillOverrides`: the folder is never touched. Any other copy is Kitsubi's
 * and is taken away.
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import Plus from "@thock/ui/icons/plus";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { CenteredSpinner } from "@thock/ui/components/base/empty-state";
import { GroupTitle, PILL, PILL_QUIET, SearchField, Tile } from "@thock/ui/components/application/settings/page-kit";
import { LocalOnlyNotice } from "@thock/ui/components/application/settings/local-only-notice";
import { PanelPage } from "@thock/ui/kit/panel-page";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc } from "@thock/ipc";
import { orderByStoredKeys, useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { isWeb } from "@thock/ipc/transport";
import { skillsHubApi } from "./api";
import { ArrivingSkills, claudeGroups, engineGroups } from "./ArrivingSkills";
import { Mark, SkillSwitch } from "./card-parts";
import { EngineChoice, engineName } from "./EngineChoice";
import { IMPORT_TILE, ImportCard } from "./ImportCard";
import { firstSentence, lookOf } from "./looks";
import { SkillCard, type SkillActions } from "./SkillCard";
import type { ClaudeSwitch, SkillMutationResult, SkillRow, SkillTargetId, SkillTargetInfo } from "./types";
import { useClaudeSkills } from "./use-claude-skills";
import { useInstalledSkills } from "./useInstalledSkills";
import { byUse, claudeNames, filterSkills, isOnFor, isOwnCopy, nextTargets, sourceKindOf, summarizeTargetResults, visibleEngines } from "./utils";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-2.5";

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Engines switched off in Settings stay out; a failed read hides none. */
function useShownEngines(skills: SkillRow[], targets: SkillTargetInfo[]): SkillTargetInfo[] {
  const [disabled, setDisabled] = useState<ReadonlySet<string>>(new Set());
  const order = useCliNavOrder();
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => ipc.listEngines())
      .then((engines) => {
        if (live && Array.isArray(engines)) setDisabled(new Set(engines.filter((engine) => !engine.enabled).map((engine) => engine.id)));
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return useMemo(
    () => orderByStoredKeys(visibleEngines(skills, targets).map((engine) => ({ key: `cli:${engine.id}`, engine })), order)
      .map((item) => item.engine)
      .filter((engine) => !disabled.has(engine.id)),
    [skills, targets, disabled, order],
  );
}

/** What to say about something that was asked, and where: on a card, or on the page. */
type Message = { id: string | null; text: string; error: boolean };

function Skills({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const store = useInstalledSkills(true);
  const claude = useClaudeSkills();
  const [engineId, setEngineId] = useState<SkillTargetId>("claude");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [arrivingId, setArrivingId] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, boolean>>({});
  const [conflict, setConflict] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [working, setWorking] = useState<readonly string[]>([]);
  const [removed, setRemoved] = useState<{ name: string; restoreId: string | null } | null>(null);
  const check = useActionFeedback({ spin: true });

  const engines = useShownEngines(store.skills, store.targets);
  const engine = engines.find((item) => item.id === engineId) ?? engines[0] ?? null;
  const active = (engine?.id ?? "claude") as SkillTargetId;
  const claudeLocked = claude.data?.error ? t("pages.skills.settingsBroken") : claude.data ? undefined : t("pages.skills.claudeUnknown");
  // Only what is being changed waits; the other tiles stay as they are.
  const isBusy = (id: string) => working.includes(id);
  const needle = query.trim().toLowerCase();
  const labelOf = (id: string) => {
    const target = store.targets.find((item) => item.id === id);
    return target ? engineName(target) : id;
  };

  const own = useMemo(
    () => byUse(store.skills.filter((skill) => ["managed", "local", "builtin"].includes(sourceKindOf(skill))), claude.data),
    [store.skills, claude.data],
  );
  const mine = filterSkills(own, { query, target: "" });
  const title = (key: string, name?: string) => t(`pages.skills.origin.${key}.title`, { name });
  const groups = active === "claude" ? claudeGroups(claude.data, title) : engineGroups(store.skills, engine ?? undefined, title);
  const tileId = (skill: SkillRow) => `skill:${skill.id}`;
  const open = store.skills.find((skill) => tileId(skill) === openId) ?? null;

  const say = (id: string | null, text: string, error = false) => setMessage({ id, text, error });
  /** Runs one thing; what went wrong is said where it was asked. */
  const run = async (id: string | null, work: () => Promise<unknown>): Promise<boolean> => {
    const key = id ?? "page";
    setMessage(null);
    setWorking((all) => [...all, key]);
    try {
      await work();
      return true;
    } catch (error) {
      say(id, textOf(error), true);
      return false;
    } finally {
      setWorking((all) => all.filter((other) => other !== key));
    }
  };
  const failures = (result: SkillMutationResult) =>
    summarizeTargetResults(result.targetResults).failed.map((entry) => `${labelOf(entry.target)}${entry.error ? `: ${entry.error}` : ""}`).join(", ");

  const locked: SkillActions["locked"] = (skill, targetId) => {
    if (skill.readonly) return t("pages.skills.withKitsubi");
    const target = store.targets.find((item) => item.id === targetId);
    if (!target || !isOwnCopy(skill, target)) return undefined;
    return targetId === "claude" ? claudeLocked : t("pages.skills.ownFolder");
  };

  const toggle: SkillActions["toggle"] = (skill, targetId, on) => void run(skill.id, async () => {
    const target = store.targets.find((item) => item.id === targetId);
    const names = claudeNames(skill);
    const isOff = targetId === "claude" && names.some((name) => claude.data?.off.includes(name));
    if (targetId === "claude" && target && ((!on && isOwnCopy(skill, target)) || (on && isOff))) {
      await claude.set({ kind: "skill", names, enabled: on });
    }
    const copied = skill.targetStates?.[targetId] === "synced";
    if (on ? copied : target && isOwnCopy(skill, target)) return;
    const next = nextTargets(skill, targetId, on);
    const result = skill.managed ? await store.setTargets(skill.id, next) : await store.importLocal(skill.directory, next);
    const entry = result.targetResults?.find((item) => item.target === targetId);
    if (entry && !entry.ok) throw new Error(t("pages.skills.failedOn", { engines: `${labelOf(targetId)}${entry.error ? `: ${entry.error}` : ""}` }));
    // The user's own folder stays where it is: not to be called gone.
    if (!on && entry?.kept) say(skill.id, t("pages.skills.kept", { engine: labelOf(targetId) }));
  });

  const update: SkillActions["update"] = (skill, force) => void run(skill.id, async () => {
    if (!skill.repoOwner || !skill.repoName) return;
    const { repoOwner, repoName } = skill;
    setConflict(null);
    try {
      await store.runMutation(skill.id, () => skillsHubApi.install(
        {
          key: skill.key,
          name: skill.name,
          description: skill.description,
          directory: skill.sourceDirectory || skill.directory,
          readmeUrl: skill.readmeUrl,
          repoOwner,
          repoName,
          repoBranch: skill.repoBranch ?? "main",
        },
        skill.targets.length > 0 ? skill.targets : ["claude", "codex"],
        force,
      ));
    } catch (error) {
      if ((error as { code?: unknown }).code !== "conflict" || force) throw error;
      // Changed by hand: asked on the card, where the change can be kept.
      setConflict(skill.id);
      setOpenId(tileId(skill));
      return;
    }
    setUpdates((known) => ({ ...known, [skill.id]: false }));
    say(skill.id, t("pages.skills.updated"));
  });

  const adopt: SkillActions["adopt"] = (skill) => void run(skill.id, async () => {
    const failed = failures(await store.importLocal(skill.directory, skill.targets));
    if (failed) throw new Error(t("pages.skills.failedOn", { engines: failed }));
    say(skill.id, t("pages.skills.adopted"));
  });

  const remove: SkillActions["remove"] = (skill) => run(skill.id, async () => {
    const result = skill.managed ? await store.uninstall(skill.id) : await store.deleteLocal(skill.directory, skill.targets);
    const failed = failures(result);
    if (failed) throw new Error(t("pages.skills.notRemovedFrom", { engines: failed }));
    setRemoved({ name: skill.name, restoreId: (result.trashed && result.restoreId) || null });
    // Or another one with this name would start switched off.
    const names = claudeNames(skill);
    if (names.some((name) => claude.data?.off.includes(name))) await claude.set({ kind: "skill", names, enabled: true }).catch(() => undefined);
  });

  const restore = (id: string) => void run(null, async () => {
    await store.restore(id);
    setRemoved(null);
  });

  const lookForUpdates = () => {
    if (check.feedback === "running") return;
    setRemoved(null);
    setMessage(null);
    void check.start(async () => {
      await Promise.all([store.refresh(), claude.refresh()]);
      const { updates: next } = await skillsHubApi.updates(false);
      setUpdates(next ?? {});
      const count = Object.values(next ?? {}).filter(Boolean).length;
      say(null, count > 0 ? t("pages.skills.updatesFound", { count }) : t("pages.skills.upToDate"));
    }).catch((error: unknown) => say(null, textOf(error), true));
  };

  const add = (directory: string, targets: SkillTargetId[]) => void run(IMPORT_TILE, async () => {
    const failed = failures(await store.importLocal(directory, targets));
    if (failed) throw new Error(t("pages.skills.failedOn", { engines: failed }));
    setOpenId(null);
    say(null, t("pages.skills.added", { name: directory.split("/").pop() }));
  });

  const switchClaude = (change: ClaudeSwitch) => void run(arrivingId ?? "arriving", () => claude.set(change));
  const show = (id: string | null) => {
    setOpenId(id);
    setMessage(null);
    if (id === null) setConflict(null);
  };

  const messageFor = (id: string) => (message?.id === id ? { text: message.text, error: message.error } : null);
  // With every card closed, what went wrong is said on the page.
  const problem = openId !== null || arrivingId !== null ? null
    : message?.error ? message.text
    : store.error ?? claude.error ?? (active === "claude" && claude.data?.error ? t("pages.skills.settingsBroken") : null);
  const loading = !store.error && (store.targets.length === 0 || !claude.settled);
  const nothing = needle !== "" && mine.length === 0;

  return (
    <PanelPage
      title={<>{t("settings.skills")}{loading ? null : <span className="ml-2 text-[15px] font-normal tracking-normal text-panel-dim">{own.length}</span>}</>}
      // As wide as the longest name: the head must not move when one is chosen.
      lead={(
        <span className="grid text-[15px] text-panel-dim">
          {engines.map((item) => (
            <span key={item.id} aria-hidden={item !== engine} className={cn("col-start-1 row-start-1", item !== engine && "invisible")}>{engineName(item)}</span>
          ))}
        </span>
      )}
      actions={(
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
          <EngineChoice
            engines={engines}
            active={engine ? active : null}
            skills={own}
            claude={claude.data}
            onSelect={(id) => {
              setEngineId(id);
              setMessage(null);
            }}
          />
          <SearchField value={query} onChange={setQuery} label={t("pages.skills.search")} className="h-9 w-[260px] min-w-0 flex-[0_1_auto] max-sm:flex-[0_1_auto]" />
        </div>
      )}
      onClose={onClose}
    >
      <div className="-mx-3 mt-4 min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-14">
        {problem ? (
          <div role="alert" className="mb-6 flex items-center gap-3 text-ui">
            <span className="min-w-0 flex-1 wrap-anywhere">{problem}</span>
            {store.error || claude.error || claude.data?.error ? (
              <button type="button" className={PILL} onClick={() => { setMessage(null); void store.refresh(); void claude.refresh(); }}>{t("pages.skills.retry")}</button>
            ) : null}
          </div>
        ) : null}
        {loading ? <CenteredSpinner className="py-10" /> : (
          <>
            {nothing ? null : <GroupTitle>{t("pages.skills.mine")}</GroupTitle>}
            {mine.length > 0 ? (
              <ul className={GRID}>
                {mine.map((skill) => {
                  const look = lookOf(skill.name, skill.description);
                  const on = isOnFor(skill, active, claude.data);
                  return (
                    <Tile
                      key={skill.id}
                      id={tileId(skill)}
                      className="rounded-[17px]"
                      color={look.color}
                      lit={on}
                      mark={<Mark look={look} />}
                      title={skill.name}
                      line={updates[skill.id] ? t("pages.skills.updateReady") : firstSentence(skill.description) || skill.directory}
                      control={skill.readonly ? undefined : (
                        <SkillSwitch
                          label={t("pages.skills.toggle", { name: skill.name })}
                          on={on}
                          disabled={isBusy(skill.id)}
                          why={locked(skill, active)}
                          onChange={(next) => toggle(skill, active, next)}
                        />
                      )}
                      onOpen={() => show(tileId(skill))}
                    />
                  );
                })}
              </ul>
            ) : nothing ? null : <p className="text-ui text-muted-foreground">{t("pages.skills.none")}</p>}
            {needle ? null : (
              <div className="mt-3 flex min-h-[30px] flex-wrap items-center gap-2">
                <button type="button" data-tile={IMPORT_TILE} aria-haspopup="dialog" className={cn(PILL, PILL_QUIET, "-ml-3")} onClick={() => show(IMPORT_TILE)}>
                  <Plus className="size-4" aria-hidden />
                  {t("pages.skills.add")}
                </button>
                <button type="button" className={cn(PILL, PILL_QUIET)} onClick={lookForUpdates}>
                  <ActionFeedbackIcon icon={RefreshCw} feedback={check.feedback} spin />
                  {t("pages.skills.checkUpdates")}
                </button>
                {removed ? (
                  <span role="status" className="flex items-center gap-2 text-small text-muted-foreground sm:ml-auto">
                    {t("pages.skills.gone", { name: removed.name })}
                    {removed.restoreId ? <button type="button" disabled={isBusy("page")} className={PILL} onClick={() => restore(removed.restoreId!)}>{t("pages.skills.putBack")}</button> : null}
                  </span>
                ) : message && message.id === null && !message.error ? <span role="status" className="text-small text-muted-foreground sm:ml-auto">{message.text}</span> : null}
              </div>
            )}
            <ArrivingSkills
              groups={groups}
              engine={active}
              query={needle}
              busy={claude.saving}
              why={claude.data?.error ? t("pages.skills.settingsBroken") : undefined}
              error={message?.error && message.id === arrivingId ? message.text : null}
              openId={arrivingId}
              onOpen={(id) => { setArrivingId(id); setMessage(null); }}
              onSwitch={switchClaude}
              otherwise={nothing ? <p className="text-ui text-muted-foreground">{t("pages.skills.noMatch")}</p> : null}
            />
          </>
        )}
      </div>

      {open ? (
        <SkillCard
          key={openId}
          tileId={openId!}
          skill={open}
          targets={store.targets}
          engine={active}
          claude={claude.data}
          pending={isBusy(open.id)}
          hasUpdate={Boolean(updates[open.id])}
          changedHere={conflict === open.id}
          message={messageFor(open.id)}
          actions={{ toggle, locked, update, adopt, remove }}
          onClosed={() => show(null)}
        />
      ) : null}
      {openId === IMPORT_TILE ? (
        <ImportCard targets={store.targets} busy={isBusy(IMPORT_TILE)} error={messageFor(IMPORT_TILE)?.text ?? null} onImport={add} onClosed={() => show(null)} />
      ) : null}
    </PanelPage>
  );
}

export function SkillsPage({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  // The web bridge never dispatches the skills commands (host files stay
  // local); a remote browser gets an explanation, no dead controls.
  return isWeb
    ? <PanelPage title={t("settings.skills")} onClose={onClose}><LocalOnlyNotice message={t("skills.desktopOnly")} /></PanelPage>
    : <Skills onClose={onClose} />;
}
