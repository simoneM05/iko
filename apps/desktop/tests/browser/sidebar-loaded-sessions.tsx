import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import i18n from "../../src/lib/i18n";
import { AiChatSidebar } from "../../src/components/application/ai-chat/ai-chat-sidebar";
import type { AiChatRepo } from "../../src/components/application/ai-chat/sidebar-types";

const grouped = new URLSearchParams(location.search).get("grouped") === "true";
const initialCount = grouped ? 10 : 5;
const loadedCount = grouped ? 110 : 55;
const longTitle = "Synthetic session 1 · " + "This is a very long session title🚀".repeat(6);
const LOAD_MORE = i18n.t("chat.showMoreSessions");
const SHOW_FEWER = i18n.t("chat.showFewerSessions");
const COLLAPSE_LOADED = i18n.t("chat.collapseLoadedSessions");
const repos: AiChatRepo[] = [{
  id: "synthetic",
  label: "Synthetic session workspace",
  defaultOpen: true,
  threadLimit: 5,
  threads: Array.from({ length: 120 }, (_, index) => ({
    id: `${index % 2 === 0 ? "codex" : "claude"}/synthetic-${index}`,
    label: index === 0 ? longTitle : `Synthetic session ${index + 1}`,
    engine: index % 2 === 0 ? "codex" : "claude",
    time: "1m",
  })),
}];

function Harness() {
  const [result, setResult] = useState("Checking");
  const [action, setAction] = useState("");
  useEffect(() => {
    const waitFor = (condition: () => boolean) => new Promise<void>((resolve, reject) => {
      const start = performance.now();
      const check = () => {
        if (condition()) resolve();
        else if (performance.now() - start > 2000) reject(new Error("timed out waiting for the state"));
        else requestAnimationFrame(check);
      };
      check();
    });
    const findButton = (label: string) => [...document.querySelectorAll("button")]
      .find((item) => item.getAttribute("aria-label") === label || item.textContent?.trim() === label);
    const countRows = () => [...document.querySelectorAll("button")]
      .filter((item) => item.textContent === longTitle || /^Synthetic session \d+$/.test(item.textContent?.trim() ?? "")).length;
    const hitButton = (button: HTMLElement, xOffset: number) => {
      button.scrollIntoView({ block: "center", behavior: "instant" });
      const rect = button.getBoundingClientRect();
      const x = rect.left + xOffset;
      const y = (Math.max(rect.top, 80) + Math.min(rect.bottom, innerHeight - 80)) / 2;
      return document.elementFromPoint(x, y)?.closest("button") ?? null;
    };
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const run = async () => {
      try {
        await waitFor(() => countRows() === initialCount);
        const header = findButton("Synthetic session workspace")?.parentElement;
        const boundary = grouped ? findButton("Workspace group") : document.querySelector("aside");
        if (!header || !boundary || header.getBoundingClientRect().right > boundary.getBoundingClientRect().right + 1) {
          throw new Error("the long session title pushed the workspace actions out of the sidebar");
        }
        const title = findButton(longTitle)?.querySelector<HTMLElement>("span[title]");
        if (!title || !title.clientWidth || title.scrollWidth <= title.clientWidth || getComputedStyle(title).textOverflow !== "ellipsis") {
          throw new Error("the long session title is not truncated with an ellipsis in its row");
        }
        const more = findButton(LOAD_MORE);
        if (!more) throw new Error("Load more is not shown");
        if (hitButton(more, 5) !== more) throw new Error("the left hit area of Load more is covered by the collapse rail");
        (hitButton(more, 5) as HTMLButtonElement).click();
        await waitFor(() => countRows() === loadedCount);
        const loadedMore = findButton(LOAD_MORE);
        if (!loadedMore || hitButton(loadedMore, 5) !== loadedMore) {
          throw new Error("after loading, the left side of the paging button is covered by the collapse rail");
        }
        (hitButton(loadedMore, 5) as HTMLButtonElement).click();
        await waitFor(() => countRows() === 120);
        const collapse = findButton(COLLAPSE_LOADED);
        if (!collapse) throw new Error("the collapse button next to the tree line is not shown");
        const arrow = collapse.querySelector<HTMLElement>("span");
        const scroller = [...document.querySelectorAll<HTMLElement>("*")].find((element) =>
          getComputedStyle(element).overflowY === "auto" && element.scrollHeight > element.clientHeight,
        );
        if (!arrow || !scroller) throw new Error("sticky arrow or sidebar scroll area not found");
        const scrollStart = scroller.scrollTop;
        scroller.scrollTop = Math.min(scrollStart + 320, scroller.scrollHeight - scroller.clientHeight);
        await nextFrame();
        const stickyOffset = arrow.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        if (Math.abs(stickyOffset - 4) > 2) throw new Error(`the collapse arrow does not stick to the top while scrolling (${stickyOffset}px)`);
        scroller.scrollTop = scrollStart;
        await nextFrame();
        if (hitButton(collapse, 14) !== collapse) throw new Error("the collapse rail itself cannot be hit");
        (hitButton(collapse, 14) as HTMLButtonElement).click();
        await waitFor(() => countRows() === initialCount);
        const workspace = findButton("Synthetic session workspace");
        if (workspace?.getAttribute("aria-expanded") !== "true") {
          throw new Error("collapsing the loaded items unexpectedly collapsed the workspace");
        }
        const nextMore = findButton(LOAD_MORE);
        if (!nextMore) throw new Error("Load more did not come back after collapsing");
        if (hitButton(nextMore, 5) !== nextMore) throw new Error("the left side of the reload entry is still covered");
        (hitButton(nextMore, 5) as HTMLButtonElement).click();
        await waitFor(() => countRows() === loadedCount);
        const fewer = findButton(SHOW_FEWER);
        if (!fewer || hitButton(fewer, 5) !== fewer) throw new Error("the left side of the bottom Show fewer button is covered by the collapse rail");
        (hitButton(fewer, 5) as HTMLButtonElement).click();
        await waitFor(() => countRows() === initialCount);
        const finalMore = findButton(LOAD_MORE);
        if (!finalMore) throw new Error("Load more did not come back after the bottom Show fewer");
        finalMore.click();
        await waitFor(() => countRows() === loadedCount);
        if (grouped) {
          const engineGroup = [...document.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")]
            .find((button) => button.textContent?.includes("Codex"));
          if (!engineGroup) throw new Error("the Codex engine group is not shown");
          if (hitButton(engineGroup, 8) !== engineGroup) throw new Error("the engine group arrow hit area is covered by the collapse rail");
          (hitButton(engineGroup, 8) as HTMLButtonElement).click();
          await waitFor(() => engineGroup.getAttribute("aria-expanded") === "false");
          if (!findButton(COLLAPSE_LOADED)) throw new Error("collapsing the engine group wrongly collapsed the whole paging");
          engineGroup.click();
          await waitFor(() => engineGroup.getAttribute("aria-expanded") === "true");
        }
        setResult("PASS");
      } catch (error) {
        setResult(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    void run();
  }, []);
  return (
    <main className="flex min-h-dvh bg-background-primary-default">
      <div className="flex h-dvh shrink-0">
        <AiChatSidebar
          repos={repos}
          sections={grouped ? [{ id: "group", name: "Workspace group", repos }] : undefined}
          onNewSessionInWorkspace={(id) => setAction(`new ${id}`)}
          onRemoveWorkspace={(id) => setAction(`remove ${id}`)}
        />
      </div>
      <p data-status={result} className="p-6 text-text-secondary">{result}</p>
      <output>{action}</output>
    </main>
  );
}

// This isolated fixture owns its origin; seed both modes independently of prior runs.
localStorage.setItem("thock.sidebarExpandedWorkspaces:v1", JSON.stringify(["synthetic"]));
localStorage.setItem("thock.sidebarCollapsedGroups:v1", "[]");
localStorage.setItem("thock.sidebarEngineFilter:v2", JSON.stringify({ hidden: [], grouped }));
createRoot(document.getElementById("fixture")!).render(<Harness />);
