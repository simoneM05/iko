import { sortCx } from "../../../utils/cx";

/** Per-size class tables for the flat switch (see switch.tsx). The track
 *  keeps a 2px pad around the knob; `travel` = track width − knob − 2·pad. */
export const switchSizes = sortCx({
  sm: {
    track: "h-4 w-7",
    trackRadius: { pill: "rounded-full", rectangle: "rounded-[3px]" },
    thumb: "size-3",
    thumbRadius: { pill: "rounded-full", rectangle: "rounded-[1px]" },
    offset: "left-0.5 top-0.5",
    travel: "translate-x-3",
  },
  md: {
    // 36×20, knob 16 (docs/ricerca/design/impostazioni.md §5.4).
    track: "h-5 w-9",
    trackRadius: { pill: "rounded-full", rectangle: "rounded-[4px]" },
    thumb: "size-4",
    thumbRadius: { pill: "rounded-full", rectangle: "rounded-[2px]" },
    offset: "left-0.5 top-0.5",
    travel: "translate-x-4",
  },
  lg: {
    track: "h-6 w-11",
    trackRadius: { pill: "rounded-full", rectangle: "rounded-md" },
    thumb: "size-5",
    thumbRadius: { pill: "rounded-full", rectangle: "rounded-xs" },
    offset: "left-0.5 top-0.5",
    travel: "translate-x-5",
  },
});
