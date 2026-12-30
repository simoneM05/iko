import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "@thock/ipc/clipboard";
import { Button } from "@thock/ui/kit/primitives";
import { planName, useCodexSignIn } from "../codex-sign-in";

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Button icon={copied ? "check" : "copy"} onClick={() => void copyText(text).then(setCopied)}>
      {copied ? t("shell.auth.codex.copied") : label}
    </Button>
  );
}

/**
 * The steps of the sign-in with ChatGPT: what to do now and nothing else.
 * `onUseKey` adds the other way in; `onResend` the way back to the message
 * that could not leave.
 */
export function CodexSignIn({ onUseKey, onResend }: { onUseKey?: () => void; onResend?: () => void }) {
  const { t } = useTranslation();
  const { phase, account, checking, check, signIn, cancel } = useCodexSignIn();
  useEffect(() => void check(), [check]);

  const who = !account ? null
    : account.kind === "chatgpt" ? (account.plan ? t("shell.auth.codex.withPlan", { plan: planName(account.plan) }) : t("shell.auth.codex.withChatgpt"))
    : account.kind === "apiKey" ? t("shell.auth.codex.withKey")
    : account.kind === "other" ? t("shell.auth.codex.withOther")
    : onUseKey ? null : t("shell.auth.codex.none"); // the chat card says it already

  if (phase.name === "starting") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span role="status" className="text-fg-2">{t("shell.auth.codex.starting")}</span>
        <Button variant="ghost" onClick={cancel}>{t("shell.auth.codex.cancel")}</Button>
      </div>
    );
  }
  if (phase.name === "waiting") {
    return (
      <div className="flex flex-col gap-2">
        <span role="status" className="text-fg-1">{t(phase.code ? "shell.auth.codex.waitingCode" : "shell.auth.codex.waiting")}</span>
        {phase.code && <span className="k-tnum font-code text-[20px] leading-7 tracking-[0.08em] text-fg-1 select-all">{phase.code}</span>}
        <div className="flex flex-wrap items-center gap-2">
          {phase.code && <CopyButton key="code" text={phase.code} label={t("shell.auth.codex.copyCode")} />}
          <CopyButton key={phase.url} text={phase.url} label={t("shell.auth.codex.copyLink")} />
          {!phase.code && <Button variant="ghost" onClick={() => void signIn(true)}>{t("shell.auth.codex.useCode")}</Button>}
          <Button variant="ghost" onClick={cancel}>{t("shell.auth.codex.cancel")}</Button>
        </div>
      </div>
    );
  }
  if (phase.name === "done") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span role="status" className="text-fg-1">{who}</span>
        {onResend && <Button variant="primary" onClick={onResend}>{t("shell.auth.codex.resend")}</Button>}
      </div>
    );
  }
  if (account && !account.needsOpenai) return <span className="text-fg-2">{t("shell.auth.codex.ownProvider")}</span>;

  const failed = phase.name === "failed" ? phase : null;
  return (
    <div className="flex flex-col gap-2">
      {failed ? (
        <span role="alert" className="wrap-anywhere text-error">{t("shell.auth.codex.failed")} {failed.reason}</span>
      ) : checking || who ? (
        <span role="status" className="text-fg-2">{checking ? t("shell.auth.codex.checking") : who}</span>
      ) : null}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="flex flex-col items-start gap-1">
          <Button variant="primary" icon="login" onClick={() => void signIn(failed?.deviceCode ?? false)}>
            {t(`shell.auth.codex.${failed ? "retry" : account?.kind === "chatgpt" && !onResend ? "change" : account?.kind === "apiKey" ? "toSubscription" : "chatgpt"}`)}
          </Button>
          <span className="text-small text-fg-3">{t("shell.auth.codex.chatgptLine")}</span>
        </div>
        {onUseKey && (
          <div className="flex flex-col items-start gap-1">
            <Button onClick={onUseKey}>{t("shell.auth.codex.key")}</Button>
            <span className="text-small text-fg-3">{t("shell.auth.codex.keyLine")}</span>
          </div>
        )}
      </div>
    </div>
  );
}
