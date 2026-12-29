// Open /tests/browser/pdf-view.html with the Vite dev server running: the
// real PDF view with no backend. ?src=<address> shows that file instead of the
// one page made here, ?dark and ?lang=it as elsewhere, ?strict mounts twice,
// ?two shows two side by side (`setFirst(false)` closes the first).
// In the console: `calls` holds what the view asked of the backend, `passed()`
// what it last gave to an agent.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { FilePart } from "@thock/ipc";

const q = new URLSearchParams(location.search);
localStorage.setItem("thock.language", q.get("lang") ?? "en");
if (q.has("dark")) document.documentElement.classList.add("dark");

/** One page that names the standard fonts without holding them. */
function sample(): Uint8Array {
  const draw = "BT /F1 32 Tf 60 700 Td (Fonts that are not in the file) Tj /F2 24 Tf 0 -60 Td (Times, in italics) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>>>",
    `<</Length ${draw.length}>>stream\n${draw}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Times-Italic>>",
  ];
  let text = "%PDF-1.4\n";
  const at = objects.map((body, i) => {
    const offset = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const table = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

const src = q.get("src");
const file = src ? new Uint8Array(await (await fetch(src)).arrayBuffer()) : sample();
const calls: { cmd: string; args: Record<string, unknown> }[] = [];
const part = (start: number, length: number): FilePart => {
  let data = "";
  for (let i = start; i < Math.min(start + length, file.length); i += 0x8000)
    data += String.fromCharCode(...file.subarray(i, Math.min(i + 0x8000, start + length)));
  return { size: file.length, stamp: "1", data: btoa(data) };
};
let callbacks = 0;
Object.assign(window, {
  calls,
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args: Record<string, unknown>) => {
      calls.push({ cmd, args });
      return cmd === "read_file_part" ? part(Number(args.start), Number(args.length)) : null;
    },
    transformCallback: () => ++callbacks,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    convertFileSrc: (path: string) => path,
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
});

const [{ default: PdfView }, { useHandoff }] = await Promise.all([
  import("@thock/files/features/files/pdf/PdfView"),
  import("@thock/workbench/handoff"),
  import("../../src/index.css"),
  import("@thock/i18n"),
]);

Object.assign(window, { passed: () => useHandoff.getState().request?.item });
function Page() {
  const [shown, setShown] = useState(true);
  const [first, setFirst] = useState(q.has("two"));
  Object.assign(window, { setShown, setFirst });
  return (
    <div style={{ height: "100vh", display: shown ? "flex" : "none" }}>
      {first && <PdfView key="first" path="/fixture/first.pdf" reference="first.pdf" name="first.pdf" active={false} />}
      <PdfView key="report" path="/fixture/report.pdf" reference="report.pdf" name="report.pdf" active />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(q.has("strict") ? <StrictMode><Page /></StrictMode> : <Page />);
