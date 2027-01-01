// Writes packages/ui/src/icons/<name>.ts, one file per icon the app draws.
//
//   node scripts/icons/build-icons.mjs
//
// The shapes are Fluent UI System Icons (MIT), Regular, drawn by their authors
// for 16px, plus their 12px drawing where there is one. To add an icon, add a
// line here (a name from the 16px set) and run it again. OWN holds the few
// Fluent has no good 16px drawing for: lines one pixel thick on the 16px grid.
//
// Every outline then goes through snap.mjs, which puts its straight lines on
// the pixels of a 1x screen. A line of OWN is drawn there by hand: horizontal
// and vertical ones at x.5, 45° ones through the corners of the pixels.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { snap } from "./snap.mjs";

const VERSION = "1.1.348";
const URL_BASE = `https://cdn.jsdelivr.net/npm/@fluentui/svg-icons@${VERSION}/icons`;
const OUT = join(import.meta.dirname, "../../packages/ui/src/icons");

const FLUENT = {
  "alarm-clock": "clock_alarm", archive: "archive", "archive-restore": "archive_arrow_back",
  "arrow-left-right": "arrow_bidirectional_left_right", "arrow-left-to-line": "arrow_previous",
  "arrow-right-to-line": "arrow_next", "at-sign": "mention", badge: "checkmark_starburst", ban: "prohibited",
  bed: "bed", bell: "alert", bold: "text_bold", book: "book", "book-open": "book_open", bot: "bot", boxes: "cube", brain: "brain",
  briefcase: "briefcase", bug: "bug", camera: "camera", check: "checkmark",
  "chevron-down": "chevron_down", "chevron-left": "chevron_left", "chevron-right": "chevron_right", "chevron-up": "chevron_up",
  "chevrons-down": "chevron_double_down", "chevrons-up": "chevron_double_up", circle: "circle", "circle-dot": "record", "circle-alert": "error_circle",
  "circle-check": "checkmark_circle", "circle-help": "question_circle", "circle-slash": "circle_off", "circle-user-round": "person_circle",
  "circle-x": "dismiss_circle", "clipboard-list": "clipboard_bullet_list_ltr", "clipboard-paste": "clipboard_paste", clock: "clock",
  cloud: "cloud", "cloud-download": "cloud_arrow_down", "cloud-upload": "cloud_arrow_up", code: "code", coffee: "drink_coffee",
  coins: "coin_multiple", "columns-2": "layout_column_two", "columns-3": "layout_column_three", command: "key_command",
  contrast: "circle_half_fill", copy: "copy", "copy-plus": "add_square_multiple", "corner-down-left": "arrow_hook_down_left", "corner-down-right": "arrow_hook_down_right",
  database: "database", download: "arrow_download", ellipsis: "more_horizontal", "external-link": "open", eye: "eye", "eye-off": "eye_off",
  "file-check": "document_checkmark", "file-code": "document_code", "file-diff": "document_split_hint", "file-image": "document_image",
  "file-pen-line": "document_edit", "file-plus": "document_add", "file-search": "document_search", "file-text": "document_text",
  "file-x": "document_dismiss", files: "document_multiple", folder: "folder", "folder-git-2": "folder_link", "folder-input": "folder_arrow_right",
  "folder-lock": "folder_prohibited", "folder-open": "folder_open", "folder-plus": "folder_add", "folder-symlink": "folder_swap",
  "folder-tree": "folder_list", "folder-x": "folder_dismiss", "gamepad-2": "games", gauge: "gauge", "git-branch": "branch",
  "git-fork": "branch_fork", "git-pull-request": "branch_request", globe: "globe", "graduation-cap": "hat_graduation", hand: "hand_right", "mouse-pointer": "cursor",
  heading: "text_header_1_lines", heart: "heart", history: "history", hourglass: "hourglass", house: "home", image: "image", inbox: "mail_inbox",
  info: "info", italic: "text_italic", keyboard: "keyboard", "key-round": "key", languages: "translate", layers: "layer_diagonal",
  "layout-grid": "grid", leaf: "leaf_one", library: "library", link: "link", list: "text_bullet_list_ltr",
  "list-checks": "task_list_square_ltr", "list-filter": "filter", "list-ordered": "text_number_list_ltr",
  "list-tree": "text_bullet_list_tree", "list-x": "text_clear_formatting", lock: "lock_closed",
  "log-in": "arrow_enter", "log-out": "arrow_exit", map: "map", "maximize-2": "arrow_maximize", menu: "line_horizontal_3",
  "message-circle-question-mark": "chat_help", "message-circle-reply": "chat_arrow_back", "message-square": "comment",
  "message-square-plus": "comment_add", "minimize-2": "arrow_minimize", minus: "subtract", monitor: "desktop",
  "monitor-down": "desktop_arrow_down", "monitor-up": "desktop_arrow_right", moon: "weather_moon", music: "music_note_2",
  network: "organization", palette: "color", "panel-left": "panel_left", "panel-right-close": "panel_right_contract",
  "panel-right-open": "panel_right", "panel-top-open": "window", paperclip: "attach", pencil: "edit", "pencil-line": "rename",
  pin: "pin", "pin-off": "pin_off", play: "play", plug: "plug_connected", plus: "add", puzzle: "puzzle_piece", receipt: "receipt",
  "refresh-cw": "arrow_sync", rocket: "rocket", "rotate-ccw": "arrow_counterclockwise", "rows-2": "layout_row_two", save: "save",
  scale: "scales", "scan-search": "search_visual", "scroll-text": "document_bullet_list", search: "search", "send-horizontal": "send",
  server: "server", settings: "settings", shapes: "shapes", shield: "shield", "shield-check": "shield_checkmark",
  "shield-off": "shield_dismiss", "shield-question": "shield_question", "shopping-cart": "cart", smartphone: "phone", smile: "emoji",
  "smile-plus": "emoji_add", sparkles: "sparkle", square: "square", "square-check-big": "checkbox_checked", "square-kanban": "grid_kanban",
  "square-pen": "compose", "square-plus": "add_square", star: "star", "sticky-note": "note", tag: "tag", "text-search": "line_horizontal_4_search",
  "text-select": "select_all_on", "trash-2": "delete", "triangle-alert": "warning", "undo-2": "arrow_undo", unlink: "link_dismiss",
  upload: "arrow_upload", "user-round": "person", users: "people", "volume-2": "speaker_2", "wand-sparkles": "wand",
  "wrap-text": "text_wrap", wrench: "wrench", x: "dismiss", zap: "flash", "zoom-in": "zoom_in", "zoom-out": "zoom_out",
};
const OWN = {
  // Fluent's heads are not quite 45°: here both the shaft and the head are on the pixels.
  "arrow-down": "M8.5 2.5v11M4 9l4.5 4.5L13 9",
  "arrow-left": "M13.5 8.5h-11M7 4L2.5 8.5 7 13",
  "arrow-right": "M2.5 8.5h11M9 4l4.5 4.5L9 13",
  "arrow-up": "M8.5 13.5v-11M4 7l4.5-4.5L13 7",
  activity: "M1.5 8.5h3l2-6 3.5 11 2-5h2.5",
  // A chat that does not stay: an outline that is not closed.
  "square-dashed": "M2.5 5V4A1.5 1.5 0 0 1 4 2.5h1M7 2.5h2M11 2.5h1A1.5 1.5 0 0 1 13.5 4v1M13.5 7v2M13.5 11v1a1.5 1.5 0 0 1-1.5 1.5h-1M9 13.5H7M5 13.5H4A1.5 1.5 0 0 1 2.5 12v-1M2.5 9V7",
  calendar: "M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM2.5 6.5h11M5.5 1.5v2M10.5 1.5v2",
  cpu: "M4.5 3.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM6.5 6.5h3v3h-3zM5.5 1.5v2M10.5 1.5v2M5.5 12.5v2M10.5 12.5v2M1.5 5.5h2M1.5 10.5h2M12.5 5.5h2M12.5 10.5h2",
  "flask-conical": "M5.5 1.5h5M6.5 1.5v5l-3.8 6.3a1.1 1.1 0 0 0 1 1.7h8.6a1.1 1.1 0 0 0 1-1.7L9.5 6.5v-5M4.5 10.5h7",
  "git-branch-plus": "M4.5 5.5v5M6.5 3.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM6.5 12.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM13.5 3.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM11.5 5.5c0 3-7 2-7 5M11.5 10v5M9 12.5h5",
  "git-commit-horizontal": "M2.5 8.5h3M11.5 8.5h3M11.5 8.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  "loader-circle": "M8 1.5a6.5 6.5 0 1 0 6.5 6.5",
  "list-plus": "M2 4.5h12M2 8.5h6M2 12.5h6M11.5 9v5M9 11.5h5",
  power: "M8.5 1.5v6M5 3.63a6 6 0 1 0 7 0",
  "power-off": "M8.5 1.5v4M12 3.63a6 6 0 0 1 2.14 6.92M12.2 13.2A6 6 0 0 1 4.2 4.3M2 2l12 12",
  skull: "M8 1.5a5.5 5.5 0 0 0-3.5 9.7v2.3a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1v-2.3A5.5 5.5 0 0 0 8 1.5zM5.5 7.5h1M9.5 7.5h1M7.5 12.5v2M8.5 12.5v2",
  "square-terminal": "M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5 5l2.5 2.5L5 10M8.5 10.5h2.5",
  terminal: "M3 4l4 4-4 4M8.5 12.5h5",
  webhook: "M10.5 4.5a2.5 2.5 0 1 0-3.7 2.2L4.5 11M4 13.5a2 2 0 1 1 .5-3.9M4.5 11.5h7M11.5 13.5a2 2 0 1 0 0-4c-.5 0-.9.1-1.2.3L8 5",
};
// Filled shapes.
const FILLED = {
  dices: "M5 2h6a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zm0 1a2 2 0 0 0-2 2v6c0 1.1.9 2 2 2h6a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H5zM5 6a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM9 10a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM9 6a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM5 10a1 1 0 1 0 2 0 1 1 0 0 0-2 0z",
  "grip-vertical": "M5 4a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM5 8a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM5 12a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM9 4a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM9 8a1 1 0 1 0 2 0 1 1 0 0 0-2 0zM9 12a1 1 0 1 0 2 0 1 1 0 0 0-2 0z",
  stop: "M5 3h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
  dot: "M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0z",
};
// 12px drawings: only where the app really draws that small.
// Shrunk from 16 to 12 every line would be 0.75px and fall between the pixels.
const SMALL = new Set([
  "check", "chevron-down", "chevron-left", "chevron-right", "chevron-up", "x", "plus", "minus", "circle",
  "circle-alert", "eye", "pin", "square", "triangle-alert",
]);
// The same for the ones Fluent does not draw at 12: lines on the 12px grid.
const OWN_SMALL = {
  "arrow-up": "M6.5 10.5v-8M3 6l3.5-3.5L10 6",
  copy: "M5.5 1.5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM3 4.5h-.5a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1V9",
  "square-dashed": "M1.5 3.5V3A1.5 1.5 0 0 1 3 1.5h.5M5 1.5h2M8.5 1.5H9A1.5 1.5 0 0 1 10.5 3v.5M10.5 5v2M10.5 8.5V9A1.5 1.5 0 0 1 9 10.5h-.5M7 10.5H5M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9v-.5M1.5 7V5",
  "corner-down-right": "M2.5 2.5v3a1 1 0 0 0 1 1h6M7 4l2.5 2.5L7 9",
  image: "M2.5 1.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM2 10l4-4 4 4M8 3.5h.5",
  "loader-circle": "M6 1.5a4.5 4.5 0 1 0 4.5 4.5",
};

async function shape(name, size) {
  const response = await fetch(`${URL_BASE}/${name}_${size}_regular.svg`);
  if (response.status === 404 && size === 12) return null;
  if (!response.ok) throw new Error(`${name} ${size}: ${response.status}`);
  const svg = await response.text();
  if (!svg.includes(`viewBox="0 0 ${size} ${size}"`)) throw new Error(`${name} ${size}: not on the ${size}px grid`);
  return snap([...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join(""), size);
}

const names = Object.keys(FLUENT);
const failed = [];
const files = [...Object.entries(OWN).map(([name, line]) => [name, { line }]), ...Object.entries(FILLED).map(([name, d]) => [name, { d }])];
while (names.length) {
  await Promise.all(names.splice(0, 12).map(async (name) => {
    try {
      const d = await shape(FLUENT[name], 16);
      const small = SMALL.has(name) ? await shape(FLUENT[name], 12) : null;
      if (SMALL.has(name) && !small) console.log(`${name}: no 12px drawing`);
      files.push([name, small ? { d, small } : { d }]);
    } catch (error) {
      failed.push(`${name} ← ${error.message}`);
    }
  }));
}
if (failed.length) {
  console.error(failed.join("\n"));
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
for (const file of readdirSync(OUT)) if (file !== "icon.tsx") rmSync(join(OUT, file));
for (const [name, art] of files) {
  if (OWN_SMALL[name]) art.smallLine = OWN_SMALL[name];
  writeFileSync(join(OUT, `${name}.ts`), `// Written by scripts/icons/build-icons.mjs.\nimport { icon } from "./icon";\n\nexport default icon("${name}", ${JSON.stringify(art)});\n`);
}
console.log(`${files.length} icons`);
