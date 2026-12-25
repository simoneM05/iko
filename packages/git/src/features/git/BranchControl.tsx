import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Plus from "lucide-react/dist/esm/icons/plus";
import Search from "lucide-react/dist/esm/icons/search";
import {
  Dropdown,
  DropdownDivider,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from "@thock/ui/components/base/dropdown/dropdown";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { type BranchInfo } from "@thock/ipc";
import { useGitStore } from "./store";

interface BranchControlProps {
  workspacePath: string;
  branch: string | undefined;
  branches: BranchInfo[] | undefined;
  /** A branch is being created. */
  busy: boolean;
  run: (key: string, action: () => Promise<unknown>) => void;
  creating: boolean;
  onCreatingChange: (creating: boolean) => void;
  /** Its button heads a glass panel instead of being a chip in the git bar. */
  heading?: boolean;
}

/** The branch a commit goes to: names it, switches it, makes a new one. */
export function BranchControl({ workspacePath, branch, branches, busy, run, creating, onCreatingChange, heading }: BranchControlProps) {
  const [name, setName] = useState("");
  const done = () => {
    onCreatingChange(false);
    setName("");
  };
  if (!creating) {
    return <BranchPicker workspacePath={workspacePath} branch={branch} branches={branches} run={run} onCreateBranch={() => onCreatingChange(true)} heading={heading} />;
  }
  return (
    <NewBranchForm
      name={name}
      busy={busy}
      onNameChange={setName}
      onSubmit={(next) =>
        run("createBranch", async () => {
          await useGitStore.getState().createBranch(workspacePath, next);
          done();
        })
      }
      onCancel={done}
    />
  );
}

/** Branch trigger + searchable popover + the "new branch" entry. */
function BranchPicker({
  workspacePath,
  branch,
  branches,
  run,
  onCreateBranch,
  heading = false,
}: {
  workspacePath: string;
  branch: string | undefined;
  branches: BranchInfo[] | undefined;
  run: (key: string, action: () => Promise<unknown>) => void;
  onCreateBranch: () => void;
  heading?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  // Stale filter text must not survive into the next open.
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const filteredBranches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (branches ?? []).filter(
      (b) => q.length === 0 || b.name.toLowerCase().includes(q),
    );
  }, [branches, query]);

  return (
    <Dropdown
      isOpen={open}
      onOpenChange={(next) => {
        setOpen(next);
        // The cached list goes stale when branches change outside the
        // app (CLI checkout/switch); reload on every open.
        if (next) void useGitStore.getState().loadBranches(workspacePath);
      }}
    >
      {/* Branch chip. Typography sits on the inner spans: the trigger's
          class merge does not know the kit's text-* sizes. */}
      <DropdownTrigger
        aria-label={t("git.branch")}
        className={kx(
          "flex min-w-0 items-center text-fg-1",
          heading ? "h-7.5 gap-1.5 rounded-lg px-2 hover:bg-(--k-glass-hover)" : "h-6 gap-1 rounded-md px-1.5 hover:bg-hover",
        )}
      >
        <Icon name="branch" size="inline" className="text-fg-3" />
        <span className={kx("truncate", heading ? "text-[13.5px] font-medium" : "font-code text-small")}>{branch ?? "…"}</span>
        <Icon name="collapse" size="inline" className="text-fg-3" />
      </DropdownTrigger>
      <DropdownPopover aria-label={t("git.branch")} placement="bottom start" className="max-h-80!">
        {/* Single scroller: the popover itself, capped at 320px
            (the popover's viewport clamp would otherwise let it
            grow to nearly full-window height, so the cap needs the
            important modifier to win). Search and the new-branch footer
            pin via sticky; the rows scroll between them. An inner
            max-h scroll div nested badly here — in short windows the
            clamped popover clipped the inner list and its scrollbar,
            leaving the lower branches unreachable. */}
        <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-popover p-1">
          <div className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-control px-2 focus-within:border-accent-solid">
            <Search aria-hidden className="size-3.5 shrink-0 text-fg-3" />
            <input
              data-autofocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("git.searchBranches")}
              className="min-w-0 flex-1 bg-transparent text-ui text-fg-1 outline-none placeholder:text-fg-3"
            />
          </div>
        </div>
        {filteredBranches.map((b) => (
          <DropdownItem
            key={b.name}
            selected={b.name === branch}
            className="px-2 py-1.5"
            onSelect={() => {
              setOpen(false);
              // "Current" must come from the same source as the trigger
              // label (status.branch): the cached list's isCurrent lags
              // behind external checkouts and would no-op the click.
              if (b.name !== branch) {
                run("checkout", () =>
                  useGitStore.getState().checkout(workspacePath, b.name),
                );
              }
            }}
          >
            <span className="truncate font-code text-small text-fg-1">{b.name}</span>
            {b.isRemote && (
              <span className="ml-auto shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-caption text-fg-3">
                {t("git.remoteBranch")}
              </span>
            )}
          </DropdownItem>
        ))}
        {filteredBranches.length === 0 && (
          <span className="px-2 py-1.5 text-ui text-fg-3">{t("git.noMatchingBranches")}</span>
        )}
        <div className="sticky -bottom-2.5 z-10 -mx-2.5 -mb-2.5 bg-popover px-2.5 pb-2.5">
          <DropdownDivider />
          <DropdownItem className="px-2 py-1.5" onSelect={() => {
            setOpen(false);
            onCreateBranch();
          }}>
            <Plus aria-hidden className="size-3.5 text-fg-2" />
            <span className="text-ui text-fg-1">{t("git.newBranch")}</span>
          </DropdownItem>
        </div>
      </DropdownPopover>
    </Dropdown>
  );
}

/** Takes the place of what opened it while a new branch is named. */
export function NewBranchForm({
  name,
  busy,
  onNameChange,
  onSubmit,
  onCancel,
}: {
  name: string;
  busy: boolean;
  onNameChange: (name: string) => void;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the name field as the form appears (autoFocus would move focus on
  // load, which the a11y rules reject).
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (trimmed.length === 0 || busy) return;
        onSubmit(trimmed);
      }}
    >
      <input
        ref={inputRef}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        placeholder={t("git.branchNamePlaceholder")}
        className={kx(
          "h-7 min-w-0 flex-1 rounded-md border border-line bg-control px-2",
          "font-code text-small text-fg-1 placeholder:font-sans placeholder:text-fg-3",
          "outline-none focus:border-accent-solid",
        )}
      />
      <Button size="md" variant="primary" type="submit" disabled={name.trim().length === 0 || busy}>
        {t("common.confirm")}
      </Button>
      <Button size="md" variant="ghost" onClick={onCancel}>
        {t("common.cancel")}
      </Button>
    </form>
  );
}
