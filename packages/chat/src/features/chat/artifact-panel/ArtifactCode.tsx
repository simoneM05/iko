import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * A page shown as its code: while the AI is still writing it, or when it is a
 * template waiting for its build. Plain text in a `<pre>`: nothing in it is
 * rendered or run. `follow` keeps the end in view while text arrives, unless
 * the user scrolled up to read.
 */
export function ArtifactCode(props: { text: string; status: string; follow: boolean; action?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  const { text, follow } = props;

  useLayoutEffect(() => {
    const pre = ref.current;
    if (follow && pre && atEnd.current) pre.scrollTop = pre.scrollHeight;
  }, [text, follow]);

  return (
    <>
      <div role="status" className="flex shrink-0 items-center gap-3 border-b border-line-subtle bg-hover px-3 py-1.5 text-small text-fg-2">
        <span className="min-w-0 flex-1">{props.status}</span>
        {props.action}
      </div>
      <pre
        ref={ref}
        dir="ltr"
        tabIndex={0}
        onScroll={(e) => {
          const pre = e.currentTarget;
          atEnd.current = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
        }}
        className="min-h-0 flex-1 overflow-auto bg-frame px-4 py-3 font-code text-small break-words whitespace-pre-wrap text-fg-2 select-text"
      >
        {text}
      </pre>
    </>
  );
}
