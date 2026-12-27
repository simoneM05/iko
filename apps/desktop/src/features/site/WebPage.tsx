import { useEffect, useRef, useState } from "react";
import type { SiteViewState } from "@thock/ipc";
import { listenSiteView } from "@thock/ipc/events";
import { subscribeTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import { openSiteView, type SiteView } from "@thock/workbench/features/site/site-view";
import { useSitePlace } from "./use-site-place";

export type WebPageStatus = "loading" | "loaded" | "silent";

/** The place of a page of the web: the page itself is drawn over it by the
 *  system (site_view.rs), because most of them refuse to be in a frame. It is
 *  opened with this component and closed with it. */
export function WebPage({ url, onState, onView, onStatus }: {
  /** Read once: afterwards the page goes where its links lead. */
  url: string;
  onState: (state: SiteViewState) => void;
  onView: (view: SiteView | null) => void;
  onStatus: (status: WebPageStatus) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<SiteView | null>(null);
  const first = useRef(url);
  const tell = useRef({ onState, onView, onStatus });
  tell.current = { onState, onView, onStatus };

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
    view = openSiteView(first.current);
    tell.current.onView(view);
    view.opened.catch((error) => {
      console.error("[site-view] open", error);
      if (!closed) tell.current.onStatus("silent");
    });
    return () => {
      closed = true;
      stop();
      view?.close();
      tell.current.onView(null);
    };
  }, []);

  useSitePlace(box, shown);
  return <div ref={box} data-web-page className="absolute inset-0" />;
}
