import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection, AiChatThread } from "@thock/chat/components/application/ai-chat/sidebar-types";
import {
  formatUsd,
  meterWindows,
  effectivePercent,
  rowCost,
  useUsageLimitsStore,
  windowLabel,
} from "@thock/chat/features/chat/usage-limits";
import { usageSummary, type UsageRow } from "@thock/ipc/usage";
import { motion } from "motion/react";
import { kSlow } from "@thock/ui/kit/motion";
import { Button, Icon, Kbd, kx } from "@thock/ui/kit/primitives";
import type { IconName } from "@thock/ui/kit/icons";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";

type HomeTab = "overview" | "artifacts" | "activity";
const TABS: Array<{ id: HomeTab; icon: IconName }> = [
  { id: "overview", icon: "home" },
  { id: "artifacts", icon: "artifact" },
  { id: "activity", icon: "restore" },
];

interface RecentThread {
  thread: AiChatThread;
  project: string;
}

/** Every conversation the sidebar knows, flattened with its project name,
 *  in the sidebar's order (most recent first inside each project). */
function flattenThreads(sections: AiChatRepoSection[]): RecentThread[] {
  const out: RecentThread[] = [];
  for (const section of sections) {
    for (const repo of section.repos) {
      for (const thread of repo.threads) if (thread.id && !thread.isDraft) out.push({ thread, project: repo.label });
      for (const wt of repo.worktrees ?? []) {
        for (const thread of wt.threads) if (thread.id && !thread.isDraft) out.push({ thread, project: wt.label });
      }
    }
  }
  return out;
}

/**
 * The Home (sidebar rail › Home): where you land between conversations.
 * Real data where Thock already has it (conversations waiting, recent ones,
 * projects, today's spend, plan limits); the Artifacts and Activity tabs
 * are placeholders until #57 lands, marked as examples on screen.
 */
export function HomePage(props: {
  sections: AiChatRepoSection[];
  waitingIds: ReadonlySet<string>;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onAddProject: () => void;
  onOpenPalette: () => void;
  onOpenUsage: () => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<HomeTab>("overview");
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-6 pt-8 pb-10">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-hero text-fg-1">{t("home.title")}</h1>
            <p className="mt-1 text-ui text-fg-3">{t("home.subtitle")}</p>
          </div>
          <div role="tablist" aria-label={t("home.title")} className="flex items-center gap-0.5">
            {TABS.map((item) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(item.id)}
                  className={kx(
                    "relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-ui font-medium transition-colors duration-(--k-dur-instant)",
                    selected ? "text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
                  )}
                >
                  {selected && (
                    <motion.span layoutId="home-tab" transition={kSlow} className="absolute inset-x-2.5 -bottom-1 h-0.5 rounded-full bg-accent-solid" />
                  )}
                  <Icon name={item.icon} />
                  {t(`home.tabs.${item.id}`)}
                </button>
              );
            })}
          </div>
        </header>
        {/* Keyed so each tab's content plays its entrance when picked. */}
        <div key={tab} className="k-enter">
          {tab === "overview" && <Overview {...props} />}
          {tab === "artifacts" && <ArtifactsMock />}
          {tab === "activity" && <ActivityMock />}
        </div>
      </div>
    </div>
  );
}

function Card(props: { title: string; icon: IconName; action?: ReactNode; className?: string; order?: number; children: ReactNode }) {
  return (
    <section
      // Cards come in one after another, 40ms apart.
      style={{ "--k-enter-delay": `${(props.order ?? 0) * 40}ms` } as CSSProperties}
      className={kx("k-enter flex min-w-0 flex-col rounded-lg border border-line bg-sheet", props.className)}
    >
      <h2 className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4 text-ui font-medium text-fg-1">
        <Icon name={props.icon} className="text-fg-3" />
        <span className="flex-1 truncate">{props.title}</span>
        {props.action}
      </h2>
      <div className="flex min-h-0 flex-1 flex-col p-2">{props.children}</div>
    </section>
  );
}

function Empty({ children }: { children: string }) {
  return <p className="px-2 py-3 text-ui text-fg-3">{children}</p>;
}

function ThreadButton({ item, waiting, onSelect }: { item: RecentThread; waiting?: boolean; onSelect: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => item.thread.id && onSelect(item.thread.id)}
        className="k-press flex h-9 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-ui transition-colors duration-(--k-dur-instant) hover:bg-hover"
      >
        <Icon name={waiting ? "waiting" : "conversation"} className={waiting ? "text-waiting" : "text-fg-3"} />
        <span className="min-w-0 flex-1 truncate text-fg-1">{item.thread.label}</span>
        <span className="hidden max-w-[40%] shrink-0 truncate text-small text-fg-3 sm:inline">{item.project}</span>
        <span className="k-tnum w-10 shrink-0 text-right text-small text-fg-3">{item.thread.time}</span>
      </button>
    </li>
  );
}

function Overview(props: Parameters<typeof HomePage>[0]) {
  const { t, i18n } = useTranslation();
  const keys = { newConversation: useShortcutKeys("newSession"), palette: useShortcutKeys("commandPalette") };
  const threads = useMemo(() => flattenThreads(props.sections), [props.sections]);
  const waiting = threads.filter((item) => item.thread.id && props.waitingIds.has(item.thread.id));
  const recent = threads.filter((item) => !waiting.includes(item)).slice(0, 6);
  const projects = props.sections.flatMap((s) => s.repos).filter((r) => r.id);

  const limits = useUsageLimitsStore((s) => s.byEngine);
  const meters = Object.values(limits).flatMap((payload) =>
    meterWindows(payload).map((w) => ({ engine: payload.engine, window: w })),
  );

  // Today's spend: one read of Thock's own ledger when the Home opens.
  const [today, setToday] = useState<UsageRow[] | null>(null);
  useEffect(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    let alive = true;
    usageSummary({ fromMs: start.getTime(), toMs: Date.now(), groupBy: "engine" })
      .then((rows) => alive && setToday(rows))
      .catch(() => alive && setToday([]));
    return () => {
      alive = false;
    };
  }, []);
  const todayTotals = useMemo(() => {
    if (!today) return null;
    let usd = 0;
    let estimated = false;
    let turns = 0;
    for (const row of today) {
      const cost = rowCost(row);
      usd += cost.usd;
      estimated ||= cost.estimated;
      turns += row.turns;
    }
    return { usd, estimated, turns };
  }, [today]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" icon="newConversation" shortcut={keys.newConversation ?? undefined} onClick={props.onNewConversation}>
          {t("shell.newConversation")}
        </Button>
        <Button variant="secondary" size="lg" icon="search" shortcut={keys.palette ?? undefined} onClick={props.onOpenPalette}>
          {t("shell.search")}
        </Button>
        <Button variant="secondary" size="lg" icon="add" onClick={props.onAddProject}>
          {t("shell.addProject")}
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {waiting.length > 0 && (
            <Card order={0} title={t("shell.waitingForYou")} icon="waiting">
              <ul role="list">
                {waiting.map((item) => (
                  <ThreadButton key={item.thread.id} item={item} waiting onSelect={props.onSelectConversation} />
                ))}
              </ul>
            </Card>
          )}
          <Card order={1} title={t("home.recent")} icon="restore">
            {recent.length === 0 ? (
              <Empty>{t("shell.noConversations")}</Empty>
            ) : (
              <ul role="list">
                {recent.map((item) => (
                  <ThreadButton key={item.thread.id} item={item} onSelect={props.onSelectConversation} />
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card
            order={1}
            title={t("home.today")}
            icon="usage"
            action={
              <button type="button" onClick={props.onOpenUsage} className="cursor-pointer text-small text-accent-text hover:underline">
                {t("home.details")}
              </button>
            }
          >
            <div className="flex items-baseline gap-2 px-2 py-2">
              <span className="k-tnum text-hero text-fg-1">
                {todayTotals ? formatUsd(todayTotals.usd, todayTotals.estimated, i18n.language) : "…"}
              </span>
              {todayTotals && <span className="text-small text-fg-3">{t("home.turns", { count: todayTotals.turns })}</span>}
            </div>
          </Card>

          <Card order={2} title={t("home.limits")} icon="context">
            {meters.length === 0 ? (
              <Empty>{t("home.limitsEmpty")}</Empty>
            ) : (
              <ul role="list" className="flex flex-col gap-2 px-2 py-1">
                {meters.map(({ engine, window }) => {
                  const pct = effectivePercent(window, Date.now()) ?? 0;
                  return (
                    <li key={`${engine}-${window.id}`} className="flex flex-col gap-1">
                      <div className="flex justify-between text-small text-fg-2">
                        <span className="truncate">
                          {engine} · {windowLabel(window.id, t)}
                        </span>
                        <span className="k-tnum">{Math.round(pct)}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                        <div
                          className={kx("h-full rounded-full transition-[width] duration-(--k-dur-slow) ease-(--k-ease)", pct >= 85 ? "bg-error-solid" : pct >= 70 ? "bg-waiting-solid" : "bg-accent-solid")}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card order={3} title={t("shell.projects")} icon="project">
            {projects.length === 0 ? (
              <Empty>{t("home.noProjects")}</Empty>
            ) : (
              <ul role="list" className="flex flex-col">
                {projects.slice(0, 6).map((repo) => (
                  <li key={repo.id} className="flex h-8 items-center gap-2 px-2 text-ui text-fg-2">
                    <Icon name="project" className="text-fg-3" />
                    <span className="min-w-0 flex-1 truncate">{repo.label}</span>
                    <span className="k-tnum text-small text-fg-3">{repo.threads.length}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Example badge: these tabs show what the space will hold, not real data. */
function ExampleNote() {
  const { t } = useTranslation();
  return (
    <p className="flex items-center gap-2 rounded-md border border-dashed border-line px-3 py-2 text-small text-fg-3">
      <Icon name="warning" size="inline" />
      {t("home.exampleNote")}
    </p>
  );
}

const MOCK_ARTIFACTS: Array<{ title: string; kind: "html" | "react" | "svg" | "markdown"; project: string; when: string }> = [
  { title: "Dashboard vendite Q3", kind: "react", project: "analytics", when: "2h" },
  { title: "Diagramma architettura", kind: "svg", project: "thock", when: "ieri" },
  { title: "Landing page bozza", kind: "html", project: "sito", when: "3g" },
  { title: "Note di rilascio 0.4", kind: "markdown", project: "thock", when: "1s" },
];

function ArtifactsMock() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <ExampleNote />
      <ul role="list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {MOCK_ARTIFACTS.map((a) => (
          <li
            key={a.title}
            style={{ "--k-enter-delay": `${MOCK_ARTIFACTS.indexOf(a) * 40}ms` } as CSSProperties}
            className="k-enter flex flex-col overflow-hidden rounded-lg border border-line bg-sheet transition-[border-color,box-shadow] duration-(--k-dur-base) hover:border-line-strong hover:shadow-popover"
          >
            <div className="flex h-28 items-center justify-center border-b border-line bg-frame text-fg-3">
              <Icon name="artifact" size="empty" />
            </div>
            <div className="flex items-center gap-2 px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate text-ui font-medium text-fg-1">{a.title}</span>
              <Kbd>{a.kind}</Kbd>
            </div>
            <div className="flex justify-between px-3 pb-2.5 text-small text-fg-3">
              <span>{a.project}</span>
              <span>{a.when}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-small text-fg-3">{t("home.artifactsHint")}</p>
    </div>
  );
}

const MOCK_ACTIVITY: Array<{ icon: IconName; text: string; when: string }> = [
  { icon: "done", text: "Claude ha finito «Refactor del parser» in thock", when: "10m" },
  { icon: "commit", text: "Commit «fix: reset del contatore» su refactor/ui-rewrite", when: "40m" },
  { icon: "waiting", text: "Codex chiede il permesso di eseguire pnpm test", when: "1h" },
  { icon: "artifact", text: "Nuovo artifact «Dashboard vendite Q3»", when: "2h" },
  { icon: "error", text: "Gemini: limite raggiunto, riprova alle 14:30", when: "3h" },
];

function ActivityMock() {
  return (
    <div className="flex flex-col gap-4">
      <ExampleNote />
      <ol className="flex flex-col rounded-lg border border-line bg-sheet p-2">
        {MOCK_ACTIVITY.map((item) => (
          <li key={item.text} className="flex h-9 items-center gap-2 px-2 text-ui">
            <Icon name={item.icon} className="text-fg-3" />
            <span className="min-w-0 flex-1 truncate text-fg-1">{item.text}</span>
            <span className="k-tnum text-small text-fg-3">{item.when}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
