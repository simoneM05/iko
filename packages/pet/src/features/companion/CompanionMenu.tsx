import { type CSSProperties, type RefObject } from "react";
import { Icon } from "@thock/ui/kit/primitives";
import type { OverlayView } from "./overlay-view";

const ROW = "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left whitespace-nowrap hover:bg-hover";

/** The companion's right-click menu. In the place of its card, and not a
 *  popover: its window never has the focus, so nothing else would close it. */
export function CompanionMenu({ texts, onOpen, onKill, style, boxRef }: {
  texts: OverlayView["menu"];
  onOpen: () => void;
  onKill: () => void;
  style?: CSSProperties;
  boxRef?: RefObject<HTMLDivElement>;
}) {
  return (
    <div
      ref={boxRef}
      role="menu"
      style={style}
      className="absolute min-w-[176px] rounded-[16px] border border-line bg-raised p-1.5 text-ui text-fg-1 shadow-popover"
    >
      <button type="button" role="menuitem" onClick={onOpen} className={ROW}>
        <Icon name="conversation" />
        {texts.open}
      </button>
      <button type="button" role="menuitem" onClick={onKill} className={`${ROW} text-error`}>
        <Icon name="kill" />
        {texts.kill}
      </button>
    </div>
  );
}
