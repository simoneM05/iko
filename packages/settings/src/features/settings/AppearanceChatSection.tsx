import { useTranslation } from "react-i18next";
import Minus from "lucide-react/dist/esm/icons/minus";
import Plus from "lucide-react/dist/esm/icons/plus";
import type { AppSettings } from "@thock/ipc";
import {
  applyChatColumnWidth,
  CHAT_COLUMN_DEFAULT,
  useChatColumnWidth,
} from "@thock/chat/features/chat/chat-column";
import { normalizeFontSize, TYPOGRAPHY_DEFAULTS } from "@thock/workbench/features/settings/interface-typography";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { kx } from "@thock/ui/kit/primitives";
import { BUNDLED_CODE_FONTS, FontRow, useInstalledFonts } from "./FontRow";
import { PrefCard, PrefGroup, PrefPage, ResetTab, SelectRow } from "./pref-rows";
import { useAppSettings } from "./use-app-settings";

const SIZE_MIN = 12;
const SIZE_MAX = 20;

/** Column presets (chat-column.ts) and how wide the preview draws them. */
const WIDTHS = [
  { px: 750, key: "narrow", preview: "max-w-[400px]" },
  { px: 960, key: "medium", preview: "max-w-[460px]" },
  { px: 1200, key: "wide", preview: "max-w-[540px]" },
  { px: 0, key: "full", preview: "max-w-none" },
] as const;

const DEFAULTS = {
  replyFont: "theme",
  codeFontFamily: "",
  contentFontSize: TYPOGRAPHY_DEFAULTS.contentFontSize,
} satisfies Partial<AppSettings>;

/** Appearance › Chat: how replies are written and how wide they run. */
export function AppearanceChatSection() {
  const { t } = useTranslation();
  const app = useAppSettings();
  const installed = useInstalledFonts();
  const storedWidth = useChatColumnWidth();
  const { settings } = app;
  if (!settings) return <PrefPage error={app.error}>{null}</PrefPage>;

  const busy = app.typographyBusy || app.fontBusy !== null;
  const size = normalizeFontSize("contentFontSize", settings.contentFontSize);
  // The old "wide layout" switch and the "fill" preset look the same: one
  // choice here, and picking any width turns the switch off.
  const width = settings.chatWideLayout ? 0 : storedWidth;
  const setWidth = (px: number) => {
    applyChatColumnWidth(px);
    if (settings.chatWideLayout) app.onWideLayoutChange(false);
  };
  const changed =
    (settings.replyFont ?? DEFAULTS.replyFont) !== DEFAULTS.replyFont ||
    (settings.codeFontFamily ?? "") !== "" ||
    size !== DEFAULTS.contentFontSize ||
    width !== CHAT_COLUMN_DEFAULT;

  return (
    <PrefPage error={app.error}>
      {/* The same classes as the conversation: what changes there changes here. */}
      <div aria-hidden className="rounded-xl border border-line bg-sheet px-5 py-6 select-none">
        <div className={kx("mx-auto flex w-full flex-col gap-4", WIDTHS.find((entry) => entry.px === width)?.preview)}>
          <p className="max-w-[80%] self-end rounded-2xl bg-bubble-user px-4 py-2.5 text-body-regular text-bubble-user-foreground">
            {t("prefs.look.sampleAsk")}
          </p>
          <p className="prose-chat font-read text-body-regular text-text-primary">
            {t("prefs.look.sampleReplyBefore")} <code className="font-code">order.number</code> {t("prefs.look.sampleReplyAfter")}
          </p>
        </div>
      </div>

      <PrefGroup title={t("settings.text")}>
        <PrefCard>
          <SelectRow
            anchor="replyFont"
            label={t("settings.replyFont")}
            value={settings.replyFont ?? DEFAULTS.replyFont}
            options={[
              { id: "theme", label: t("settings.replyFontTheme") },
              { id: "sans", label: t("prefs.look.replySans") },
              { id: "serif", label: t("prefs.look.replySerif") },
              { id: "mono", label: t("prefs.look.replyMono") },
            ]}
            onChange={(replyFont) => app.onAppearanceChange({ replyFont })}
          />
          <FontRow
            anchor="textCodeFont"
            label={t("settings.textCodeFont")}
            value={settings.codeFontFamily ?? ""}
            bundled={BUNDLED_CODE_FONTS}
            installed={installed.families(true)}
            busy={busy}
            onWantInstalled={installed.load}
            onChange={(value) => void app.onFontModeChange("codeFontFamily", value)}
          />
          <SettingsRow anchor="contentFontSize" label={t("prefs.look.size")}>
            <div className="flex shrink-0 items-center gap-1">
              <ToolButton
                size="sm"
                aria-label={t("prefs.look.smaller")}
                disabled={busy || size <= SIZE_MIN}
                onClick={() => void app.onTypographyChange({ contentFontSize: size - 1 })}
              >
                <Minus className="size-4" aria-hidden />
              </ToolButton>
              <output className="k-tnum min-w-12 text-center text-ui text-fg-1">{size} px</output>
              <ToolButton
                size="sm"
                aria-label={t("prefs.look.bigger")}
                disabled={busy || size >= SIZE_MAX}
                onClick={() => void app.onTypographyChange({ contentFontSize: size + 1 })}
              >
                <Plus className="size-4" aria-hidden />
              </ToolButton>
            </div>
          </SettingsRow>
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.look.space")}>
        <PrefCard>
          <SelectRow
            anchor="chatColumnWidth"
            label={t("prefs.look.chatWidth")}
            value={String(width)}
            options={WIDTHS.map((entry) => ({ id: String(entry.px), label: t(`prefs.look.width.${entry.key}`) }))}
            onChange={(id) => setWidth(Number(id))}
          />
        </PrefCard>
      </PrefGroup>

      <ResetTab
        show={changed}
        label={t("prefs.look.reset")}
        onReset={() => {
          app.onLookReset({ ...DEFAULTS, chatWideLayout: false });
          applyChatColumnWidth(CHAT_COLUMN_DEFAULT);
        }}
      />
    </PrefPage>
  );
}
