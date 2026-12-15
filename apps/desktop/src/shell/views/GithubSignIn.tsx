import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "@thock/ipc/clipboard";
import { ipc, type GithubSignIn as SignIn } from "@thock/ipc/ipc";
import { openExternal } from "@thock/ipc/platform";
import { Button } from "@thock/ui/kit/primitives";

/**
 * Device-flow sign-in: shows the code to type on GitHub and waits for the
 * approval. `start` must come from a click. Leaving the page, Cancel and a new
 * start all stop the backend from asking GitHub.
 */
export function useGithubSignIn(onConnected: (login: string | null) => void) {
  const [pending, setPending] = useState<SignIn | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Bumped by every start, cancel and unmount: late answers of an older
   *  attempt are ignored. */
  const attempt = useRef(0);
  const pendingId = useRef<string | null>(null);

  const stop = useCallback(() => {
    attempt.current += 1;
    if (pendingId.current) void ipc.githubSignInCancel(pendingId.current).catch(() => {});
    pendingId.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const cancel = useCallback(() => {
    stop();
    setPending(null);
    setStarting(false);
  }, [stop]);

  const start = useCallback(async () => {
    stop();
    const mine = attempt.current;
    setError(null);
    setStarting(true);
    try {
      const next = await ipc.githubSignInStart();
      if (mine !== attempt.current) {
        void ipc.githubSignInCancel(next.id).catch(() => {});
        return;
      }
      pendingId.current = next.id;
      setPending(next);
      setStarting(false);
      const account = await ipc.githubSignInWait(next.id);
      if (mine !== attempt.current) return;
      pendingId.current = null;
      setPending(null);
      onConnected(account.login);
    } catch (e) {
      if (mine !== attempt.current) return;
      pendingId.current = null;
      setPending(null);
      setStarting(false);
      setError(String(e));
    }
  }, [onConnected, stop]);

  return { pending, starting, error, start, cancel };
}

export function GithubCodePanel({ signIn, onCancel }: { signIn: SignIn; onCancel: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <section aria-label={t("views.tracker.connect")} className="flex flex-col items-center gap-3 rounded-lg border px-6 py-8 text-center">
      <p className="max-w-[440px] text-ui text-fg-3">{t("views.tracker.codeHelp")}</p>
      <p className="k-tnum text-hero tracking-[0.12em] text-fg-1 select-all">{signIn.userCode}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          variant="primary"
          onClick={() => {
            void copyText(signIn.userCode).then(setCopied);
            openExternal(signIn.verificationUrl);
          }}
        >
          {t("views.tracker.codeOpen")}
        </Button>
        <Button onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
      <p role="status" className="text-small text-fg-3">
        {copied ? `${t("common.copied")}. ` : ""}
        {t("views.tracker.codeWaiting")}
      </p>
    </section>
  );
}
