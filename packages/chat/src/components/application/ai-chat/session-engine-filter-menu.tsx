"use client";

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import ListFilter from "lucide-react/dist/esm/icons/list-filter";
import {
  Dropdown,
  DropdownDivider,
  DropdownGroup,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from "@thock/ui/components/base/dropdown/dropdown";
import { MENU_ITEM, MENU_ITEM_INTERACTIVE } from "@thock/ui/components/base/dropdown/menu-styles";
import { CheckboxGlyph } from "@thock/ui/components/base/checkbox/checkbox-glyph";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cx } from "@thock/ui/utils/cx";
import type { AiChatRepo } from "./sidebar-types";
import {
  engineDisplayName,
  engineSessionCounts,
  toggleFilterEngine,
  type SessionEngineFilter,
} from "./session-engine-filter";

/** One engine row: the row body toggles the checkbox; "Only" is a sibling
 *  button (no nested controls) revealed on hover / keyboard focus. */
function EngineFilterRow({
  engine,
  count,
  checked,
  locked,
  onToggle,
  onOnly,
}: {
  engine: string;
  count: number;
  checked: boolean;
  /** The last checked engine: unchecking it would hide every session. */
  locked: boolean;
  onToggle: () => void;
  /** Absent on a hidden engine with no sessions left: showing only it would
   *  leave nothing checked in the list. */
  onOnly?: () => void;
}) {
  const { t } = useTranslation();
  const name = engineDisplayName(engine);
  return (
    <div
      className={cx(
        MENU_ITEM,
        MENU_ITEM_INTERACTIVE,
        // The row div never takes focus itself: highlight it when either
        // button inside is keyboard-focused.
        "group/engine px-2 py-1.5 has-[:focus-visible]:bg-dropdown-item-hover-background",
      )}
    >
      <button
        type="button"
        aria-pressed={checked}
        aria-disabled={locked || undefined}
        title={locked ? t("chat.engineFilterKeepOne") : undefined}
        onClick={locked ? undefined : onToggle}
        className={cx(
          "flex min-w-0 flex-1 items-center gap-2 text-left outline-none",
          locked ? "cursor-not-allowed" : "cursor-pointer",
        )}
      >
        <CheckboxGlyph
          state={{
            isSelected: checked,
            isIndeterminate: false,
            isFocusVisible: false,
            isDisabled: locked,
            isHovered: false,
          }}
        />
        <EngineIcon engine={engine} size={14} className="size-3.5 shrink-0 text-foreground-icon-secondary" />
        <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{name}</span>
      </button>
      <span
        className={cx(
          "text-caption-2-medium text-text-tertiary",
          onOnly && "group-focus-within/engine:hidden group-hover/engine:hidden",
        )}
      >
        {count}
      </span>
      {onOnly && (
        <button
          type="button"
          onClick={onOnly}
          title={t("chat.engineFilterOnlyHint", { engine: name })}
          className="hidden shrink-0 cursor-pointer rounded-sm px-1 text-caption-2-medium text-button-ghost-foreground outline-none group-focus-within/engine:inline-flex group-hover/engine:inline-flex focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          {t("chat.engineFilterOnly")}
        </button>
      )}
    </div>
  );
}

/** Filter button + popover on the workspace header row: multi-select sessions
 *  by engine, and toggle "mixed by time / grouped by engine". Not rendered when
 *  only one engine has sessions and no filter is active (nothing to filter).
 *  When active it only tints the button + shows a dot; no extra sidebar space. */
export function SessionEngineFilterMenu({
  repos,
  filter,
  onHiddenChange,
  onGroupedChange,
}: {
  repos: readonly AiChatRepo[];
  filter: SessionEngineFilter;
  onHiddenChange: (hidden: readonly string[]) => void;
  onGroupedChange: (grouped: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const counts = useMemo(() => engineSessionCounts(repos, filter.hidden), [repos, filter.hidden]);
  const filtering = filter.hidden.length > 0;
  if (counts.length < 2 && !filtering && !filter.grouped) {
    // Close while hidden, or the popover would pop back open by itself the
    // next time a second engine brings the button back.
    if (open) setOpen(false);
    return null;
  }

  const available = counts.map((item) => item.engine);
  const shown = available.filter((engine) => !filter.hidden.includes(engine));
  const label = filtering
    ? t("chat.engineFilterActive", { engines: shown.map(engineDisplayName).join(", ") })
    : t("chat.engineFilter");
  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      {/* The trigger (react-aria Button) takes no title; the wrapper carries
          the hover tooltip listing the active engines. */}
      <span title={label} className="flex">
        <DropdownTrigger
          aria-label={label}
          className={cx(
            "relative flex size-7 items-center justify-center rounded-full transition-colors duration-150 hover:bg-background-tertiary-hover/55",
            filtering
              ? "text-button-ghost-foreground"
              : "text-foreground-icon-secondary hover:text-foreground-icon-primary",
          )}
        >
          <ListFilter className="size-4" aria-hidden />
          {filtering && (
            <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-current" />
          )}
        </DropdownTrigger>
      </span>
      <DropdownPopover
        aria-label={t("chat.engineFilter")}
        placement="bottom end"
        // Right-aligned under the button, so scale in from its top-right corner.
        className="data-[placement=bottom]:origin-top-right"
      >
        <DropdownGroup label={t("chat.engineFilterTitle")}>
          {counts.map(({ engine, count }) => {
            const checked = !filter.hidden.includes(engine);
            return (
              <EngineFilterRow
                key={engine}
                engine={engine}
                count={count}
                checked={checked}
                locked={checked && shown.length === 1}
                onToggle={() => onHiddenChange(toggleFilterEngine(filter.hidden, engine, available))}
                onOnly={
                  count > 0
                    ? () => onHiddenChange(available.filter((item) => item !== engine))
                    : undefined
                }
              />
            );
          })}
        </DropdownGroup>
        <DropdownDivider />
        <DropdownGroup label={t("chat.sessionLayout")}>
          <DropdownItem
            selected={!filter.grouped}
            className="px-2 py-1.5"
            onSelect={() => onGroupedChange(false)}
          >
            <span className="text-body-medium text-text-primary">{t("chat.sessionLayoutMixed")}</span>
          </DropdownItem>
          <DropdownItem
            selected={filter.grouped}
            className="px-2 py-1.5"
            onSelect={() => onGroupedChange(true)}
          >
            <span className="text-body-medium text-text-primary">{t("chat.sessionLayoutGrouped")}</span>
          </DropdownItem>
        </DropdownGroup>
        {filtering && (
          <>
            <DropdownDivider />
            <DropdownItem className="px-2 py-1.5" onSelect={() => onHiddenChange([])}>
              <span className="text-body-medium text-text-primary">{t("chat.clearEngineFilter")}</span>
            </DropdownItem>
          </>
        )}
      </DropdownPopover>
    </Dropdown>
  );
}
