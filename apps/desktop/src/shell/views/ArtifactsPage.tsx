import { useTranslation } from "react-i18next";
import { Icon } from "@thock/ui/kit/primitives";
import { EmptyState, PageFrame } from "./PageFrame";

/** Artifacts (#57): where pages, apps and diagrams the AI makes will be
 *  collected and opened in an isolated preview. Not built yet: the page says
 *  so plainly instead of showing invented examples. */
export function ArtifactsPage() {
  const { t } = useTranslation();
  return (
    <PageFrame title={t("shell.artifacts")} subtitle={t("views.artifacts.subtitle")}>
      <EmptyState icon={<Icon name="artifact" size="empty" />} title={t("views.artifacts.emptyTitle")} body={t("views.artifacts.emptyBody")} />
    </PageFrame>
  );
}
