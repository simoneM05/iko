/** Which engine the page is about; the menu behind "+N" shows what each one has on. */
import { useTranslation } from "react-i18next";
import { EngineBar } from "@thock/ui/components/application/settings/engine-bar";
import { INK, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { DropdownMenuItem } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { Mark } from "./card-parts";
import { lookOf } from "./looks";
import type { ClaudeSkills, SkillRow, SkillTargetId, SkillTargetInfo } from "./types";
import { isOnFor } from "./utils";

export const engineName = (target: Pick<SkillTargetInfo, "id" | "label">) => CLI_DISPLAY_NAMES[target.id] ?? target.label;

export function EngineChoice({ engines, active, skills, claude, onSelect }: {
  engines: SkillTargetInfo[];
  active: SkillTargetId | null;
  skills: SkillRow[];
  claude: ClaudeSkills | null;
  onSelect: (id: SkillTargetId) => void;
}) {
  const { t } = useTranslation();
  return (
    <EngineBar
      ids={engines.map((engine) => engine.id as SkillTargetId)}
      active={active}
      onSelect={onSelect}
      label={t("pages.skills.engine")}
      moreLabel={(count) => t("pages.skills.moreEngines", { count })}
      menu={() => engines.map((engine) => {
        const on = skills.filter((skill) => isOnFor(skill, engine.id, claude));
        return (
          <DropdownMenuItem key={engine.id} aria-current={engine.id === active} onSelect={() => onSelect(engine.id as SkillTargetId)} className={cn("h-[42px] gap-3 rounded-[11px] px-3", engine.id === active && "bg-accent")}>
            <EngineIcon engine={engine.id} size={18} />
            <span className="min-w-0 flex-1 truncate font-medium">{engineName(engine)}</span>
            {on.length > 0 ? (
              <span className="flex items-center gap-2" aria-label={t("pages.skills.countOn", { count: on.length })}>
                {on.slice(0, 4).map((skill) => {
                  const look = lookOf(skill.name, skill.description);
                  return <span key={skill.id} className={INK} style={toneStyle(look.color)} title={skill.name}><Mark look={look} size={16} /></span>;
                })}
                {on.length > 4 ? <span className="text-small text-muted-foreground">+{on.length - 4}</span> : null}
              </span>
            ) : null}
          </DropdownMenuItem>
        );
      })}
    />
  );
}
