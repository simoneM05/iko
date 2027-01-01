/**
 * A skill from a folder: Kitsubi makes its own copy and gives it to the chosen
 * engines. Only folders inside an engine's own skills are accepted: the
 * backend takes a relative path, never one from anywhere on the disk.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import FolderPlus from "@thock/ui/icons/folder-plus";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { CHOICE, FIELD, PILL, PILL_PRIMARY, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cn } from "@thock/ui/shadcn/utils";
import { pickDirectory } from "@thock/ipc/platform";
import { BODY, CardHead, CloseButton, FOOT, SOFT } from "./card-parts";
import type { SkillTargetId, SkillTargetInfo } from "./types";
import { defaultTargets, relativeToRoot } from "./utils";

export const IMPORT_TILE = "import-skill";

export function ImportCard({ targets, busy, error, onImport, onClosed }: {
  targets: SkillTargetInfo[];
  busy: boolean;
  error: string | null;
  onImport: (directory: string, engines: SkillTargetId[]) => void;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  // A copy for an engine that is not here would be read by nobody.
  const here = targets.filter((target) => target.available !== false);
  const offered = here.length > 0 ? here : targets;
  const [directory, setDirectory] = useState("");
  const [chosen, setChosen] = useState<SkillTargetId[]>(() => defaultTargets(offered));
  const [outside, setOutside] = useState(false);
  const wanted = directory.trim();
  const ready = wanted !== "" && chosen.length > 0 && !busy;
  const send = () => { if (ready) onImport(wanted, chosen); };

  const pick = async () => {
    const picked = await pickDirectory(t("skills.import.pickTitle"));
    if (!picked) return;
    const inside = relativeToRoot(picked, targets);
    setOutside(!inside);
    if (inside) setDirectory(inside.directory);
  };

  return (
    <GrowingCard tileId={IMPORT_TILE} label={t("pages.skills.add")} lit={false} style={toneStyle("#8e98a6")} view={`${outside}${error}`} width={506} onClosed={onClosed}>
      {(close) => (
        <>
          <CardHead look={{ icon: FolderPlus, color: "" }} lit={false} title={t("pages.skills.add")}><CloseButton onClick={() => close()} /></CardHead>
          <div className={BODY}>
            <p className="text-[17px] leading-[25px] text-pretty">{t("pages.skills.addWhat")} <span className="text-foreground/66">{t("pages.skills.addKeeps")}</span></p>
            <div className="mt-4 flex items-center gap-2">
              <input
                value={directory}
                autoComplete="off"
                spellCheck={false}
                aria-label={t("pages.skills.addFolder")}
                placeholder={t("skills.import.directoryPlaceholder")}
                onChange={(event) => { setDirectory(event.target.value); setOutside(false); }}
                onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) send(); }}
                className={FIELD}
              />
              <button type="button" className={PILL} onClick={() => void pick()}>{t("pages.skills.pick")}</button>
            </div>
            {outside ? (
              <div role="alert" className="mt-3 text-small">
                <p>{t("pages.skills.outside")}</p>
                {offered.map((target) => <p key={target.id} className={cn("mt-0.5 wrap-anywhere", SOFT)}>{target.path}</p>)}
              </div>
            ) : null}
            <h3 className={cn("mt-4 mb-2 text-small font-medium", SOFT)}>{t("pages.skills.onFor")}</h3>
            <div className="flex flex-wrap gap-2">
              {offered.map((target) => {
                const id = target.id as SkillTargetId;
                const on = chosen.includes(id);
                return (
                  <button key={id} type="button" aria-pressed={on} className={CHOICE} onClick={() => setChosen(on ? chosen.filter((other) => other !== id) : [...chosen, id])}>
                    <EngineIcon engine={id} size={16} />
                    {CLI_DISPLAY_NAMES[id] ?? target.label}
                  </button>
                );
              })}
            </div>
            {error ? <p role="alert" className="mt-3 text-small wrap-anywhere">{error}</p> : null}
          </div>
          <div className={FOOT}>
            <span className="flex-1" />
            <button type="button" disabled={!ready} className={cn(PILL, PILL_PRIMARY)} onClick={send}>{t("pages.skills.addNow")}</button>
          </div>
        </>
      )}
    </GrowingCard>
  );
}
