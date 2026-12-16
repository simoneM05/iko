import { useTranslation } from "react-i18next";
import { PROJECT_ICON_NAMES, ProjectIcon } from "@thock/ui/kit/project-icons";
import { Button } from "@thock/ui/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@thock/ui/shadcn/dialog";
import { ToggleGroup, ToggleGroupItem } from "@thock/ui/shadcn/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/shadcn/tooltip";

/** Icon picker for one project: a grid of icons, applied on click. */
export function ProjectIconDialog(props: {
  project: string;
  icon: string | null;
  onPick: (icon: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const current = props.icon ?? "folder";
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t("projectIcon.title")}</DialogTitle>
          <DialogDescription>{t("projectIcon.description", { project: props.project })}</DialogDescription>
        </DialogHeader>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={1}
          value={current}
          onValueChange={(value) => {
            if (!value) return;
            props.onPick(value === "folder" ? null : value);
            props.onClose();
          }}
          className="grid w-full grid-cols-6 gap-1"
          aria-label={t("projectIcon.title")}
        >
          {PROJECT_ICON_NAMES.map((name) => (
            <Tooltip key={name}>
              <TooltipTrigger asChild>
                <ToggleGroupItem value={name} aria-label={t(`projectIcon.names.${name}`)} className="h-11 w-full">
                  <ProjectIcon icon={name} size={20} />
                </ToggleGroupItem>
              </TooltipTrigger>
              <TooltipContent>{t(`projectIcon.names.${name}`)}</TooltipContent>
            </Tooltip>
          ))}
        </ToggleGroup>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
