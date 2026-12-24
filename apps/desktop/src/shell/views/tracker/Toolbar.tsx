import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import Columns3 from "lucide-react/dist/esm/icons/columns-3";
import Layers from "lucide-react/dist/esm/icons/layers";
import List from "lucide-react/dist/esm/icons/list";
import ListFilter from "lucide-react/dist/esm/icons/list-filter";
import Network from "lucide-react/dist/esm/icons/network";
import Search from "lucide-react/dist/esm/icons/search";
import X from "lucide-react/dist/esm/icons/x";
import type { GithubIssue } from "@thock/ipc/ipc";
import { Button } from "@thock/ui/shadcn/button";
import { Checkbox } from "@thock/ui/shadcn/checkbox";
import { Input } from "@thock/ui/shadcn/input";
import { Popover, PopoverContent, PopoverTrigger } from "@thock/ui/shadcn/popover";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@thock/ui/shadcn/select";
import { Tabs, TabsList, TabsTrigger } from "@thock/ui/shadcn/tabs";
import { activeFacets, DEFAULT_FILTERS, facetOptions, toggleValue, type FacetOption, type Filters } from "./filters";
import { FacetIcon, useFacetName } from "./GroupHeading";
import { GROUPS, type Facet, type GroupBy } from "./kind";
import type { IssueIndex } from "./map";

export const TRACKER_VIEWS = ["list", "board", "map"] as const;
export type TrackerView = (typeof TRACKER_VIEWS)[number];
const VIEW_ICON = { list: List, board: Columns3, map: Network } as const;

interface ToolbarProps {
  issues: GithubIssue[];
  index: IssueIndex;
  query: string;
  onQuery: (query: string) => void;
  filters: Filters;
  onFilters: (filters: Filters) => void;
  groupBy: GroupBy;
  onGroupBy: (groupBy: GroupBy) => void;
  view: TrackerView;
  onView: (view: TrackerView) => void;
}

/** What to show on the left (search, filters), how on the right (grouping,
 *  view). Changed filters are chips under the bar, removable one by one. */
export function Toolbar(props: ToolbarProps) {
  const { t } = useTranslation();
  // The board's columns are the statuses: grouping by them says nothing new.
  const groups: readonly GroupBy[] = props.view === "board" ? GROUPS.filter((g) => g !== "status") : GROUPS;
  const groupBy = groups.includes(props.groupBy) ? props.groupBy : "none";
  return (
    <div className="sticky top-0 z-20 -mx-2 flex flex-col gap-2 rounded-lg bg-sheet/90 p-2 backdrop-blur-md">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-[320px] min-w-[160px] flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={props.query}
            onChange={(e) => props.onQuery(e.target.value)}
            placeholder={t("views.tracker.search")}
            aria-label={t("views.tracker.search")}
            title={t("views.tracker.searchHelp")}
            className="h-8 pl-8"
          />
        </div>
        <FilterMenu {...props} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {props.view !== "map" && (
            <Select value={groupBy} onValueChange={(v) => props.onGroupBy(v as GroupBy)}>
              <SelectTrigger size="sm" aria-label={t("views.tracker.groupBy")}>
                <Layers aria-hidden />
                {groupBy === "none" ? t("views.tracker.group.none") : t("views.tracker.groupedBy", { what: t(`views.tracker.group.${groupBy}`).toLowerCase() })}
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {groups.map((g) => (
                  <SelectItem key={g} value={g}>
                    {t(`views.tracker.group.${g}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Tabs value={props.view} onValueChange={(v) => props.onView(v as TrackerView)}>
            <TabsList className="h-8">
              {TRACKER_VIEWS.map((v) => {
                const ViewIcon = VIEW_ICON[v];
                return (
                  <TabsTrigger key={v} value={v}>
                    <ViewIcon aria-hidden />
                    {t(`views.tracker.view.${v}`)}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>
      </div>
      <FilterChips filters={props.filters} onFilters={props.onFilters} />
    </div>
  );
}

function FilterMenu({ issues, index, filters, onFilters }: ToolbarProps) {
  const { t } = useTranslation();
  const options = useMemo(() => facetOptions(issues, filters, index), [issues, filters, index]);
  const active = activeFacets(filters).length;
  const facet = (f: Facet) => (
    <FilterFacet facet={f} options={options[f]} chosen={filters[f]} onToggle={(v) => onFilters(toggleValue(filters, f, v))} />
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <ListFilter />
          {t("views.tracker.filters")}
          {active > 0 && <span className="text-muted-foreground tabular-nums">{active}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="grid max-h-[min(70vh,var(--radix-popover-content-available-height))] w-[min(560px,calc(100vw-32px))] grid-cols-1 gap-x-4 gap-y-3 overflow-y-auto p-3 sm:grid-cols-2"
      >
        <div className="flex flex-col gap-3">
          {facet("status")}
          {facet("kind")}
        </div>
        <div className="flex flex-col gap-3">
          {facet("area")}
          {facet("assignee")}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function FilterFacet(props: { facet: Facet; options: FacetOption[]; chosen: string[]; onToggle: (value: string) => void }) {
  const { t } = useTranslation();
  const name = useFacetName();
  // A facet with nothing to tell apart ("No area: 60") is not a filter.
  if (props.options.length < 2 && props.chosen.length === 0) return null;
  return (
    <fieldset>
      <legend className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t(`views.tracker.group.${props.facet}`)}</legend>
      {props.options.map(({ value, count }) => (
        <label
          key={value}
          className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring"
        >
          <Checkbox
            checked={props.chosen.includes(value)}
            onCheckedChange={() => props.onToggle(value)}
            // The whole row shows the focus ring.
            className="focus-visible:ring-0"
          />
          <FacetIcon facet={props.facet} value={value} />
          <span className="min-w-0 flex-1 truncate">{name(props.facet, value)}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        </label>
      ))}
    </fieldset>
  );
}

function FilterChips({ filters, onFilters }: Pick<ToolbarProps, "filters" | "onFilters">) {
  const { t } = useTranslation();
  const name = useFacetName();
  const active = activeFacets(filters);
  if (active.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {active.map((facet) => {
        const what = t(`views.tracker.group.${facet}`);
        const values = filters[facet].map((v) => name(facet, v)).join(", ") || t("views.tracker.any");
        return (
          <span key={facet} className="inline-flex h-7 max-w-full items-center rounded-md border bg-card pl-2 text-xs">
            <span className="shrink-0 text-muted-foreground">{what}:&nbsp;</span>
            <span className="max-w-[280px] truncate">{values}</span>
            <ToolButton
              aria-label={t("views.tracker.removeFilter", { what })}
              onClick={() => onFilters({ ...filters, [facet]: DEFAULT_FILTERS[facet] })}
              className="ml-1 rounded-l-none"
            >
              <X aria-hidden className="size-3.5" />
            </ToolButton>
          </span>
        );
      })}
      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => onFilters(DEFAULT_FILTERS)}>
        {t("views.tracker.clearFilters")}
      </Button>
    </div>
  );
}
