"use client";

import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "lucide-react/dist/esm/icons/check";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import FolderSymlink from "lucide-react/dist/esm/icons/folder-symlink";
import { Dropdown, DropdownPopover, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { cx } from "@thock/ui/utils/cx";

/**
 * Board UI → "ai_chat" dropdowns (nodes 4035:6313 / 4035:6925), adapted to
 * live data. On the shared Dropdown (shadcn/ui popover);
 * contents are props-driven:
 * - ProjectFolderMenu — workspace picker opened from the status bar.
 */

/* ---------------------------------------------------------- project folders */

/** Status-bar trigger + workspace popover (Figma node 4035:6313). */
export function ProjectFolderMenu({
  folders,
  selectedName,
  onSelect,
}: {
  /** Workspace folder display names, e.g. "thock". */
  folders: string[];
  selectedName?: string;
  /** Receives the index into `folders`, not the name: duplicate display
   *  names (identical aliases or folder basenames) must still resolve to
   *  the entry the user actually clicked. */
  onSelect?: (index: number) => void;
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);

  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger
        className="flex max-w-full min-w-0 cursor-pointer items-center gap-1 overflow-hidden rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        <FolderSymlink className="size-3.5 shrink-0 text-foreground-icon-tertiary" aria-hidden />
        <span className="flex min-w-0 items-center overflow-hidden">
          <span
            title={selectedName}
            className="min-w-0 truncate text-caption-1-regular text-text-tertiary"
          >
            {selectedName ?? t("chat.noProjectSelected")}
          </span>
          <ChevronDown
            className={cx(
              "size-3.5 shrink-0 text-foreground-icon-tertiary transition-transform duration-200 ease",
              isOpen && "rotate-180",
            )}
            aria-hidden
          />
        </span>
      </DropdownTrigger>

      <DropdownPopover aria-label={t("chat.workspaces")} placement="top start" offset={8} className="w-[266px]">
          <div className="flex w-full flex-col gap-1.5 pt-1">
            <span className="pl-2 text-body-medium text-text-secondary">
              {t("chat.workspaces")}
            </span>
            <div className="flex max-h-64 w-full flex-col gap-1 overflow-y-auto">
              {folders.map((folder, index) => (
                <PlainButton
                  key={index}
                  aria-pressed={folder === selectedName}
                  onClick={() => {
                    onSelect?.(index);
                    setOpen(false);
                  }}
                  className={cx(
                    "flex w-full cursor-pointer items-center gap-2 rounded-2lg p-2 outline-none transition-colors",
                    folder === selectedName
                      ? "bg-background-primary-hover"
                      : "hover:bg-background-primary-hover focus-visible:bg-background-primary-hover",
                  )}
                >
                  <FolderSymlink
                    className="size-5 shrink-0 text-foreground-icon-secondary"
                    aria-hidden
                  />
                  <span className="truncate text-body-medium whitespace-nowrap text-text-primary">
                    {folder}
                  </span>
                  {folder === selectedName && (
                    <Check
                      className="ml-auto size-4 shrink-0 text-foreground-icon-secondary"
                      aria-hidden
                    />
                  )}
                </PlainButton>
              ))}
            </div>
          </div>
        </DropdownPopover>
    </Dropdown>
  );
}
