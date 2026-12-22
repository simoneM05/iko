"use client";

import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { LucideIcon } from "lucide-react";
import { Dropdown, DropdownPopover, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { cx } from "@thock/ui/utils/cx";
import { COMPOSER_PERMISSIONS } from "./composer-permissions";

/**
 * Ported from Board UI → "new composer with permissions dropdown" (node
 * 4430:12203), the `PermissionMenu` of composer-panel. Only this control was
 * ported — the composer itself stays the single-line pill in
 * ai-chat-composer.tsx.
 *
 * A pill trigger that only paints its surface on hover, press, or while its
 * menu is open, and a 323px panel with the permission modes that opens
 * upward like the add and model menus. Auto is the default. Text is localized
 * (chat.permission*); selection is component-local until a backend permission
 * concept exists — the host can already observe/control it via the props.
 */

export type ComposerPermission = "auto" | "manual" | "acceptEdits" | "plan" | "dontAsk" | "bypass";

export interface ComposerPermissionOption {
  id: ComposerPermission;
  /** i18n keys under `chat.` for label and description. */
  labelKey: string;
  descriptionKey: string;
  icon: LucideIcon;
  /** Figma draws the branch and route glyphs mirrored on the vertical axis. */
  flip?: boolean;
  /** Only some engines have it: hidden, not greyed out, for the others. */
  optional?: boolean;
}

/* Non-modal like every other composer menu: React Aria's popovers lock page
 * scroll by default, and the reflow that causes shunts sticky layout the
 * moment a menu opens. Non-modal also switches off React Aria's outside-press
 * dismissal, so the menu restores it with useDismissOnOutsidePress, the same
 * fix as Select and Dropdown. */

export interface PermissionMenuProps {
  /** Controlled mode. Left out, the picker keeps its own selection. */
  value?: ComposerPermission;
  defaultValue?: ComposerPermission;
  onChange?: (permission: ComposerPermission) => void;
  /** Where the header's "Learn more" link goes; the link renders only when a
   *  href or handler is provided (the app has no permission docs target yet). */
  learnMoreHref?: string;
  onLearnMore?: () => void;
  /** Modes the active engine actually honors (from EngineInfo.permissions);
   * omitted = all modes selectable. Unsupported modes render disabled rather
   * than silently sending a different mode to the CLI; `optional` ones are
   * left out. */
  supported?: string[];
  className?: string;
}

export function PermissionMenu({
  value,
  defaultValue = "auto",
  onChange,
  learnMoreHref,
  onLearnMore,
  supported,
  className,
}: PermissionMenuProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [internal, setInternal] = useState<ComposerPermission>(defaultValue);
  const selected = value ?? internal;
  const current =
    COMPOSER_PERMISSIONS.find((option) => option.id === selected) ?? COMPOSER_PERMISSIONS[0];
  const CurrentIcon = current.icon;

  const select = (next: ComposerPermission) => {
    setInternal(next);
    onChange?.(next);
    setIsOpen(false);
  };

  return (
    <Dropdown
      isOpen={isOpen}
      onOpenChange={setIsOpen}
    >
      <DropdownTrigger
        aria-label={t("chat.permissionLabel", { label: t(`chat.${current.labelKey}`) })}
        className={cx(
          "flex h-[30px] shrink-0 items-center gap-1 rounded-full py-[5px] pr-2.5 pl-2 transition-colors duration-150 ease hover:bg-background-primary-hover",
          isOpen && "bg-background-primary-hover",
          className,
        )}
      >
        <CurrentIcon
          className={cx(
            "size-4 shrink-0 text-foreground-icon-secondary",
            current.flip && "-scale-y-100",
          )}
          aria-hidden
        />
        {/* Icon-only below md (aria-label on the trigger carries the mode);
            keeps the composer toolbar within narrow widths. */}
        <span className="text-body-medium whitespace-nowrap text-text-secondary @max-lg/composer:hidden">
          {t(`chat.${current.labelKey}`)}
        </span>
      </DropdownTrigger>

      <DropdownPopover aria-label={t("chat.permissions")} placement="top start" offset={8} className="w-[323px] gap-1.5 pt-1">
          <div className="flex items-center gap-2.5 px-2 text-body-medium text-text-tertiary">
            <span className="min-w-0 flex-1">{t("chat.permissions")}</span>
            {(learnMoreHref || onLearnMore) &&
              (learnMoreHref ? (
                <a
                  href={learnMoreHref}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-body-medium text-text-tertiary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  {t("chat.permissionLearnMore")}
                </a>
              ) : (
                <PlainButton
                  onClick={onLearnMore}
                  className="shrink-0 cursor-pointer text-body-medium text-text-tertiary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  {t("chat.permissionLearnMore")}
                </PlainButton>
              ))}
          </div>
          <div
            role="radiogroup"
            aria-label={t("chat.permissions")}
            className="flex flex-col gap-1"
          >
            {COMPOSER_PERMISSIONS.filter(
              (option) => !option.optional || !supported || supported.includes(option.id),
            ).map((option) => {
              const Icon = option.icon;
              const checked = option.id === selected;
              const disabled = supported !== undefined && !supported.includes(option.id);
              return (
                <PlainButton
                  key={option.id}
                  role="radio"
                  aria-checked={checked}
                  aria-disabled={disabled || undefined}
                  title={disabled ? t("chat.permissionUnsupported") : undefined}
                  onClick={() => !disabled && select(option.id)}
                  className={cx(
                    "flex w-full items-center gap-2 rounded-[14px] p-2 text-left outline-none transition-colors",
                    disabled
                      ? "cursor-not-allowed opacity-50"
                      : cx(
                          "cursor-pointer",
                          checked
                            ? "bg-background-primary-hover"
                            : "hover:bg-background-primary-hover focus-visible:bg-background-primary-hover",
                        ),
                  )}
                >
                  <Icon
                    className={cx(
                      "size-5 shrink-0 text-foreground-icon-secondary",
                      option.flip && "-scale-y-100",
                    )}
                    aria-hidden
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body-medium text-text-secondary">
                      {t(`chat.${option.labelKey}`)}
                    </span>
                    <span className="truncate text-body-2-medium text-text-tertiary">
                      {t(`chat.${option.descriptionKey}`)}
                    </span>
                  </span>
                </PlainButton>
              );
            })}
          </div>
        </DropdownPopover>
    </Dropdown>
  );
}
