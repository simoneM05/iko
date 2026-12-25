import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import Upload from "lucide-react/dist/esm/icons/upload";

import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { Input } from "@thock/ui/components/base/input/input";
import { Button } from "@thock/ui/components/base/buttons/button";
import { Collapsible } from "@thock/ui/components/application/collapsible/collapsible";
import { SettingsCard, SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import type { AppSettings } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import {
  normalizeFontSize,
  normalizeUiFontWeight,
  type FontSizeField,
  type InterfaceTypographyPreferences,
  UI_FONT_WEIGHTS,
} from "@thock/workbench/features/settings/interface-typography";
import {
  CUSTOM_FONT_VALUE,
  isValidFontFamily,
  normalizeFontMode,
  type FontField,
} from "@thock/workbench/features/settings/font";

/** Width of the quiet row select (`variant="row"` draws the rest). */
const SELECT_TRIGGER = "w-auto";

/**
 * Appearance › App › Advanced: sizes in pixels, the weight of the interface
 * text, and the two ways to a font the pickers do not list (an uploaded file,
 * a typed CSS family list). Folded, for the few who need it.
 */
export function AdvancedTypography({
  settings,
  busy,
  onChange,
  onFontModeChange,
  onFontFilePick,
}: {
  settings: AppSettings;
  busy: boolean;
  onChange: (patch: InterfaceTypographyPreferences) => Promise<void>;
  onFontModeChange: (field: FontField, value: string) => Promise<boolean>;
  onFontFilePick: (field: FontField) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <PlainButton
          data-setting-anchor="typographyAdvanced"
          aria-expanded={open}
          aria-controls="typography-advanced-panel"
          onClick={() => setOpen(!open)}
          className="flex cursor-pointer items-center gap-1 rounded-md px-1 text-heading text-fg-1"
        >
          {t("settings.typographyAdvanced")}
          <ChevronDown
            className={`size-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </PlainButton>
      </div>
      <Collapsible open={open} seconds={0.2}>
        <div id="typography-advanced-panel">
          <SettingsCard flat>
            {(["uiFontSize", "codeFontSize"] as const).map((field) => (
              <TypographySizeRow
                key={field}
                field={field}
                value={settings[field]}
                busy={busy}
                onChange={onChange}
              />
            ))}
            <FontFamilyRow
              anchor="fontFamily"
              label={t("settings.fontFamily")}
              value={settings.fontFamily ?? ""}
              filePath={settings.fontFile ?? ""}
              busy={busy}
              onModeChange={(mode) => onFontModeChange("fontFamily", mode)}
              onPickFile={() => onFontFilePick("fontFamily")}
            />
            <FontFamilyRow
              anchor="codeFontFamily"
              label={t("settings.codeFontFamily")}
              value={settings.codeFontFamily ?? ""}
              filePath={settings.codeFontFile ?? ""}
              busy={busy}
              onModeChange={(mode) => onFontModeChange("codeFontFamily", mode)}
              onPickFile={() => onFontFilePick("codeFontFamily")}
            />
            <SettingsRow
              anchor="uiFontWeight"
              label={t("settings.uiFontWeight")}
              description={t("settings.uiFontWeightDesc")}
            >
              <Select
                aria-label={t("settings.uiFontWeight")}
                selectedKey={normalizeUiFontWeight(settings.uiFontWeight)}
                isDisabled={busy}
                onSelectionChange={(key) => {
                  if (key != null) {
                    void onChange({ uiFontWeight: normalizeUiFontWeight(String(key)) });
                  }
                }}
                variant="row"
                triggerClassName={SELECT_TRIGGER}
              >
                {UI_FONT_WEIGHTS.map((value) => (
                  <SelectItem key={value} id={value}>
                    {t(`settings.uiFontWeight_${value}`)}
                  </SelectItem>
                ))}
              </Select>
            </SettingsRow>
          </SettingsCard>
        </div>
      </Collapsible>
    </section>
  );
}

function TypographySizeRow({
  field,
  value,
  busy,
  onChange,
}: {
  field: FontSizeField;
  value: number;
  busy: boolean;
  onChange: (patch: InterfaceTypographyPreferences) => Promise<void>;
}) {
  const { t } = useTranslation();
  const size = normalizeFontSize(field, value);
  const [text, setText] = useState(String(size));
  useEffect(() => setText(String(size)), [size]);
  const commit = () => {
    const next = Number(text);
    if (!text.trim() || normalizeFontSize(field, next) !== next) {
      setText(String(size));
      return;
    }
    if (next !== size) void onChange({ [field]: next });
  };
  return (
    <SettingsRow
      anchor={field}
      label={t(`settings.${field}`)}
      description={t(`settings.${field}Desc`)}
    >
      <div className="flex shrink-0 items-center gap-2">
        <Input
          aria-label={t(`settings.${field}`)}
          type="number"
          size="small"
          className="w-20"
          value={text}
          isDisabled={busy}
          onChange={setText}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              (event.target as HTMLInputElement).blur();
            } else if (event.key === "Escape") {
              setText(String(size));
            }
          }}
        />
        <span className="text-body-regular text-text-secondary">px</span>
      </div>
    </SettingsRow>
  );
}

/** Uploaded files and typed family lists are separate choices. Empty pending
 *  choices stay local until a file or valid family has been saved. */
function FontFamilyRow({
  anchor,
  label,
  description,
  value,
  filePath,
  busy,
  onModeChange,
  onPickFile,
}: {
  anchor: string;
  label: string;
  description?: string;
  value: string;
  filePath: string;
  busy: boolean;
  onModeChange: (value: string) => Promise<boolean>;
  onPickFile: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const normalized = normalizeFontMode(value);
  const uploaded = normalized === CUSTOM_FONT_VALUE;
  const savedText = uploaded ? "" : normalized;
  const savedMode = uploaded ? "custom" : normalized ? "family" : "default";
  const [pendingMode, setPendingMode] = useState<"custom" | "family" | null>(null);
  const [text, setText] = useState(savedText);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText(savedText);
    setInvalid(false);
    setPendingMode(null);
  }, [savedText, uploaded]);
  const mode = pendingMode ?? savedMode;
  const commit = async () => {
    if (mode !== "family" || text.trim() === savedText) return;
    if (text.trim() === CUSTOM_FONT_VALUE || text.trim() === "system" || !isValidFontFamily(text)) {
      setInvalid(true);
      return;
    }
    const saved = await onModeChange(text.trim());
    if (!saved) setText(savedText);
    else setPendingMode(null);
  };

  return (
    <SettingsRow anchor={anchor} label={label} description={description}>
      <div className="flex w-72 max-w-[60%] shrink-0 flex-col items-end">
        <Select
          aria-label={label}
          selectedKey={mode}
          isDisabled={busy}
          onSelectionChange={(key) => {
            if (key == null) return;
            setInvalid(false);
            if (key === "family") {
              setPendingMode("family");
            } else if (key === "custom") {
              setPendingMode("custom");
              if (filePath && !uploaded) {
                void onModeChange(CUSTOM_FONT_VALUE).then((saved) => {
                  // On save failure, fall back to the option actually in effect, same
                  // as the default branch.
                  if (!saved) setPendingMode(null);
                });
              }
            } else {
              setPendingMode(null);
              setText("");
              void onModeChange("");
            }
          }}
          variant="row"
          triggerClassName={SELECT_TRIGGER}
        >
          <SelectItem id="default">{t("settings.fontDefault")}</SelectItem>
          {(!isWeb || uploaded) && (
            <SelectItem id="custom" isDisabled={isWeb}>
              {t("settings.fontCustom")}
            </SelectItem>
          )}
          <SelectItem id="family">{t("settings.fontCustomFamily")}</SelectItem>
        </Select>
        <Collapsible open={mode === "family"} seconds={0.2} className="w-full">
          <div className="pt-2">
            <Input
              aria-label={`${label} font-family`}
              size="small"
              value={text}
              placeholder={t("settings.fontFamilyPlaceholder")}
              hint={invalid ? t("settings.fontFamilyInvalid") : undefined}
              isInvalid={invalid}
              isDisabled={busy || mode !== "family"}
              onChange={(next) => {
                setText(next);
                setInvalid(false);
              }}
              onBlur={() => void commit()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  (event.target as HTMLInputElement).blur();
                } else if (event.key === "Escape") {
                  setText(savedText);
                  setInvalid(false);
                }
              }}
            />
          </div>
        </Collapsible>
        {!isWeb && (
          <Collapsible open={mode === "custom"} seconds={0.2} className="max-w-full">
            <div className="pt-2">
              <Button
                size="small"
                variant="secondary"
                leadingIcon={Upload}
                disabled={busy || mode !== "custom"}
                onClick={() => void onPickFile()}
              >
                <span className="block max-w-56 truncate" title={filePath || undefined}>
                  {filePath ? fileName(filePath) : t("settings.fontChooseFile")}
                </span>
              </Button>
            </div>
          </Collapsible>
        )}
      </div>
    </SettingsRow>
  );
}

/** Last path segment for the picker button label (both separators). */
function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
