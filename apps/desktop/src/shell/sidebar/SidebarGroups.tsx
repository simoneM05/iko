import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import type { ReactNode } from "react";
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
