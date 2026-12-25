import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cx } from "@thock/ui/utils/cx";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { GAP, layout, MIN_HEIGHT, MIN_WIDTH, type Rect } from "./treemap";

/** What a block of the map says and does. */
export interface Tile {
  id: string;
  tokens: number;
  name: string;
  detail?: string;
  /** Said on the pointer: "Open", "Turn off". */
  action?: string;
  /** What a click tells instead, beside the block. */
  tell?: string;
  onClick?: () => void;
  /** Off: an outline, and no weight when it was never measured. */
  off?: boolean;
}

/** The room of the map at the size the dialog has on a large window. */
const WIDTH = 706;
const HEIGHT = 476;
const POPOVER = { w: 268, h: 196 };
const OFF_HEIGHT = 92;

const numberSize = ({ w, h }: Rect) => {
  const side = Math.min(w, h);
  return side > 170 ? 36 : side > 118 ? 25 : side > 90 ? 19 : 14;
};

/** What is off has no size to show: an even grid. */
function grid(count: number, width: number): { rects: Rect[]; height: number } {
  const columns = Math.max(1, Math.min(3, Math.floor((width + GAP) / (MIN_WIDTH + GAP))));
  const wide = (width - (columns - 1) * GAP) / columns;
  const rects = Array.from({ length: count }, (_, i) => {
    const x = Math.round((i % columns) * (wide + GAP));
    return { x, y: Math.floor(i / columns) * (OFF_HEIGHT + GAP), w: Math.round(wide), h: OFF_HEIGHT };
  });
  return { rects, height: Math.ceil(count / columns) * (OFF_HEIGHT + GAP) - GAP };
}

function Block({ tile, rect, first, index, count, picked, onTell }: {
  tile: Tile;
  rect: Rect;
  /** The heaviest: inverted. */
  first: boolean;
  index: number;
  count: number;
  picked: boolean;
  onTell: () => void;
}) {
  const onClick = tile.onClick ?? (tile.tell ? onTell : undefined);
  const Tag = onClick ? "button" : "div";
  const tall = rect.h >= MIN_HEIGHT + 24;
  const mix = count < 2 ? 9 : 17 - (11 * index) / (count - 1);
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      data-context-block={tile.id}
      title={tile.name}
      aria-label={[tile.action, tile.name, tile.tokens > 0 ? formatTokens(tile.tokens) : null].filter(Boolean).join(" ")}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        ...(tile.off
          ? {}
          : { background: first ? "var(--foreground)" : `color-mix(in srgb, var(--foreground) ${mix.toFixed(1)}%, var(--popover))` }),
      }}
      className={cx(
        "group absolute flex flex-col justify-between overflow-hidden rounded-[13px] px-[13px] py-[11px] text-left text-[13.5px] leading-[18px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        "transition-[left,top,width,height,filter] duration-(--k-dur-slow) ease-(--k-ease) motion-reduce:transition-none",
        tile.off ? "text-muted-foreground ring-1 ring-border ring-inset" : first ? "text-background" : "text-foreground",
        picked && "ring-2 ring-ring ring-inset",
        onClick && "cursor-pointer",
        onClick && (tile.off ? "hover:text-foreground hover:ring-muted-foreground" : "hover:brightness-95 dark:hover:brightness-112"),
      )}
    >
      <span className="block max-w-full min-w-0">
        <span className={cx("block font-medium", tall && !tile.off ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate")}>{tile.name}</span>
        {tile.detail && tall && <span className="mt-0.5 block truncate text-[12.5px] leading-[17px] opacity-75">{tile.detail}</span>}
      </span>
      <span className="flex items-end justify-between gap-2 tabular-nums">
        <span className="font-medium tracking-[-.01em]" style={{ fontSize: tile.off ? 19 : numberSize(rect), lineHeight: 1.05 }}>
          {tile.tokens > 0 ? formatTokens(tile.tokens) : ""}
        </span>
        <span className="relative min-w-0 text-[12.5px] leading-[15px] whitespace-nowrap">
          {tile.detail && !tall && rect.w > 150 && (
            <span className={cx("opacity-75", tile.action && "group-hover:invisible group-focus-visible:invisible")}>{tile.detail}</span>
          )}
          {tile.action && (
            <span aria-hidden className="absolute right-0 bottom-0 opacity-0 transition-opacity duration-(--k-dur-fast) group-hover:opacity-100 group-focus-visible:opacity-100">
              {tile.action}
            </span>
          )}
        </span>
      </span>
    </Tag>
  );
}

/** The blocks of one level, in the room there is: when they do not all fit
 *  at a readable size, the map grows and scrolls. */
export function BlockMap({ id, tiles, even = false, invert = true, max, told, onTell, empty }: {
  /** The level shown: another one starts from its top. */
  id: string;
  tiles: Tile[];
  /** All of one size, for what is off. */
  even?: boolean;
  invert?: boolean;
  /** Window size, for the share of a block. */
  max: number;
  /** The block being told about. */
  told: string | null;
  onTell: (id: string | null) => void;
  empty: string;
}) {
  const { t } = useTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: WIDTH, h: HEIGHT });
  useLayoutEffect(() => {
    const box = scroller.current;
    const area = inner.current;
    if (!box || !area) return;
    const measure = () => {
      const next = { w: area.clientWidth || WIDTH, h: box.clientHeight || HEIGHT };
      setRoom((old) => (old.w === next.w && old.h === next.h ? old : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [id]);

  const { rects, height } = even ? grid(tiles.length, room.w) : layout(tiles.map((tile) => tile.tokens), room.w, room.h);
  const at = tiles.findIndex((tile) => tile.id === told);
  const tile = at < 0 ? null : tiles[at];
  const rect = at < 0 ? null : rects[at];
  let beside = { left: 0, top: 0 };
  if (rect) {
    const right = rect.x + rect.w + 8;
    const left = rect.x - POPOVER.w - 8;
    const over = Math.max(0, Math.min(rect.x + 14, room.w - POPOVER.w - 14));
    const lowest = (scroller.current?.scrollTop ?? 0) + room.h - POPOVER.h;
    beside = {
      left: right + POPOVER.w <= room.w ? right : left >= 0 ? left : over,
      top: Math.max(0, Math.min(rect.y, lowest)),
    };
  }

  return (
    <div ref={scroller} className="k-thin-scroll mr-1.5 ml-5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-1 [scrollbar-gutter:stable]">
      <div ref={inner} className="relative" style={{ height: tiles.length ? height : undefined }}>
        {tiles.length === 0 ? (
          <div className="py-1.5 text-muted-foreground">{empty}</div>
        ) : (
          <div key={id} className="k-map-in absolute inset-0">
            {tiles.map((entry, index) => (
              <Block
                key={entry.id}
                tile={entry}
                rect={rects[index]}
                index={index}
                count={tiles.length}
                first={invert && index === 0 && tiles.length > 1}
                picked={entry.id === told}
                onTell={() => onTell(entry.id)}
              />
            ))}
          </div>
        )}
        {tile?.tell && (
          <>
            <div aria-hidden className="absolute inset-0 z-1" onClick={() => onTell(null)} />
            <div
              role="dialog"
              aria-label={tile.name}
              data-context-told
              style={{ ...beside, width: POPOVER.w }}
              className="absolute z-2 max-w-full rounded-[15px] bg-popover p-3.5 text-popover-foreground shadow-lg ring-1 ring-border"
            >
              <div className="font-semibold [overflow-wrap:anywhere]">{tile.name}</div>
              <div className="text-muted-foreground tabular-nums">
                {t("chat.contextMap.share", { tokens: formatTokens(tile.tokens), percent: max ? Number(((tile.tokens / max) * 100).toFixed(1)) : 0 })}
              </div>
              <div className="mt-2 [overflow-wrap:anywhere]">{tile.tell}</div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** The map while the CLI is being asked: the same shape, nothing in it. */
export function Measuring({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="relative mr-[22px] ml-5 min-h-0 flex-1 animate-pulse overflow-hidden motion-reduce:animate-none">
      {layout([40, 22, 14, 9, 6], WIDTH, HEIGHT).rects.map((rect, index) => (
        <div key={index} className="absolute rounded-[13px] bg-(--k-glass-hover)" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
      ))}
    </div>
  );
}
