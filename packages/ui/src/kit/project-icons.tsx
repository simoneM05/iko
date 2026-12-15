/**
 * Icons a project can carry in the sidebar and in the Tracker's project
 * picker. The name is what the backend stores (`workspaces.icon`), so names
 * never change once shipped; a name the app does not know draws the folder.
 */
import type { LucideIcon } from "lucide-react";
import {
  Book,
  Bot,
  Briefcase,
  Camera,
  Cloud,
  Code,
  Coffee,
  Cpu,
  Database,
  FlaskConical,
  Folder,
  Gamepad2,
  Globe,
  GraduationCap,
  Heart,
  House,
  Keyboard,
  Leaf,
  Music,
  Palette,
  Puzzle,
  Rocket,
  Server,
  Shield,
  ShoppingCart,
  Smartphone,
  Star,
  Terminal,
  Wrench,
  Zap,
} from "lucide-react";

export const PROJECT_ICONS = {
  folder: Folder,
  code: Code,
  terminal: Terminal,
  rocket: Rocket,
  globe: Globe,
  smartphone: Smartphone,
  server: Server,
  database: Database,
  cloud: Cloud,
  cpu: Cpu,
  keyboard: Keyboard,
  bot: Bot,
  shield: Shield,
  wrench: Wrench,
  flask: FlaskConical,
  puzzle: Puzzle,
  gamepad: Gamepad2,
  music: Music,
  camera: Camera,
  palette: Palette,
  book: Book,
  "graduation-cap": GraduationCap,
  briefcase: Briefcase,
  "shopping-cart": ShoppingCart,
  house: House,
  coffee: Coffee,
  leaf: Leaf,
  heart: Heart,
  star: Star,
  zap: Zap,
} satisfies Record<string, LucideIcon>;

export type ProjectIconName = keyof typeof PROJECT_ICONS;
export const PROJECT_ICON_NAMES = Object.keys(PROJECT_ICONS) as ProjectIconName[];

export function isProjectIcon(name: string | null | undefined): name is ProjectIconName {
  return name != null && Object.hasOwn(PROJECT_ICONS, name);
}

/** The project's icon, or the folder when none (or an unknown one) is set. */
export function ProjectIcon({ icon, className, size = 16 }: { icon?: string | null; className?: string; size?: number }) {
  const Glyph = isProjectIcon(icon) ? PROJECT_ICONS[icon] : Folder;
  return <Glyph aria-hidden size={size} strokeWidth={1.5} className={className} />;
}
