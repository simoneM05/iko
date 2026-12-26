import BookOpen from "@thock/ui/icons/book-open";
import Database from "@thock/ui/icons/database";
import Folder from "@thock/ui/icons/folder";
import Globe from "@thock/ui/icons/globe";
import Plug from "@thock/ui/icons/plug";
import Terminal from "@thock/ui/icons/terminal";
import { INK, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { SERVICE_LOGOS } from "./service-logos";
import { genericIcon, lookOf, serviceOf, type ServiceLook } from "./services";
import type { McpConfigEntry } from "./types";

const ICONS = { globe: Globe, database: Database, book: BookOpen, folder: Folder, terminal: Terminal, plug: Plug };

/** Colours of one service, read by the kit's INK and LIT. */
export const lookStyle = (look: ServiceLook) => toneStyle(look.color, look.ink);

/** The mark of a service, in the colour of the text around it. */
export function ServiceMark({ name, entry, size }: { name: string; entry: McpConfigEntry | null; size: number }) {
  const service = serviceOf(name, entry);
  if (service) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" className="text-current" aria-hidden>
        <path d={SERVICE_LOGOS[service]} />
      </svg>
    );
  }
  const Icon = ICONS[genericIcon(name, entry)];
  return <Icon width={size} height={size} className="text-current" aria-hidden />;
}

/** The same mark in its own colour, on any background. */
export function ColouredMark({ name, entry, size }: { name: string; entry: McpConfigEntry | null; size: number }) {
  return (
    <span className={INK} style={lookStyle(lookOf(name, entry))} title={name}>
      <ServiceMark name={name} entry={entry} size={size} />
    </span>
  );
}
