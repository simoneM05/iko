import { Button } from "@thock/ui/components/base/buttons/button";
import { useTranslation } from "react-i18next";
import FolderLock from "lucide-react/dist/esm/icons/folder-lock";
import Check from "lucide-react/dist/esm/icons/check";
import X from "lucide-react/dist/esm/icons/x";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import type { Message } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { useChatStore } from "../store";
import { useScopedSessionKey } from "../split/session-scope";


type GrantState = NonNullable<Message["grant"]>;

/**
 * Permission-denial card: the CLI (headless) refused a tool call on an
 * out-of-workspace path and the model cannot unblock itself — its "type y in
 * the terminal" narration refers to a prompt that does not exist here. This
 * card is the real answer: grant the directory (persisted; the next claude
 * launch gets --add-dir) or decline.
 */
export function GrantCard({ message }: { message: Message }) {
  const { t } = useTranslation();
  const respondToGrant = useChatStore((s) => s.respondToGrant);
  const resendLastUser = useChatStore((s) => s.resendLastUser);
  // The card renders in its own column's conversation, so the session key
  // follows that column too (in split view the global active session cannot
  // be used, or a grant card in an unfocused cell would grant another session).
  const key = useScopedSessionKey();
  const streaming = useChatStore((s) => Boolean(key && s.streamingByKey[key]));
  const grant = message.grant ?? { status: "pending" as const };
  const path = message.path ?? "";

  const answer = (accept: boolean) => {
    if (key) void respondToGrant(key, message.actionSeq ?? message.seq, accept);
  };

  return (
    <div className="flex max-w-[85%] flex-col gap-2 rounded-xl border border-border-secondary bg-background-secondary-default px-3.5 py-2.5 text-left">
      <div className="flex items-center gap-1.5 text-caption-1-medium text-text-primary">
        <FolderLock className="size-3.5 shrink-0 text-foreground-icon-secondary" aria-hidden />
        {t(path ? "chat.grantTitle" : "chat.grantTitleAction")}
      </div>
      {message.text && (
        <div className="break-words text-caption-1-regular text-text-secondary">
          {message.text}
        </div>
      )}
      {path && (
        <div className="break-all rounded-md bg-background-tertiary-default px-2 py-1 font-mono text-caption-1-regular text-text-secondary">
          {path}
        </div>
      )}
      {grant.status === "pending" && (
        <PendingGrant grant={grant} path={path} onAnswer={answer} />
      )}
      {grant.status === "granted" && (
        <GrantedGrant
          grant={grant}
          path={path}
          streaming={streaming}
          onResend={() => key && void resendLastUser(key)}
        />
      )}
      {grant.status === "declined" && (
        <div className="text-caption-1-regular text-text-tertiary">
          {t("chat.grantDeclined")}
        </div>
      )}
    </div>
  );
}

/** Pending card body: scope note + allow/decline pair, or the explanatory
 *  fallback when no path could be recovered. */
function PendingGrant({
  grant,
  path,
  onAnswer,
}: {
  grant: GrantState;
  path: string;
  onAnswer: (accept: boolean) => void;
}) {
  const { t } = useTranslation();
  if (!path) {
    // No path was recoverable (e.g. a denied shell command): a directory
    // grant cannot apply. Explain instead of rendering a dead disabled
    // button; dismissing settles the card as declined.
    return (
      <>
        <div className="text-caption-1-regular text-text-tertiary">
          {t("chat.grantUnavailable")}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="xs"
            onClick={() => onAnswer(false)}
          >
            {t("chat.grantDismiss")}
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      {grant.dir && !isWeb && (
        <div className="text-caption-1-regular text-text-tertiary">
          {t("chat.grantScopeNote", { dir: grant.dir })}
        </div>
      )}
      {isWeb && (
        // The web bridge deliberately has no grant_root route (see
        // web/dispatch.rs): remote clients must not widen the filesystem
        // boundary, so explain instead of offering a button that can only
        // fail.
        <div className="text-caption-1-regular text-text-tertiary">
          {t("chat.grantWebUnavailable")}
        </div>
      )}
      <div className="flex items-center gap-2">
        {!isWeb && (
          <Button
            variant="primary"
            size="xs"
            onClick={() => onAnswer(true)}
          >
            <Check className="size-3.5" aria-hidden />
            {t("chat.grantAllow")}
          </Button>
        )}
        <Button
          variant="secondary"
          size="xs"
          onClick={() => onAnswer(false)}
        >
          <X className="size-3.5" aria-hidden />
          {t("chat.grantDecline")}
        </Button>
      </div>
    </>
  );
}

/** Granted card body: confirmation text + resend-last-message action. */
function GrantedGrant({
  grant,
  path,
  streaming,
  onResend,
}: {
  grant: GrantState;
  path: string;
  streaming: boolean;
  onResend: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2 text-caption-1-regular text-text-secondary">
      <span className="break-all">
        {t("chat.grantGranted", { dir: grant.dir ?? path })}
      </span>
      <Button
        variant="secondary"
        size="xs"
        disabled={streaming}
        onClick={onResend}
      >
        <RotateCcw className="size-3.5" aria-hidden />
        {t("chat.grantResend")}
      </Button>
    </div>
  );
}
