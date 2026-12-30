import type { AgentRequest } from "@thock/workbench/features/agent-requests";

/** How a request of an agent reads, in its card and in the notice. */
export const lastPart = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export interface Words {
  ask: string;
  note: string;
  /** The whole path or address, for who points at the question. */
  whole?: string;
  yes: string;
  /** A yes for good, where there is one. */
  always?: string;
  no: string;
}

export function wordsOf({ project, wanted }: AgentRequest, t: (key: string, values?: Record<string, string>) => string): Words {
  const allow = { yes: t("site.readYes"), no: t("site.readNo") };
  const later = t("chat.agentAsk.notNow");
  switch (wanted.kind) {
    case "switch":
      return { ask: t(`chat.agentAsk.${wanted.off}Off`), note: t("chat.agentAsk.offNote"), yes: t("chat.agentAsk.turnOn"), no: later };
    case "site": {
      const how = wanted.uses ? "use" : "read";
      return { ask: t(`site.${how}Ask`, { site: wanted.site }), note: t(`site.${how}Note`), yes: t("site.once"), always: t("site.always"), no: allow.no };
    }
    case "file": {
      const how = wanted.publish ? "publish" : "open";
      return { ask: t(`chat.agentAsk.${how}File`, { path: wanted.path }), note: t(`chat.agentAsk.${how}FileNote`), whole: wanted.path, ...allow };
    }
    case "show": {
      const name = wanted.what === "panel" ? t(`chat.agentAsk.panel.${wanted.name}`) : wanted.what === "file" ? lastPart(wanted.name) : wanted.name;
      return { ask: t("chat.agentAsk.show", { project: lastPart(project), name }), note: "", whole: wanted.name, yes: t("chat.agentAsk.open"), no: later };
    }
  }
}
