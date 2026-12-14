// Dialoghi dell'app montati una volta in App.tsx: collegano i dialoghi
// generici di @thock/ui (ConfirmDialog) alle richieste del backend
// (lib/grant, lib/credential-consent, lib/close-confirm).
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import {
  answerGrantRequest,
  currentGrantRequest,
  subscribeGrantDialog,
} from "@thock/ipc/grant";
import {
  answerCredentialConsent,
  currentCredentialConsent,
  subscribeCredentialConsent,
} from "@thock/ipc/credential-consent";
import {
  cancelAppClose,
  closeConfirmPending,
  confirmAppClose,
  subscribeCloseConfirm,
} from "@thock/ipc/close-confirm";

/** Renders the on-demand directory-grant prompt driven by lib/grant.ts.
 *  Mounted once at the app root (App.tsx); hidden whenever no file command
 *  is waiting on an outside-roots decision. */
export function GrantAccessDialogHost() {
  const { t } = useTranslation();
  const request = useSyncExternalStore(subscribeGrantDialog, currentGrantRequest);
  if (!request) return null;
  return (
    <ConfirmDialog
      message={t("files.grantAccess", { dir: request.dir })}
      onConfirm={() => answerGrantRequest(true)}
      onCancel={() => answerGrantRequest(false)}
    />
  );
}

/** Renders the CLI-login consent prompt driven by lib/credential-consent.ts.
 *  Mounted once at the app root (App.tsx); shown the first time a plugin's
 *  limits lookup needs a local CLI login, listing every store read and the
 *  only host each credential goes to. */
export function CredentialConsentDialogHost() {
  const { t } = useTranslation();
  const request = useSyncExternalStore(subscribeCredentialConsent, currentCredentialConsent);
  if (!request) return null;
  return (
    <ConfirmDialog
      message={t("credentialConsent.message")}
      confirmLabel={t("credentialConsent.allow")}
      // Opens on a plugin's background lookup, possibly mid-typing.
      initialFocus="none"
      onConfirm={() => answerCredentialConsent(true)}
      onCancel={() => answerCredentialConsent(false)}
    >
      <p className="mt-2 text-body-2-regular text-text-secondary">
        {t("credentialConsent.detail")}
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {request.sources.map((source) => (
          <li
            key={`${source.provider}:${source.kind}:${source.location}`}
            className="rounded-lg bg-background-secondary-default px-3 py-2 text-body-2-regular"
          >
            <span className="font-medium text-text-primary">
              {source.provider === "claude" ? "Claude Code" : "Codex"}
            </span>
            <span className="ml-2 break-all font-mono text-text-secondary">
              {source.kind === "keychain"
                ? t("credentialConsent.keychain", { location: source.location })
                : source.location}
            </span>
            <span className="block text-text-tertiary">
              {t("credentialConsent.sentTo", { host: source.host })}
            </span>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}

/** Renders the app-close confirmation driven by lib/close-confirm.ts.
 *  Mounted once at the app root (App.tsx); shown when the window close
 *  button is pressed, so one misclick can't kill every running session. */
export function CloseConfirmDialogHost() {
  const { t } = useTranslation();
  const pending = useSyncExternalStore(subscribeCloseConfirm, closeConfirmPending);
  if (!pending) return null;
  return (
    <ConfirmDialog
      danger
      message={t("common.confirmCloseApp")}
      onConfirm={confirmAppClose}
      onCancel={cancelAppClose}
    />
  );
}
