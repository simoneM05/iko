import { useTranslation } from "react-i18next";
import { useGitStore } from "@thock/git/features/git/store";
import { Icon, Kbd, ThockMark } from "@thock/ui/kit/primitives";
import { engineDisplayName } from "../../../components/application/ai-chat/session-engine-filter";
import { sessionKey, useChatStore } from "../store";
import { useSingleUse } from "../single-use";
import { centerColumnClass } from "../chat-column";
import type { ActiveSession } from "../store";

/**
 * What the conversation column shows before the first message. With a
 * draft open it says where the conversation will run (project, branch,
 * engine) and teaches the three keys that matter, drawn as keycaps; with no
 * project yet it says what is missing first. It never says "select a
 * session" while a new conversation is already open.
 */
export function ConversationWelcome({ active }: { active: ActiveSession | null }) {
  const { t } = useTranslation();
  const workspaces = useChatStore((s) => s.workspaces);
  const branch = useGitStore((s) => (active ? s.statusByWorkspace[active.workspacePath]?.branch : undefined));
  const project = workspaces.find((w) => w.path === active?.workspacePath);
  const wide = useChatStore((s) => s.wideLayout);

  const singleUse = useSingleUse(active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : "");

  if (!active) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="flex max-w-[420px] flex-col items-center gap-3 text-center">
          <ThockMark size={36} />
          <h2 className="text-hero text-fg-1">{t("shell.empty.title")}</h2>
          <p className="text-read text-fg-2">
            {workspaces.length === 0 ? t("chat.noWorkspaceHint") : t("shell.empty.body")}
          </p>
        </div>
      </div>
    );
  }

  const hints: { keys: string; label: string }[] = [
    { keys: "@", label: t("shell.welcome.mention") },
    { keys: "/", label: t("shell.welcome.command") },
    { keys: "Esc", label: t("shell.welcome.stop") },
  ];

  return (
    <div className="flex flex-1 items-end justify-center px-4 pb-10">
      {/* Same track as the composer, so the welcome and the field share one left edge. */}
      <div className={`flex flex-col gap-5 px-4 ${centerColumnClass(wide)}`}>
        <div key={String(singleUse)} className={singleUse ? "k-enter flex flex-col gap-2" : "flex flex-col gap-2"}>
          <ThockMark size={30} />
          <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.015em] text-fg-1">
            {t(singleUse ? "chat.singleUse.title" : "shell.empty.title")}
          </h2>
          {singleUse && <p className="max-w-[52ch] text-read text-fg-2">{t("chat.singleUse.body")}</p>}
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-read text-fg-2">
            <span>{t("shell.welcome.runsIn")}</span>
            {project && (
              <span className="inline-flex items-center gap-1 font-medium text-fg-1">
                <Icon name="project" size="inline" />
                {project.name}
              </span>
            )}
            {branch && (
              <span className="inline-flex items-center gap-1">
                <Icon name="branch" size="inline" />
                <span className="font-code text-small">{branch}</span>
              </span>
            )}
            <span>{t("shell.welcome.with", { engine: engineDisplayName(active.engine) })}</span>
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-2">
          {hints.map((hint) => (
            <li key={hint.keys} className="flex items-center gap-2 text-ui text-fg-2">
              <Kbd>{hint.keys}</Kbd>
              {hint.label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
