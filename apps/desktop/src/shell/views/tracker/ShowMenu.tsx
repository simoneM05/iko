import { useTranslation } from "react-i18next";
import EyeOff from "@thock/ui/icons/eye-off";
import Eye from "@thock/ui/icons/eye";
import { Button } from "@thock/ui/shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "@thock/ui/shadcn/popover";
import { Switch } from "@thock/ui/shadcn/switch";
import { STATUSES, type Status } from "./kind";
import { StatusIcon } from "./parts";

/** Which columns are on the board. The button says how many are not. */
export function ShowMenu(props: { counts: Record<Status, number>; hidden: Status[]; onHidden: (hidden: Status[]) => void }) {
  const { t } = useTranslation();
  const { counts, hidden, onHidden } = props;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm">
          {hidden.length > 0 ? <EyeOff /> : <Eye />}
          {hidden.length > 0 ? t("views.tracker.hiddenCount", { count: hidden.length }) : t("views.tracker.show")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t("views.tracker.show")} className="w-60 p-1.5">
        {STATUSES.map((status) => (
          <label key={status} className="flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-accent">
            <StatusIcon status={status} />
            <span className="min-w-0 flex-1 truncate">{t(`views.tracker.status.${status}`)}</span>
            <span aria-hidden className="text-muted-foreground tabular-nums">
              {counts[status]}
            </span>
            <Switch
              size="sm"
              aria-label={t(`views.tracker.status.${status}`)}
              checked={!hidden.includes(status)}
              onCheckedChange={(on) => onHidden(STATUSES.filter((s) => (s === status ? !on : hidden.includes(s))))}
            />
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}
