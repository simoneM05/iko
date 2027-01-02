import { useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@thock/ipc/errors";
import { relativeTime } from "@thock/i18n/relative-time";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { openMenu } from "@thock/ui/components/menu-host";
import Trash2 from "@thock/ui/icons/trash-2";
import { Item, ItemTitle } from "@thock/ui/kit/item";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { TreeChevron } from "@thock/ui/kit/tree";
import { reportActionError } from "@thock/workbench/session";
import { useGitStore } from "../store";
import { AuthorAvatar } from "./AuthorAvatar";
import type { Listed } from "./GitPage";
import { during, useDoing } from "./moves";
import { LABEL, LineRow, NEST, Row, Spinner } from "./page-rows";

interface RowProps {
  one: Listed;
  named: boolean;
  opened: boolean;
  landed: boolean;
  onOpen: () => void;
}

/** A branch that is only on the remote: under its name, who made it. */
export function OtherRow({ one: { data, branch, project, key }, named, opened, landed, onOpen }: RowProps) {
  const { t } = useTranslation();
  const doing = useDoing((s) => s[key]);
  const { tip } = branch;
  if (!tip) return null;
  const name = branch.name.slice("origin/".length);
  return (
    <Row label={name} title={[name, tip.author, project].join("\n")} tone="text-fg-1" moves={key} landed={landed} opened={opened} onOpen={onOpen} entries={() => data.commands.remoteEntries(name, tip)}
      facts={<span className="flex min-w-0 items-center gap-1.5 text-fg-3"><AuthorAvatar name={tip.author} email={tip.email} size={15} /><span className="truncate">{[tip.author, named && project].filter(Boolean).join(", ")}</span></span>}
      end={doing ? <>{t(`gitPanel.doing.${doing}`)}<Spinner /></> : relativeTime(tip.authoredAt)} />
  );
}

/** The merged branches are over: one row for all, and their names unfold
 *  under it. They are deleted from the menu of the row, all or one. */
export function Merged({ all, named, isOpen, landed, onOpen }: {
  all: readonly Listed[];
  named: boolean;
  isOpen: (one: Listed) => boolean;
  landed: ReadonlySet<string>;
  onOpen: (one: Listed) => void;
}) {
  const { t } = useTranslation();
  const [unfolded, setUnfolded] = useState(false);
  const [asking, setAsking] = useState(false);
  const doing = useDoing((s) => all.some((one) => s[one.key]));
  // One that is in a folder cannot go.
  const free = all.filter((one) => !one.branch.path);
  const title = t("gitPanel.mergedCount", { count: all.length });
  const entries = [{ id: "delete", label: t("gitPanel.deleteMerged", { count: free.length }), icon: <Trash2 aria-hidden className="size-4" />, danger: true, disabled: doing || free.length === 0, onSelect: () => setAsking(true) }];
  const arrived = all.some((one) => landed.has(one.key));
  const clean = async () => {
    setAsking(false);
    try {
      await Promise.all(free.map((one) => during(one.key, "deleteBranch", () => useGitStore.getState().deleteBranch(one.data.home, one.branch.name))));
    } catch (error) {
      reportActionError(errorText(error));
    }
  };
  return (
    <section aria-label={t("gitPanel.step.merged")} data-branch={all.map((one) => one.key).join("\n")}>
      <Item data-git-row tone="quiet" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)} onContextMenu={(event: MouseEvent) => openMenu(event, title, entries)} className={kx("h-8 cursor-pointer", arrived && "k-row-flash")}>
        <Icon name="done" className="size-[13px] shrink-0 text-panel-dim" />
        <ItemTitle className={LABEL}>{title}</ItemTitle>
        {doing ? <span className="flex items-center gap-1.5 text-[length:var(--k-text-row)]">{t("gitPanel.doing.deleteBranch")}<Spinner /></span> : <TreeChevron open={unfolded} />}
      </Item>
      {unfolded && (
        <ul className={NEST}>
          {all.map((one) => (
            <LineRow key={one.key} label={one.branch.name} end={named ? one.project : one.branch.tip && relativeTime(one.branch.tip.authoredAt)} opened={isOpen(one)} entries={() => one.data.commands.branchEntries(one.branch)} onOpen={() => onOpen(one)} />
          ))}
        </ul>
      )}
      {asking && <ConfirmDialog danger message={t("gitPanel.deleteMergedAll", { count: free.length, names: free.map((one) => one.branch.name).join(", ") })} onConfirm={() => void clean()} onCancel={() => setAsking(false)} />}
    </section>
  );
}
