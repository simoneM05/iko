import { createContext, useContext } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openExternal } from "@thock/ipc/platform";
import { Checkbox } from "@thock/ui/shadcn/checkbox";

/** Where the list item being drawn starts in the text, and what ticks it. */
const ItemOffset = createContext<number | null>(null);
const OnTask = createContext<((offset: number) => void) | undefined>(undefined);

function TaskBox({ checked }: { checked: boolean }) {
  const offset = useContext(ItemOffset);
  const onTask = useContext(OnTask);
  return (
    <Checkbox
      checked={checked}
      disabled={!onTask || offset === null}
      onCheckedChange={() => offset !== null && onTask?.(offset)}
      // A double click on the text opens the editor; two on a box must not.
      onDoubleClick={(e) => e.stopPropagation()}
      className="mr-2 -ml-5 inline-flex align-[-3px] disabled:cursor-default disabled:opacity-70"
    />
  );
}

/** Links open in the browser; pictures become links, so opening an issue never
 *  loads anything from the network by itself. Raw HTML is not rendered. */
const MARKDOWN: Components = {
  a: ({ href, children }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        if (href && /^https?:\/\//.test(href)) openExternal(href);
      }}
      className="font-medium text-foreground underline underline-offset-4"
    >
      {children}
    </a>
  ),
  img: ({ src, alt }) =>
    typeof src === "string" && /^https?:\/\//.test(src) ? (
      <a href={src} onClick={(e) => (e.preventDefault(), openExternal(src))} className="text-muted-foreground underline underline-offset-4">
        [{alt || "image"}]
      </a>
    ) : null,
  li: ({ node, className, children }) => (
    <ItemOffset.Provider value={node?.position?.start.offset ?? null}>
      <li className={className?.includes("task-list-item") ? "list-none" : undefined}>{children}</li>
    </ItemOffset.Provider>
  ),
  input: ({ checked }) => <TaskBox checked={!!checked} />,
};

/** With `onTask`, tick boxes can be ticked: it gets the offset of their item. */
export function IssueMarkdown({ text, onTask }: { text: string; onTask?: (offset: number) => void }) {
  return (
    <div className="max-w-none text-sm leading-6 text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-medium [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_table]:my-2 [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc">
      <OnTask.Provider value={onTask}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN}>
          {text}
        </ReactMarkdown>
      </OnTask.Provider>
    </div>
  );
}
