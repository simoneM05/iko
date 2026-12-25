import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
import "@thock/i18n";
import { CliMenu } from "@thock/chat/components/application/ai-chat/cli-menu";

const models = [
  { id: "relay/deepseek-v4-pro", label: "deepseek-v4-pro" },
  { id: "relay/deepseek-v4.1-flash", label: "deepseek-v4.1-flash" },
  ...Array.from({ length: 14 }, (_, i) => ({ id: `relay/filler-${i}`, label: `filler-${i}` })),
  { id: "relay/long", label: "自定义中文模型🧠-" + "deepseek-v4.1-flash-".repeat(6) },
];
const channels = [
  { id: "short", label: "short-relay" },
  { id: "long", label: "overlong-channel-" + "very-long-channel-name-".repeat(6) },
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const panel = () => document.querySelector<HTMLElement>('[role="dialog"] [data-glass-panel]')!;
const list = () => panel().querySelector<HTMLElement>("[data-model-list]")!;
/** Names clipped in their own box or overflowing their row. The 1px slack
 *  absorbs scrollWidth rounding. */
const cutNames = () =>
  [...panel().querySelectorAll<HTMLElement>('[role="radio"], [role="radio"] span')]
    .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
    .map((el) => el.textContent?.slice(0, 24));

async function selfCheck() {
  const report = (result: object) => {
    document.querySelector("#result")!.textContent = JSON.stringify(result, null, 2);
  };
  try {
    await document.fonts.ready;
    const trigger = document.querySelector<HTMLButtonElement>("[data-model-trigger]")!;
    trigger.click();
    await sleep(500);
    const box = panel().getBoundingClientRect();
    const button = trigger.getBoundingClientRect();
    const row = panel().querySelector('[data-model][aria-checked="true"]')!.getBoundingClientRect();
    const view = list().getBoundingClientRect();
    const opened = {
      cut: cutNames(),
      gapAboveButton: button.top - box.bottom,
      insideWindow: box.left >= 0 && box.right <= window.innerWidth && box.top >= 0,
      selectedInSight: row.top >= view.top - 1 && row.top < view.bottom,
    };
    // A long channel name must not change the panel's width.
    panel().querySelector<HTMLElement>("[data-channel-toggle]")!.click();
    await sleep(50);
    const channel = { cut: cutNames(), widthDelta: Math.abs(panel().getBoundingClientRect().width - box.width) };
    const pass =
      opened.cut.length === 0 && Math.abs(opened.gapAboveButton - 6) <= 1 && opened.insideWindow &&
      opened.selectedInSight && channel.cut.length === 0 && channel.widthDelta <= 1;
    report({ status: pass ? "PASS" : "FAIL", opened, channel });
  } catch (error) {
    report({ status: "FAIL", error: String(error) });
  }
}

function Fixture() {
  const [model, setModel] = useState("relay/long");
  const [channel, setChannel] = useState("short");
  useEffect(() => {
    void selfCheck();
  }, []);
  return (
    <main className="p-4">
      <output>{model}</output>
      <pre id="result" className="whitespace-pre-wrap [overflow-wrap:anywhere]">Running…</pre>
      <div className="fixed right-4 bottom-8 flex max-w-[calc(100vw-32px)] items-center gap-2">
        <CliMenu
          options={[{ id: "pi", label: "PI" }, { id: "claude", label: "Claude Code" }]}
          value="pi" onChange={() => {}}
          modelsByEngine={{ pi: models, claude: [{ id: "opus", label: "opus" }] }}
          models={{ pi: model, claude: "opus" }}
          onModelChange={(engine, id) => { if (engine === "pi") setModel(id); }}
          efforts={{}} onEffortChange={() => {}}
          channelsByEngine={{ pi: channels }}
          selectedChannels={{ pi: channel }}
          onChannelChange={(_, id) => setChannel(id)}
          ompServiceTier={null} onOmpServiceTierChange={async () => {}}
          codexServiceTier={null} onCodexServiceTierChange={async () => {}}
        />
        <button className="shrink-0">Send</button>
      </div>
    </main>
  );
}

createRoot(document.getElementById("fixture")!).render(<Fixture />);
