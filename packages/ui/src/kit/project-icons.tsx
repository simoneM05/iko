/**
 * Icons a project can carry in the sidebar and in the Tracker's project
 * picker. The name is what the backend stores (`workspaces.icon`), so names
 * never change once shipped; a name the app does not know draws the folder.
 */
import type { CSSProperties } from "react";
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

/** The colour comes from the icon: nothing else is stored for it. */
export const PROJECT_COLORS: Record<ProjectIconName, string> = {
  folder: "#8e98a6",
  code: "#4c8dff",
  terminal: "#3fb27f",
  rocket: "#f0703a",
  globe: "#22a7cd",
  smartphone: "#a58bf0",
  server: "#6d8bb0",
  database: "#3fb27f",
  cloud: "#5aa9f0",
  cpu: "#8e98a6",
  keyboard: "#a58bf0",
  bot: "#7a6cff",
  shield: "#3fb27f",
  wrench: "#c08a5a",
  flask: "#c65bd8",
  puzzle: "#e0608a",
  gamepad: "#7a5cff",
  music: "#f0506e",
  camera: "#22b8cd",
  palette: "#e0608a",
  book: "#d9a03a",
  "graduation-cap": "#4c8dff",
  briefcase: "#b98554",
  "shopping-cart": "#f0a53a",
  house: "#3fa9a0",
  coffee: "#b98554",
  leaf: "#5fb14a",
  heart: "#e0607a",
  star: "#e3b341",
  zap: "#e3b341",
};
export const projectColor = (icon: string | null | undefined) => PROJECT_COLORS[isProjectIcon(icon) ? icon : "folder"];

/** Colours of the projects that have no icon: one each, by their path. */
const LETTER_COLORS = ["#4c8dff", "#3fb27f", "#f0703a", "#a58bf0", "#22a7cd", "#e0608a", "#d9a03a", "#5fb14a"];

/** The project as a small coloured tile, so it is found at a glance: its icon,
 *  or the first letter of its name when it has none. `id` keeps the colour of
 *  the letter the same when the project is renamed. */
export function ProjectMark({ icon, name, id }: { icon?: string | null; name: string; id: string }) {
  const chosen = isProjectIcon(icon);
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  const color = chosen ? projectColor(icon) : LETTER_COLORS[hash % LETTER_COLORS.length]!;
  return (
    <span aria-hidden data-project-mark className="k-project-mark flex size-5 shrink-0 items-center justify-center rounded-md" style={{ "--k-project-color": color } as CSSProperties}>
      {chosen ? <ProjectIcon icon={icon} size={14} /> : <span data-letter={[...name.trim()][0]?.toUpperCase()} />}
    </span>
  );
}
