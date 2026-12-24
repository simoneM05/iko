import type { ReactNode } from "react";

/** Common frame of the sheet views (Home, In progress, Tasks, Tracker, Artifacts):
 *  a centred column with a title, a line under it and room for actions.
 *  `wide` is for boards that need several columns. */
export function PageFrame(props: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className={`mx-auto flex w-full flex-col gap-5 px-6 pt-8 pb-10 ${props.wide ? "max-w-[1280px]" : "max-w-[880px]"}`}>
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-hero text-fg-1">{props.title}</h1>
            {props.subtitle && <div className="mt-1 text-ui text-fg-3">{props.subtitle}</div>}
          </div>
          {props.actions && <div className="flex items-center gap-2">{props.actions}</div>}
        </header>
        {props.children}
      </div>
    </div>
  );
}

export function EmptyState(props: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center">
      <span className="text-fg-3">{props.icon}</span>
      <p className="text-ui font-medium text-fg-1">{props.title}</p>
      {props.body && <p className="max-w-[440px] text-ui text-fg-3">{props.body}</p>}
      {props.action}
    </div>
  );
}
