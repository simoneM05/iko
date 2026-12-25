import { useTranslation } from "react-i18next";
import { Icon, IconButton } from "@thock/ui/kit/primitives";

/** Inline error line under the header; without `onDismiss` it goes away by
 *  itself, once what failed works. */
export function HeaderError({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="mx-3 mb-2 flex items-start gap-2 rounded-md bg-error-bg py-1 pr-1 pl-2"
    >
      <Icon name="error" size="inline" className="mt-px text-error" />
      <p className="min-w-0 flex-1 break-words text-small text-fg-1">{message}</p>
      {onDismiss && <IconButton icon="close" size="sm" label={t("common.close")} onClick={onDismiss} />}
    </div>
  );
}
