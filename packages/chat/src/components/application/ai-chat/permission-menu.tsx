"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { IconType } from "@thock/ui/icons/icon";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import {
  GlassDivider,
  GlassPopover,
  GlassRow,
  GlassSide,
} from "@thock/ui/components/base/dropdown/glass-menu";
import { cx } from "@thock/ui/utils/cx";
import { COMPOSER_PERMISSIONS } from "./composer-permissions";
import { TRAY_BUTTON } from "./tray-styles";

/**
 * How free the agent is, in the tray under the composer: an icon alone, with
 * its name only for the mode that checks nothing. The list holds icon and
 * name; what a mode does shows beside it, for the row pointed at.
 */

export type ComposerPermission = "auto" | "manual" | "acceptEdits" | "plan" | "dontAsk" | "bypass";

export interface ComposerPermissionOption {
  id: ComposerPermission;
  /** i18n keys under `chat.` for label and description. */
  labelKey: string;
  descriptionKey: string;
  icon: IconType;
  /** Only some engines have it: hidden, not greyed out, for the others. */
  optional?: boolean;
  /** Runs without any check. */
  danger?: boolean;
}

export interface PermissionMenuProps {
  /** Controlled mode. Left out, the picker keeps its own selection. */
  value?: ComposerPermission;
  defaultValue?: ComposerPermission;
  onChange?: (permission: ComposerPermission) => void;
  /** Modes the active engine actually honors (from EngineInfo.permissions);
   * omitted = all modes selectable. Unsupported modes render disabled rather
   * than silently sending a different mode to the CLI; `optional` ones are
   * left out. */
  supported?: string[];
}

export function PermissionMenu({ value, defaultValue = "auto", onChange, supported }: PermissionMenuProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [internal, setInternal] = useState<ComposerPermission>(defaultValue);
  const [pointed, setPointed] = useState<{ option: ComposerPermissionOption; row: HTMLElement } | null>(null);
  const selected = value ?? internal;
  const current =
    COMPOSER_PERMISSIONS.find((option) => option.id === selected) ??
    COMPOSER_PERMISSIONS.find((option) => option.id === "auto")!;
  const CurrentIcon = current.icon;
  const label = t("chat.permissionLabel", { label: t(`chat.${current.labelKey}`) });
  const isSupported = (option: ComposerPermissionOption) => !supported || supported.includes(option.id);

  const changeOpen = (open: boolean) => {
    setIsOpen(open);
    setPointed(null);
  };
  const select = (next: ComposerPermission) => {
    setInternal(next);
    onChange?.(next);
    changeOpen(false);
  };

  return (
    <Dropdown isOpen={isOpen} onOpenChange={changeOpen}>
      <DropdownTrigger
        aria-label={label}
        title={isOpen ? undefined : label}
        className={cx(TRAY_BUTTON, "shrink-0", current.danger && "text-(--k-out) hover:text-(--k-out) data-[state=open]:text-(--k-out)")}
      >
        <CurrentIcon className="size-4 shrink-0" aria-hidden />
        {current.danger && <span className="whitespace-nowrap">{t(`chat.${current.labelKey}`)}</span>}
      </DropdownTrigger>

      <GlassPopover
        aria-label={t("chat.permissions")}
        placement="top start"
        side={pointed && (
          <GlassSide prefer="right" width={216} anchor={pointed.row} role="tooltip" className="p-3">
            {t(`chat.${pointed.option.descriptionKey}`)}
            {!isSupported(pointed.option) && (
              <div className="mt-1 text-muted-foreground">{t("chat.permissionUnsupported")}</div>
            )}
          </GlassSide>
        )}
      >
        <div role="radiogroup" aria-label={t("chat.permissions")} className="flex flex-col">
          {COMPOSER_PERMISSIONS.filter((option) => !option.optional || isSupported(option)).map((option) => {
            const Icon = option.icon;
            const disabled = !isSupported(option);
            const point = (event: { currentTarget: HTMLElement }) =>
              setPointed({ option, row: event.currentTarget });
            return (
              <div key={option.id} className="contents">
                {option.danger && <GlassDivider />}
                <GlassRow
                  role="radio"
                  checked={option.id === selected}
                  aria-checked={option.id === selected}
                  aria-disabled={disabled || undefined}
                  aria-description={t(`chat.${option.descriptionKey}`)}
                  onMouseEnter={point}
                  onFocus={point}
                  onClick={() => !disabled && select(option.id)}
                  className={cx(option.danger && "text-(--k-out)")}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{t(`chat.${option.labelKey}`)}</span>
                </GlassRow>
              </div>
            );
          })}
        </div>
      </GlassPopover>
    </Dropdown>
  );
}
