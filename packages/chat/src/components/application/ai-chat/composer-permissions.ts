import FilePen from "lucide-react/dist/esm/icons/file-pen";
import Gauge from "lucide-react/dist/esm/icons/gauge";
import GitMerge from "lucide-react/dist/esm/icons/git-merge";
import Route from "lucide-react/dist/esm/icons/route";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import ShieldX from "lucide-react/dist/esm/icons/shield-x";
import type { ComposerPermissionOption } from "./permission-menu";

/** The permission modes, in menu order. Auto is the default. */
export const COMPOSER_PERMISSIONS: ComposerPermissionOption[] = [
  {
    id: "auto",
    labelKey: "permissionAuto",
    descriptionKey: "permissionAutoDesc",
    icon: Gauge,
  },
  {
    id: "manual",
    labelKey: "permissionManual",
    descriptionKey: "permissionManualDesc",
    icon: GitMerge,
    flip: true,
  },
  {
    id: "acceptEdits",
    labelKey: "permissionAcceptEdits",
    descriptionKey: "permissionAcceptEditsDesc",
    icon: FilePen,
    optional: true,
  },
  {
    id: "plan",
    labelKey: "permissionPlan",
    descriptionKey: "permissionPlanDesc",
    icon: Route,
    flip: true,
  },
  {
    id: "dontAsk",
    labelKey: "permissionDontAsk",
    descriptionKey: "permissionDontAskDesc",
    icon: ShieldX,
    optional: true,
  },
  {
    id: "bypass",
    labelKey: "permissionBypass",
    descriptionKey: "permissionBypassDesc",
    icon: ShieldCheck,
  },
];
