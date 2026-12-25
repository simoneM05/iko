/**
 * Icons a project can carry in the sidebar and in the Tracker's project
 * picker. The name is what the backend stores (`workspaces.icon`), so names
 * never change once shipped; a name the app does not know draws the folder.
 */
import type { IconType } from "../icons/icon";
import Book from "../icons/book";
import Bot from "../icons/bot";
import Briefcase from "../icons/briefcase";
import Camera from "../icons/camera";
import Cloud from "../icons/cloud";
import Code from "../icons/code";
import Coffee from "../icons/coffee";
import Cpu from "../icons/cpu";
import Database from "../icons/database";
import FlaskConical from "../icons/flask-conical";
import Folder from "../icons/folder";
import Gamepad2 from "../icons/gamepad-2";
import Globe from "../icons/globe";
import GraduationCap from "../icons/graduation-cap";
import Heart from "../icons/heart";
import House from "../icons/house";
import Keyboard from "../icons/keyboard";
import Leaf from "../icons/leaf";
import Music from "../icons/music";
import Palette from "../icons/palette";
import Puzzle from "../icons/puzzle";
import Rocket from "../icons/rocket";
import Server from "../icons/server";
import Shield from "../icons/shield";
import ShoppingCart from "../icons/shopping-cart";
import Smartphone from "../icons/smartphone";
import Star from "../icons/star";
import Terminal from "../icons/terminal";
import Wrench from "../icons/wrench";
import Zap from "../icons/zap";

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
} satisfies Record<string, IconType>;

export type ProjectIconName = keyof typeof PROJECT_ICONS;
export const PROJECT_ICON_NAMES = Object.keys(PROJECT_ICONS) as ProjectIconName[];

export function isProjectIcon(name: string | null | undefined): name is ProjectIconName {
  return name != null && Object.hasOwn(PROJECT_ICONS, name);
}

/** The project's icon, or the folder when none (or an unknown one) is set. */
export function ProjectIcon({ icon, className, size = 16 }: { icon?: string | null; className?: string; size?: number }) {
  const Glyph = isProjectIcon(icon) ? PROJECT_ICONS[icon] : Folder;
  return <Glyph aria-hidden size={size} className={className} />;
}
