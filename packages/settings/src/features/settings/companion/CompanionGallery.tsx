import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import Copy from "lucide-react/dist/esm/icons/copy";
import Download from "lucide-react/dist/esm/icons/download";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Plus from "lucide-react/dist/esm/icons/plus";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import Upload from "lucide-react/dist/esm/icons/upload";
import { ipc } from "@thock/ipc";
import { pickFile, pickSavePath } from "@thock/ipc/platform";
import { Button } from "@thock/ui/components/base/buttons/button";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";
import { CompanionPortrait } from "@thock/pet/features/companion/CompanionCanvas";
import {
  createCompanion,
  deleteCompanion,
  MAX_CUSTOM,
  updatePrefs,
  type CompanionEntry,
} from "@thock/pet/features/companion/companion-store";
import { expandCompanion } from "@thock/pet/features/companion/expand";
import {
  checkCompanion,
  companionFileName,
  companionText,
  type Companion,
} from "@thock/pet/features/companion/format";
import { companionErrorText, companionName, copyName } from "./companion-text";

const TILE =
  "flex h-28 flex-col items-center justify-end gap-1 rounded-2xl pb-2.5 text-ui transition-colors duration-(--k-dur-instant)";

function Tile({ entry, selected }: { entry: CompanionEntry; selected: boolean }) {
  const { t } = useTranslation();
  const design = useMemo(() => expandCompanion(entry.companion), [entry.companion]);
  return (
    <PlainButton
      aria-pressed={selected}
      onClick={() => {
        if (!selected) void updatePrefs({ selected: entry.id });
      }}
      className={kx(
        TILE,
        selected ? "bg-raised font-medium text-fg-1 ring-2 ring-fg-1" : "bg-raised text-fg-2 ring-1 ring-line hover:text-fg-1 hover:ring-line-strong",
      )}
    >
      <CompanionPortrait design={design} className="h-[73px] w-24" />
      <span className="max-w-full truncate px-2">{companionName(entry, t)}</span>
    </PlainButton>
  );
}

/** Choose tab: the companions, and what can be done with the chosen one. */
export function CompanionGallery({
  entries,
  selected,
  onCustomize,
}: {
  entries: readonly CompanionEntry[];
  selected: CompanionEntry;
  onCustomize: () => void;
}) {
  const { t } = useTranslation();
  /** Id of the one whose Delete was pressed once. */
  const [deleting, setDeleting] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const name = companionName(selected, t);

  const add = (companion: Companion): boolean => {
    const added = createCompanion(companion) !== null;
    setNotice(added ? null : { text: t("companion.full", { max: MAX_CUSTOM }), failed: true });
    return added;
  };
  const importFile = async () => {
    try {
      const path = await pickFile(t("companion.importFile"), [{ name: "JSON", extensions: ["json"] }]);
      if (!path) return;
      const result = checkCompanion(await ipc.importCompanion(path));
      if (!result.ok) {
        const reason = companionErrorText(result.error, t);
        setNotice({ text: t("companion.line", { n: result.error.line + 1, message: reason }), failed: true });
      } else if (add(result.companion)) {
        const { companion } = result;
        setNotice({
          text: t("companion.imported", { name: companion.name || t(`companion.models.${companion.shape.body}`) }),
          failed: false,
        });
      }
    } catch (error) {
      setNotice({ text: String(error), failed: true });
    }
  };
  const exportFile = async () => {
    try {
      const path = await pickSavePath(t("companion.exportFile"), companionFileName(name));
      if (!path) return;
      await ipc.exportCompanion(path, companionText({ ...selected.companion, name }));
      setNotice(null);
    } catch (error) {
      setNotice({ text: String(error), failed: true });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t("companion.models.title")} className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2.5">
        {entries.map((entry) => (
          <Tile key={entry.id} entry={entry} selected={entry.id === selected.id} />
        ))}
        <PlainButton
          onClick={() => {
            if (add({ ...selected.companion, name: t("companion.newName") })) onCustomize();
          }}
          className={kx(TILE, "bg-raised text-fg-2 ring-1 ring-line hover:text-fg-1 hover:ring-line-strong")}
        >
          <Plus className="mb-5 size-5" aria-hidden />
          {t("companion.create")}
        </PlainButton>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button leadingIcon={Pencil} onClick={onCustomize}>
          {t("companion.customize")}
        </Button>
        <Button
          variant="secondary"
          leadingIcon={Copy}
          onClick={() => void add({ ...selected.companion, name: copyName(name) })}
        >
          {t("companion.duplicate")}
        </Button>
        {selected.model === null && (
          <Button
            variant={deleting === selected.id ? "danger" : "secondary"}
            leadingIcon={Trash2}
            onBlur={() => setDeleting(null)}
            onClick={() => {
              if (deleting !== selected.id) {
                setDeleting(selected.id);
                return;
              }
              setDeleting(null);
              deleteCompanion(selected.id);
            }}
          >
            {deleting === selected.id ? t("companion.deleteSure") : t("companion.delete")}
          </Button>
        )}
        <span className="flex-1" />
        <Button variant="secondary" leadingIcon={Upload} onClick={() => void importFile()}>
          {t("companion.importFile")}
        </Button>
        <Button variant="secondary" leadingIcon={Download} onClick={() => void exportFile()}>
          {t("companion.exportFile")}
        </Button>
      </div>
      <p role="status" className={kx("text-ui empty:hidden", notice?.failed ? "text-error" : "text-fg-2")}>
        {notice?.text}
      </p>
    </div>
  );
}
