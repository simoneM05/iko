import { useEffect, useRef, useState } from "react";
import type { SiteViewState } from "@thock/ipc";
import { listenSiteNewTab, listenSiteView } from "@thock/ipc/events";
import { subscribeTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import { openSiteView, type SiteView } from "@thock/workbench/features/site/site-view";
import { useSitePlace } from "./use-site-place";

export type WebPageStatus = "loading" | "loaded" | "silent";

/** The place of a page of the web: the page itself is drawn over it by the
 *  system (site_view.rs), because most of them refuse to be in a frame. It is
 *  opened with this component and closed with it; behind another tab, or with
 *  the panel hidden, it goes on without a place. */
export function WebPage({ url, front, visible, onState, onView, onStatus, onNewTab }: {
  /** Read once: afterwards the page goes where its links lead. */
  url: string;
  /** Its tab is the one on screen. */
  front: boolean;
  /** The panel is open on its project; otherwise the page makes no sound. */
  visible: boolean;
  onState: (state: SiteViewState) => void;
  onView: (view: SiteView | null) => void;
  onStatus: (status: WebPageStatus) => void;
  onNewTab: (url: string, front: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<SiteView | null>(null);
  const opened = useRef<SiteView | null>(null);
  const first = useRef(url);
  const tell = useRef({ onState, onView, onStatus, onNewTab });
  tell.current = { onState, onView, onStatus, onNewTab };

  useEffect(() => {
    let closed = false;
    let view: SiteView | null = null;
    // Listening before it opens: its first news is not lost.
    const stop = subscribeTauriEvent(() =>
      listenSiteView((state) => {
        if (closed || state.view !== view?.id) return;
        tell.current.onState(state);
        tell.current.onStatus(state.failed ? "silent" : state.ready ? "loaded" : "loading");
        setShown(state.ready && !state.failed ? view : null);
      }),
    );
    const stopTabs = subscribeTauriEvent(() =>
      listenSiteNewTab((tab) => {
        if (!closed && tab.view === view?.id) tell.current.onNewTab(tab.url, tab.front);
      }),
    );
    view = openSiteView(first.current);
    opened.current = view;
    tell.current.onView(view);
    view.opened.catch((error) => {
      console.error("[site-view] open", error);
      if (!closed) tell.current.onStatus("silent");
    });
    return () => {
      closed = true;
      stop();
      stopTabs();
      view?.close();
      opened.current = null;
      tell.current.onView(null);
    };
  }, []);

  const silent = useRef(false);
  useEffect(() => {
    if (silent.current === !visible) return;
    silent.current = !visible;
    opened.current?.go(visible ? "unmute" : "mute");
  }, [visible]);

  useSitePlace(box, front && visible ? shown : null);
  return <div ref={box} data-web-page className="absolute inset-0" />;
}
