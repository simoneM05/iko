import { useTranslation } from "react-i18next";
import { ModalShell } from "@thock/ui/components/dialogs";
import { Button, Icon } from "@thock/ui/kit/primitives";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { openLink } from "@thock/workbench/features/site/open-link";
import { formatFileSize } from "@thock/ui/utils/image-meta";
import { useArtifactPublish, type ArtifactError } from "./artifact-publish";
import { useFilesStore } from "./store";

/** Codes with their own message in `files.artifact.errors`. */
const KNOWN_ERRORS = new Set([
  "claudeNotFound",
  "cliTooOld",
  "unknownCli",
  "notLoggedIn",
  "artifactsDisabled",
  "invalidFile",
  "fileTooLarge",
  "fileTooLargeToRead",
  "permissionDenied",
  "timeout",
  "urlNotFound",
  "busy",
  "declined",
  "unexpectedAction",
  "failed",
]);
const INVALID_REASONS = new Set(["type", "empty", "encoding", "moved"]);

function ErrorMessage({ error }: { error: ArtifactError }) {
  const { t } = useTranslation();
  if (error.code === "invalidFile" && INVALID_REASONS.has(error.detail)) {
    return <p role="alert">{t(`files.artifact.invalid.${error.detail}`)}</p>;
  }
  const code = KNOWN_ERRORS.has(error.code) ? error.code : "failed";
  return (
    <div role="alert" className="flex flex-col gap-2">
      <p>{t(`files.artifact.errors.${code}`)}</p>
      {error.size && error.size.embedded.length > 0 && (
        <div className="rounded-lg bg-hover px-3 py-2 text-fg-2">
          <p>{t("files.artifact.heaviest")}</p>
          <ul>
            {error.size.embedded.map(({ mime, line, bytes }, index) => (
              <li key={index}>{t("files.artifact.embedded", { mime, line, size: formatFileSize(bytes) })}</li>
            ))}
          </ul>
        </div>
      )}
      {error.detail && (
        <p className="max-h-32 overflow-y-auto break-words rounded-lg bg-hover px-3 py-2 text-fg-2">
          {error.detail}
        </p>
      )}
    </div>
  );
}

function CopyLinkButton({ url }: { url: string }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  return (
    <Button variant="secondary" size="lg" icon={copied ? "done" : "copy"} onClick={() => copy(url)}>
      {copied ? t("common.copied") : t("files.artifact.copy")}
    </Button>
  );
}

/** Confirmation, progress and result of "Publish as artifact". Mounted once
 *  in App.tsx, over the chat the user stays in. */
export function ArtifactPublishDialog() {
  const { t } = useTranslation();
  const { state, confirm, cancel, close, setAsNew } = useArtifactPublish();
  const dirty = useFilesStore((s) =>
    state.phase === "confirm" ? s.dirtyPaths[state.file.path] === true : false,
  );

  switch (state.phase) {
    case "closed":
      return null;
    case "confirm": {
      const { file, asNew } = state;
      const updates = file.existingUrl !== null && !asNew;
      return (
        <ModalShell
          onClose={close}
          size="md"
          title={t(updates ? "files.artifact.updateTitle" : "files.artifact.confirmTitle", {
            name: file.name,
          })}
          description={t(updates ? "files.artifact.updateDetail" : "files.artifact.confirmDetail")}
          footer={
            <>
              <Button variant="secondary" size="lg" onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button variant="primary" size="lg" autoFocus onClick={() => void confirm()}>
                {t(state.sync ? "files.artifact.syncConfirm" : updates ? "files.artifact.update" : "files.artifact.publish")}
              </Button>
            </>
          }
        >
          <dl className="flex flex-col gap-2 rounded-lg bg-hover px-3 py-2 text-ui">
            <div>
              <dt className="text-fg-2">{t("files.artifact.file")}</dt>
              <dd className="break-all text-fg-1">{file.path}</dd>
            </div>
            <div>
              <dt className="text-fg-2">{t("files.artifact.destination")}</dt>
              <dd className="break-all text-fg-1">
                {updates ? file.existingUrl : t("files.artifact.destinationNew")}
              </dd>
            </div>
          </dl>
          {dirty && (
            <p role="status" className="mt-3 text-ui text-waiting">
              {t("files.artifact.unsaved")}
            </p>
          )}
          {state.sync && <p className="mt-3 text-ui text-fg-1">{t("files.artifact.syncDetail")}</p>}
          {!state.sync && file.existingUrl !== null && (
            <label className="mt-3 flex cursor-pointer items-center gap-2 text-ui text-fg-1">
              <input
                type="checkbox"
                checked={asNew}
                onChange={(event) => setAsNew(event.target.checked)}
              />
              {t("files.artifact.asNew")}
            </label>
          )}
        </ModalShell>
      );
    }
    case "running":
      return (
        <ModalShell
          onClose={close}
          size="md"
          title={t("files.artifact.runningTitle", { name: state.file.name })}
          footer={
            <Button variant="secondary" size="lg" disabled={state.cancelling} onClick={cancel}>
              {t(state.cancelling ? "files.artifact.cancelling" : "common.cancel")}
            </Button>
          }
        >
          <p role="status" className="flex items-center gap-2 text-ui text-fg-2">
            <Icon name="working" size="inline" className="animate-spin text-working" />
            {t(`files.artifact.stage.${state.stage}`)}
          </p>
        </ModalShell>
      );
    case "done":
      return (
        <ModalShell
          onClose={close}
          size="md"
          title={t(state.page.updated ? "files.artifact.updatedTitle" : "files.artifact.doneTitle")}
          description={t("files.artifact.doneDetail")}
          footer={
            <>
              <CopyLinkButton url={state.page.url} />
              <Button
                variant="primary"
                size="lg"
                autoFocus
                onClick={(event) => {
                  // Beside the chat it would be behind this dialog.
                  if (openLink(state.page.url, event)) close();
                }}
              >
                {t("files.artifact.open")}
              </Button>
            </>
          }
        >
          <p className="select-text break-all rounded-lg bg-hover px-3 py-2 text-ui text-fg-1">
            {state.page.url}
          </p>
          {!state.page.remembered && (
            <p role="status" className="mt-3 text-ui text-waiting">
              {t("files.artifact.notRemembered")}
            </p>
          )}
        </ModalShell>
      );
    case "error":
      return (
        <ModalShell
          onClose={close}
          size="md"
          title={t("files.artifact.errorTitle", { name: state.name })}
          footer={
            <Button variant="secondary" size="lg" autoFocus onClick={close}>
              {t("common.close")}
            </Button>
          }
        >
          <div className="select-text text-ui text-fg-1">
            <ErrorMessage error={state.error} />
          </div>
        </ModalShell>
      );
  }
}
