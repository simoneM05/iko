import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "@thock/ipc/clipboard";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Icon } from "@thock/ui/kit/primitives";

const COPIED_MS = 1200;

/** The short id of a commit; a click copies it whole. */
export function CommitHash({ id }: { id: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <PlainButton
      aria-label={`${t("git.copyId")} ${id.slice(0, 7)}`}
      title={t("git.copyId")}
      onClick={() => void copyText(id).then(setCopied)}
      className="flex shrink-0 cursor-pointer items-center gap-1 font-code hover:text-fg-1"
    >
      {id.slice(0, 7)}
      <Icon name={copied ? "check" : "copy"} className="size-3" />
    </PlainButton>
  );
}
