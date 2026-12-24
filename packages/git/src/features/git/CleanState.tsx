import { useTranslation } from "react-i18next";
import Check from "lucide-react/dist/esm/icons/check";
import CloudDownload from "lucide-react/dist/esm/icons/cloud-download";
import CloudUpload from "lucide-react/dist/esm/icons/cloud-upload";
import { Button } from "@thock/ui/kit/primitives";

interface CleanStateProps {
  /** Commits only here / only on the remote. */
  ahead: number;
  behind: number;
  busy: boolean;
  onPush: () => void;
  onPull: () => void;
}

/** Nothing left to commit: says so, and offers what usually comes next. */
export function CleanState({ ahead, behind, busy, onPush, onPull }: CleanStateProps) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-diff-add text-diff-add-mark">
        <Check aria-hidden className="size-5" />
      </span>
      <div className="max-w-64">
        <p className="text-ui font-medium text-fg-1">{t("git.noChanges")}</p>
        <p className="mt-1 text-small text-fg-2">{t("git.noChangesHint")}</p>
      </div>
      {(ahead > 0 || behind > 0) && (
        <div className="flex flex-wrap justify-center gap-2">
          {behind > 0 && (
            <Button variant={ahead > 0 ? "secondary" : "primary"} disabled={busy} onClick={onPull}>
              <CloudDownload aria-hidden className="size-4" />
              {t("git.pullCommits", { count: behind })}
            </Button>
          )}
          {ahead > 0 && (
            <Button variant="primary" disabled={busy} onClick={onPush}>
              <CloudUpload aria-hidden className="size-4" />
              {t("git.pushCommits", { count: ahead })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
