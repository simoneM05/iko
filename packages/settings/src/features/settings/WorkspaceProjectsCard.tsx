import type { Key } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import type { Workspace, WorkspaceGroup } from "@thock/ipc";

/** Width of the quiet row select (`variant="row"` draws the rest). */
const SELECT_TRIGGER = "w-auto";

/** Per-project group assignment list. A group dropdown with only "Ungrouped" is
 *  noise: the list only makes sense once at least one group exists. */
export function WorkspaceProjectsCard({
  workspaces,
  groups,
  onAssign,
}: {
  workspaces: Workspace[];
  groups: WorkspaceGroup[];
  onAssign: (workspaceId: string, key: Key | null) => void;
}) {
  const { t } = useTranslation();
  if (groups.length === 0 || workspaces.length === 0) return null;
  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsSectionLabel anchor="projects">
        {t("settings.projects")}
        <span className="ml-2 text-body-2-regular font-normal text-text-tertiary">
          {t("settings.projectsDesc")}
        </span>
      </SettingsSectionLabel>
      <SettingsCard>
        {workspaces.map((workspace) => (
          <SettingsRow
            key={workspace.id}
            label={workspace.name}
            description={workspace.path}
          >
            <Select
              aria-label={t("settings.projects")}
              selectedKey={workspace.groupId ?? ""}
              onSelectionChange={(key) => onAssign(workspace.id, key)}
              variant="row"
              triggerClassName={SELECT_TRIGGER}
            >
              <SelectItem id="">{t("settings.ungrouped")}</SelectItem>
              {groups.map((group) => (
                <SelectItem key={group.id} id={group.id}>
                  {group.name}
                </SelectItem>
              ))}
            </Select>
          </SettingsRow>
        ))}
      </SettingsCard>
    </div>
  );
}
