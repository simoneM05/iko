/**
 * The one place the new UI takes its icons from (docs/ricerca/design/
 * fondamenta-visive.md §8). One concept = one icon across the app: never
 * import lucide directly in new shell code, add the concept here instead.
 *
 * Deep imports keep the bundle to the icons actually used.
 */
import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import Folder from "lucide-react/dist/esm/icons/folder";
import FolderGit2 from "lucide-react/dist/esm/icons/folder-git-2";
import FolderOpen from "lucide-react/dist/esm/icons/folder-open";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import SquarePen from "lucide-react/dist/esm/icons/square-pen";
import Search from "lucide-react/dist/esm/icons/search";
import Command from "lucide-react/dist/esm/icons/command";
import Settings from "lucide-react/dist/esm/icons/settings";
import Archive from "lucide-react/dist/esm/icons/archive";
import History from "lucide-react/dist/esm/icons/history";
import Bot from "lucide-react/dist/esm/icons/bot";
import Cloud from "lucide-react/dist/esm/icons/cloud";
import Cpu from "lucide-react/dist/esm/icons/cpu";
import Gauge from "lucide-react/dist/esm/icons/gauge";
import Eye from "lucide-react/dist/esm/icons/eye";
import Shield from "lucide-react/dist/esm/icons/shield";
import FileCheck from "lucide-react/dist/esm/icons/file-check";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import ShieldOff from "lucide-react/dist/esm/icons/shield-off";
import ShieldQuestion from "lucide-react/dist/esm/icons/shield-question";
import FileText from "lucide-react/dist/esm/icons/file-text";
import FilePenLine from "lucide-react/dist/esm/icons/file-pen-line";
import FilePlus from "lucide-react/dist/esm/icons/file-plus";
import FileX from "lucide-react/dist/esm/icons/file-x";
import Terminal from "lucide-react/dist/esm/icons/terminal";
import TextSearch from "lucide-react/dist/esm/icons/text-search";
import FileSearch from "lucide-react/dist/esm/icons/file-search";
import Globe from "lucide-react/dist/esm/icons/globe";
import Plug from "lucide-react/dist/esm/icons/plug";
import ListTodo from "lucide-react/dist/esm/icons/list-todo";
import Bell from "lucide-react/dist/esm/icons/bell";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import Brain from "lucide-react/dist/esm/icons/brain";
import LoaderCircle from "lucide-react/dist/esm/icons/loader-circle";
import Hand from "lucide-react/dist/esm/icons/hand";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import CircleX from "lucide-react/dist/esm/icons/circle-x";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import Clock from "lucide-react/dist/esm/icons/clock";
import FileDiff from "lucide-react/dist/esm/icons/file-diff";
import SquareTerminal from "lucide-react/dist/esm/icons/square-terminal";
import PanelRightOpen from "lucide-react/dist/esm/icons/panel-right-open";
import PanelRightClose from "lucide-react/dist/esm/icons/panel-right-close";
import PanelLeft from "lucide-react/dist/esm/icons/panel-left";
import Files from "lucide-react/dist/esm/icons/files";
import Plus from "lucide-react/dist/esm/icons/plus";
import Minus from "lucide-react/dist/esm/icons/minus";
import Undo2 from "lucide-react/dist/esm/icons/undo-2";
import GitCommitHorizontal from "lucide-react/dist/esm/icons/git-commit-horizontal";
import GitBranch from "lucide-react/dist/esm/icons/git-branch";
import Copy from "lucide-react/dist/esm/icons/copy";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import GitFork from "lucide-react/dist/esm/icons/git-fork";
import Square from "lucide-react/dist/esm/icons/square";
import Paperclip from "lucide-react/dist/esm/icons/paperclip";
import AtSign from "lucide-react/dist/esm/icons/at-sign";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import X from "lucide-react/dist/esm/icons/x";
import Ellipsis from "lucide-react/dist/esm/icons/ellipsis";
import Pin from "lucide-react/dist/esm/icons/pin";
import LogIn from "lucide-react/dist/esm/icons/log-in";
import Download from "lucide-react/dist/esm/icons/download";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import House from "lucide-react/dist/esm/icons/house";
import Activity from "lucide-react/dist/esm/icons/activity";
import SquareKanban from "lucide-react/dist/esm/icons/square-kanban";
import Shapes from "lucide-react/dist/esm/icons/shapes";
import Server from "lucide-react/dist/esm/icons/server";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";
import Maximize2 from "lucide-react/dist/esm/icons/maximize-2";
import Receipt from "lucide-react/dist/esm/icons/receipt";

export type { LucideIcon };

/** The concepts drawn with Lucide (the default pack). */
export const lucideIcons = {
  // Navigation
  project: Folder,
  projectGit: FolderGit2,
  projectOpen: FolderOpen,
  conversation: MessageSquare,
  newConversation: SquarePen,
  search: Search,
  palette: Command,
  settings: Settings,
  archive: Archive,
  restore: History,
  pin: Pin,
  home: House,
  artifact: Shapes,
  usage: Receipt,
  wip: Activity,
  tracker: SquareKanban,
  tasks: ListTodo,
  reminder: Bell,
  edit: Pencil,
  remove: Trash2,
  skill: Sparkles,
  mcp: Server,
  // Engines
  agent: Bot,
  remoteApi: Cloud,
  localModel: Cpu,
  context: Gauge,
  // Permission modes
  permReadOnly: Eye,
  permAsk: Shield,
  permAcceptEdits: FileCheck,
  permAuto: ShieldCheck,
  permBypass: ShieldOff,
  permRequest: ShieldQuestion,
  // Tools
  toolRead: FileText,
  toolEdit: FilePenLine,
  toolCreate: FilePlus,
  toolDelete: FileX,
  toolRun: Terminal,
  toolGrep: TextSearch,
  toolGlob: FileSearch,
  toolWeb: Globe,
  toolMcp: Plug,
  toolTask: Bot,
  toolTodo: ListTodo,
  thinking: Brain,
  // Statuses
  working: LoaderCircle,
  waiting: Hand,
  done: CircleCheck,
  error: CircleX,
  warning: TriangleAlert,
  queued: Clock,
  // Right pane
  changes: FileDiff,
  terminal: SquareTerminal,
  files: Files,
  paneOpen: PanelRightOpen,
  paneClose: PanelRightClose,
  sidebarOpen: PanelLeft,
  sidebarClose: PanelLeft,
  // Git
  stage: Plus,
  unstage: Minus,
  discard: Undo2,
  commit: GitCommitHorizontal,
  branch: GitBranch,
  worktree: FolderGit2,
  // Message
  copy: Copy,
  retry: RotateCcw,
  fork: GitFork,
  stop: Square,
  attach: Paperclip,
  mention: AtSign,
  send: ArrowUp,
  scrollDown: ArrowDown,
  // Generic
  add: Plus,
  expand: ChevronRight,
  collapse: ChevronDown,
  close: X,
  more: Ellipsis,
  login: LogIn,
  popOut: Maximize2,
  preview: Eye,
  install: Download,
  refresh: RefreshCw,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof lucideIcons;

/** Props every kit glyph accepts (the subset of Lucide's the app uses). */
export interface GlyphProps {
  className?: string;
  width?: number | string;
  height?: number | string;
  strokeWidth?: number | string;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
  role?: string;
}
export type Glyph = ComponentType<GlyphProps>;

/** Kit icons by concept: Lucide, the one icon set Thock draws. */
export const icons: Record<IconName, Glyph> = lucideIcons;

/** Size and stroke per context: Lucide's own stroke 2 at 16px (Simone,
 *  2026-12: 1.5 read faded, 20px looked cartoonish). The size class matters: shadcn's
 *  buttons force `size-3`/`size-4` on any svg without a `size-` class. */
export const iconSizes = {
  ui: { size: 16, strokeWidth: 2, className: "size-4" },
  inline: { size: 14, strokeWidth: 2, className: "size-3.5" },
  empty: { size: 32, strokeWidth: 1.5, className: "size-8" },
} as const;
export type IconSize = keyof typeof iconSizes;
