import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import Copy from "@thock/ui/icons/copy";
import { FOCUS, LIT, OFF, PILL, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { ThockMark } from "@thock/ui/kit/primitives";
import { getAppVersion, isWeb, openExternal } from "@thock/ipc/platform";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { GITHUB_REPO_URL } from "@thock/ipc/version/changelog";
import { useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { AppUpdateRows } from "./AppUpdateRows";
import { PrefCard, PrefGroup, PrefPage } from "./pref-rows";

/** Release notes are a center tab on the chat route: leave Settings first,
 *  like the "View Release Notes" command. */
function openReleaseNotes(): void {
  window.location.hash = "#/";
  dismissCenterSurfaces();
  useReleaseNotesTabStore.getState().openTab();
}

/** About page: the version, large and to copy, with the last update check's
 *  verdict; the app's own updates (desktop only, #121); release notes,
 *  repository and license (the third-party copyright notices live in LICENSE
 *  and THIRD_PARTY_NOTICES.md). Opening the page reads
 *  version and channel locally; the network is asked only by "Check for
 *  updates". */
export function AboutSection() {
  const { t } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);
  const { copied, copy } = useCopied();
  const channel = useAppUpdateStore((s) => s.info?.channel ?? null);
  const status = useAppUpdateStore((s) => s.status);

  useEffect(() => {
    let cancelled = false;
    void getAppVersion().then((v) => {
      if (!cancelled) setVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const verdict =
    status.kind === "upToDate"
      ? t("pages.simple.about.latest")
      : status.kind === "available"
        ? t("pages.simple.about.newer", { version: status.update.version })
        : null;
  const copyLabel = copied ? t("settings.aboutVersionCopied") : t("settings.aboutCopyVersion");

  return (
    <PrefPage>
      <section
        style={toneStyle("#5b8def")}
        className={cn("flex items-center gap-6 rounded-[18px] p-5", status.kind === "available" ? LIT : OFF)}
      >
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-ui text-muted-foreground">
            {t("pages.simple.about.version")}
            {!isWeb && channel === "prerelease" && (
              <span className="rounded-full bg-foreground/8 px-2 py-0.5 text-small text-foreground">
                {t("settings.aboutChannelPrerelease")}
              </span>
            )}
          </p>
          <button
            type="button"
            disabled={!version}
            onClick={() => version && copy(`Kitsubi ${version}`)}
            aria-label={copyLabel}
            title={copyLabel}
            data-testid="about-version"
            className={cn("group -mx-1.5 mt-3 flex max-w-full cursor-pointer items-center gap-3 rounded-xl px-1.5 text-left disabled:cursor-default", FOCUS)}
          >
            <span className="min-w-0 text-[46px] leading-[52px] font-semibold tracking-[-0.03em] break-all tabular-nums">{version ?? "—"}</span>
            {copied ? (
              <Check aria-hidden className="size-4 shrink-0" />
            ) : (
              <Copy aria-hidden className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            )}
          </button>
          <p aria-live="polite" className="mt-1 min-h-5 text-ui">
            {copied ? t("settings.aboutVersionCopied") : verdict}
          </p>
        </div>
        <span aria-hidden className="max-sm:hidden">
          <ThockMark size={72} />
        </span>
      </section>
      {!isWeb && (
        <PrefGroup title={t("appUpdate.section")}>
          <PrefCard>
            <AppUpdateRows />
          </PrefCard>
        </PrefGroup>
      )}
      <PrefGroup title={t("pages.simple.about.other")}>
        <PrefCard>
          <SettingsRow label={t("pages.simple.about.notes")}>
            <button type="button" onClick={openReleaseNotes} className={PILL}>
              {t("pages.simple.about.read")}
            </button>
          </SettingsRow>
          <SettingsRow label={t("pages.simple.about.code")} description={GITHUB_REPO_URL.replace(/^https?:\/\//, "")}>
            <button type="button" onClick={() => openExternal(GITHUB_REPO_URL)} className={PILL}>
              {t("pages.simple.about.open")}
            </button>
          </SettingsRow>
          <SettingsRow label={t("pages.simple.about.license")}>
            <span className="text-ui text-muted-foreground">MIT</span>
          </SettingsRow>
        </PrefCard>
      </PrefGroup>
    </PrefPage>
  );
}
