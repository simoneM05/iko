import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppSettings } from "@thock/ipc";
import {
  applyChatColumnWidth,
  CHAT_COLUMN_DEFAULT,
  useChatColumnWidth,
} from "@thock/chat/features/chat/chat-column";
import { normalizeFontSize, TYPOGRAPHY_DEFAULTS } from "@thock/workbench/features/settings/interface-typography";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import type { ReplyFont } from "@thock/themes/theme";
import { AppPreview, MONO, SERIF } from "./AppPreview";
import { BUNDLED_CODE_FONTS, FontRow, useInstalledFonts } from "./FontRow";
import { ChoiceCards, ChoiceText, PrefCard, PrefGroup, PrefPage, ResetTab, SelectRow } from "./pref-rows";
import { useAppSettings } from "./use-app-settings";

const SIZE_MIN = 12;
const SIZE_MAX = 20;

/** Column presets (chat-column.ts). */
const WIDTHS = [
  { px: 750, key: "narrow" },
  { px: 960, key: "medium" },
  { px: 1200, key: "wide" },
  { px: 0, key: "full" },
] as const;

const REPLY_FONTS: readonly { id: ReplyFont; labelKey: string; family?: string }[] = [
  { id: "theme", labelKey: "settings.replyFontTheme" },
  { id: "sans", labelKey: "prefs.look.replySans" },
  { id: "serif", labelKey: "prefs.look.replySerif", family: SERIF },
  { id: "mono", labelKey: "prefs.look.replyMono", family: MONO },
];

const DEFAULTS = {
  replyFont: "theme" as ReplyFont,
  codeFontFamily: "",
  contentFontSize: TYPOGRAPHY_DEFAULTS.contentFontSize,
} satisfies Partial<AppSettings>;

/** Appearance › Chat: how replies are written and how wide they run. */
export function AppearanceChatSection() {
  const { t } = useTranslation();
  const app = useAppSettings();
  const installed = useInstalledFonts();
  const storedWidth = useChatColumnWidth();
  const [dragged, setDragged] = useState<number | null>(null);
  const { settings } = app;
  if (!settings) {
    return (
      <PrefPage error={app.error}>
        <AppPreview tab="appearanceChat" settings={null} />
      </PrefPage>
    );
  }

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
      <AppPreview tab="appearanceChat" settings={settings} replySize={dragged ?? undefined} />

      <PrefGroup title={t("pages.simple.look.replyFont")}>
        <ChoiceCards
          anchor="replyFont"
          label={t("pages.simple.look.replyFont")}
          value={REPLY_FONTS.some(({ id }) => id === settings.replyFont) ? (settings.replyFont as ReplyFont) : DEFAULTS.replyFont}
          className="grid-cols-2 min-[900px]:grid-cols-4"
          cards={REPLY_FONTS.map(({ id, labelKey, family }) => ({
            value: id,
            content: (
              <>
                <span
                  aria-hidden
                  className={cn("text-[38px] leading-[60px] font-medium", id === "theme" && "font-(family-name:--thock-font-read)")}
                  style={{ fontFamily: family }}
                >
                  Aa
                </span>
                <ChoiceText name={t(labelKey)} />
              </>
            ),
          }))}
          onChange={(replyFont) => app.onAppearanceChange({ replyFont })}
        />
        <PrefCard>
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
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.look.space")}>
        <PrefCard>
          <SizeRow size={size} busy={busy} onDrag={setDragged} onSave={(contentFontSize) => void app.onTypographyChange({ contentFontSize })} />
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

/** The slider shows its size at once in the picture and saves it when it is
 *  let go: one save, whatever it went through. */
function SizeRow({
  size,
  busy,
  onDrag,
  onSave,
}: {
  size: number;
  busy: boolean;
  onDrag: (size: number | null) => void;
  onSave: (size: number) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<number | null>(null);
  const [released, setReleased] = useState(false);
  const show = (next: number | null) => {
    setDraft(next);
    onDrag(next);
  };
  // A save still under way comes first; then the size let go last.
  useEffect(() => {
    if (!released || busy) return;
    setReleased(false);
    if (draft !== null && draft !== size) onSave(draft);
    show(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [released, busy]);
  const release = () => {
    if (draft !== null) setReleased(true);
  };
  const shown = draft ?? size;
  return (
    <SettingsRow anchor="contentFontSize" label={t("prefs.look.size")}>
      <div className="flex min-w-0 shrink items-center gap-3">
        <input
          type="range"
          aria-label={t("prefs.look.size")}
          aria-valuetext={`${shown} px`}
          min={SIZE_MIN}
          max={SIZE_MAX}
          step={1}
          value={shown}
          onChange={(event) => show(Number(event.target.value))}
          onPointerUp={release}
          onKeyUp={release}
          onBlur={release}
          className="h-7 w-44 min-w-0 cursor-pointer accent-primary"
        />
        <output className="k-tnum w-11 text-right text-ui text-muted-foreground">{shown} px</output>
      </div>
    </SettingsRow>
  );
}
