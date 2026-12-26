import { useEffect, useRef, useState } from "react";
import { LIVE_PAGE_URL } from "@thock/ipc/preview-url";
import { PREVIEW_SANDBOX } from "@thock/files/features/files/HtmlPreview";
import { kx } from "@thock/ui/kit/primitives";

/** The page is redrawn at most this often while its text arrives. */
const REDRAW_MS = 150;
/** Characters of code to show while there is nothing to draw yet. */
const CODE_TAIL = 1600;

const NOT_SHOWN =
  /<!--[\s\S]*?(?:-->|$)|<!doctype[^>]*(?:>|$)|<(head|style|script|title)\b[\s\S]*?(?:<\/\1\s*>|$)|<\/?(?:html|body|meta|link|head)\b[^>]*(?:>|$)/gi;

/** Whether the text so far has something to see, past its head and styles. */
export function hasContent(text: string): boolean {
  const seen = text.replace(NOT_SHOWN, "");
  return /<\w+[^>]*>/.test(seen) || seen.trim() !== "";
}

/**
 * A page while the AI writes it: an isolated ground (crates/thock-files/src/
 * live.html) gets the text so far and draws it, without the page's scripts.
 * Until there is something to draw, its code goes by.
 */
export function LivePage({ text, title }: { text: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(text);
  latest.current = text;
  const loaded = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [drawn, setDrawn] = useState(() => hasContent(text));
  if (!drawn && hasContent(text)) setDrawn(true);

  const send = () => {
    timer.current = undefined;
    // The ground has no origin of its own to name: only this frame gets it.
    if (loaded.current) frame.current?.contentWindow?.postMessage(latest.current, "*");
  };
  useEffect(() => {
    timer.current ??= setTimeout(send, REDRAW_MS);
  }, [text]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="absolute inset-0">
      {drawn && <span aria-hidden className="absolute inset-px rounded-[13px] bg-white" />}
      <iframe
        ref={frame}
        src={LIVE_PAGE_URL}
        title={title}
        sandbox={PREVIEW_SANDBOX}
        tabIndex={-1}
        onLoad={() => {
          loaded.current = true;
          send();
        }}
        className={kx("pointer-events-none absolute inset-0 size-full border-0", drawn ? "k-fade" : "invisible")}
      />
      {!drawn && (
        <pre aria-hidden dir="ltr" className="absolute inset-0 m-0 flex flex-col justify-end overflow-hidden bg-frame p-5 font-code text-small break-words whitespace-pre-wrap text-fg-3 mask-t-from-40%">
          {text.slice(-CODE_TAIL)}
        </pre>
      )}
    </div>
  );
}
