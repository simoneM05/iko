import { useState, type ReactNode } from "react";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@thock/ui/shadcn/collapsible";
import { cn } from "@thock/ui/shadcn/utils";

/** A fold of List and Map: a grey bar with the heading, rows under it. `aside`
 *  sits on the bar but outside the button. */
export function Section(props: { heading: ReactNode; aside?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(props.defaultOpen ?? true);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="overflow-hidden rounded-lg border bg-card/60">
      <div className={cn("flex flex-wrap items-center gap-x-3 bg-muted/50 pr-3", open && "border-b")}>
        <CollapsibleTrigger className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-90")} />
          {props.heading}
        </CollapsibleTrigger>
        {props.aside}
      </div>
      <CollapsibleContent>{props.children}</CollapsibleContent>
    </Collapsible>
  );
}
