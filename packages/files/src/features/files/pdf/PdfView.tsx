import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@thock/ipc/errors";
import { Button } from "@thock/ui/components/base/buttons/button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { CenteredSpinner, EmptyState } from "@thock/ui/components/base/empty-state";
import { FindOnlyPanel } from "@thock/ui/components/base/find-panel/find-only-panel";
import FileText from "@thock/ui/icons/file-text";
import Minus from "@thock/ui/icons/minus";
import Plus from "@thock/ui/icons/plus";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import Search from "@thock/ui/icons/search";
import { SelectionBar, useDomSelection } from "@thock/workbench/components/application/selection-bar";
import { registerShortcutHandler } from "@thock/workbench/features/shortcuts/runtime";
import { openLink } from "@thock/workbench/features/site/open-link";
import { passToAgent } from "@thock/workbench/handoff";
import { useFilesStore } from "../store";
import { openPdf, type PdfProblem, type PdfSession } from "./pdf-session";
import { isWhole, pdfItem } from "./pdf-text";
import "./pdf-view.css";

type Status =
  | { kind: "opening" }
  | { kind: "ready" }
  | { kind: "password"; again: boolean; answer: (password: string) => void }
  | { kind: "problem"; problem: PdfProblem };

const pageAt = (node: Node) => {
  const element = node instanceof Element ? node : node.parentElement;
  return Number(element?.closest<HTMLElement>(".page")?.dataset.pageNumber ?? 0);
};

/** A PDF: its pages, with zoom, search and text to select or pass to an agent.
 *  `header` takes the place of the name; `reference` is the path agents read. */
export default function PdfView({ path, reference, name, header, active }: {
  path: string;
  reference: string;
  name: string;
  header?: ReactNode;
  active: boolean;
}) {
  const { t } = useTranslation();
  const reload = useFilesStore((s) => s.reloadFile);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const session = useRef<PdfSession | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "opening" });
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [notice, setNotice] = useState("");
  const [reading, setReading] = useState(false);
  const translate = useRef(t);
  translate.current = t;

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    setStatus({ kind: "opening" });
    const opened = openPdf(path, container, {
      onReady: (count) => {
        setPages(count);
        setStatus({ kind: "ready" });
      },
      onPage: setPage,
      onScale: setScale,
      onFound: (current, total) => setFound({ current, total }),
      onPassword: (again, answer) => setStatus({ kind: "password", again, answer }),
      onProblem: (problem) => setStatus({ kind: "problem", problem }),
      pageLabel: (number) => translate.current("files.pdf.page", { page: number }),
    });
    session.current = opened;
    // Ctrl and the wheel (or a pinch on the touchpad) zoom at the pointer.
    let turned = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      turned += event.deltaMode === 1 ? event.deltaY * 30 : event.deltaY;
      if (Math.abs(turned) < 40) return;
      opened.zoom(turned < 0 ? 1 : -1, [event.clientX, event.clientY]);
      turned = 0;
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      container.removeEventListener("wheel", onWheel);
      session.current = null;
      opened.close();
    };
  }, [path]);

  // --- Search ---
  const searchInput = useRef<HTMLInputElement | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [found, setFound] = useState({ current: 0, total: 0 });
  const ready = status.kind === "ready";
  useEffect(() => {
    if (!ready) return;
    if (!searching || !query) {
      session.current?.endFind();
      setFound({ current: 0, total: 0 });
      return;
    }
    session.current?.find({ query, caseSensitive, wholeWord });
  }, [ready, searching, query, caseSensitive, wholeWord]);
  const step = (back: boolean) => session.current?.find({ query, caseSensitive, wholeWord }, true, back);
  useEffect(() => {
    if (!active) return;
    return registerShortcutHandler("chatSearch", () => setSearching((open) => !open));
  }, [active]);
  useEffect(() => {
    if (!searching) return;
    const frame = requestAnimationFrame(() => searchInput.current?.select());
    return () => cancelAnimationFrame(frame);
  }, [searching]);

  // --- Text for an agent ---
  const { selected, clear } = useDomSelection(scrollRef, active && ready);
  const passText = useCallback(async (button: Element) => {
    const from = session.current;
    if (!from) return;
    const { left, bottom } = button.getBoundingClientRect();
    setReading(true);
    setNotice("");
    try {
      const read = await from.readText();
      // Closed or reloaded meanwhile.
      if (session.current !== from) return;
      if (!read) return setNotice(t("files.pdf.noText"));
      if (read.cut) setNotice(t("files.pdf.cutPassed", { page: read.from, pages: read.pages }));
      else if (!isWhole(read)) setNotice(t("files.pdf.partPassed", { from: read.from, to: read.to, pages: read.pages }));
      passToAgent(pdfItem(reference, name, read), { x: left, y: bottom + 6 });
    } catch (error) {
      if (session.current === from) setNotice(errorText(error));
    } finally {
      setReading(false);
    }
  }, [name, reference, t]);

  // A link inside the document moves in it (pdf.js); the others open like
  // every link in Kitsubi. None may navigate the window.
  const onClick = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (/^(https?|mailto):/i.test(href)) openLink(href, event);
  };

  const goToTyped = () => {
    const number = Number(typed);
    if (typed?.trim() && Number.isInteger(number)) session.current?.goTo(number);
    setTyped(null);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {header}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border-button-default px-3">
        {!header && <span className="mr-2 min-w-0 truncate text-body-medium text-text-primary" title={path}>{name}</span>}
        {ready && (
          <>
            <input
              value={typed ?? String(page)}
              onChange={(event) => setTyped(event.target.value)}
              onFocus={(event) => event.target.select()}
              onBlur={goToTyped}
              onKeyDown={(event) => {
                if (event.key === "Enter") goToTyped();
                else if (event.key === "Escape" && typed !== null) {
                  // Not also the Esc that closes the panel.
                  event.preventDefault();
                  setTyped(null);
                }
              }}
              inputMode="numeric"
              aria-label={t("files.pdf.goToPage")}
              title={t("files.pdf.goToPage")}
              className="h-6 w-10 shrink-0 rounded-md border border-border-button-default bg-transparent text-center text-caption-1-medium text-text-primary tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            />
            <span className="shrink-0 text-caption-1-regular text-text-tertiary tabular-nums">{t("files.pdf.ofPages", { pages })}</span>
          </>
        )}
        <div className="flex-1" />
        {ready && (
          <>
            <ToolButton size="sm" aria-label={t("files.pdf.zoomOut")} title={t("files.pdf.zoomOut")} onClick={() => session.current?.zoom(-1)}>
              <Minus className="size-3.5" aria-hidden />
            </ToolButton>
            <ToolButton
              size="sm"
              className="w-auto min-w-11 px-1 text-caption-1-medium tabular-nums"
              aria-label={`${Math.round(scale * 100)}%, ${t("files.pdf.fitWidth")}`}
              title={t("files.pdf.fitWidth")}
              onClick={() => session.current?.fitWidth()}
            >
              {Math.round(scale * 100)}%
            </ToolButton>
            <ToolButton size="sm" aria-label={t("files.pdf.zoomIn")} title={t("files.pdf.zoomIn")} onClick={() => session.current?.zoom(1)}>
              <Plus className="size-3.5" aria-hidden />
            </ToolButton>
            <ToolButton size="sm" active={searching} aria-pressed={searching} aria-label={t("files.pdf.search")} title={t("files.pdf.search")} onClick={() => setSearching((open) => !open)}>
              <Search className="size-3.5" aria-hidden />
            </ToolButton>
            <ToolButton
              size="sm"
              disabled={reading}
              aria-busy={reading}
              aria-label={t(reading ? "files.pdf.readingText" : "files.pdf.passText")}
              title={t(reading ? "files.pdf.readingText" : "files.pdf.passText")}
              onClick={(event) => void passText(event.currentTarget)}
            >
              <FileText className="size-3.5" aria-hidden />
            </ToolButton>
          </>
        )}
        <ToolButton size="sm" aria-label={t("common.refresh")} title={t("common.refresh")} onClick={() => void reload(path)}>
          <RefreshCw className="size-3.5" aria-hidden />
        </ToolButton>
      </div>
      <p aria-live="polite" className={notice ? "shrink-0 border-b border-border-button-default px-3 py-1.5 text-caption-1-regular text-text-secondary" : "sr-only"}>
        {notice}
      </p>
      <div className="relative min-h-0 min-w-0 flex-1 bg-background-secondary-default">
        {searching && ready && (
          <FindOnlyPanel
            inputRef={searchInput}
            placeholder={t("files.pdf.search")}
            query={query}
            onQueryChange={setQuery}
            caseSensitive={caseSensitive}
            onCaseSensitiveChange={setCaseSensitive}
            wholeWord={wholeWord}
            onWholeWordChange={setWholeWord}
            current={found.current}
            total={found.total}
            onPrev={() => step(true)}
            onNext={() => step(false)}
            onClose={() => setSearching(false)}
          />
        )}
        {/* pdf.js wants its scroll box absolutely placed. */}
        <div
          ref={scrollRef}
          tabIndex={0}
          role="document"
          aria-label={name}
          onClick={onClick}
          onAuxClick={onClick}
          className="absolute inset-0 overflow-x-auto overflow-y-scroll outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/60"
        >
          <div className="pdf-pages pdfViewer" />
        </div>
        {!ready && (
          <div className="absolute inset-0 flex bg-background-secondary-default">
            {status.kind === "opening" && <CenteredSpinner />}
            {status.kind === "password" && (
              <PasswordForm
                again={status.again}
                onAnswer={(password) => {
                  setStatus({ kind: "opening" });
                  status.answer(password);
                }}
              />
            )}
            {status.kind === "problem" && (
              <EmptyState className="flex-col gap-3 p-6">
                <p role="alert" className="text-body-medium text-text-primary">{t(`files.pdf.${status.problem.kind}`)}</p>
                {status.problem.kind === "failed" && (
                  <p className="max-w-md break-all text-caption-1-regular text-text-tertiary">{status.problem.detail}</p>
                )}
                <Button variant="secondary" size="small" onClick={() => void reload(path)}>{t("common.refresh")}</Button>
              </EmptyState>
            )}
          </div>
        )}
      </div>
      <SelectionBar
        at={selected?.box ?? null}
        text={() => selected?.text ?? ""}
        item={() => {
          if (!selected) return null;
          const first = pageAt(selected.range.startContainer) || page;
          const last = Math.max(first, pageAt(selected.range.endContainer) || first);
          return pdfItem(reference, name, { text: selected.text, from: first, to: last, pages }, true);
        }}
        onDone={clear}
      />
    </div>
  );
}

function PasswordForm({ again, onAnswer }: { again: boolean; onAnswer: (password: string) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password) onAnswer(password);
  };
  return (
    <EmptyState className="p-6">
      <form onSubmit={submit} className="flex flex-col items-center gap-3">
        <p className="text-body-medium text-text-primary">{t("files.pdf.password")}</p>
        {again && <p role="alert" className="text-caption-1-regular text-text-error-primary">{t("files.pdf.wrongPassword")}</p>}
        <div className="flex gap-2">
          <input
            type="password"
            autoFocus
            autoComplete="off"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-label={t("files.pdf.passwordField")}
            className="h-8 w-52 rounded-lg border border-border-button-default bg-transparent px-2.5 text-body-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          />
          <Button type="submit" variant="secondary" size="small" disabled={!password}>{t("files.pdf.open")}</Button>
        </div>
      </form>
    </EmptyState>
  );
}
