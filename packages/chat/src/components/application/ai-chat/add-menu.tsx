"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import Plus from "@thock/ui/icons/plus";
import Folder from "@thock/ui/icons/folder";
import Paperclip from "@thock/ui/icons/paperclip";
import Sparkles from "@thock/ui/icons/sparkles";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover, GlassRow } from "@thock/ui/components/base/dropdown/glass-menu";
import { cx } from "@thock/ui/utils/cx";

/**
 * The composer's plus button: files (onPickFiles), folders (onPickFolders) and
 * skills, which opens the composer's `/` picker (onPickSkills). Files and
 * folders are two rows because the system's window picks one or the other.
 * A row without its action is disabled.
 */
export function AddMenu({
  disabled = false,
  disabledReason,
  onPickFiles,
  onPickFolders,
  onPickSkills,
}: {
  disabled?: boolean;
  disabledReason?: string;
  /** "Files" row: opens the native multi-file picker. */
  onPickFiles?: () => void;
  /** "Folders" row: opens the native folder picker. */
  onPickFolders?: () => void;
  /** "Skills" row: focuses the composer and opens the `/` command picker. */
  onPickSkills?: () => void;
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);

  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <span title={disabled ? disabledReason : undefined}>
        <DropdownTrigger
          aria-label={t("chat.attach")}
          disabled={disabled}
          className={cx(
            "flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-(--k-dur-fast) hover:bg-(--k-tray-hover) hover:text-foreground data-[state=open]:bg-(--k-tray-hover) data-[state=open]:text-foreground",
            disabled && "cursor-not-allowed opacity-40",
          )}
        >
          <Plus
            className={cx("size-[18px] transition-transform duration-200 ease", isOpen && "rotate-45")}
            aria-hidden
          />
        </DropdownTrigger>
      </span>

      <GlassPopover aria-label={t("chat.attach")} placement="top start">
        <GlassRow disabled={!onPickFiles} onClick={onPickFiles && run(onPickFiles)}>
          <Paperclip className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{t("chat.addFiles")}</span>
        </GlassRow>
        <GlassRow disabled={!onPickFolders} onClick={onPickFolders && run(onPickFolders)}>
          <Folder className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{t("chat.addFolders")}</span>
        </GlassRow>
        <GlassRow disabled={!onPickSkills} onClick={onPickSkills && run(onPickSkills)}>
          <Sparkles className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t("chat.addSkills")}</span>
          <span aria-hidden className="text-muted-foreground">/</span>
        </GlassRow>
      </GlassPopover>
    </Dropdown>
  );
}
