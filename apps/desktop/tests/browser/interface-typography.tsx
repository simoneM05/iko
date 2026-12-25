// Real controls/editors/terminal with fixture-only persistence; no native session is touched.
import { createRoot } from "react-dom/client";
import CodeMirror from "@uiw/react-codemirror";
import "../../src/index.css";
import "@thock/i18n";
import { AppearanceAppSection } from "@thock/settings/features/settings/AppearanceAppSection";
import { applyFontPreferences } from "@thock/workbench/features/settings/font";
import { TerminalView } from "@thock/terminal/features/terminal/TerminalView";

let settings = {
  theme: "light", titlebar: "native", language: "zh", sidebarThreadLimit: 5,
  uiFontSize: 16, contentFontSize: 14, codeFontSize: 13, uiFontWeight: "standard",
  fontFamily: "", fontFile: "", codeFontFamily: "", codeFontFile: "",
  composerSendShortcut: "enter", thinkingAutoCollapse: true,
};

window.__TAURI_INTERNALS__.invoke = async (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === "get_app_settings") return settings;
  if (cmd === "update_app_settings") {
    settings = args?.settings as typeof settings;
    return null;
  }
  if (cmd === "list_prompt_history") return [];
  return null;
};

function EditorSample() {
  return <CodeMirror value={'const 中文 = "emoji ✅";'} onCreateEditor={(view) => { view.contentDOM.id = "editor"; }} />;
}

applyFontPreferences(settings);
createRoot(document.getElementById("fixture")!).render(
  <div className="p-6 text-text-primary">
    <h1 className="text-title-3-semibold">Font and size preview</h1>
    <p className="my-4 text-body-regular">Real settings and editor; saving only applies inside this preview.</p>
    <div className="grid gap-6 lg:grid-cols-2">
      <AppearanceAppSection />
      <section className="rounded-xl border border-separator-border p-6">
        <h2 id="heading" className="text-title-3-semibold">Headings and body keep their hierarchy</h2>
        <p id="body" className="prose-chat my-4 text-body-regular">CJK 中文 and emoji: cache strategy done ✅</p>
        <p id="sidebar" className="my-4 text-body-2-medium text-text-secondary">Sidebar: fx-data-server</p>
        <p id="caption" className="my-4 text-caption-1-regular text-text-tertiary">Responding · took 2m23s · high</p>
        <p id="legacy" className="my-4 text-[11px]">Legacy small-size label</p>
        <div id="spacing" className="p-3"><span id="icon" className="inline-block size-5">＋</span></div>
        <div className="prose-chat text-body-regular">
          <p>Inline code: <code id="inline-code">hello("中文 ✅")</code></p>
          <div className="md-codeblock"><pre><code id="code">const message = "code size is set separately 中文";</code></pre></div>
        </div>
        <div className="code-typography" id="diff">+ diff sample 中文 ✅</div>
        <EditorSample />
        <div id="terminal" className="relative flex h-40 flex-col">
          <TerminalView id="typography-fixture" cwd="/fixture" />
        </div>
      </section>
    </div>
  </div>,
);
