import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection, AiChatThread } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { engineDisplayName } from "@thock/chat/components/application/ai-chat/session-engine-filter";
import {
  effectivePercent,
  formatResetTime,
  meterWindows,
  useUsageLimitsStore,
  windowLabel,
} from "@thock/chat/features/chat/usage-limits";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import type { IconName } from "@thock/ui/kit/icons";
import { Icon, kx } from "@thock/ui/kit/primitives";

/** Views the sheet can show instead of a conversation (AppShell). */
export type ShellView = "conversation" | "home" | "wip" | "tasks" | "tracker" | "artifacts";

/** The views in the sidebar, open or folded, in order: view, icon, label. */
export const VIEWS = [
  ["home", "home", "shell.home"],
  ["wip", "wip", "shell.wip"],
  ["tasks", "tasks", "shell.tasks"],
  ["tracker", "tracker", "shell.tracker"],
  ["artifacts", "artifact", "shell.artifacts"],
] as const satisfies readonly (readonly [Exclude<ShellView, "conversation">, IconName, string])[];

/** Small group title, shadcn sidebar style (SidebarGroupLabel). */
export function GroupLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-1 pr-1 pl-2 text-small font-medium text-fg-3">
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {action}
    </div>
  );
}

/** One navigation row (SidebarMenuButton). */
export function NavItem(props: {
  icon: IconName;
  label: string;
  active?: boolean;
  badge?: ReactNode;
  onClick: () => void;
}) {
  return (
    <PlainButton
      data-nav-row="nav"
      aria-current={props.active ? "page" : undefined}
      onClick={props.onClick}
      className={kx(
        "k-press group flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-ui transition-colors duration-(--k-dur-instant)",
        props.active ? "bg-selected font-medium text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
      )}
    >
      <Icon name={props.icon} className={props.active ? undefined : "text-fg-3 group-hover:text-fg-1"} />
      <span className="min-w-0 flex-1 truncate text-left">{props.label}</span>
      {props.badge}
    </PlainButton>
  );
}

/** Two thin bars (5h, 7d) for one engine, from what its CLI reported. */
function LimitBars({ engine }: { engine: string }) {
  const { t, i18n } = useTranslation();
  const payload = useUsageLimitsStore((s) => s.byEngine[engine]);
  const windows = meterWindows(payload);
  if (windows.length === 0) return null;
  const now = Date.now();
  const title = windows
    .map((w) => {
      const pct = Math.round(effectivePercent(w, now) ?? 0);
      const reset = formatResetTime(w.resetsAt, now, i18n.language, t);
      return `${windowLabel(w.id, t)}: ${pct}%${reset ? ` · ${reset}` : ""}`;
    })
    .join("\n");
  return (
    <span className="flex shrink-0 items-center gap-1" title={title} aria-label={title.replace(/\n/g, ", ")}>
      {windows.map((w) => {
        const pct = Math.min(100, effectivePercent(w, now) ?? 0);
        return (
          <span key={w.id} className="h-1.5 w-6 overflow-hidden rounded-full bg-hover">
            <span
              className={kx("block h-full rounded-full transition-[width] duration-(--k-dur-slow)", pct >= 85 ? "bg-error" : "bg-fg-3")}
              style={{ width: `${pct}%` }}
            />
          </span>
        );
      })}
    </span>
  );
}

/** Engines that matter in the sidebar: the ones with conversations, plus
 *  any that reported limits. */
export function useSidebarEngines(sections: AiChatRepoSection[]): string[] {
  const limits = useUsageLimitsStore((s) => s.byEngine);
  const set = new Set<string>(Object.keys(limits));
  for (const section of sections) {
    for (const repo of section.repos) {
      for (const th of repo.threads) if (th.engine) set.add(th.engine);
      for (const wt of repo.worktrees ?? []) for (const th of wt.threads) if (th.engine) set.add(th.engine);
    }
  }
  return [...set].sort((a, b) => engineDisplayName(a).localeCompare(engineDisplayName(b)));
}

/** "Limiti" group: one row per AI with its icon and plan bars. */
export function EngineLimitsGroup({ engines }: { engines: string[] }) {
  const { t } = useTranslation();
  const limits = useUsageLimitsStore((s) => s.byEngine);
  const withLimits = engines.filter((e) => limits[e]);
  // No group until a CLI has reported limits: an empty hint in the middle
  // of the list is noise (Home explains it).
  if (withLimits.length === 0) return null;
  return (
    <section aria-label={t("shell.groups.limits")} className="mb-4">
      <GroupLabel>{t("shell.groups.limits")}</GroupLabel>
        <ul role="list">
          {withLimits.map((engine) => (
            <li key={engine} className="flex h-8 items-center gap-2 px-2 text-ui text-fg-2">
              <EngineIcon engine={engine as never} size={14} />
              <span className="min-w-0 flex-1 truncate">{engineDisplayName(engine)}</span>
              <LimitBars engine={engine} />
            </li>
          ))}
        </ul>
    </section>
  );
}

export interface EngineThread {
  thread: AiChatThread;
  project: string;
}

/** Conversations grouped by AI, each group headed by its icon, name and
 *  plan bars. Row rendering is left to the caller (same rows as projects). */
export function threadsByEngine(sections: AiChatRepoSection[]): Map<string, EngineThread[]> {
  const out = new Map<string, EngineThread[]>();
  const add = (thread: AiChatThread, project: string) => {
    const engine = thread.engine ?? "unknown";
    const list = out.get(engine) ?? [];
    list.push({ thread, project });
    out.set(engine, list);
  };
  for (const section of sections) {
    for (const repo of section.repos) {
      for (const th of repo.threads) add(th, repo.label);
      for (const wt of repo.worktrees ?? []) for (const th of wt.threads) add(th, wt.label);
    }
  }
  return out;
}

export function EngineHeader({ engine }: { engine: string }) {
  return (
    <div className="flex h-8 items-center gap-2 px-2 text-ui font-medium text-fg-1">
      <EngineIcon engine={engine as never} size={14} />
      <span className="min-w-0 flex-1 truncate">{engine === "unknown" ? "—" : engineDisplayName(engine)}</span>
      <LimitBars engine={engine} />
    </div>
  );
}
