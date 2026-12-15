import type { EngineId } from "@thock/workbench/features/settings/providers";
import { CliConfigBody } from "./CliConfigBody";
import { CliDeleteConfirm, CliProviderDialog } from "./CliConfigDialogs";
import { CliOfficialEditDialog } from "./CliOfficialEditDialog";
import { useCliConfig } from "./useCliConfig";

/**
 * One CLI's page under the CLI management nav group — the BoardUI ai-chat "Tools"
 * template language:
 *   Engine settings card (enable switch)
 *   → Official config / auth / Provider channels under one disabled-overlay wrapper
 *   → empty state.
 *
 * State and mutations live in useCliConfig; the loaded UI is CliConfigBody
 * and the dialogs are CliConfigDialogs.
 */
export function CliConfigSection({ engine }: { engine: EngineId }) {
  const cli = useCliConfig(engine);
  const { t, config, error } = cli;
  return (
    <div className="flex w-full flex-col gap-8">
      {error && (
        <p role="alert" className="text-body-regular text-text-error-primary">
          {t("common.error")}: {error}
        </p>
      )}
      {!config && !error && (
        <p className="text-body-regular text-text-tertiary">{t("common.loading")}</p>
      )}
      {config && <CliConfigBody cli={cli} />}
      <CliProviderDialog cli={cli} />
      <CliOfficialEditDialog cli={cli} />
      <CliDeleteConfirm cli={cli} />
    </div>
  );
}
