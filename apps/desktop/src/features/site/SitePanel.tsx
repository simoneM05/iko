import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { SiteViewState } from "@thock/ipc";
import { openExternal } from "@thock/ipc/platform";
import { GlassPanel, PanelTools, type GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { Button, IconButton, kx } from "@thock/ui/kit/primitives";
import { siteName } from "@thock/workbench/features/site/local-site";
import type { SiteView } from "@thock/workbench/features/site/site-view";
import { useSites } from "@thock/workbench/features/site/store";
import { isWebPage, webPagesOpenHere } from "@thock/workbench/features/site/web-page";
import { WebPage, type WebPageStatus } from "./WebPage";

/** The site keeps its own origin, or its storage and modules would not work:
 *  that origin is never Iko's (local-site.ts), and it can neither move the app
 *  away nor open windows. */
const SITE_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-modals";
const PHONE_WIDTH = 390;
/** With nothing listening the frame says nothing: past this, the panel does. */
const NO_ANSWER_MS = 6000;

/** The Browser panel: a site served by this computer, beside the chat that
 *  works on it, or a page of the web (WebPage.tsx). Hidden, there is nothing of
 *  it: the site stops with it. */
export function SitePanel({ workspacePath, visible }: GlassPanelContent) {
  return visible ? <OpenSitePanel key={workspacePath} workspacePath={workspacePath} /> : null;
}

function OpenSitePanel({ workspacePath }: { workspacePath: string }) {
  const { t } = useTranslation();
  const url = useSites((s) => s.byWorkspace[workspacePath]) ?? null;
  const requests = useSites((s) => s.requests);
  const { open, moved, setShown } = useSites.getState();
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(url ? siteName(url) : "");
  const [refused, setRefused] = useState(false);
  const [phone, setPhone] = useState(false);
  const [loads, setLoads] = useState(0);
  const [page, setPage] = useState<SiteViewState | null>(null);
  const view = useRef<SiteView | null>(null);
  const web = url !== null && isWebPage(url);
  const reload = () => (web ? view.current?.go("reload") : setLoads((n) => n + 1));

  useEffect(() => {
    setShown(workspacePath);
    return () => setShown(null);
  }, [workspacePath, setShown]);
  // Asked for from the chat or the terminal, also when it is the same address.
  useEffect(() => {
    setTyped(url ? siteName(url) : "");
    setRefused(false);
    if (!url) field.current?.focus();
  }, [url, requests]);

  const go = (event: FormEvent) => {
    event.preventDefault();
    setRefused(!open(typed, workspacePath));
  };

  return (
    <GlassPanel main width={560} className="h-[min(760px,100%)]">
      <header data-panel-grab className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-2">
        {web && <IconButton icon="back" label={t("site.back")} disabled={!page?.canGoBack} onClick={() => view.current?.go("back")} />}
        <IconButton icon="refresh" label={t("site.reload")} disabled={!url} onClick={reload} />
        <form onSubmit={go} className="min-w-0 flex-1">
          <input
            ref={field}
            value={typed}
            aria-label={t("site.address")}
            aria-invalid={refused || undefined}
            placeholder="localhost:5173"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            onChange={(event) => {
              setTyped(event.target.value);
              setRefused(false);
            }}
            onFocus={(event) => event.target.select()}
            className="h-8 w-full rounded-[10px] bg-(--k-glass-hover) px-3 text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          />
        </form>
        <IconButton icon="phone" label={t("site.phone")} aria-pressed={phone} active={phone} disabled={!url} onClick={() => setPhone((on) => !on)} />
        <IconButton icon="external" label={t("files.openInBrowser")} disabled={!url} onClick={() => url && openExternal(url)} />
        <PanelTools />
      </header>
      {refused ? (
        <p role="alert" className="px-4 py-3 text-muted-foreground">{t(webPagesOpenHere() ? "site.onlySecure" : "site.onlyLocal")}</p>
      ) : url && web ? (
        // Room around it: the page is a square, and the panel has round corners.
        <div className="flex min-h-0 flex-1 justify-center px-2 pb-2">
          <WebStage
            key={requests}
            url={url}
            phone={phone}
            onReload={reload}
            onView={(next) => {
              view.current = next;
              if (!next) setPage(null);
            }}
            onState={(state) => {
              setPage(state);
              moved(state.url, workspacePath);
            }}
          />
        </div>
      ) : url ? (
        <div className={kx("flex min-h-0 flex-1 justify-center", phone && "px-3 pb-3")}>
          <SiteFrame key={`${url} ${requests} ${loads}`} url={url} phone={phone} onReload={() => setLoads((n) => n + 1)} />
        </div>
      ) : (
        <p className="px-4 py-3 text-muted-foreground">{t(webPagesOpenHere() ? "site.emptyWeb" : "site.empty")}</p>
      )}
    </GlassPanel>
  );
}

function SiteFrame({ url, phone, onReload }: { url: string; phone: boolean; onReload: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"loading" | "loaded" | "silent">("loading");
  useEffect(() => {
    if (state !== "loading") return;
    const timer = setTimeout(() => setState("silent"), NO_ANSWER_MS);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Stage phone={phone} state={state} silence={t("site.noAnswer", { site: siteName(url) })} onReload={onReload} className="bg-white">
      <iframe src={url} title={siteName(url)} sandbox={SITE_SANDBOX} referrerPolicy="no-referrer" onLoad={() => setState("loaded")} className="absolute inset-0 size-full border-0" />
    </Stage>
  );
}

function WebStage({ url, phone, onReload, onView, onState }: {
  url: string;
  phone: boolean;
  onReload: () => void;
  onView: (view: SiteView | null) => void;
  onState: (state: SiteViewState) => void;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<WebPageStatus>("loading");
  return (
    <Stage phone={phone} state={status} silence={t("site.noPage", { site: new URL(url).host })} onReload={onReload}>
      <WebPage url={url} onView={onView} onState={onState} onStatus={setStatus} />
    </Stage>
  );
}

/** Where the site is, and what is said there while it does not answer. */
function Stage({ phone, state, silence, onReload, className, children }: {
  phone: boolean;
  state: "loading" | "loaded" | "silent";
  silence: string;
  onReload: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div style={phone ? { width: PHONE_WIDTH } : undefined} className={kx("relative min-h-0 max-w-full min-w-0 overflow-hidden", phone ? "rounded-[14px]" : "flex-1", className)}>
      {children}
      {state !== "loaded" && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-sheet px-6 text-center text-muted-foreground">
          {state === "silent" && (
            <>
              <p>{silence}</p>
              <Button size="sm" icon="refresh" onClick={onReload}>{t("site.reload")}</Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
