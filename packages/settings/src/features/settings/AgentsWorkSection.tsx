import { useTranslation } from "react-i18next";
import Ban from "lucide-react/dist/esm/icons/ban";
import Coffee from "lucide-react/dist/esm/icons/coffee";
import Hourglass from "lucide-react/dist/esm/icons/hourglass";
import ListPlus from "lucide-react/dist/esm/icons/list-plus";
import Minimize2 from "lucide-react/dist/esm/icons/minimize-2";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import Users from "lucide-react/dist/esm/icons/users";
import { IS_LINUX, IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { setUiPref, useUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { COMPOSER_PERMISSIONS } from "@thock/chat/components/application/ai-chat/composer-permissions";
import { useChatStore } from "@thock/chat/features/chat/store";
import { PrefCard, PrefGroup, PrefPage, SelectRow, SwitchRow } from "./pref-rows";

/** The everyday modes; plan and "only what is allowed" are picked in the
 *  message box and listed here only while one of them is the current one. */
const EVERYDAY = ["manual", "acceptEdits", "auto", "bypass"];

/** General › Agents at work. */
export function AgentsWorkSection() {
  const { t } = useTranslation();
  const prefs = useUiPrefs();
  const permission = useChatStore((s) => s.permission);
  const setPermission = useChatStore((s) => s.setPermission);
  const modes = COMPOSER_PERMISSIONS.filter((mode) => EVERYDAY.includes(mode.id) || mode.id === permission);

  return (
    <PrefPage>
      <PrefGroup title={t("prefs.work.freedom")}>
        <PrefCard>
          <SelectRow
            anchor="permission"
            icon={ShieldCheck}
            label={t("prefs.work.permission")}
            description={t(`prefs.work.permissionDesc.${permission}`)}
            value={permission}
            options={modes.map((mode) => ({ id: mode.id, label: t(`chat.${mode.labelKey}`) }))}
            onChange={(id) => {
              const mode = modes.find((candidate) => candidate.id === id);
              if (mode) setPermission(mode.id);
            }}
          />
          <SelectRow
            anchor="maxRunning"
            icon={Users}
            label={t("prefs.work.together")}
            description={t("prefs.work.togetherDesc")}
            value={String(prefs.maxRunning)}
            options={[
              ...["2", "4", "8"].map((id) => ({ id, label: id })),
              { id: "0", label: t("prefs.work.noLimit") },
            ]}
            onChange={(id) => setUiPref("maxRunning", Number(id) as UiPrefs["maxRunning"])}
          />
          <SelectRow
            anchor="chatSpendCap"
            icon={Ban}
            label={t("prefs.work.spend")}
            description={t("prefs.work.spendDesc")}
            value={String(prefs.chatSpendCap)}
            options={[
              { id: "0", label: t("prefs.never") },
              ...["2", "5", "10"].map((id) => ({ id, label: `$${id}` })),
            ]}
            onChange={(id) => setUiPref("chatSpendCap", Number(id) as UiPrefs["chatSpendCap"])}
          />
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.work.during")}>
        <PrefCard>
          <SelectRow
            anchor="whileRunning"
            icon={ListPlus}
            label={t("prefs.work.typing")}
            description={t(prefs.whileRunning === "interrupt" ? "prefs.work.typingInterrupt" : "prefs.work.typingQueue")}
            value={prefs.whileRunning}
            options={[
              { id: "queue", label: t("prefs.work.queue") },
              { id: "interrupt", label: t("prefs.work.interrupt") },
            ]}
            onChange={(id) => setUiPref("whileRunning", id as UiPrefs["whileRunning"])}
          />
          {!isWeb && (IS_LINUX || IS_WINDOWS) && (
            <SwitchRow
              anchor="keepAwake"
              icon={Coffee}
              label={t("prefs.work.awake")}
              description={t("prefs.work.awakeDesc")}
              isSelected={prefs.keepAwake}
              onChange={(on) => setUiPref("keepAwake", on)}
            />
          )}
        </PrefCard>
      </PrefGroup>

      <PrefGroup title={t("prefs.work.stuck")}>
        <PrefCard>
          <SwitchRow
            anchor="resumeAtLimit"
            icon={Hourglass}
            label={t("prefs.work.resume")}
            description={t("prefs.work.resumeDesc")}
            isSelected={prefs.resumeAtLimit}
            onChange={(on) => setUiPref("resumeAtLimit", on)}
          />
          <SelectRow
            anchor="autoCompact"
            icon={Minimize2}
            label={t("prefs.work.compact")}
            description={t("prefs.work.compactDesc")}
            value={prefs.autoCompact ? "self" : "engine"}
            options={[
              { id: "self", label: t("prefs.work.compactSelf") },
              { id: "engine", label: t("prefs.work.compactEngine") },
            ]}
            onChange={(id) => setUiPref("autoCompact", id === "self")}
          />
        </PrefCard>
      </PrefGroup>
    </PrefPage>
  );
}
