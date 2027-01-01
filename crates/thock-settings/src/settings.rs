use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};

/// Sidebar workspace group (second-level workspace category): an ordered named bucket that
/// workspaces are assigned into. Same shape as the legacy app's
/// `settings.json` `workspaceGroups` so imported groups round-trip
/// losslessly; the assignment itself lives on the workspace row (`group_id`
/// column, mirroring the legacy per-workspace `settings.groupId`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGroup {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub sort_order: Option<i64>,
    /// Legacy "clone copies" target folder; the new app has no such feature,
    /// but the field is kept so imported groups survive a round-trip.
    #[serde(default)]
    pub copies_folder: Option<String>,
}

/// What an agent may do on a site. To use it is to read it too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SiteAccess {
    Read,
    Use,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// Modalità: "system" | "light" | "dark" (lo schema chiaro/scuro).
    #[serde(default = "default_theme")]
    pub theme: String,
    /// Tema Thock usato quando lo schema risolto è scuro ("classico" = aspetto
    /// della base). Id sconosciuti o di un tema chiaro: il frontend ripiega su
    /// "classico" (src/features/settings/theme.ts).
    #[serde(default = "default_thock_theme")]
    pub theme_dark: String,
    /// Tema Thock usato quando lo schema risolto è chiaro.
    #[serde(default = "default_thock_theme")]
    pub theme_light: String,
    /// Carattere del testo delle risposte: "theme" (del tema) | "sans" | "serif" | "mono".
    #[serde(default = "default_reply_font")]
    pub reply_font: String,
    /// Windows title bar style: "native" (system native) | "mac" (mac-style custom title bar +
    /// traffic-light buttons). Windows only; macOS always uses the native traffic lights (Overlay).
    /// The window is created from this value at startup; changes need an app restart.
    #[serde(default = "default_titlebar")]
    pub titlebar: String,
    /// Linux only (Settings → General → Appearance → Window transparency):
    /// whether the undecorated main window is created with a transparent
    /// backdrop (rounded corners, translucent frame). Off, or a display with
    /// no compositor, gives an opaque square window. The native window is
    /// built from this value at startup, so turning it on needs a restart;
    /// turning it off paints opaque at once and is complete after a restart.
    /// Off by default (an opaque window reads better); a file that never chose
    /// it (missing field) gets the default too, a saved `true` is kept.
    #[serde(default)]
    pub window_transparency: bool,
    /// Opacity of the translucent window frame, in percent
    /// ([`WINDOW_OPACITY_MIN`]..=[`WINDOW_OPACITY_MAX`]). Only read while
    /// `window_transparency` is on and the window really is transparent;
    /// applies live (a CSS variable).
    #[serde(default = "default_window_opacity")]
    pub window_opacity: u32,
    /// Sidebar workspace groups, ordered by `sortOrder` (fallback: name).
    #[serde(default)]
    pub workspace_groups: Vec<WorkspaceGroup>,
    /// Workspace id -> user-chosen alias shown in the sidebar instead of the
    /// folder name; workspaces missing here display their directory name.
    #[serde(default)]
    pub workspace_aliases: HashMap<String, String>,
    #[serde(default)]
    pub workspace_default_engines: HashMap<String, String>,
    /// Ids of workspaces hidden from the sidebar into the collapsible
    /// Archived section; the record and its sessions stay intact.
    #[serde(default)]
    pub archived_workspaces: Vec<String>,
    /// Enabled built-in catalog agents (Settings → Agents built-in catalog tab + composer
    /// `#` picker). Normalized by agent_catalog (sorted, deduped,
    /// `agency-agents:`-prefixed); unknown ids are inert.
    #[serde(default)]
    pub enabled_builtin_agent_ids: Vec<String>,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default)]
    pub default_models: HashMap<String, String>,
    /// Per-engine user-added custom model ids, merged into the chat model
    /// picker alongside the CLI's catalog (Settings → CLI → Custom models).
    #[serde(default)]
    pub custom_models: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub default_efforts: HashMap<String, String>,
    /// Per-app OMP OpenAI tier override; None preserves native CLI settings.
    #[serde(default)]
    pub omp_openai_service_tier: Option<String>,
    /// Per-app Codex Fast override (`service_tier`); None preserves ~/.codex.
    #[serde(default)]
    pub codex_service_tier: Option<String>,
    /// Load the claude.ai account's connectors in Claude Code turns. False sets
    /// `ENABLE_CLAUDEAI_MCP_SERVERS=false` on the child only; the CLI's own
    /// files are never touched.
    #[serde(default = "default_true")]
    pub claude_ai_connectors: bool,
    /// Let Claude Code turns use the user's own browser (`--chrome`). Written
    /// only by `claude_browser_set`: a whole-object save, also one from the web
    /// client, keeps the stored copy.
    #[serde(default)]
    pub claude_browser: bool,
    /// Give the agents the tools for Kitsubi's window (thock-agents `app_control`).
    /// None: the user was not asked yet, so no. Written only by
    /// `app_control_set`, like `claude_browser`.
    #[serde(default)]
    pub app_control: Option<bool>,
    /// Let them also read the pages of the Browser panel: each site asks the
    /// user first. None: not chosen, so the question comes; false: no question.
    /// Written only by `app_read_pages_set`.
    #[serde(default)]
    pub app_read_pages: Option<bool>,
    /// Let them also use those pages: click, write, press keys. Nothing without
    /// `app_read_pages`; None and false as there. Written only by `app_use_pages_set`.
    #[serde(default)]
    pub app_use_pages: Option<bool>,
    /// The sites the user let the agents read, or use, for good and in every
    /// project, by origin. Written only by `app_site_set` and by the switches
    /// above, turned off; never handed to a web client.
    #[serde(default)]
    pub app_sites: BTreeMap<String, SiteAccess>,
    /// Codex config/session home (`CODEX_HOME`). None keeps ~/.codex, or a
    /// CODEX_HOME already present in the process environment at launch.
    #[serde(default)]
    pub codex_home: Option<String>,
    /// LAN web access auto-start switch (Settings → Remote access → LAN access: start with the app).
    /// Some(true) starts the LAN bridge at application launch.
    #[serde(default)]
    pub web_access_auto_start: Option<bool>,
    /// LAN web access fixed port (Settings → Remote access → LAN access: server port).
    /// None or Some(0) binds a random ephemeral port.
    #[serde(default)]
    pub web_access_port: Option<u16>,
    /// LAN web access fixed auth token (Settings → Remote access → LAN access: access token).
    /// If None, a token is generated at first start and persisted.
    #[serde(default)]
    pub web_access_token: Option<String>,
    /// LAN web access listen address (Settings → Remote access → LAN access:
    /// listen on). None = the private LAN address of the main interface,
    /// resolved at each start; "0.0.0.0" = every interface (an explicit
    /// choice the UI warns about); otherwise one local IPv4 address.
    #[serde(default)]
    pub web_access_bind_address: Option<String>,
    /// Max sessions shown per workspace in the sidebar before collapsing
    /// behind a "show more" row.
    #[serde(default = "default_sidebar_thread_limit")]
    pub sidebar_thread_limit: u32,
    /// UI font: empty/system = bundled default, "custom" = uploaded font_file,
    /// otherwise a CSS font-family list (resolved on the frontend).
    #[serde(default)]
    pub font_family: String,
    /// Absolute path of the uploaded UI font file; only read while
    /// `font_family == "custom"` (the frontend registers it as a FontFace).
    #[serde(default)]
    pub font_file: String,
    #[serde(default = "default_ui_font_size")]
    pub ui_font_size: u32,
    #[serde(default = "default_content_font_size")]
    pub content_font_size: u32,
    #[serde(default = "default_code_font_size")]
    pub code_font_size: u32,
    #[serde(default = "default_ui_font_weight")]
    pub ui_font_weight: String,
    /// Code font for chat, editors, diffs and terminal; same semantics as font_family.
    #[serde(default)]
    pub code_font_family: String,
    /// Absolute path of the uploaded code font file (same contract as
    /// `font_file`, for the code row).
    #[serde(default)]
    pub code_font_file: String,
    /// Composer send gesture: "enter" (Enter sends, Shift+Enter newline) or
    /// "cmdEnter" (Cmd/Ctrl+Enter sends, Enter newline).
    #[serde(default = "default_composer_send_shortcut")]
    pub composer_send_shortcut: String,
    /// Keyboard shortcuts, format "cmd+ctrl+alt+shift+key" lowercase;
    /// None = unbound. Defaults mirror src/features/shortcuts/actions.ts.
    #[serde(default = "default_new_session_shortcut")]
    pub new_session_shortcut: Option<String>,
    /// None = platform default (mac ctrl+c, win ctrl+shift+c), resolved
    /// frontend-side via getDefaultInterruptShortcut().
    #[serde(default)]
    pub interrupt_shortcut: Option<String>,
    #[serde(default = "default_command_palette_shortcut")]
    pub command_palette_shortcut: Option<String>,
    #[serde(default = "default_sidebar_search_shortcut")]
    pub sidebar_search_shortcut: Option<String>,
    #[serde(default = "default_chat_search_shortcut")]
    pub chat_search_shortcut: Option<String>,
    #[serde(default = "default_close_tab_shortcut")]
    pub close_tab_shortcut: Option<String>,
    #[serde(default = "default_toggle_terminal_shortcut")]
    pub toggle_terminal_shortcut: Option<String>,
    #[serde(default = "default_toggle_sidebar_shortcut")]
    pub toggle_sidebar_shortcut: Option<String>,
    #[serde(default = "default_toggle_side_panel_shortcut")]
    pub toggle_side_panel_shortcut: Option<String>,
    #[serde(default = "default_new_file_shortcut")]
    pub new_file_shortcut: Option<String>,
    #[serde(default = "default_save_file_shortcut")]
    pub save_file_shortcut: Option<String>,
    #[serde(default = "default_open_settings_shortcut")]
    pub open_settings_shortcut: Option<String>,
    #[serde(default = "default_increase_ui_scale_shortcut")]
    pub increase_ui_scale_shortcut: Option<String>,
    #[serde(default = "default_decrease_ui_scale_shortcut")]
    pub decrease_ui_scale_shortcut: Option<String>,
    #[serde(default = "default_reset_ui_scale_shortcut")]
    pub reset_ui_scale_shortcut: Option<String>,
    #[serde(default = "default_toggle_changes_shortcut")]
    pub toggle_changes_shortcut: Option<String>,
    #[serde(default = "default_next_conversation_shortcut")]
    pub next_conversation_shortcut: Option<String>,
    #[serde(default = "default_previous_conversation_shortcut")]
    pub previous_conversation_shortcut: Option<String>,
    #[serde(default = "default_next_tab_by_position_shortcut")]
    pub next_tab_by_position_shortcut: Option<String>,
    #[serde(default = "default_previous_tab_by_position_shortcut")]
    pub previous_tab_by_position_shortcut: Option<String>,
    #[serde(default = "default_split_right_shortcut")]
    pub split_right_shortcut: Option<String>,
    #[serde(default = "default_move_tab_left_shortcut")]
    pub move_tab_left_shortcut: Option<String>,
    #[serde(default = "default_move_tab_right_shortcut")]
    pub move_tab_right_shortcut: Option<String>,
    #[serde(default = "default_move_tab_up_shortcut")]
    pub move_tab_up_shortcut: Option<String>,
    #[serde(default = "default_move_tab_down_shortcut")]
    pub move_tab_down_shortcut: Option<String>,
    #[serde(default = "default_shortcuts_guide_shortcut")]
    pub shortcuts_guide_shortcut: Option<String>,
    /// Thinking-process row behavior once its thinking stream settles:
    /// None/Some(true) = auto-fold (default), Some(false) = stay expanded
    /// until the user folds it (Settings → General → Behavior → Thinking process).
    #[serde(default)]
    pub thinking_auto_collapse: Option<bool>,
    /// Notifications master switch (Settings → General → Behavior → System notifications): None/Some(true) = enabled (default).
    #[serde(default)]
    pub notifications_enabled: Option<bool>,
    /// Play the Windows system notification sound. Defaults to off.
    #[serde(default)]
    pub notification_sound_enabled: Option<bool>,
    /// Notify on conversation turn complete: None/Some(true) = enabled (default).
    #[serde(default)]
    pub notify_on_completion: Option<bool>,
    /// Notify on interactive questions/permission/plan review: None/Some(true) = enabled (default).
    #[serde(default)]
    pub notify_on_question: Option<bool>,
    /// Notify when conversation is interrupted: None/Some(true) = enabled (default).
    #[serde(default)]
    pub notify_on_interrupted: Option<bool>,
    /// Notify when conversation encounters an error: None/Some(true) = enabled (default).
    #[serde(default)]
    pub notify_on_error: Option<bool>,
    /// Only notify when the window/session is in background: None/Some(true) = enabled (default).
    #[serde(default)]
    pub notify_when_unfocused_only: Option<bool>,
    /// Chat content column width (Settings → General → Appearance → Wide layout): None/Some(false)
    /// = the default centered column, Some(true) = the timeline, composer and
    /// docks fill their pane (only the 16px gutter stays).
    #[serde(default)]
    pub chat_wide_layout: Option<bool>,
    /// File tree entries Git ignores (Settings → General → Behavior): None/Some(false) =
    /// listed, drawn faded; Some(true) = hidden from the tree.
    #[serde(default)]
    pub file_tree_hide_ignored: Option<bool>,
    /// GitHub owner avatars on sidebar workspace rows (Settings → General → Behavior, #69):
    /// None/Some(false) = off (default), the app never contacts github.com for them and
    /// rows keep the folder icon; Some(true) = download once into the local cache.
    #[serde(default)]
    pub github_avatars: Option<bool>,
    /// App update channel (Settings → About, #121): "stable" = only versions
    /// without a pre-release suffix, "prerelease" = rc builds too. None (or an
    /// unknown value) follows the running build: see [`AppSettings::update_channel_for`].
    #[serde(default)]
    pub update_channel: Option<String>,
    /// Launch mode of MCP entries (mcp/launch.rs): key = entry id (project scope adds a
    /// `<workspace>|` prefix), value = `"onDemand"`. Absent means start with the session.
    #[serde(default)]
    pub mcp_launch_modes: HashMap<String, String>,
    /// How free an MCP server is in Claude's turns (mcp/access.rs): same keys as the
    /// launch modes, value = `"read"` / `"ask"` / `"free"`. Absent means never chosen.
    /// Written only by its own command: a full settings write keeps the stored copy.
    #[serde(default)]
    pub mcp_access_levels: HashMap<String, String>,
    /// Terminal shell override; None/empty = auto-detect from $SHELL/COMSPEC.
    /// Validated with the same spawn-target rules as bin overrides.
    #[serde(default)]
    pub terminal_shell_path: Option<String>,
    /// DeepSeek Harness host address; None/empty = 127.0.0.1.
    #[serde(default)]
    pub dsh_host: Option<String>,
    /// DeepSeek Harness host port; None/0 = 3080.
    #[serde(default)]
    pub dsh_port: Option<u16>,
    /// Auto-start the DSH host at app launch; None = on (`!= Some(false)`).
    #[serde(default)]
    pub dsh_auto_start: Option<bool>,
    /// Folder with the `.gguf` files of the "local" engine; None/empty = not
    /// chosen yet, and the engine has no models.
    #[serde(default)]
    pub local_models_dir: Option<String>,
    /// Global network proxy switch; applied to this process's env so spawned
    /// children (engine CLIs, terminals, dsh host) inherit it.
    #[serde(default)]
    pub system_proxy_enabled: bool,
    /// Proxy URL (http/https/socks5); None/empty = unset.
    #[serde(default)]
    pub system_proxy_url: Option<String>,
    /// The desktop companion (Settings › Companion). Written only by the
    /// companion's own commands: a whole-object save keeps the stored copy.
    #[serde(default)]
    pub companion: CompanionSettings,
    /// How each engine is paid for, chosen by hand in Settings › Usage and
    /// costs (#113): engine id → "subscription" | "api". A missing engine is
    /// "Automatico" (the engine's own stream decides). Only these two values
    /// are kept; anything else is dropped on read.
    #[serde(default)]
    pub billing_overrides: HashMap<String, String>,
    /// Optional monthly budget in dollars on real spend only (API keys, not
    /// the subscription equivalent). None or not positive: off (#113).
    #[serde(default)]
    pub monthly_budget_usd: Option<f64>,
    /// Per-engine binary overrides. flatten keeps the legacy flat shape
    /// (`"claudeBin": …`) the frontend depends on; keys stay camelCase and
    /// unknown extra fields round-trip untouched.
    #[serde(flatten)]
    pub bin_overrides: HashMap<String, Value>,
}

/// Which release manifest the app updater reads (#121).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    /// Only versions without a pre-release suffix (`0.2.0`).
    Stable,
    /// Every published version, release candidates included.
    Prerelease,
}

impl UpdateChannel {
    /// Channel of a build that has no saved choice: pre-release builds
    /// (a `-` before any `+build` metadata) follow pre-releases.
    pub fn default_for(current_version: &str) -> Self {
        let without_build = current_version.split('+').next().unwrap_or_default();
        if without_build.contains('-') {
            Self::Prerelease
        } else {
            Self::Stable
        }
    }
}

/// Choice and behaviour of the desktop companion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompanionSettings {
    pub enabled: bool,
    /// Id of one of the companions; the frontend knows which there are.
    pub selected: String,
    /// "needed" | "working" | "always".
    pub when: String,
    /// Whether a permission can be answered from its card.
    pub answer: bool,
    /// "small" | "medium" | "large".
    pub size: String,
    /// "lively" | "calm".
    pub motion: String,
    /// Where its feet stand, in physical desktop pixels. None: never moved.
    pub position: Option<CompanionPosition>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CompanionPosition {
    pub x: f64,
    pub y: f64,
}

pub const DEFAULT_COMPANION: &str = "net-orange";

impl Default for CompanionSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            selected: DEFAULT_COMPANION.to_string(),
            when: "working".to_string(),
            answer: true,
            size: "medium".to_string(),
            motion: "lively".to_string(),
            position: None,
        }
    }
}

impl CompanionSettings {
    /// A value this build does not know goes back to its default.
    fn normalize(&mut self) {
        let fallback = Self::default();
        if !valid_companion_id(&self.selected) {
            self.selected = fallback.selected;
        }
        if !matches!(self.when.as_str(), "needed" | "working" | "always") {
            self.when = fallback.when;
        }
        if !matches!(self.size.as_str(), "small" | "medium" | "large") {
            self.size = fallback.size;
        }
        if !matches!(self.motion.as_str(), "lively" | "calm") {
            self.motion = fallback.motion;
        }
        if self.position.is_some_and(|p| !p.x.is_finite() || !p.y.is_finite()) {
            self.position = None;
        }
    }
}

fn default_theme() -> String {
    "system".to_string()
}
fn default_true() -> bool {
    true
}

fn default_thock_theme() -> String {
    "classico".to_string()
}
fn default_reply_font() -> String {
    "theme".to_string()
}
fn default_titlebar() -> String {
    "native".to_string()
}

/// Bounds of `window_opacity`. Below 60% text over the frame (top bar,
/// sidebar margins) stops being readable on a busy desktop; 100% is the
/// same as turning transparency off.
pub const WINDOW_OPACITY_MIN: u32 = 60;
pub const WINDOW_OPACITY_MAX: u32 = 100;
/// The look the Linux window shipped with before the setting existed.
pub const WINDOW_OPACITY_DEFAULT: u32 = 84;

fn default_window_opacity() -> u32 {
    WINDOW_OPACITY_DEFAULT
}

/// Keep only the two billing choices, and a budget that is a positive amount.
fn normalize_usage_settings(settings: &mut AppSettings) {
    settings
        .billing_overrides
        .retain(|engine, choice| !engine.trim().is_empty() && matches!(choice.as_str(), "subscription" | "api"));
    settings.monthly_budget_usd = settings
        .monthly_budget_usd
        .filter(|budget| budget.is_finite() && *budget > 0.0);
}

impl AppSettings {
    /// The user's billing choice for `engine`: Some("subscription" | "api"),
    /// None for "Automatico".
    pub fn billing_override(&self, engine: &str) -> Option<&str> {
        self.billing_overrides.get(engine).map(String::as_str)
    }
}

/// A hand-edited or stale value never reaches the CSS out of range.
fn normalize_window_opacity(settings: &mut AppSettings) {
    settings.window_opacity = settings
        .window_opacity
        .clamp(WINDOW_OPACITY_MIN, WINDOW_OPACITY_MAX);
}
fn default_ui_font_size() -> u32 {
    16
}

fn default_content_font_size() -> u32 {
    14
}

fn default_code_font_size() -> u32 {
    13
}

fn default_ui_font_weight() -> String {
    "standard".to_string()
}

fn default_sidebar_thread_limit() -> u32 {
    5
}

fn default_composer_send_shortcut() -> String {
    "enter".to_string()
}

fn default_new_session_shortcut() -> Option<String> {
    Some("cmd+n".to_string())
}
fn default_command_palette_shortcut() -> Option<String> {
    Some("cmd+k".to_string())
}
fn default_sidebar_search_shortcut() -> Option<String> {
    Some("cmd+l".to_string())
}
fn default_chat_search_shortcut() -> Option<String> {
    Some("cmd+f".to_string())
}
fn default_close_tab_shortcut() -> Option<String> {
    Some("cmd+w".to_string())
}
fn default_toggle_terminal_shortcut() -> Option<String> {
    Some("cmd+j".to_string())
}
fn default_toggle_sidebar_shortcut() -> Option<String> {
    Some("cmd+b".to_string())
}
fn default_toggle_side_panel_shortcut() -> Option<String> {
    Some("cmd+shift+e".to_string())
}
fn default_new_file_shortcut() -> Option<String> {
    Some("cmd+shift+n".to_string())
}
fn default_save_file_shortcut() -> Option<String> {
    Some("cmd+s".to_string())
}
fn default_open_settings_shortcut() -> Option<String> {
    Some("cmd+,".to_string())
}
fn default_increase_ui_scale_shortcut() -> Option<String> {
    Some("cmd+=".to_string())
}
fn default_decrease_ui_scale_shortcut() -> Option<String> {
    Some("cmd+-".to_string())
}
fn default_reset_ui_scale_shortcut() -> Option<String> {
    Some("cmd+0".to_string())
}
fn default_toggle_changes_shortcut() -> Option<String> {
    Some("cmd+shift+g".to_string())
}
fn default_next_conversation_shortcut() -> Option<String> {
    Some("ctrl+tab".to_string())
}
fn default_previous_conversation_shortcut() -> Option<String> {
    Some("ctrl+shift+tab".to_string())
}
fn default_next_tab_by_position_shortcut() -> Option<String> {
    Some("ctrl+pagedown".to_string())
}
fn default_previous_tab_by_position_shortcut() -> Option<String> {
    Some("ctrl+pageup".to_string())
}
fn default_split_right_shortcut() -> Option<String> {
    Some("cmd+\\".to_string())
}
fn default_move_tab_left_shortcut() -> Option<String> {
    Some("cmd+alt+arrowleft".to_string())
}
fn default_move_tab_right_shortcut() -> Option<String> {
    Some("cmd+alt+arrowright".to_string())
}
fn default_move_tab_up_shortcut() -> Option<String> {
    Some("cmd+alt+arrowup".to_string())
}
fn default_move_tab_down_shortcut() -> Option<String> {
    Some("cmd+alt+arrowdown".to_string())
}
fn default_shortcuts_guide_shortcut() -> Option<String> {
    Some("cmd+/".to_string())
}

/// Interface language preference: "it", "en" or "system" (follow the OS
/// locale, resolved by the frontend).
fn default_language() -> String {
    "system".to_string()
}

/// Chinese and Korean are no longer shipped: a saved "zh" / "ko" (or any other
/// unknown value) migrates to following the system language.
fn normalize_language(settings: &mut AppSettings) {
    if !matches!(settings.language.as_str(), "it" | "en" | "system") {
        settings.language = default_language();
    }
}

/// The LAN bridge listen address for every interface.
pub const WEB_ACCESS_ALL_INTERFACES: &str = "0.0.0.0";

/// Before the listen-address choice existed the LAN bridge always bound every
/// interface. A settings file written then (no `webAccessBindAddress` key) by
/// someone who already used LAN access (a token was generated on the first
/// start) keeps that reach, so phones and VPN peers set up before still
/// connect; the settings page shows the all-interfaces warning for it. Anyone
/// else gets the default: the main interface's private address.
fn migrate_web_access_bind(raw: &Value, settings: &mut AppSettings) {
    if raw.get("webAccessBindAddress").is_some() {
        return;
    }
    let used_lan_access = settings
        .web_access_token
        .as_deref()
        .is_some_and(|token| !token.trim().is_empty());
    if used_lan_access {
        settings.web_access_bind_address = Some(WEB_ACCESS_ALL_INTERFACES.to_string());
    }
}

/// Keeps the listen address to None (automatic) or one IPv4 address.
fn normalize_web_access_bind(settings: &mut AppSettings) -> Result<(), String> {
    let Some(raw) = settings.web_access_bind_address.take() else {
        return Ok(());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    match trimmed.parse::<std::net::Ipv4Addr>() {
        Ok(ip) => {
            settings.web_access_bind_address = Some(ip.to_string());
            Ok(())
        }
        Err(_) => Err(format!("webAccessBindAddress: not an IPv4 address: {trimmed}")),
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        let mut default_efforts = HashMap::new();
        // Set the default reasoning effort to "medium" for all engines
        for engine in &[
            "claude", "pi", "omp", "agy", "codex", "grok", "opencode", "kimi", "dsh", "qoder",
            "qoder-cn", "minimax", "codebuddy",
        ] {
            default_efforts.insert(engine.to_string(), "medium".to_string());
        }

        Self {
            theme: default_theme(),
            theme_dark: default_thock_theme(),
            theme_light: default_thock_theme(),
            reply_font: default_reply_font(),
            titlebar: default_titlebar(),
            window_transparency: false,
            window_opacity: default_window_opacity(),
            workspace_groups: Vec::new(),
            workspace_aliases: HashMap::new(),
            workspace_default_engines: HashMap::new(),
            archived_workspaces: Vec::new(),
            enabled_builtin_agent_ids: Vec::new(),
            web_access_auto_start: None,
            web_access_port: None,
            web_access_token: None,
            web_access_bind_address: None,
            language: default_language(),
            default_models: HashMap::new(),
            custom_models: HashMap::new(),
            default_efforts,
            omp_openai_service_tier: None,
            codex_service_tier: None,
            claude_ai_connectors: true,
            claude_browser: false,
            app_control: None,
            app_read_pages: None,
            app_use_pages: None,
            app_sites: BTreeMap::new(),
            codex_home: None,
            sidebar_thread_limit: default_sidebar_thread_limit(),
            font_family: String::new(),
            font_file: String::new(),
            ui_font_size: default_ui_font_size(),
            content_font_size: default_content_font_size(),
            code_font_size: default_code_font_size(),
            ui_font_weight: default_ui_font_weight(),
            code_font_family: String::new(),
            code_font_file: String::new(),
            composer_send_shortcut: default_composer_send_shortcut(),
            new_session_shortcut: default_new_session_shortcut(),
            interrupt_shortcut: None,
            command_palette_shortcut: default_command_palette_shortcut(),
            sidebar_search_shortcut: default_sidebar_search_shortcut(),
            chat_search_shortcut: default_chat_search_shortcut(),
            close_tab_shortcut: default_close_tab_shortcut(),
            toggle_terminal_shortcut: default_toggle_terminal_shortcut(),
            toggle_sidebar_shortcut: default_toggle_sidebar_shortcut(),
            toggle_side_panel_shortcut: default_toggle_side_panel_shortcut(),
            new_file_shortcut: default_new_file_shortcut(),
            save_file_shortcut: default_save_file_shortcut(),
            open_settings_shortcut: default_open_settings_shortcut(),
            increase_ui_scale_shortcut: default_increase_ui_scale_shortcut(),
            decrease_ui_scale_shortcut: default_decrease_ui_scale_shortcut(),
            reset_ui_scale_shortcut: default_reset_ui_scale_shortcut(),
            toggle_changes_shortcut: default_toggle_changes_shortcut(),
            next_conversation_shortcut: default_next_conversation_shortcut(),
            previous_conversation_shortcut: default_previous_conversation_shortcut(),
            next_tab_by_position_shortcut: default_next_tab_by_position_shortcut(),
            previous_tab_by_position_shortcut: default_previous_tab_by_position_shortcut(),
            split_right_shortcut: default_split_right_shortcut(),
            move_tab_left_shortcut: default_move_tab_left_shortcut(),
            move_tab_right_shortcut: default_move_tab_right_shortcut(),
            move_tab_up_shortcut: default_move_tab_up_shortcut(),
            move_tab_down_shortcut: default_move_tab_down_shortcut(),
            shortcuts_guide_shortcut: default_shortcuts_guide_shortcut(),
            thinking_auto_collapse: None,
            notifications_enabled: None,
            notification_sound_enabled: None,
            notify_on_completion: None,
            notify_on_question: None,
            notify_on_interrupted: None,
            notify_on_error: None,
            notify_when_unfocused_only: None,
            chat_wide_layout: None,
            file_tree_hide_ignored: None,
            github_avatars: None,
            update_channel: None,
            mcp_launch_modes: HashMap::new(),
            mcp_access_levels: HashMap::new(),
            terminal_shell_path: None,
            dsh_host: None,
            dsh_port: None,
            dsh_auto_start: None,
            local_models_dir: None,
            system_proxy_enabled: false,
            system_proxy_url: None,
            companion: CompanionSettings::default(),
            billing_overrides: HashMap::new(),
            monthly_budget_usd: None,
            bin_overrides: HashMap::new(),
        }
    }
}

impl AppSettings {
    /// GitHub avatars are on unless the user turned them off (#69): a missing
    /// field or an old settings file count as on; only `false` keeps the
    /// network off.
    pub fn github_avatars_enabled(&self) -> bool {
        self.github_avatars != Some(false)
    }

    /// Update channel to check (#121). An explicit "stable" / "prerelease"
    /// wins; otherwise the running build decides: a pre-release build
    /// (`0.2.0-rc.4`) follows pre-releases, since that is what its user
    /// installed and there may be no stable release newer than it yet; a
    /// stable build follows stable releases only.
    pub fn update_channel_for(&self, current_version: &str) -> UpdateChannel {
        match self.update_channel.as_deref() {
            Some("stable") => UpdateChannel::Stable,
            Some("prerelease") => UpdateChannel::Prerelease,
            _ => UpdateChannel::default_for(current_version),
        }
    }

    pub fn bin_override(&self, engine: &str) -> Option<&str> {
        self.bin_overrides
            .get(&bin_override_key(engine))
            .and_then(Value::as_str)
    }
}

/// Settings key for an engine's bin override: `{engine}Bin` in camelCase,
/// so hyphenated engine ids read the key the frontend actually writes
/// ("qoder-cn" → `qoderCnBin`, not `qoder-cnBin`).
fn bin_override_key(engine: &str) -> String {
    let mut key = String::with_capacity(engine.len() + 3);
    let mut uppercase_next = false;
    for ch in engine.chars() {
        if ch == '-' {
            uppercase_next = true;
        } else if std::mem::take(&mut uppercase_next) {
            key.extend(ch.to_uppercase());
        } else {
            key.push(ch);
        }
    }
    key.push_str("Bin");
    key
}

/// A bin override is a spawn target, so it must be a stable absolute path —
/// canonicalizable and outside temp dirs (a redirected /tmp path is the
/// classic local privilege-escalation plant).
pub fn validate_bin_override(value: &str) -> Result<std::path::PathBuf, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_string());
    }
    let path = std::path::PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(format!("{trimmed}: not an absolute path"));
    }
    let canonical = std::fs::canonicalize(&path)
        .map_err(|e| format!("{}: cannot resolve ({e})", path.display()))?;
    reject_temp_root(&canonical, "binaries")?;
    Ok(canonical)
}

const TEMP_ROOTS: &[&str] = &[
    "/tmp",
    "/var/folders",
    "/private/tmp",
    "/private/var/folders",
];

fn reject_temp_root(path: &std::path::Path, kind: &str) -> Result<(), String> {
    for root in TEMP_ROOTS {
        if path.starts_with(root) {
            return Err(format!(
                "{}: {kind} under {root} are not allowed",
                path.display()
            ));
        }
    }
    Ok(())
}

/// Codex home override: absolute directory (may not exist yet). `~` is
/// expanded. Same temp-dir refusal as bin overrides.
fn validate_home_override(value: &str) -> Result<std::path::PathBuf, String> {
    let expanded = thock_core::homes::expand_user_path(value.trim())?;
    if !expanded.is_absolute() {
        return Err(format!("{}: not an absolute path", expanded.display()));
    }
    if expanded.exists() && !expanded.is_dir() {
        return Err(format!("{}: not a directory", expanded.display()));
    }
    let check = if expanded.exists() {
        std::fs::canonicalize(&expanded).unwrap_or_else(|_| expanded.clone())
    } else {
        expanded.clone()
    };
    reject_temp_root(&check, "homes")?;
    Ok(expanded)
}

/// Folder of the local models: an absolute path, `~` expanded. It may be
/// missing now (an unplugged disk): refusing it here would erase the choice at
/// the next save of any other setting. Its files are only read, by the server
/// the user chose, so a temporary folder is no danger.
fn validate_models_dir(value: &str) -> Result<std::path::PathBuf, String> {
    let expanded = thock_core::homes::expand_user_path(value)?;
    if !expanded.is_absolute() {
        return Err(format!("{}: not an absolute path", expanded.display()));
    }
    if expanded.exists() && !expanded.is_dir() {
        return Err(format!("{}: not a folder", expanded.display()));
    }
    Ok(expanded)
}

/// Push `settings.codex_home` into this process's `CODEX_HOME` so every
/// existing `engine_home(Some("CODEX_HOME"), ".codex")` call site — official
/// config, history, skills, catalog probes, and spawned `codex` — sees the
/// same directory. Clearing the setting only unsets an env we previously
/// applied, so a launch-time `CODEX_HOME` survives.
pub fn apply_codex_home(settings: &AppSettings) {
    static APPLIED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if let Some(home) = settings
        .codex_home
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Ok(expanded) = validate_home_override(home) {
            std::env::set_var("CODEX_HOME", expanded);
            APPLIED.store(true, std::sync::atomic::Ordering::Relaxed);
            return;
        }
    }
    if APPLIED.swap(false, std::sync::atomic::Ordering::Relaxed) {
        std::env::remove_var("CODEX_HOME");
    }
}

pub fn read_settings() -> Result<AppSettings, String> {
    let path = crate::paths::settings_path();
    if !path.exists() {
        return Ok(AppSettings::default());
    }
    let content =
        std::fs::read_to_string(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    if content.trim().is_empty() {
        return Ok(AppSettings::default());
    }
    let raw: Value =
        serde_json::from_str(&content).map_err(|e| format!("parse {}: {e}", path.display()))?;
    let mut settings: AppSettings =
        serde_json::from_value(raw.clone()).map_err(|e| format!("parse {}: {e}", path.display()))?;
    migrate_web_access_bind(&raw, &mut settings);
    settings.companion.normalize();
    normalize_language(&mut settings);
    normalize_window_opacity(&mut settings);
    normalize_usage_settings(&mut settings);
    Ok(settings)
}

/// Write-then-rename so a crash mid-write never leaves a truncated file that
/// the next read would reject as corrupt.
///
/// Callers rewrite other CLIs' credential files (`~/.codex/auth.json`,
/// `~/.claude.json`) and our own secret-bearing files, so the result is
/// always owner-only (0600; an owner execute bit is kept) — never the umask
/// default, and a file an older build widened to 0644 is narrowed back. Every
/// caller writes user-private config or state; none is meant to be shared.
/// A symlink (dotfile managers) is written through instead of replaced with
/// a plain file, and staging uses a unique name so neither a real
/// `<stem>.tmp` sibling nor a concurrent writer is clobbered.
pub fn atomic_write(path: &std::path::Path, content: &str) -> Result<(), String> {
    let target = write_target(path)?;
    atomic_replace(&target, content)
}

pub fn atomic_replace(target: &std::path::Path, content: &str) -> Result<(), String> {
    let dir = target
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(std::path::Path::new("."));
    let name = target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    let result = write_staged(&tmp, target, content).and_then(|()| {
        std::fs::rename(&tmp, target).map_err(|e| format!("rename {}: {e}", target.display()))
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// The file a write to `path` should land in: the symlink's target when
/// `path` is a link (even a dangling one), else `path` itself.
fn write_target(path: &std::path::Path) -> Result<std::path::PathBuf, String> {
    let is_link = std::fs::symlink_metadata(path)
        .map(|meta| meta.file_type().is_symlink())
        .unwrap_or(false);
    if !is_link {
        return Ok(path.to_path_buf());
    }
    if let Ok(resolved) = std::fs::canonicalize(path) {
        return Ok(resolved);
    }
    let link = std::fs::read_link(path).map_err(|e| format!("read link {}: {e}", path.display()))?;
    Ok(match path.parent() {
        Some(parent) if link.is_relative() => parent.join(link),
        _ => link,
    })
}

fn write_staged(tmp: &std::path::Path, target: &std::path::Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(tmp)
        .map_err(|e| format!("write {}: {e}", tmp.display()))?;
    #[cfg(unix)]
    {
        // Set explicitly: a mode passed to open() is narrowed by the umask.
        use std::os::unix::fs::PermissionsExt;
        let owner_exec = std::fs::metadata(target)
            .map(|meta| meta.permissions().mode() & 0o100)
            .unwrap_or(0);
        let mode = 0o600 | owner_exec;
        file.set_permissions(std::fs::Permissions::from_mode(mode))
            .map_err(|e| format!("chmod {}: {e}", tmp.display()))?;
    }
    #[cfg(not(unix))]
    let _ = target;
    file.write_all(content.as_bytes())
        .map_err(|e| format!("write {}: {e}", tmp.display()))
}

#[cfg(feature = "tauri")]
use tauri::Emitter;

#[cfg_attr(feature = "tauri", tauri::command(async))]
pub fn get_app_settings() -> Result<AppSettings, String> {
    read_settings()
}

#[cfg(feature = "tauri")]
#[tauri::command(async)]
pub fn update_app_settings<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    settings: AppSettings,
) -> Result<(), String> {
    update_app_settings_merged(app, settings, None)
}

#[cfg(feature = "tauri")]
#[tauri::command(async)]
pub fn set_workspace_default_engine<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    workspace_id: String,
    engine: String,
) -> Result<HashMap<String, String>, String> {
    let engines = {
        let _guard = settings_write_lock();
        let mut settings = read_settings()?;
        if engine.is_empty() {
            settings.workspace_default_engines.remove(&workspace_id);
        } else {
            settings.workspace_default_engines.insert(workspace_id, engine);
        }
        let content = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
        atomic_write(&crate::paths::settings_path(), &content)?;
        settings.workspace_default_engines
    };
    let _ = app.emit("settings://changed", ());
    Ok(engines)
}

/// Full-object settings write. Reading the stored copy, merging fields the
/// incoming object must not reset, and persisting all happen under the one
/// settings write lock: read-then-lock let a concurrent dedicated write
/// (the web-access toggles) be overwritten by the
/// stale copy. `remote_merge` (web bridge) keeps desktop-owned fields and
/// fails closed when the stored copy cannot be read.
#[cfg(feature = "tauri")]
pub fn update_app_settings_merged<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    mut settings: AppSettings,
    remote_merge: Option<fn(AppSettings, &AppSettings) -> AppSettings>,
) -> Result<(), String> {
    let (prev_home, result) = {
        let _guard = settings_write_lock();
        let current = read_settings();
        if let Some(merge) = remote_merge {
            let current = current.as_ref().map_err(|e| format!("read settings: {e}"))?;
            settings = merge(settings, current);
        }
        let current = current.ok();
        let prev_home = current.as_ref().and_then(|s| s.codex_home.clone());
        if let Some(current) = current.as_ref() {
            settings.workspace_default_engines = current.workspace_default_engines.clone();
            settings.companion = current.companion.clone();
            settings.claude_browser = current.claude_browser;
            settings.app_control = current.app_control;
            settings.app_read_pages = current.app_read_pages;
            settings.app_use_pages = current.app_use_pages;
            settings.app_sites = current.app_sites.clone();
            settings.mcp_access_levels = current.mcp_access_levels.clone();
        }
        let result = match persist_settings_committed(&mut settings) {
            Ok(Some(warning)) => Err(warning),
            Ok(None) => Ok(()),
            Err(error) => Err(error),
        };
        (prev_home, result)
    };
    // Other surfaces (the composer's proxy toggle) follow along without
    // re-reading settings.json.
    let _ = app.emit("settings://changed", ());
    // persist_settings reports committed-with-warnings as Err; the home change
    // is already on disk by then, so gate on the value, not on result.
    if prev_home != settings.codex_home {
        if let Some(hook) = CODEX_HOME_CHANGED.get() {
            hook();
        }
    }
    result
}

/// Validate + persist + apply. The public command keeps reporting rejected
/// fields as an error, even though the sanitized snapshot was committed.
pub fn persist_settings(settings: &mut AppSettings) -> Result<(), String> {
    let _guard = settings_write_lock();
    match persist_settings_committed(settings)? {
        Some(warning) => Err(warning),
        None => Ok(()),
    }
}

/// Persist a settings snapshot while distinguishing failures before the
/// atomic write from warnings produced after the sanitized snapshot commits.
///
/// Callers doing a read→modify→write must hold [`settings_write_lock`]
/// across the whole cycle; this function only performs the write half.
pub fn persist_settings_committed(
    settings: &mut AppSettings,
) -> Result<Option<String>, String> {
    let path = crate::paths::settings_path();
    persist_settings_to(settings, &path)
}

fn persist_settings_to(
    settings: &mut AppSettings,
    path: &std::path::Path,
) -> Result<Option<String>, String> {
    settings.companion.normalize();
    normalize_language(settings);
    normalize_window_opacity(settings);
    normalize_usage_settings(settings);
    if settings
        .omp_openai_service_tier
        .as_deref()
        .is_some_and(|tier| !matches!(tier, "default" | "priority"))
    {
        return Err("Invalid OMP OpenAI service tier".to_string());
    }
    if settings
        .codex_service_tier
        .as_deref()
        .is_some_and(|tier| !matches!(tier, "default" | "priority"))
    {
        return Err("Invalid Codex service tier".to_string());
    }
    // Fields of removed features land in the flattened extras map (they are
    // not known fields any more) and would round-trip forever, so drop them
    // before writing: the internet relay with its pairing key (the relay key
    // is a secret), the beta features page and the sprite pet.
    for retired in [
        "webRelayOn",
        "webRelayUrl",
        "webRelayKey",
        "webRelayUnattended",
        "webAuthEnabled",
        "webAuthKey",
        "betaFeatures",
        "petEnabled",
        "petId",
        "petScale",
        "petPosition",
    ] {
        settings.bin_overrides.remove(retired);
    }
    // Reject only the offending bin-override fields: the rest of the settings
    // still persist, and the warning names what was dropped.
    let mut rejected = Vec::new();
    settings.bin_overrides.retain(|key, value| {
        let Some(text) = value.as_str() else {
            return true; // non-string extras round-trip untouched
        };
        if !key.ends_with("Bin") || text.trim().is_empty() {
            return true;
        }
        match validate_bin_override(text) {
            Ok(_) => true,
            Err(reason) => {
                rejected.push(format!("{key}: {reason}"));
                false
            }
        }
    });
    // Same spawn-target validation as bin overrides; an invalid shell path is
    // dropped so a typo can never wedge every terminal spawn.
    if let Some(shell) = settings.terminal_shell_path.take() {
        let trimmed = shell.trim().to_string();
        if !trimmed.is_empty() {
            match validate_bin_override(&trimmed) {
                Ok(_) => settings.terminal_shell_path = Some(trimmed),
                Err(reason) => rejected.push(format!("terminalShellPath: {reason}")),
            }
        }
    }
    if let Err(reason) = normalize_web_access_bind(settings) {
        rejected.push(reason);
    }
    if let Some(home) = settings.codex_home.take() {
        let trimmed = home.trim().to_string();
        if !trimmed.is_empty() {
            match validate_home_override(&trimmed) {
                Ok(path) => settings.codex_home = Some(path.to_string_lossy().into_owned()),
                Err(reason) => rejected.push(format!("codexHome: {reason}")),
            }
        }
    }
    if let Some(dir) = settings.local_models_dir.take() {
        let trimmed = dir.trim().to_string();
        if !trimmed.is_empty() {
            match validate_models_dir(&trimmed) {
                Ok(path) => settings.local_models_dir = Some(path.to_string_lossy().into_owned()),
                Err(reason) => rejected.push(format!("localModelsDir: {reason}")),
            }
        }
    }
    let content = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    // Reject before persisting: an invalid proxy URL must not be saved (the
    // frontend rolls its drafts back on this error).
    crate::proxy::validate_proxy_settings(&settings)?;
    atomic_write(path, &content)?;

    let mut warnings = Vec::new();
    if !rejected.is_empty() {
        warnings.push(format!("rejected settings: {}", rejected.join("; ")));
    }
    // The snapshot is already durable here. Keep any future apply failure in
    // the committed-warning channel rather than misreporting it as a rollback.
    if let Err(error) = crate::proxy::apply_app_proxy_settings(&settings) {
        warnings.push(error);
    }
    // Infallible: an invalid home was already rejected above, and a stale
    // value simply leaves CODEX_HOME untouched.
    apply_codex_home(settings);
    Ok((!warnings.is_empty()).then(|| warnings.join("; ")))
}

/// Serialises every read-modify-write of settings.json. Without it two
/// writers — a token rotation and an agent toggle, say — can each read the
/// other's pre-write snapshot and the later write silently drops the earlier
/// one's field.
static SETTINGS_WRITE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// Hold across a full read→modify→persist of settings.json.
pub fn settings_write_lock() -> parking_lot::MutexGuard<'static, ()> {
    SETTINGS_WRITE_LOCK.lock()
}

/// Through the sink: the webview *and* every browser attached over the bridge
/// must see the change (a rotated access token, say).
#[cfg(feature = "tauri")]
pub fn announce_settings(app: &tauri::AppHandle) {
    use crate::event_sink::Emit;
    use tauri::Manager;
    // Lo stato BroadcastEmit lo registra l'app (lib.rs) con app.manage.
    match app.try_state::<std::sync::Arc<crate::event_sink::BroadcastEmit>>() {
        Some(emitters) => emitters.emit_json("settings://changed", "null"),
        None => {
            let _ = app.emit("settings://changed", ());
        }
    }
}

/// Chiamata quando cambia la home di Codex (l'app la usa per rilanciare la
/// scansione della cronologia). Registrata una volta da lib.rs.
static CODEX_HOME_CHANGED: std::sync::OnceLock<Box<dyn Fn() + Send + Sync>> =
    std::sync::OnceLock::new();

pub fn on_codex_home_changed(hook: impl Fn() + Send + Sync + 'static) {
    let _ = CODEX_HOME_CHANGED.set(Box::new(hook));
}

/// Shape of the id of a companion.
fn valid_companion_id(id: &str) -> bool {
    let mut chars = id.chars();
    let Some(first) = chars.next() else { return false };
    (first.is_ascii_lowercase() || first.is_ascii_digit())
        && (2..=64).contains(&id.len())
        && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

/// Codex config/session home. Settings override wins in production so CLI
/// manager's directory is what history, official config, and `codex exec` all
/// read — not a leftover `~/.codex` default. Tests keep using `CODEX_HOME`
/// / `HOME/.codex` so HomeGuard scratch dirs stay isolated.
pub fn codex_home() -> std::path::PathBuf {
    #[cfg(not(any(test, feature = "test-env")))]
    if let Some(path) = settings_codex_home() {
        return path;
    }
    thock_core::homes::engine_home(Some("CODEX_HOME"), ".codex")
}
#[cfg(not(any(test, feature = "test-env")))]
fn settings_codex_home() -> Option<std::path::PathBuf> {
    let custom = read_settings().ok()?.codex_home?;
    let trimmed = custom.trim();
    if trimmed.is_empty() {
        return None;
    }
    thock_core::homes::expand_user_path(trimmed).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_scratch() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("thock-atomic-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    fn mode_of(path: &std::path::Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn retired_languages_migrate_to_the_system_language() {
        assert_eq!(AppSettings::default().language, "system");
        for (saved, expected) in [
            ("zh", "system"),
            ("ko", "system"),
            ("", "system"),
            ("fr", "system"),
            ("system", "system"),
            ("it", "it"),
            ("en", "en"),
        ] {
            let mut settings = AppSettings {
                language: saved.to_string(),
                ..AppSettings::default()
            };
            normalize_language(&mut settings);
            assert_eq!(settings.language, expected, "saved {saved:?}");
        }
    }

    #[test]
    fn companion_values_this_build_does_not_know_go_back_to_the_default() {
        let read = |raw: Value| {
            let mut settings: AppSettings =
                serde_json::from_value(serde_json::json!({ "companion": raw })).unwrap();
            settings.companion.normalize();
            settings.companion
        };
        assert_eq!(AppSettings::default().companion, CompanionSettings::default());
        assert!(!CompanionSettings::default().enabled, "off until the user turns it on");
        assert_eq!(
            read(serde_json::json!({
                "selected": "../settings", "when": "never", "size": "huge", "motion": "", "extra": 1
            })),
            CompanionSettings::default()
        );
        let kept = read(serde_json::json!({
            "enabled": true, "selected": "c-1", "when": "always", "answer": false,
            "size": "small", "motion": "calm", "position": { "x": -12.5, "y": 40.0 }
        }));
        assert_eq!(kept.selected, "c-1");
        assert_eq!(kept.position, Some(CompanionPosition { x: -12.5, y: 40.0 }));
        assert_eq!((kept.when.as_str(), kept.answer, kept.size.as_str()), ("always", false, "small"));
    }

    #[test]
    fn web_access_bind_migrates_existing_lan_users_to_all_interfaces() {
        let migrate = |raw: Value| {
            let mut settings: AppSettings = serde_json::from_value(raw.clone()).unwrap();
            migrate_web_access_bind(&raw, &mut settings);
            settings.web_access_bind_address
        };
        // Used LAN access before the choice existed: keeps binding everywhere.
        assert_eq!(
            migrate(serde_json::json!({"webAccessToken": "abc"})).as_deref(),
            Some(WEB_ACCESS_ALL_INTERFACES)
        );
        // Never started it: the private default.
        assert_eq!(migrate(serde_json::json!({})), None);
        assert_eq!(migrate(serde_json::json!({"webAccessToken": "  "})), None);
        // An explicit choice (automatic included) is never rewritten.
        assert_eq!(
            migrate(serde_json::json!({"webAccessToken": "abc", "webAccessBindAddress": null})),
            None
        );
        assert_eq!(
            migrate(serde_json::json!({"webAccessToken": "abc", "webAccessBindAddress": "192.168.1.5"}))
                .as_deref(),
            Some("192.168.1.5")
        );
        assert_eq!(AppSettings::default().web_access_bind_address, None);
    }

    #[test]
    fn web_access_bind_address_is_validated_when_saved() {
        let scratch = Scratch::new();
        let path = scratch.path("settings.json");
        for (input, kept, warns) in [
            (Some(" 192.168.1.5 "), Some("192.168.1.5"), false),
            (Some("0.0.0.0"), Some("0.0.0.0"), false),
            (Some(""), None, false),
            (None, None, false),
            (Some("eth0"), None, true),
            (Some("::1"), None, true),
        ] {
            let mut settings = AppSettings {
                web_access_bind_address: input.map(str::to_string),
                ..AppSettings::default()
            };
            let warning = persist_settings_to(&mut settings, &path).unwrap();
            assert_eq!(warning.is_some(), warns, "{input:?}");
            let saved: AppSettings =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            assert_eq!(saved.web_access_bind_address.as_deref(), kept, "{input:?}");
        }
    }

    #[test]
    fn workspace_default_engines_round_trip_and_default_empty() {
        let mut value = serde_json::to_value(AppSettings::default()).unwrap();
        let object = value.as_object_mut().unwrap();
        assert!(object.remove("workspaceDefaultEngines").is_some());
        let mut settings: AppSettings = serde_json::from_value(value).unwrap();
        assert!(settings.workspace_default_engines.is_empty());
        settings.workspace_default_engines.insert("a".into(), "codex".into());
        settings.workspace_default_engines.insert("b".into(), "claude".into());
        let decoded: AppSettings =
            serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert_eq!(decoded.workspace_default_engines, settings.workspace_default_engines);
    }

    /// Rewriting another CLI's credential file (auth.json, ~/.claude.json)
    /// must never widen it, and a file an older build already widened to
    /// 0644 is narrowed back to owner-only on the next write.
    #[cfg(unix)]
    #[test]
    fn atomic_write_keeps_files_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = write_scratch();
        for (name, before) in [("auth.json", 0o600), ("widened.json", 0o644), ("group.json", 0o640)] {
            let path = dir.join(name);
            std::fs::write(&path, "{}").unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(before)).unwrap();
            atomic_write(&path, r#"{"token":"x"}"#).unwrap();
            assert_eq!(std::fs::read_to_string(&path).unwrap(), r#"{"token":"x"}"#);
            assert_eq!(mode_of(&path), 0o600, "{name}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_creates_new_files_owner_only() {
        let dir = write_scratch();
        let path = dir.join("config.json");
        atomic_write(&path, "{}").unwrap();
        assert_eq!(mode_of(&path), 0o600);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Dotfile managers (stow, chezmoi) keep configs as symlinks: write
    /// through to the target instead of replacing the link with a file.
    #[cfg(unix)]
    #[test]
    fn atomic_write_writes_through_a_symlink() {
        let dir = write_scratch();
        let real = dir.join("real.json");
        let link = dir.join("link.json");
        std::fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        atomic_write(&link, "new").unwrap();
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(&real).unwrap(), "new");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The staging file must not collide with a real sibling: the old fixed
    /// `<stem>.tmp` name clobbered e.g. `auth.tmp` and raced concurrent writers.
    #[test]
    fn atomic_write_leaves_siblings_and_no_staging_file() {
        let dir = write_scratch();
        let path = dir.join("auth.json");
        let sibling = dir.join("auth.tmp");
        std::fs::write(&sibling, "keep").unwrap();
        atomic_write(&path, "{}").unwrap();
        assert_eq!(std::fs::read_to_string(&sibling).unwrap(), "keep");
        let mut names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["auth.json".to_string(), "auth.tmp".to_string()]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn bin_override_key_camel_cases_hyphenated_engine_ids() {
        assert_eq!(bin_override_key("claude"), "claudeBin");
        assert_eq!(bin_override_key("qoder"), "qoderBin");
        assert_eq!(bin_override_key("qoder-cn"), "qoderCnBin");
    }

    struct Scratch(std::path::PathBuf);

    impl Scratch {
        fn new() -> Self {
            let dir = std::env::temp_dir()
                .join(format!("thock-settings-test-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self, name: &str) -> std::path::PathBuf {
            self.0.join(name)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn retired_fields_are_discarded_when_settings_are_saved() {
        let scratch = Scratch::new();
        let path = scratch.path("settings.json");
        let mut settings: AppSettings = serde_json::from_value(serde_json::json!({
            "webRelayOn": true,
            "webRelayUnattended": true,
            "webRelayUrl": "https://relay.example",
            "webRelayKey": "SAVED_KEY",
            "webAuthEnabled": true,
            "webAuthKey": "BCDF2345",
            "betaFeatures": { "newBrowser": true },
            "petEnabled": true,
            "petId": "robot",
            "petScale": 1.0,
            "petPosition": { "x": 1.0, "y": 2.0 },
            "customExtra": { "keep": true }
        }))
        .unwrap();

        persist_settings_to(&mut settings, &path).unwrap();
        let saved: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        for retired in [
            "webRelayOn",
            "webRelayUnattended",
            "webRelayUrl",
            "webRelayKey",
            "webAuthEnabled",
            "webAuthKey",
            "betaFeatures",
            "petEnabled",
            "petId",
            "petScale",
            "petPosition",
        ] {
            assert!(saved.get(retired).is_none(), "{retired} must be dropped");
        }
        assert_eq!(saved["customExtra"]["keep"], true, "unknown extras still round-trip");
    }

    #[test]
    fn committed_settings_warning_is_distinct_from_precommit_failure() {
        let scratch = Scratch::new();
        let path = scratch.path("settings.json");
        let missing_bin = scratch.path("missing-claude");
        let mut settings = AppSettings {
            web_access_token: Some("SAVED_TOKEN".to_string()),
            ..AppSettings::default()
        };
        settings.bin_overrides.insert(
            "claudeBin".to_string(),
            Value::String(missing_bin.to_string_lossy().into_owned()),
        );

        let warning = persist_settings_to(&mut settings, &path)
            .expect("a rejected binary is a committed warning")
            .expect("the rejected field is reported");
        assert!(warning.contains("claudeBin"));
        let saved: AppSettings =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(!saved.bin_overrides.contains_key("claudeBin"));
        assert_eq!(
            saved.web_access_token.as_deref(),
            Some("SAVED_TOKEN"),
            "the committed access token survives the warning"
        );
    }

    #[test]
    fn the_models_folder_survives_an_unplugged_disk_but_not_a_wrong_path() {
        let scratch = Scratch::new();
        let path = scratch.path("settings.json");
        let save = |dir: String| {
            let mut settings = AppSettings { local_models_dir: Some(dir), ..AppSettings::default() };
            let warning = persist_settings_to(&mut settings, &path).unwrap();
            (settings.local_models_dir, warning)
        };
        let gone = scratch.path("disk/models").to_string_lossy().into_owned();
        assert_eq!(save(format!(" {gone} ")), (Some(gone), None));
        assert_eq!(save("  ".into()), (None, None));
        let (dir, warning) = save("models".into());
        assert_eq!(dir, None);
        assert!(warning.unwrap().contains("localModelsDir"));
    }

    /// Temi Thock: un settings.json di prima dei temi (senza i campi nuovi)
    /// deve caricarsi con Classico per entrambi gli schemi e carattere del
    /// tema, cioè l'aspetto di prima; i valori scelti fanno andata e ritorno.
    #[test]
    fn thock_theme_fields_default_to_classico_and_round_trip() {
        let defaults = AppSettings::default();
        assert_eq!(defaults.theme_dark, "classico");
        assert_eq!(defaults.theme_light, "classico");
        assert_eq!(defaults.reply_font, "theme");

        let old: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(old.theme, "dark");
        assert_eq!(old.theme_dark, "classico");
        assert_eq!(old.theme_light, "classico");
        assert_eq!(old.reply_font, "theme");

        let chosen: AppSettings = serde_json::from_str(
            r#"{"theme":"system","themeDark":"grafite","themeLight":"carta","replyFont":"serif"}"#,
        )
        .unwrap();
        let encoded = serde_json::to_string(&chosen).unwrap();
        assert!(encoded.contains("\"themeDark\":\"grafite\""));
        assert!(encoded.contains("\"themeLight\":\"carta\""));
        assert!(encoded.contains("\"replyFont\":\"serif\""));
    }

    #[test]
    fn titlebar_defaults_to_native_and_round_trips() {
        assert_eq!(AppSettings::default().titlebar, "native");
        let parsed: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(
            parsed.titlebar, "native",
            "old settings file has no titlebar field → treated as native, must not crash"
        );
        let mac: AppSettings = serde_json::from_str(r#"{"titlebar":"mac"}"#).unwrap();
        assert_eq!(mac.titlebar, "mac");
        assert!(serde_json::to_string(&mac)
            .unwrap()
            .contains("\"titlebar\":\"mac\""));
    }

    /// Window transparency (issue #79): off by default, also for a settings
    /// file that never chose it; an explicit choice is kept, and the camelCase
    /// keys the frontend reads round-trip.
    #[test]
    fn window_transparency_defaults_to_off_and_round_trips() {
        let defaults = AppSettings::default();
        assert!(!defaults.window_transparency);
        assert_eq!(defaults.window_opacity, WINDOW_OPACITY_DEFAULT);
        assert_eq!(WINDOW_OPACITY_DEFAULT, 84);

        let old: AppSettings = serde_json::from_str("{}").unwrap();
        assert!(!old.window_transparency, "missing field → opaque, the default");
        assert_eq!(old.window_opacity, 84, "missing field → 84% once turned on");

        let kept: AppSettings = serde_json::from_str(r#"{"windowTransparency":true}"#).unwrap();
        assert!(kept.window_transparency, "a saved choice to keep it on survives");

        let chosen: AppSettings =
            serde_json::from_str(r#"{"windowTransparency":false,"windowOpacity":72}"#).unwrap();
        assert!(!chosen.window_transparency);
        assert_eq!(chosen.window_opacity, 72);
        let encoded = serde_json::to_string(&chosen).unwrap();
        assert!(encoded.contains("\"windowTransparency\":false"));
        assert!(encoded.contains("\"windowOpacity\":72"));
    }

    /// Out-of-range opacity (hand-edited file, older or newer client) is
    /// clamped on the write path, before it reaches disk.
    #[test]
    fn window_opacity_is_clamped_when_persisted() {
        let scratch = Scratch::new();
        let path = scratch.path("settings.json");
        for (input, expected) in [
            (0, WINDOW_OPACITY_MIN),
            (59, WINDOW_OPACITY_MIN),
            (60, 60),
            (84, 84),
            (100, 100),
            (101, WINDOW_OPACITY_MAX),
            (u32::MAX, WINDOW_OPACITY_MAX),
        ] {
            let mut settings = AppSettings {
                window_opacity: input,
                ..AppSettings::default()
            };
            persist_settings_to(&mut settings, &path).unwrap();
            assert_eq!(settings.window_opacity, expected, "in memory, input {input}");
            let saved: AppSettings =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            assert_eq!(saved.window_opacity, expected, "on disk, input {input}");
        }
    }

    #[test]
    fn window_opacity_normalization_clamps_both_ends() {
        let mut low = AppSettings {
            window_opacity: 10,
            ..AppSettings::default()
        };
        normalize_window_opacity(&mut low);
        assert_eq!(low.window_opacity, WINDOW_OPACITY_MIN);
        let mut high = AppSettings {
            window_opacity: 250,
            ..AppSettings::default()
        };
        normalize_window_opacity(&mut high);
        assert_eq!(high.window_opacity, WINDOW_OPACITY_MAX);
    }

    /// Wide layout (Settings → General → Appearance): missing field / false both mean the default column width, only true fills the pane,
    /// and the camelCase key must round-trip (the frontend reads/writes `AppSettings.chatWideLayout` directly).
    #[test]
    fn chat_wide_layout_defaults_to_narrow_and_round_trips() {
        assert_eq!(AppSettings::default().chat_wide_layout, None);
        let parsed: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(
            parsed.chat_wide_layout, None,
            "old settings file has no chatWideLayout → keeps the default column width, must not crash"
        );
        let wide: AppSettings = serde_json::from_str(r#"{"chatWideLayout":true}"#).unwrap();
        assert_eq!(wide.chat_wide_layout, Some(true));
        assert!(serde_json::to_string(&wide)
            .unwrap()
            .contains("\"chatWideLayout\":true"));
        let narrow: AppSettings = serde_json::from_str(r#"{"chatWideLayout":false}"#).unwrap();
        assert_eq!(narrow.chat_wide_layout, Some(false));
    }
    /// File tree hides Git-ignored entries (Settings → General → Behavior): missing field / false both list them as usual
    /// (shown faded), only true hides them; the camelCase key must round-trip.
    #[test]
    fn file_tree_hide_ignored_defaults_to_shown_and_round_trips() {
        assert_eq!(AppSettings::default().file_tree_hide_ignored, None);
        let parsed: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(
            parsed.file_tree_hide_ignored, None,
            "old settings file has no fileTreeHideIgnored → ignored entries shown as usual, must not crash"
        );
        let hide: AppSettings =
            serde_json::from_str(r#"{"fileTreeHideIgnored":true}"#).unwrap();
        assert_eq!(hide.file_tree_hide_ignored, Some(true));
        assert!(serde_json::to_string(&hide)
            .unwrap()
            .contains("\"fileTreeHideIgnored\":true"));
    }

    /// GitHub avatars are on by default (#69): a settings file without the key
    /// (every file written before the switch existed) and `true` both show
    /// them; only `false` turns them off, and the camelCase key must round-trip.
    /// Update channel (#121): an explicit choice wins, anything else follows
    /// the running build, and the camelCase key round-trips.
    #[test]
    fn update_channel_follows_build_unless_chosen() {
        let unset: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(unset.update_channel, None);
        assert_eq!(unset.update_channel_for("0.2.0-rc.4"), UpdateChannel::Prerelease);
        assert_eq!(unset.update_channel_for("0.2.0"), UpdateChannel::Stable);
        assert_eq!(unset.update_channel_for("0.2.0+build-7"), UpdateChannel::Stable);
        let stable: AppSettings = serde_json::from_str(r#"{"updateChannel":"stable"}"#).unwrap();
        assert_eq!(stable.update_channel_for("0.2.0-rc.4"), UpdateChannel::Stable);
        let pre: AppSettings = serde_json::from_str(r#"{"updateChannel":"prerelease"}"#).unwrap();
        assert_eq!(pre.update_channel_for("0.2.0"), UpdateChannel::Prerelease);
        let unknown: AppSettings = serde_json::from_str(r#"{"updateChannel":"nightly"}"#).unwrap();
        assert_eq!(unknown.update_channel_for("0.2.0"), UpdateChannel::Stable);
        assert!(serde_json::to_string(&pre).unwrap().contains("\"updateChannel\":\"prerelease\""));
        assert_eq!(serde_json::to_string(&UpdateChannel::Prerelease).unwrap(), "\"prerelease\"");
    }

    #[test]
    fn github_avatars_default_on_and_round_trip() {
        assert!(AppSettings::default().github_avatars_enabled());
        let parsed: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed.github_avatars, None);
        assert!(parsed.github_avatars_enabled());
        let off: AppSettings = serde_json::from_str(r#"{"githubAvatars":false}"#).unwrap();
        assert!(!off.github_avatars_enabled());
        let on: AppSettings = serde_json::from_str(r#"{"githubAvatars":true}"#).unwrap();
        assert!(on.github_avatars_enabled());
        assert!(serde_json::to_string(&on)
            .unwrap()
            .contains("\"githubAvatars\":true"));
    }

    #[test]
    fn font_fields_default_to_bundled_and_round_trip_camel_case() {
        let parsed: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(
            parsed.font_family, "",
            "old settings file has no fontFamily field → treated as the bundled font, must not crash"
        );
        assert_eq!(parsed.font_file, "");
        assert_eq!(parsed.ui_font_size, 16);
        assert_eq!(parsed.content_font_size, 14);
        assert_eq!(parsed.code_font_size, 13);
        assert_eq!(parsed.ui_font_weight, "standard");
        assert_eq!(parsed.code_font_family, "");
        assert_eq!(parsed.code_font_file, "");
        let custom: AppSettings = serde_json::from_str(
            r#"{"fontFamily":"custom","fontFile":"/tmp/My Font.ttf","codeFontFamily":"system","uiFontSize":18,"contentFontSize":20,"codeFontSize":15,"uiFontWeight":"medium"}"#,
        )
        .unwrap();
        assert_eq!(custom.font_family, "custom");
        assert_eq!(custom.ui_font_size, 18);
        assert_eq!(custom.content_font_size, 20);
        assert_eq!(custom.code_font_size, 15);
        assert_eq!(custom.ui_font_weight, "medium");
        assert_eq!(custom.font_file, "/tmp/My Font.ttf");
        assert_eq!(custom.code_font_family, "system");
        let json = serde_json::to_string(&custom).unwrap();
        assert!(json.contains("\"uiFontSize\":18"));
        assert!(json.contains("\"uiFontWeight\":\"medium\""));
        assert!(json.contains("\"fontFamily\":\"custom\""));
        assert!(json.contains("\"fontFile\":\"/tmp/My Font.ttf\""));
        assert!(json.contains("\"codeFontFamily\":\"system\""));
    }

    #[test]
    fn invalid_proxy_is_reported_before_settings_are_committed() {
        let scratch = Scratch::new();
        let path = scratch.path("settings.json");
        let mut settings = AppSettings {
            system_proxy_enabled: true,
            system_proxy_url: Some("file:///not-a-network-proxy".to_string()),
            ..AppSettings::default()
        };

        let error = persist_settings_to(&mut settings, &path).unwrap_err();
        assert!(error.contains("unsupported scheme"));
        assert!(
            !path.exists(),
            "pre-commit validation must not write settings"
        );
    }

    #[test]
    fn home_override_expands_tilde_and_rejects_temp() {
        // Tilde expansion is race-safe to assert directly: parallel scanner
        // tests mutate HOME, so validating `~/...` here can spuriously hit
        // the temp-root rejection.
        let expanded = thock_core::homes::expand_user_path("~/.codex-cli").unwrap();
        assert!(expanded.is_absolute());
        assert!(expanded.ends_with(".codex-cli"));

        // A fixed absolute path outside any temp root validates as-is.
        let ok = if cfg!(windows) {
            r"C:\thock-codex-home-probe"
        } else {
            "/opt/thock-codex-home-probe"
        };
        assert_eq!(
            validate_home_override(ok).unwrap(),
            std::path::PathBuf::from(ok)
        );
        assert!(validate_home_override("/tmp/codex-home").is_err());
        assert!(validate_home_override("relative/codex").is_err());
    }

    #[cfg(feature = "tauri")]
    #[test]
    fn system_theme_never_pins_the_native_window() {
        // "system" must reach tao as None so the window keeps following the OS;
        // pinning either scheme is what froze Follow system to dark on Windows
        // (issue #1553). Each explicit mode pins exactly itself.
        assert_eq!(preferred_window_theme("system"), None);
        assert_eq!(preferred_window_theme("dark"), Some(tauri::Theme::Dark));
        assert_eq!(preferred_window_theme("light"), Some(tauri::Theme::Light));
        // Unknown values follow the OS instead of freezing a scheme.
        assert_eq!(preferred_window_theme(""), None);
    }

    #[test]
    fn usage_settings_keep_only_valid_choices_and_a_positive_budget() {
        let mut settings: AppSettings = serde_json::from_value(serde_json::json!({
            "billingOverrides": {"claude": "api", "codex": "subscription", "grok": "local", " ": "api"},
            "monthlyBudgetUsd": 50.0
        }))
        .unwrap();
        normalize_usage_settings(&mut settings);
        assert_eq!(settings.billing_override("claude"), Some("api"));
        assert_eq!(settings.billing_override("codex"), Some("subscription"));
        assert_eq!(settings.billing_override("grok"), None);
        assert_eq!(settings.billing_overrides.len(), 2);
        assert_eq!(settings.monthly_budget_usd, Some(50.0));
        // The typed fields do not leak into the flattened bin overrides.
        assert!(!settings.bin_overrides.contains_key("billingOverrides"));
        for bad in [0.0, -5.0] {
            settings.monthly_budget_usd = Some(bad);
            normalize_usage_settings(&mut settings);
            assert_eq!(settings.monthly_budget_usd, None);
        }
        let json = serde_json::to_value(&settings).unwrap();
        assert_eq!(json["billingOverrides"]["claude"], "api");
        assert!(json["monthlyBudgetUsd"].is_null());
    }
}

/// Native window theme request for a settings value: `None` means "follow the
/// OS" — tao then keeps listening to system theme changes. An explicit
/// Dark/Light pin makes tao ignore later flips (tao 0.37 `update_theme`
/// returns early while `preferred_theme` is `Some`), which also freezes
/// WebView2's `prefers-color-scheme` media query.
///
/// Unrecognized values follow the OS instead of pinning anything.
#[cfg(feature = "tauri")]
pub fn preferred_window_theme(theme: &str) -> Option<tauri::Theme> {
    match theme {
        "dark" => Some(tauri::Theme::Dark),
        "light" => Some(tauri::Theme::Light),
        _ => None,
    }
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub fn set_window_theme(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    // Only Windows consumes these; reference unconditionally so macOS/Linux
    // builds don't warn.
    let _ = (&app, &theme);
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_theme(preferred_window_theme(&theme));
        }
    }
    Ok(())
}

/// Restart the app immediately. Used for options like "Title bar style" that build the window from settings at startup and only take effect after a restart.
#[cfg(feature = "tauri")]
#[tauri::command]
pub fn restart_app(app: tauri::AppHandle) {
    app.restart();
}
