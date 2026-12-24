import { useTranslation } from "react-i18next";
import Tag from "lucide-react/dist/esm/icons/tag";
import UserRound from "lucide-react/dist/esm/icons/user-round";
import type { Facet, Kind, Status } from "./kind";
import { Face, KindTile, StatusIcon } from "./parts";

/** Name of one value of a facet, in headings, filters and chips. */
export function useFacetName() {
  const { t } = useTranslation();
  return (facet: Facet, value: string): string => {
    if (facet === "status") return t(`views.tracker.status.${value}`);
    if (facet === "kind") return t(value === "other" ? "views.tracker.noKind" : `views.tracker.kind.${value}`);
    return value || t(`views.tracker.groupNone.${facet}`);
  };
}

export function FacetIcon({ facet, value }: { facet: Facet; value: string }) {
  if (facet === "status") return <StatusIcon status={value as Status} />;
  if (facet === "kind") return <KindTile kind={value as Kind} />;
  if (facet === "assignee" && value) return <Face login={value} />;
  const Glyph = facet === "assignee" ? UserRound : Tag;
  return <Glyph aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function GroupHeading({ facet, value, count }: { facet: Facet; value: string; count: number }) {
  const name = useFacetName();
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
      <FacetIcon facet={facet} value={value} />
      <span className="truncate">{name(facet, value)}</span>
      <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
    </span>
  );
}
