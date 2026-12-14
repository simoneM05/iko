import { createContext, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Icon } from "@thock/ui/kit/primitives";
import { engineDisplayName } from "../../../components/application/ai-chat/session-engine-filter";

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

export function AuthRequiredCard({ engine, text }: { engine: string; text: string }) {
  const { t } = useTranslation();
  const launch = useContext(EngineLoginContext);
  const [state, setState] = useState<LaunchState>("idle");
  const onLogin = async () => {
    if (!launch) return;
    setState("starting");
    setState((await launch.login(engine)) ? "started" : "failed");
  };
  return (
    <div
      role="alert"
      className="flex max-w-[560px] gap-3 rounded-lg border border-line-subtle bg-raised p-3 text-ui"
    >
      <Icon name="login" className="mt-0.5 text-waiting" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-heading text-fg-1">{t("shell.auth.title")}</span>
        <span className="text-fg-2">{t("shell.auth.body", { engine: engineDisplayName(engine) })}</span>
        {/* The CLI's own words, for searching and support. */}
        <span className="font-code text-small text-fg-3">{text.trim()}</span>
        {launch?.canLogin(engine) && (
          <div className="mt-2 flex items-center gap-3">
            <Button
              variant="primary"
              icon="login"
              disabled={state === "starting"}
              onClick={() => void onLogin()}
            >
              {t("shell.auth.login")}
            </Button>
            {state === "started" && <span className="text-small text-fg-2">{t("shell.auth.started")}</span>}
            {state === "failed" && <span className="text-small text-error">{t("shell.auth.failed")}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
