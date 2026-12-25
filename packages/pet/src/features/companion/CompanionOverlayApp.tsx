import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ipc, type CompanionPlace } from "@thock/ipc";
import { useTransparentPage } from "@thock/ui/hooks/use-transparent-page";
import { CompanionCanvas } from "./CompanionCanvas";
import { CompanionCard } from "./CompanionCard";
import { CompanionMenu } from "./CompanionMenu";
import { designOf } from "./models";
import { cardSide, stageOf, type CardSide, type OverlayStage } from "./overlay-layout";
import { ACTION_EVENT, READY_EVENT, VIEW_EVENT, type OverlayAction, type OverlayView } from "./overlay-view";
import { BODY_HALF, GROUND_MARGIN } from "./physics";
import type { CompanionPlayer } from "./player";

/** The window stands still for this long: its place is worth saving. */
const DROP_MS = 200;
/** The pointer may cross the gap between the body and its menu. */
const MENU_LEAVE_MS = 700;

const report = (what: string) => (error: unknown) => console.warn(`[companion] ${what} failed`, error);
const send = (action: OverlayAction) => void emitTo("main", ACTION_EVENT, action).catch(report("action"));

/** The view the main window sends; announces itself when it is asked. */
function useView(): OverlayView | null {
  const [view, setView] = useState<OverlayView | null>(null);
  useEffect(() => {
    const announce = () => void emitTo("main", READY_EVENT, null).catch(report("announce"));
    const pending = listen<OverlayView | null>(VIEW_EVENT, ({ payload }) => {
      if (payload) setView(payload);
      else announce();
    });
    void pending.then(announce).catch(report("listen"));
    return () => void pending.then((stop) => stop()).catch(() => {});
  }, []);
  return view;
}

/** Follows the window while it is dragged: the body leans with it, and the
 *  place is saved once it stands still. */
function useWindowDrag(player: { current: CompanionPlayer | null }, onDropped: () => void) {
  const dragging = useRef(false);
  const dropped = useRef(onDropped);
  dropped.current = onDropped;
  useEffect(() => {
    let timer = 0;
    let last: { x: number; at: number } | null = null;
    const pending = getCurrentWindow().onMoved(({ payload }) => {
      // The window also moves when it is placed or resized by the app.
      if (!dragging.current) return;
      const at = performance.now();
      if (last && at > last.at) {
        player.current?.carry(((payload.x - last.x) / window.devicePixelRatio / (at - last.at)) * 1000);
      }
      last = { x: payload.x, at };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        last = null;
        player.current?.carry(null);
        dropped.current();
      }, DROP_MS);
    });
    return () => {
      window.clearTimeout(timer);
      void pending.then((stop) => stop()).catch(() => {});
    };
  }, [player]);
  return useCallback(() => {
    dragging.current = true;
    player.current?.carry(0);
    // The system owns the pointer during the drag: the first move without a
    // button means it was let go (Wayland tells nothing else).
    const release = () => {
      window.removeEventListener("pointermove", onMove);
      dragging.current = false;
      player.current?.carry(null);
    };
    const onMove = (event: PointerEvent) => {
      if (event.buttons === 0) release();
    };
    window.addEventListener("pointermove", onMove);
    void getCurrentWindow()
      .startDragging()
      .catch((error) => {
        release();
        report("drag")(error);
      });
  }, [player]);
}

export default function CompanionOverlayApp() {
  useTransparentPage();
  const view = useView();
  return view ? <Overlay view={view} /> : null;
}

function Overlay({ view }: { view: OverlayView }) {
  const { shown, card, companion, size } = view;
  const design = designOf(companion);
  const stage = useMemo(() => stageOf(size), [size]);
  const player = useRef<CompanionPlayer | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const leaving = useRef(0);
  const dead = useRef(false);
  const [place, setPlace] = useState<CompanionPlace | null>(null);

  const drag = useWindowDrag(player, () => {
    void ipc.companionMoved().then(setPlace).catch(report("save place"));
  });

  useEffect(() => {
    void ipc
      .setCompanionShown(shown)
      .then(() => (shown ? ipc.companionPlace().then(setPlace) : undefined))
      .catch(report("show"));
  }, [shown, size]);

  // Killed, and yet the main window goes on: turning it off did not get
  // through, or it is on again. It is back.
  useEffect(() => {
    if (!dead.current) return;
    dead.current = false;
    player.current?.revive();
  }, [view]);
  useEffect(() => () => window.clearTimeout(leaving.current), []);

  // The only areas that take clicks: the body, with some room, and the card.
  // Measured again for anything that moves or resizes them.
  const side = cardSide(place, stage);
  const top = Math.ceil(design.height * stage.scale);
  const halfWidth = Math.ceil(BODY_HALF * 1.15 * stage.scale);
  const visibleMenu = shown && menu;
  const visibleCard = shown && !menu ? card : null;
  useLayoutEffect(() => {
    const failed = report("click areas");
    const measure = () => {
      if (!shown) {
        void ipc.setCompanionHitAreas([]).catch(failed);
        return;
      }
      const feet = window.innerHeight - GROUND_MARGIN * stage.scale;
      const lift = design.character.floats ? 34 * stage.scale : 0;
      const areas = [
        { x: window.innerWidth / 2 - halfWidth, y: feet - top - lift - 6, width: halfWidth * 2, height: top + lift + 20 },
      ];
      const box = cardRef.current?.getBoundingClientRect();
      if (box && box.width > 0) areas.push({ x: box.x, y: box.y, width: box.width, height: box.height });
      void ipc.setCompanionHitAreas(areas).catch(failed);
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    if (cardRef.current) observer.observe(cardRef.current);
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, [shown, visibleCard, visibleMenu, side, top, halfWidth, stage, design.character.floats]);

  const open = () => {
    setMenu(false);
    send({ kind: "open", chat: card?.chat ?? null });
  };
  const kill = () => {
    setMenu(false);
    player.current?.die(() => {
      dead.current = true;
      send({ kind: "kill" });
    });
  };
  return (
    // Inline: `k-root` paints the frame, and here the desktop must show through.
    <div
      className="k-root relative h-screen w-screen overflow-hidden select-none"
      style={{ background: "transparent" }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (event.target instanceof HTMLCanvasElement) setMenu(true);
      }}
      onPointerEnter={() => window.clearTimeout(leaving.current)}
      onPointerLeave={() => {
        window.clearTimeout(leaving.current);
        leaving.current = window.setTimeout(() => setMenu(false), MENU_LEAVE_MS);
      }}
    >
      <CompanionCanvas
        design={design}
        state={view.state}
        lively={view.lively}
        visible={shown}
        scale={stage.scale}
        label={view.label}
        className="absolute bottom-0 left-1/2 -translate-x-1/2"
        style={stage.canvas}
        onCarry={drag}
        onPress={() => (menu ? setMenu(false) : open())}
        onPlayer={(created) => (player.current = created)}
      />
      {visibleMenu && (
        <CompanionMenu boxRef={cardRef} texts={view.menu} style={cardPosition(side, stage, top)} onOpen={open} onKill={kill} />
      )}
      {visibleCard && (
        <CompanionCard
          boxRef={cardRef}
          card={visibleCard}
          style={cardPosition(side, stage, top)}
          onOpen={open}
          onAnswer={(ask, decision) => send({ kind: "answer", ask, decision })}
        />
      )}
    </div>
  );
}

/** Its bottom edge is fixed: a longer card grows upwards, where there is room. */
function cardPosition(side: CardSide, stage: OverlayStage, top: number): CSSProperties {
  const feet = GROUND_MARGIN * stage.scale;
  if (side === "above") return { left: "50%", bottom: feet + top + 44 * stage.scale, transform: "translateX(-50%)" };
  const near = `calc(50% + ${stage.cardOffset}px)`;
  const bottom = feet + top * 0.2;
  return side === "right" ? { left: near, bottom } : { right: near, bottom };
}
