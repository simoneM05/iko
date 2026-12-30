import { createContext, useContext, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { isWeb } from "@thock/ipc/platform";
import { cx } from "@thock/ui/utils/cx";
import { Button, Icon, IconButton } from "@thock/ui/kit/primitives";
import { engineDisplayName } from "../../../components/application/ai-chat/session-engine-filter";
import { useCodexSignIn } from "../codex-sign-in";
import { CodexSignIn } from "./CodexSignIn";

/**
 * Text a CLI prints instead of an answer when it is not signed in. Matched
 * only on short replies so a long answer that merely mentions "/login" is
 * never turned into a card.
 */
const AUTH_REQUIRED = [
  /\bnot logged in\b/i,
  /\bplease run \/login\b/i,
  /\binvalid api key\b/i,
  /\bplease (log ?in|sign in)\b/i,
];

export function isAuthRequiredText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= 240 && AUTH_REQUIRED.some((re) => re.test(trimmed));
}

/** Starts the engine's own login in the built-in terminal. Provided by the
 *  app shell (it owns the terminal pane); without it, or for an engine it
 *  cannot sign in, the card shows no button. */
export interface EngineLoginLauncher {
  canLogin: (engine: string) => boolean;
  login: (engine: string) => Promise<boolean>;
}
export const EngineLoginContext = createContext<EngineLoginLauncher | null>(null);

type LaunchState = "idle" | "starting" | "started" | "failed";

interface AuthRequiredCardProps {
  engine: string;
  /** The CLI's own words, for searching and support. */
  text: string;
  className?: string;
  onDismiss?: () => void;
  /** Sends again the message that found nobody signed in. */
  onResend?: () => void;
}

/** Codex signs in from here on the desktop; the others, and the web, go
 *  through the terminal. */
export function AuthRequiredCard(props: AuthRequiredCardProps) {
  return props.engine === "codex" && !isWeb ? <CodexCard {...props} /> : <TerminalCard {...props} />;
}

function CodexCard({ onResend, ...frame }: AuthRequiredCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Signed in: what was wrong is no longer true.
  const isDone = useCodexSignIn((s) => s.phase.name === "done");
  return (
    <Frame {...frame} text={isDone ? "" : frame.text} title={t("shell.auth.codex.title")} body={isDone ? "" : t("shell.auth.codex.body")}>
      <CodexSignIn onUseKey={() => navigate("/settings?page=cli:codex")} onResend={onResend} />
    </Frame>
  );
}

function Frame({ title, body, text, className, onDismiss, children }: Omit<AuthRequiredCardProps, "engine" | "onResend"> & { title: string; body: string; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className={cx("flex max-w-[560px] gap-3 rounded-lg border border-line-subtle bg-raised p-3 text-ui", className)}>
      <Icon name="login" className="mt-0.5 text-waiting" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-heading text-fg-1">{title}</span>
        {body && <span className="text-fg-2">{body}</span>}
        {text && <span className="wrap-anywhere font-code text-small text-fg-3">{text.trim()}</span>}
        {children && <div className="mt-2">{children}</div>}
      </div>
      {onDismiss && <IconButton icon="close" label={t("common.close")} size="sm" onClick={onDismiss} />}
    </div>
  );
}

function TerminalCard({ engine, onResend: _, ...frame }: AuthRequiredCardProps) {
  const { t } = useTranslation();
  const launch = useContext(EngineLoginContext);
  const [state, setState] = useState<LaunchState>("idle");
  const onLogin = async () => {
    if (!launch) return;
    setState("starting");
    setState((await launch.login(engine)) ? "started" : "failed");
  };
  return (
    <Frame {...frame} title={t("shell.auth.title")} body={t("shell.auth.body", { engine: engineDisplayName(engine) })}>
      {launch?.canLogin(engine) && (
        <div className="flex items-center gap-3">
          <Button variant="primary" icon="login" disabled={state === "starting"} onClick={() => void onLogin()}>
            {t("shell.auth.login")}
          </Button>
          {state === "started" && <span className="text-small text-fg-2">{t("shell.auth.started")}</span>}
          {state === "failed" && <span className="text-small text-error">{t("shell.auth.failed")}</span>}
        </div>
      )}
    </Frame>
  );
}
