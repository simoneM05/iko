import { useTranslation } from "react-i18next";
import type { Artifact } from "@thock/ipc";
import { ArtifactGallery } from "@thock/chat/features/chat/artifact-panel/ArtifactGallery";
import { Icon } from "@thock/ui/kit/primitives";
import { EmptyState, PageFrame } from "./PageFrame";

/** Artifacts (#57): the pages the AI made. One opens beside the conversation
 *  that made it, where it can be changed by asking. */
export function ArtifactsPage({ onOpen }: { onOpen: (item: Artifact) => void }) {
  const { t } = useTranslation();
  return (
    <PageFrame title={t("shell.artifacts")} subtitle={t("views.artifacts.subtitle")}>
      <ArtifactGallery
        onOpen={onOpen}
        empty={<EmptyState icon={<Icon name="artifact" size="empty" />} title={t("views.artifacts.emptyTitle")} body={t("views.artifacts.emptyBody")} />}
      />
    </PageFrame>
  );
}
