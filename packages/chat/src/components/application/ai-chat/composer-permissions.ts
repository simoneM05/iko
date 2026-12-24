import Hand from "lucide-react/dist/esm/icons/hand";
import ListChecks from "lucide-react/dist/esm/icons/list-checks";
import Lock from "lucide-react/dist/esm/icons/lock";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import ShieldOff from "lucide-react/dist/esm/icons/shield-off";
import type { ComposerPermissionOption } from "./permission-menu";

/** The permission modes, from the most careful to the freest. The one that
 *  checks nothing is `danger`: red, last, after a divider. */
export const COMPOSER_PERMISSIONS: ComposerPermissionOption[] = [
  { id: "plan", labelKey: "permissionPlan", descriptionKey: "permissionPlanDesc", icon: ListChecks },
  { id: "manual", labelKey: "permissionManual", descriptionKey: "permissionManualDesc", icon: Hand },
  {
    id: "acceptEdits",
    labelKey: "permissionAcceptEdits",
    descriptionKey: "permissionAcceptEditsDesc",
    icon: Pencil,
    optional: true,
  },
  { id: "auto", labelKey: "permissionAuto", descriptionKey: "permissionAutoDesc", icon: ShieldCheck },
  {
    id: "dontAsk",
    labelKey: "permissionDontAsk",
    descriptionKey: "permissionDontAskDesc",
    icon: Lock,
    optional: true,
  },
  {
    id: "bypass",
    labelKey: "permissionBypass",
    descriptionKey: "permissionBypassDesc",
    icon: ShieldOff,
    danger: true,
  },
];
