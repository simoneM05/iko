/**
 * How a skill looks: an icon and a colour chosen from its name, then from what
 * it says it does. The same skill always looks the same, on every computer.
 */
import type { ComponentType, SVGProps } from "react";
import Activity from "@thock/ui/icons/activity";
import BookOpen from "@thock/ui/icons/book-open";
import Bug from "@thock/ui/icons/bug";
import Clock from "@thock/ui/icons/clock";
import Check from "@thock/ui/icons/check";
import Code from "@thock/ui/icons/code";
import Database from "@thock/ui/icons/database";
import Eye from "@thock/ui/icons/eye";
import FileSearch from "@thock/ui/icons/file-search";
import FileText from "@thock/ui/icons/file-text";
import Files from "@thock/ui/icons/files";
import Gauge from "@thock/ui/icons/gauge";
import GitBranch from "@thock/ui/icons/git-branch";
import Globe from "@thock/ui/icons/globe";
import GraduationCap from "@thock/ui/icons/graduation-cap";
import Layers from "@thock/ui/icons/layers";
import LayoutGrid from "@thock/ui/icons/layout-grid";
import ListChecks from "@thock/ui/icons/list-checks";
import MessageCircleQuestion from "@thock/ui/icons/message-circle-question-mark";
import Monitor from "@thock/ui/icons/monitor";
import Palette from "@thock/ui/icons/palette";
import Pencil from "@thock/ui/icons/pencil";
import Play from "@thock/ui/icons/play";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import Rocket from "@thock/ui/icons/rocket";
import Settings from "@thock/ui/icons/settings";
import Shapes from "@thock/ui/icons/shapes";
import ShieldCheck from "@thock/ui/icons/shield-check";
import Sparkles from "@thock/ui/icons/sparkles";
import TextSearch from "@thock/ui/icons/text-search";
import WandSparkles from "@thock/ui/icons/wand-sparkles";

export interface SkillLook {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  color: string;
}

const GREEN = "#3fb27f";
const RED = "#d9635b";
const BLUE = "#4c8dff";
const PINK = "#e0608a";
const CYAN = "#22b8cd";
const VIOLET = "#a58bf0";
const AMBER = "#f0a53a";
const CLAY = "#d97757";

/** The first that fits wins: what is narrow comes before what is broad. */
const KINDS: [RegExp, SkillLook["icon"], string][] = [
  [/\btdd\b|\btest|verif/, Check, GREEN],
  [/\bbugs?\b|debug|diagnos|doctor/, Bug, RED],
  [/secur|approval|permission/, ShieldCheck, RED],
  [/review/, FileSearch, BLUE],
  [/prototyp|sketch|mockup/, Shapes, PINK],
  [/\bpdf\b/, Files, RED],
  [/xlsx|spreadsheet|\bsheets?\b|\bexcel/, LayoutGrid, GREEN],
  [/pptx|slides?\b|presentation|\bdeck/, Monitor, AMBER],
  [/docx|\bdocs?\b|word doc/, FileText, BLUE],
  [/dataviz|\bcharts?\b|graph/, Activity, CYAN],
  [/sql|database|\bdb\b/, Database, GREEN],
  [/perf|speed|token/, Gauge, AMBER],
  [/a11y|accessib/, Eye, VIOLET],
  [/browser|chrome|\bweb/, Globe, BLUE],
  [/handoff|resum|summar/, Files, VIOLET],
  [/research|search|investigat/, TextSearch, CYAN],
  [/design|artboard|palette|motion|animat|whiteboard/, Palette, PINK],
  [/architect|codebase|domain|model/, Layers, CYAN],
  [/ticket|triage|spec\b|\bplan|\btasks?\b/, ListChecks, BLUE],
  [/\bloop|recurring|repeat/, RefreshCw, VIOLET],
  [/schedul|morning|daily/, Clock, AMBER],
  [/commit|\bmerge|\bpr\b|\bgit\b|steward/, GitBranch, CLAY],
  [/\bship\b|deploy|release|launch/, Rocket, CLAY],
  [/question|grill|\bask\b|interview/, MessageCircleQuestion, AMBER],
  [/teach|learn|tutor/, GraduationCap, GREEN],
  [/writ|copy|editor|text/, Pencil, PINK],
  [/\brun\b|\bstart/, Play, GREEN],
  [/config|setup|setting/, Settings, CLAY],
  [/\bapi\b|\bsdk\b|implement|simplif|\bcode\b/, Code, CLAY],
  [/skill|manual|guide|knowledge/, BookOpen, VIOLET],
];
const REST: SkillLook["icon"][] = [Sparkles, WandSparkles, Shapes, BookOpen];
const COLORS = [GREEN, BLUE, PINK, CYAN, VIOLET, AMBER, RED, CLAY];

/** Words apart, so that `code-review` and `codeReview` read the same. */
const words = (text: string) => text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_:/.]+/g, " ").toLowerCase();

export function lookOf(name: string, description: string): SkillLook {
  for (const text of [words(name), words(firstSentence(description))]) {
    const kind = KINDS.find(([about]) => about.test(text));
    if (kind) return { icon: kind[1], color: kind[2] };
  }
  let sum = 0;
  for (const char of name) sum = (sum * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return { icon: REST[sum % REST.length], color: COLORS[sum % COLORS.length] };
}

/** What a skill does, in its first sentence: the rest tells the model when to use it. */
export function firstSentence(description: string): string {
  const text = description.trim();
  const end = text.search(/[.!?](\s|$)|[。！？]/);
  return end < 0 ? text : text.slice(0, end + 1);
}
