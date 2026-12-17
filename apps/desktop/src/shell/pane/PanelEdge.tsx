import { useRef, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { kx } from "@thock/ui/kit/primitives";
import { pointerDrag } from "@thock/ui/kit/pointer-drag";
import { clampSize, SIZES, type PanelSize } from "./use-panels";

/**
 * The edge a panel is resized by: the left one for the width, the top one for
 * the height, on the line before it. Only a line moves during the drag,
 * the size changes on release: the conversation is laid out once. The arrow
 * keys work too, a double click goes back to the starting size.
 */
export function PanelEdge({ size, value, onResize }: { size: PanelSize; value: number; onResize: (value: number) => void }) {
  const { t } = useTranslation();
  const line = useRef<HTMLDivElement>(null);
  const wide = size === "width";
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    // What is on screen, which a small window keeps below the saved size.
    const from = wide ? box.width : box.height;
    const at = (p: { x: number; y: number }) => clampSize(size, from + (wide ? e.clientX - p.x : e.clientY - p.y));
    pointerDrag(e, {
      cursor: wide ? "col" : "row",
      threshold: 1,
      onMove: (p) => {
        if (!line.current) return;
        line.current.hidden = false;
        line.current.style.transform = `translate${wide ? "X" : "Y"}(${from - at(p)}px)`;
      },
      onDrop: (p) => onResize(at(p)),
      onEnd: () => {
        if (line.current) line.current.hidden = true;
      },
    });
  };
  return (
    <div
      role="separator"
      aria-orientation={wide ? "vertical" : "horizontal"}
      aria-label={t(wide ? "shell.pane.resize" : "shell.pane.resizeTerminal")}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onDoubleClick={() => onResize(SIZES[size][2])}
      onKeyDown={(e) => {
        const by = { ArrowLeft: 24, ArrowRight: -24 }[wide ? e.key : ""] ?? { ArrowUp: 24, ArrowDown: -24 }[wide ? "" : e.key];
        if (!by) return;
        e.preventDefault();
        onResize(value + by);
      }}
      className={kx(
        "absolute z-20 outline-none after:absolute after:rounded-full hover:after:bg-line-strong focus-visible:after:bg-accent-solid",
        wide ? "inset-y-0 -left-1 w-2 cursor-col-resize after:inset-y-0 after:left-[3px] after:w-0.5" : "inset-x-0 -top-1 h-2 cursor-row-resize after:inset-x-0 after:top-[3px] after:h-0.5",
      )}
    >
      <div ref={line} hidden aria-hidden className={kx("pointer-events-none absolute rounded-full bg-accent-solid", wide ? "inset-y-0 left-[3px] w-0.5" : "inset-x-0 top-[3px] h-0.5")} />
    </div>
  );
}
