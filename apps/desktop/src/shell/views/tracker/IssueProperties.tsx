import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Plus from "lucide-react/dist/esm/icons/plus";
import X from "lucide-react/dist/esm/icons/x";
import { ipc, type GithubChoices, type GithubIssue, type GithubRelationChange } from "@thock/ipc/ipc";
import { Button } from "@thock/ui/shadcn/button";
import { Progress } from "@thock/ui/shadcn/progress";
import { cn } from "@thock/ui/shadcn/utils";
import { errorKey } from "./errors";
import { customType, kindChoices, kindOf, kindUpdate, statusOf } from "./kind";
import { openDependents, type IssueIndex } from "./map";
import { Face, IssueRef, KindTag, KindTile, LabelDot, LabelTag, People, StatusIcon, StatusTag } from "./parts";
import { Picker, type PickerOption } from "./Picker";
import type { IssueEdit } from "./use-issue-edit";

/** One property: its name, then its value (a picker when it can change).
 *  Other issues go under the name, where their titles have room. */
function Property({ name, under, children }: { name: string; under?: boolean; children: ReactNode }) {
  return (
    <div className={under ? "mt-1.5 border-t pt-2" : "grid grid-cols-[84px_minmax(0,1fr)] items-start gap-2"}>
      <h4 className="py-1 text-sm leading-5 text-muted-foreground">{name}</h4>
      <div className={cn("flex min-w-0 flex-col items-start text-sm", under && "-mx-1.5")}>{children}</div>
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <span className="px-1.5 py-1 leading-5 text-muted-foreground">{children}</span>;

const toggled = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

/**
 * The issue's facts, each changed by clicking it. Without the gh login the
 * same values are shown as plain text.
 */
export function IssueProperties(props: {
  path: string;
  issue: GithubIssue;
  index: IssueIndex;
  canEdit: boolean;
  /** An issue not created yet: it has no status. */
  draft?: boolean;
  edit: IssueEdit;
  onOpen: (number: number) => void;
  onError: (key: string | null) => void;
}) {
  const { t } = useTranslation();
  const { issue, index, canEdit, edit } = props;
  const [choices, setChoices] = useState<GithubChoices | null>(null);
  const loadChoices = () => {
    if (choices) return;
    ipc
      .gitGithubChoices(props.path)
      .then(setChoices)
      .catch((e) => props.onError(errorKey(e)));
  };
  const status = statusOf(issue, index);
  const children = index.children.get(issue.number) ?? [];
  const unblocks = openDependents(issue.number, index);
  const refs = (numbers: number[]) =>
    numbers.map((n) => <IssueRef key={n} number={n} issue={index.byNumber.get(n)} withTitle onOpen={props.onOpen} />);

  /** Relations that can be taken away right where they are shown. */
  const removable = (numbers: number[], remove: (n: number) => void) =>
    numbers.map((n) => (
      <span key={n} className="flex w-full min-w-0 items-center">
        <span className="min-w-0 flex-1">
          <IssueRef number={n} issue={index.byNumber.get(n)} withTitle onOpen={props.onOpen} />
        </span>
        {canEdit && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 shrink-0 text-muted-foreground"
            disabled={edit.saving}
            title={t("views.tracker.unlink", { number: n })}
            aria-label={t("views.tracker.unlink", { number: n })}
            onClick={() => remove(n)}
          >
            <X />
          </Button>
        )}
      </span>
    ));

  /** Other issues, for the parent and dependency pickers: open ones first. */
  const others = useMemo<PickerOption[]>(
    () =>
      [...index.byNumber.values()]
        .filter((i) => i.number !== issue.number)
        .sort((a, b) => Number(a.closed) - Number(b.closed) || b.number - a.number)
        .map((i) => ({ value: String(i.number), label: `#${i.number} ${i.title}`, icon: <StatusIcon status={statusOf(i, index)} /> })),
    [index, issue.number],
  );
  const kinds = useMemo(() => (choices ? kindChoices(choices) : null), [choices]);
  const kindKey = (c: { type: string | null; label: { name: string } | null }) => (c.type ? `type:${c.type}` : `label:${c.label?.name}`);
  const currentKind = kinds?.find((c) => (issue.issueType ? c.type === issue.issueType : c.kind === kindOf(issue)));

  const relate = (kind: GithubRelationChange["kind"], other: number, patch: Partial<GithubIssue>) => void edit.relate({ kind, other }, patch);
  const toggleParent = (n: number) =>
    issue.parent === n ? relate("removeParent", n, { parent: null }) : relate("setParent", n, { parent: n });
  const toggleBlocker = (n: number) =>
    issue.blockedBy.includes(n)
      ? relate("removeBlocker", n, { blockedBy: issue.blockedBy.filter((b) => b !== n) })
      : relate("addBlocker", n, { blockedBy: [...issue.blockedBy, n] });

  const statusValue = <StatusTag status={status} />;
  const kindValue =
    kindOf(issue) === "other" && !customType(issue) ? <span className="text-muted-foreground">{t("views.tracker.noKind")}</span> : <KindTag issue={issue} />;
  const labelsValue =
    issue.labels.length > 0 ? (
      <span className="flex min-w-0 flex-wrap gap-1">
        {issue.labels.map((l) => (
          <LabelTag key={l.name} name={l.name} color={l.color} />
        ))}
      </span>
    ) : null;
  const peopleValue =
    issue.assignees.length > 0 ? (
      <span className="flex min-w-0 flex-col gap-1">
        {issue.assignees.map((login) => (
          <People key={login} logins={[login]} />
        ))}
      </span>
    ) : null;
  const add = (what: string) => (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <Plus aria-hidden className="size-4" />
      {what}
    </span>
  );
  const none = <Empty>{t("views.tracker.nothing")}</Empty>;
  const plain = (value: ReactNode) => (value ? <div className="min-w-0 max-w-full px-1.5 py-1">{value}</div> : none);

  return (
    <div className="flex flex-col gap-1.5">
      {!props.draft && <Property name={t("views.tracker.group.status")}>
        {canEdit ? (
          <Picker
            label={t("views.tracker.group.status")}
            options={[
              { value: "open", label: t("views.tracker.open"), icon: <StatusIcon status="ready" /> },
              { value: "closed", label: t("views.tracker.closed"), icon: <StatusIcon status="done" /> },
            ]}
            selected={[issue.closed ? "closed" : "open"]}
            disabled={edit.saving}
            note={t("views.tracker.statusHelp")}
            onPick={(v) => {
              const closed = v === "closed";
              if (closed !== issue.closed) void edit.update({ state: closed ? "closed" : "open" }, { closed });
            }}
          >
            {statusValue}
          </Picker>
        ) : (
          plain(statusValue)
        )}
      </Property>}

      <Property name={t("views.tracker.group.kind")}>
        {canEdit ? (
          <Picker
            label={t("views.tracker.group.kind")}
            options={
              kinds && [
                { value: "", label: t("views.tracker.noKind"), icon: <KindTile kind="other" /> },
                ...kinds.map((c) => ({
                  value: kindKey(c),
                  label: c.kind === "other" ? c.type! : t(`views.tracker.kind.${c.kind}`),
                  icon: <KindTile kind={c.kind} />,
                })),
              ]
            }
            selected={[currentKind ? kindKey(currentKind) : ""]}
            disabled={edit.saving}
            onOpen={loadChoices}
            onPick={(v) => {
              const change = kindUpdate(issue, kinds?.find((c) => kindKey(c) === v) ?? null);
              if (change) void edit.update(change.update, change.patch);
            }}
          >
            {kindValue}
          </Picker>
        ) : (
          plain(kindValue)
        )}
      </Property>

      <Property name={t("views.tracker.table.labels")}>
        {canEdit ? (
          <Picker
            label={t("views.tracker.table.labels")}
            multiple
            options={choices && choices.labels.map((l) => ({ value: l.name, label: l.name, icon: <LabelDot color={l.color} /> }))}
            selected={issue.labels.map((l) => l.name)}
            arrow={!!labelsValue}
            disabled={edit.saving}
            onOpen={loadChoices}
            onPick={(name) => {
              const labels = toggled(issue.labels.map((l) => l.name), name);
              const color = (n: string) => [...issue.labels, ...(choices?.labels ?? [])].find((l) => l.name === n)?.color ?? "";
              void edit.update({ labels }, { labels: labels.map((n) => ({ name: n, color: color(n) })) });
            }}
          >
            {labelsValue ?? add(t("views.tracker.addLabel"))}
          </Picker>
        ) : (
          plain(labelsValue)
        )}
      </Property>

      <Property name={t("views.tracker.table.assignees")}>
        {canEdit ? (
          <Picker
            label={t("views.tracker.table.assignees")}
            multiple
            options={choices && choices.people.map((login) => ({ value: login, label: login, icon: <Face login={login} /> }))}
            selected={issue.assignees}
            arrow={!!peopleValue}
            disabled={edit.saving}
            onOpen={loadChoices}
            onPick={(login) => {
              const assignees = toggled(issue.assignees, login);
              void edit.update({ assignees }, { assignees });
            }}
          >
            {peopleValue ?? add(t("views.tracker.assign"))}
          </Picker>
        ) : (
          plain(peopleValue)
        )}
      </Property>

      <Property under name={t("views.tracker.parent")}>
        {issue.parent !== null && removable([issue.parent], toggleParent)}
        {canEdit ? (
          <Picker
            label={t("views.tracker.parent")}
            options={others}
            selected={issue.parent !== null ? [String(issue.parent)] : []}
            disabled={edit.saving}
            arrow={false}
            onPick={(v) => toggleParent(Number(v))}
          >
            {add(t(issue.parent !== null ? "views.tracker.changeParent" : "views.tracker.addParent"))}
          </Picker>
        ) : (
          issue.parent === null && none
        )}
      </Property>

      <Property under name={t("views.tracker.waitsOn")}>
        {removable(issue.blockedBy, toggleBlocker)}
        {canEdit ? (
          <Picker
            label={t("views.tracker.waitsOn")}
            multiple
            options={others}
            selected={issue.blockedBy.map(String)}
            arrow={false}
            disabled={edit.saving}
            onPick={(v) => toggleBlocker(Number(v))}
          >
            {add(t("views.tracker.addBlocker"))}
          </Picker>
        ) : (
          issue.blockedBy.length === 0 && none
        )}
      </Property>

      {unblocks.length > 0 && <Property under name={t("views.tracker.unblocks")}>{refs(unblocks)}</Property>}

      {issue.subTotal > 0 && (
        <section className="mt-2 flex flex-col items-start gap-1 border-t pt-3 text-sm">
          <h4 className="text-muted-foreground">{t("views.tracker.subIssues", { done: issue.subDone, total: issue.subTotal })}</h4>
          <Progress value={(issue.subDone / issue.subTotal) * 100} className="mb-1 h-1.5" aria-label={t("views.tracker.progress")} />
          {refs(children.map((c) => c.number))}
        </section>
      )}
    </div>
  );
}
