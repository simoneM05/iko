/**
 * The one place the new UI takes its icons from (docs/ricerca/design/
 * fondamenta-visive.md §8). One concept = one icon across the app: never
 * import an icon file directly in new shell code, add the concept here instead.
 *
 * Deep imports keep the bundle to the icons actually used.
 */
import type { ComponentType } from "react";
import type { IconType } from "../icons/icon";
import ArrowLeft from "../icons/arrow-left";
import Layers from "../icons/layers";
import Folder from "../icons/folder";
import FolderPlus from "../icons/folder-plus";
import FolderGit2 from "../icons/folder-git-2";
import Worktree from "../icons/worktree";
import Tag from "../icons/tag";
import ChevronsUp from "../icons/chevrons-up";
import ChevronsDown from "../icons/chevrons-down";
import FolderOpen from "../icons/folder-open";
import SquarePen from "../icons/square-pen";
import Search from "../icons/search";
import Command from "../icons/command";
import Settings from "../icons/settings";
import Archive from "../icons/archive";
import History from "../icons/history";
import Bot from "../icons/bot";
import Cloud from "../icons/cloud";
import Cpu from "../icons/cpu";
import Gauge from "../icons/gauge";
import Eye from "../icons/eye";
import Lock from "../icons/lock";
import Shield from "../icons/shield";
import FileCheck from "../icons/file-check";
import ShieldCheck from "../icons/shield-check";
import ShieldOff from "../icons/shield-off";
import ShieldQuestion from "../icons/shield-question";
import FileText from "../icons/file-text";
import FilePenLine from "../icons/file-pen-line";
import FilePlus from "../icons/file-plus";
import FileX from "../icons/file-x";
import Terminal from "../icons/terminal";
import TextSearch from "../icons/text-search";
import FileSearch from "../icons/file-search";
import Globe from "../icons/globe";
import Plug from "../icons/plug";
import ListChecks from "../icons/list-checks";
import Bell from "../icons/bell";
import Calendar from "../icons/calendar";
import Pencil from "../icons/pencil";
import Trash2 from "../icons/trash-2";
import Brain from "../icons/brain";
import LoaderCircle from "../icons/loader-circle";
import Hand from "../icons/hand";
import MousePointer from "../icons/mouse-pointer";
import CircleCheck from "../icons/circle-check";
import CircleX from "../icons/circle-x";
import TriangleAlert from "../icons/triangle-alert";
import SquareDashed from "../icons/square-dashed";
import Clock from "../icons/clock";
import FileDiff from "../icons/file-diff";
import SquareTerminal from "../icons/square-terminal";
import PanelTopOpen from "../icons/panel-top-open";
import PanelRightOpen from "../icons/panel-right-open";
import PanelRightClose from "../icons/panel-right-close";
import PanelLeft from "../icons/panel-left";
import Files from "../icons/files";
import Plus from "../icons/plus";
import Minus from "../icons/minus";
import GripVertical from "../icons/grip-vertical";
import CornerDownRight from "../icons/corner-down-right";
import Undo2 from "../icons/undo-2";
import GitCommitHorizontal from "../icons/git-commit-horizontal";
import GitBranch from "../icons/git-branch";
import Check from "../icons/check";
import Copy from "../icons/copy";
import MessageSquare from "../icons/message-square";
import RotateCcw from "../icons/rotate-ccw";
import GitFork from "../icons/git-fork";
import GitPullRequest from "../icons/git-pull-request";
import CircleDot from "../icons/circle-dot";
import Square from "../icons/square";
import Paperclip from "../icons/paperclip";
import AtSign from "../icons/at-sign";
import ArrowUp from "../icons/arrow-up";
import ArrowDown from "../icons/arrow-down";
import ChevronRight from "../icons/chevron-right";
import ChevronDown from "../icons/chevron-down";
import X from "../icons/x";
import Ellipsis from "../icons/ellipsis";
import Pin from "../icons/pin";
import LogIn from "../icons/log-in";
import Download from "../icons/download";
import RefreshCw from "../icons/refresh-cw";
import House from "../icons/house";
import Activity from "../icons/activity";
import Shapes from "../icons/shapes";
import Sparkles from "../icons/sparkles";
import Maximize2 from "../icons/maximize-2";
import Minimize2 from "../icons/minimize-2";
import Smartphone from "../icons/smartphone";
import ExternalLink from "../icons/external-link";
import Skull from "../icons/skull";
import Receipt from "../icons/receipt";

export type { IconType };

const drawnIcons = {
  // Navigation
  project: Folder,
  allProjects: Layers,
  addProject: FolderPlus,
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
  seeThrough: Eye,
  locked: Lock,
  singleUse: SquareDashed,
  home: House,
  artifact: Shapes,
  usage: Receipt,
  wip: Activity,
  tracker: CircleDot,
  tasks: CircleCheck,
  reminder: Bell,
  day: Calendar,
  kill: Skull,
  edit: Pencil,
  remove: Trash2,
  skill: Sparkles,
  mcp: Plug,
  // Engines
  agent: Bot,
  pointer: MousePointer,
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
  toolTodo: ListChecks,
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
  worktree: Worktree,
  tag: Tag,
  foldAll: ChevronsUp,
  unfoldAll: ChevronsDown,
  pullRequest: GitPullRequest,
  pull: ArrowDown,
  push: ArrowUp,
  review: Eye,
  cloud: Cloud,
  issue: CircleDot,
  // Message
  check: Check,
  copy: Copy,
  retry: RotateCcw,
  fork: GitFork,
  stop: Square,
  attach: Paperclip,
  mention: AtSign,
  send: ArrowUp,
  steer: CornerDownRight,
  stopAndSend: ArrowUp,
  grip: GripVertical,
  scrollDown: ArrowDown,
  // Generic
  add: Plus,
  expand: ChevronRight,
  collapse: ChevronDown,
  close: X,
  more: Ellipsis,
  login: LogIn,
  popOut: Maximize2,
  shrink: Minimize2,
  back: ArrowLeft,
  phone: Smartphone,
  external: ExternalLink,
  float: PanelTopOpen,
  preview: Eye,
  install: Download,
  refresh: RefreshCw,
} satisfies Record<string, IconType>;

export type IconName = keyof typeof drawnIcons;

/** Props every kit glyph accepts (the subset of an icon's the app uses). */
export interface GlyphProps {
  className?: string;
  width?: number | string;
  height?: number | string;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
  role?: string;
}
export type Glyph = ComponentType<GlyphProps>;

/** Kit icons by concept. */
export const icons: Record<IconName, Glyph> = drawnIcons;

/** Size per context. The size class matters: shadcn's buttons force
 *  `size-3`/`size-4` on any svg without a `size-` class. */
export const iconSizes = {
  ui: { size: 16, className: "size-4" },
  inline: { size: 14, className: "size-3.5" },
  empty: { size: 32, className: "size-8" },
} as const;
export type IconSize = keyof typeof iconSizes;
