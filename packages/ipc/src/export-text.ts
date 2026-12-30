import { ipc } from "./ipc";
import { isWeb } from "./platform";

/** Saves `content` where the user says; the browser downloads it. On the
 *  desktop the host opens the dialog and writes: a path that comes from here is
 *  refused outside the projects. */
export async function exportText(
  title: string,
  filename: string,
  content: string,
  type: string,
): Promise<"saved" | "downloaded" | "cancelled"> {
  if (!isWeb) return (await ipc.saveTextAs(content, title, filename, null)) ? "saved" : "cancelled";
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    return "downloaded";
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
