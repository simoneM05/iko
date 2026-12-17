/**
 * Icons a project can carry in the sidebar and in the Tracker's project
 * picker. The name is what the backend stores (`workspaces.icon`), so names
 * never change once shipped; a name the app does not know draws the folder.
 */
import type { LucideIcon } from "lucide-react";
import Book from "lucide-react/dist/esm/icons/book";
import Bot from "lucide-react/dist/esm/icons/bot";
import Briefcase from "lucide-react/dist/esm/icons/briefcase";
import Camera from "lucide-react/dist/esm/icons/camera";
import Cloud from "lucide-react/dist/esm/icons/cloud";
import Code from "lucide-react/dist/esm/icons/code";
import Coffee from "lucide-react/dist/esm/icons/coffee";
import Cpu from "lucide-react/dist/esm/icons/cpu";
import Database from "lucide-react/dist/esm/icons/database";
import FlaskConical from "lucide-react/dist/esm/icons/flask-conical";
import Folder from "lucide-react/dist/esm/icons/folder";
import Gamepad2 from "lucide-react/dist/esm/icons/gamepad-2";
import Globe from "lucide-react/dist/esm/icons/globe";
import GraduationCap from "lucide-react/dist/esm/icons/graduation-cap";
import Heart from "lucide-react/dist/esm/icons/heart";
import House from "lucide-react/dist/esm/icons/house";
import Keyboard from "lucide-react/dist/esm/icons/keyboard";
import Leaf from "lucide-react/dist/esm/icons/leaf";
import Music from "lucide-react/dist/esm/icons/music";
import Palette from "lucide-react/dist/esm/icons/palette";
import Puzzle from "lucide-react/dist/esm/icons/puzzle";
import Rocket from "lucide-react/dist/esm/icons/rocket";
import Server from "lucide-react/dist/esm/icons/server";
import Shield from "lucide-react/dist/esm/icons/shield";
import ShoppingCart from "lucide-react/dist/esm/icons/shopping-cart";
import Smartphone from "lucide-react/dist/esm/icons/smartphone";
import Star from "lucide-react/dist/esm/icons/star";
import Terminal from "lucide-react/dist/esm/icons/terminal";
import Wrench from "lucide-react/dist/esm/icons/wrench";
import Zap from "lucide-react/dist/esm/icons/zap";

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
