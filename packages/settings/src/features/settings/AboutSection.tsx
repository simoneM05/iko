import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "lucide-react/dist/esm/icons/check";
import Copy from "lucide-react/dist/esm/icons/copy";
import ExternalLinkIcon from "lucide-react/dist/esm/icons/external-link";
import ScrollText from "lucide-react/dist/esm/icons/scroll-text";
import { SettingsCard, SettingsSectionLabel } from "@thock/ui/components/application/settings/settings-rows";
import { Button as KButton, ThockMark } from "@thock/ui/kit/primitives";
import { getAppVersion, isWeb, openExternal } from "@thock/ipc/platform";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { GITHUB_REPO_URL } from "@thock/ipc/version/changelog";
import { useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { AppUpdateRows } from "./AppUpdateRows";

/** Release notes are a center tab on the chat route: leave Settings first,
 *  like the "View Release Notes" command. */
function openReleaseNotes(): void {
  window.location.hash = "#/";
  dismissCenterSurfaces();
  useReleaseNotesTabStore.getState().openTab();
}

/** About page: the app's card (mark, name, version to copy, channel, the
 *  last update check's verdict, release notes, repository and license; the
 *  third-party copyright notices live in LICENSE and THIRD_PARTY_NOTICES.md),
 *  then the app's own updates (desktop only, #121). Opening the page reads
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


  let verdict: { text: string; tone: "ok" | "news" } | null = null;
  if (status.kind === "upToDate" && version) verdict = { text: t("appUpdate.upToDate", { version }), tone: "ok" };
  if (status.kind === "available") {
    verdict = { text: t("appUpdate.available", { version: status.update.version }), tone: "news" };
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsCard className="items-center gap-4 px-6 pt-8 pb-6 text-center">
        <span className="k-enter">
          <ThockMark size={72} />
        </span>
        <div className="flex flex-col items-center gap-1">
          <h2 className="text-headline-medium text-fg-1">Iko</h2>
          <p className="text-small text-fg-2">{t("settings.aboutTagline")}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <KButton
            variant="secondary"
            size="sm"
            disabled={!version}
            onClick={() => version && copy(`Iko ${version}`)}
            aria-label={copied ? t("settings.aboutVersionCopied") : t("settings.aboutCopyVersion")}
            title={copied ? t("settings.aboutVersionCopied") : t("settings.aboutCopyVersion")}
            data-testid="about-version"
            className="tabular-nums"
          >
            <span>{version ? `v${version}` : "—"}</span>
            {copied ? (
              <Check aria-hidden className="size-3.5 text-accent-solid" />
            ) : (
              <Copy aria-hidden className="size-3.5 text-fg-3" />
            )}
          </KButton>
          {!isWeb && channel && (
            <span className="rounded-full border border-line px-2.5 py-0.5 text-small text-fg-2">
              {channel === "prerelease" ? t("settings.aboutChannelPrerelease") : t("settings.aboutChannelStable")}
            </span>
          )}
        </div>
        <p aria-live="polite" className="min-h-5 text-small text-fg-2">
          {copied
            ? t("settings.aboutVersionCopied")
            : verdict && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={verdict.tone === "news" ? "size-1.5 rounded-full bg-accent-solid" : "size-1.5 rounded-full bg-fg-3"}
                  />
                  {verdict.text}
                </span>
              )}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <KButton variant="secondary" size="md" onClick={openReleaseNotes}>
            <ScrollText aria-hidden className="size-3.5" />
            {t("settings.aboutReleaseNotes")}
          </KButton>
          <KButton variant="ghost" size="md" onClick={() => openExternal(GITHUB_REPO_URL)}>
            <ExternalLinkIcon aria-hidden className="size-3.5" />
            GitHub
          </KButton>
        </div>
        <p className="text-small text-fg-3">
          {t("settings.aboutLicense")} MIT · github.com/simoneM05/thock
        </p>
      </SettingsCard>
      {!isWeb && (
        <>
          <SettingsSectionLabel>{t("appUpdate.section")}</SettingsSectionLabel>
          <SettingsCard>
            <AppUpdateRows />
          </SettingsCard>
        </>
      )}
    </div>
  );
}
