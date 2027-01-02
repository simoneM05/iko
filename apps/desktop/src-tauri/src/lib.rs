pub use thock_agents::agent_catalog;
mod agents_host;
pub mod app_info;
mod app_link;
pub mod app_update;
pub mod app_menu;
pub mod artifact;
pub mod codex_login;
mod autostart;
pub use thock_agents::bots;
mod claude_browser;
pub mod cli_lifecycle;
pub use thock_files::clipboard;
mod clipboard_paste;
mod companion_overlay;
pub use thock_settings::config;
pub use thock_agents::creator_skill;
pub use thock_db as db;
#[cfg(test)]
mod db_cross_tests;
pub use thock_engine_dsh::dsh_host;
pub mod engine;
pub use thock_core::event_sink;
pub use thock_files::files;
pub use thock_files::fonts;
pub use thock_git::git;
pub use thock_files::git_ignore;
pub mod git_worktree;
pub mod history;
pub mod mcp;
mod keep_awake;
mod mcp_host;
pub mod mcp_server;
pub use thock_agents::memory;
pub mod metrics;
pub use thock_files::open_app;
pub use thock_core::mcp_inject;
pub use thock_core::paths;
pub use thock_files::preview_protocol;
pub use thock_agents::prompts;
pub use thock_settings::provider_files;
pub use thock_settings::provider_models;
pub use thock_settings::proxy;
pub use thock_files::search;
pub mod quit_guard;
pub use thock_settings::settings;
pub use thock_agents::skills_hub;
pub use thock_agents::slash_commands;
pub mod tasks;
pub mod terminal;
mod save_text;
mod site_act;
#[cfg(target_os = "linux")]
mod site_pointer;
mod site_read;
mod site_view;
mod tray;
mod turn_observer;
pub mod usage_cost;
pub use thock_usage as usage_limits;
pub mod web;
pub mod window_chrome;
pub mod window_state;

use std::sync::Arc;
use tauri::Manager;

/// WebKitGTK paints on the GPU with 4x multisampling: an edge pixel gets one of
/// five coverage levels, so small icons look jagged on 1x displays whatever the
/// icon. CPU painting has full antialiasing (compositing stays on the GPU) at
/// the price of more CPU time while scrolling. A value set by the user wins:
/// `WEBKIT_SKIA_ENABLE_CPU_RENDERING=0` goes back to GPU painting. Must run
/// before any thread starts (set_var) and before the first webview, whose web
/// process inherits the environment.
#[cfg(target_os = "linux")]
fn prefer_smooth_vector_rendering() {
    const CPU_RENDERING: &str = "WEBKIT_SKIA_ENABLE_CPU_RENDERING";
    if std::env::var_os(CPU_RENDERING).is_none() {
        std::env::set_var(CPU_RENDERING, "1");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    paths::ensure_dirs().expect("failed to create app home");
    // MCP proxy mode: `--mcp-lazy -- <server command…>` starts the real
    // server on first use (mcp/lazy.rs). Checked first and only at argv[1]:
    // the wrapped command may itself carry `--memory-mcp` and friends.
    if std::env::args().nth(1).as_deref() == Some(mcp::lazy::FLAG) {
        if let Err(error) = mcp::lazy::serve(std::env::args().skip(2).collect()) {
            eprintln!("[mcp-lazy] {error}");
            std::process::exit(1);
        }
        return;
    }
    // MCP server mode: engine CLIs spawn this binary as the per-bot memory
    // tool (`--memory-mcp --bot-id <id>`, see engine/*). stdout is the
    // protocol channel, so no Tauri runtime — and nothing that prints to
    // stdout — may start here.
    if std::env::args().any(|arg| arg == "--memory-mcp") {
        if let Err(error) = memory::mcp::serve_stdio(env!("CARGO_PKG_VERSION")) {
            eprintln!("[memory] MCP server exited: {error}");
            std::process::exit(1);
        }
        return;
    }
    // The tools of an agent for this window (thock-agents app_control.rs). Only
    // at argv[1], as for the proxy: the rest is a path of the user.
    if std::env::args().nth(1).as_deref() == Some(thock_agents::app_control::FLAG) {
        if let Err(error) = thock_agents::app_control::serve_stdio() {
            eprintln!("[app-mcp] {error}");
            std::process::exit(1);
        }
        return;
    }
    // Tasks from outside the app: `--tasks <command> [json]` (tasks.rs). Before
    // anything of the app starts, so it is quick and has no side effects.
    if std::env::args().nth(1).as_deref() == Some(tasks::FLAG) {
        let args: Vec<String> = std::env::args().skip(2).collect();
        let result = db::Db::open()
            .map_err(|e| e.to_string())
            .and_then(|db| tasks::run_cli(&db, &args));
        match result {
            Ok(json) => println!("{json}"),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
        return;
    }
    #[cfg(target_os = "linux")]
    prefer_smooth_vector_rendering();
    // A .app launched from Finder/Launchpad gets the launchd PATH
    // (/usr/bin:/bin:…), so `which::which` can't see CLIs installed via
    // homebrew/npm/nvm and every engine greys out. The login shell's PATH
    // (`$SHELL -l -i`, 0.1–0.4 s, capped at 3 s) is read on a thread of its
    // own: the window no longer waits for it (#106). The process env is not
    // changed; CLI discovery and spawns ask login_path for it and wait,
    // capped, if it is not there yet.
    thock_core::process::login_path::start();
    // Turn side effects owned by the app (image store, MCP snapshot, `/`
    // catalog): installed before any engine run can start.
    turn_observer::install();
    mcp_host::install();
    agents_host::install();
    engine::install_host(engine::Host {
        note_interrupted: mcp_server::note_interrupted,
    });
    web::install_dispatch(|app, cmd, raw| {
        Box::pin(async move { web::dispatch::dispatch(&app, &cmd, raw).await })
    });
    // Leftovers from the previous run. Both detach their directory with a
    // rename and delete it in the background, so a paste or a send made while
    // the delete runs lands in a fresh directory (paths::remove_dir_detached).
    engine::images::sweep_pasted_images();
    // Per-send credential staging left behind by a crash.
    engine::sweep_staging_dirs();
    // Restore workspace .omp/mcp.json files left injected by a crash
    // (omp sends write them per run and restore on run exit). Synchronous on
    // purpose: it must finish before any run can inject, and with no crash it
    // is one small journal read.
    mcp_inject::sweep_mcp_injections();
    // Opened here rather than in setup, before the Tauri runtime starts.
    let db = Arc::new(db::Db::open().expect("failed to open app db"));
    // v1 agents.json → bots/<id>/ (idempotent, keeps a .bak).
    match bots::migrate_agents_once(&db) {
        Ok(0) => {}
        Ok(count) => eprintln!("[bots] migrated {count} agent(s) to bots"),
        Err(error) => eprintln!("[bots] agent→bot migration failed: {error}"),
    }
    // Apply the persisted network proxy to this process's env before any
    // engine/terminal spawn, so children inherit HTTP(S)_PROXY/ALL_PROXY.
    if let Ok(settings) = settings::read_settings() {
        if let Err(error) = proxy::apply_app_proxy_settings(&settings) {
            eprintln!("[proxy] failed to apply persisted proxy settings: {error}");
        }
        settings::apply_codex_home(&settings);
    }

    preview_protocol::register(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        // App updates (#121): public key from tauri.conf.json, endpoints
        // chosen per check by app_update.rs. Its JS commands are not granted
        // in capabilities; the app's own app_update_* commands drive it.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            // files.rs commands inject State<'_, Arc<db::Db>> for workspace
            // confinement, so the Arc itself must be managed alongside.
            app.manage(Arc::clone(&db));
            // Usage and cost of every turn (usage_turns + bundled price list).
            usage_cost::attach(Arc::clone(&db), app.path().resource_dir().ok());
            let emitters = event_sink::BroadcastEmit::new(Arc::new(app.handle().clone()));
            // thock-settings (announce_settings) legge i broadcaster come stato a sé.
            app.manage(Arc::clone(&emitters));
            // Uno stato Tauri per dominio: ogni comando prende solo il suo.
            // Gli Arc condivisi (db, sink della chat, registro dei processi,
            // demone omp) sono gli stessi oggetti in tutti gli stati.
            let sink = event_sink::EventSink::new(emitters.clone());
            let processes = Arc::new(engine::ProcessRegistry::default());
            let omp_daemon = Arc::new(engine::omp_daemon::OmpDaemonState::default());
            // Il server MCP (mcp_server) guarda i run vivi solo attraverso il registro.
            app.manage(Arc::clone(&processes));
            app.manage(engine::EngineHostState {
                db: Arc::clone(&db),
                sink: Arc::clone(&sink),
                processes: Arc::clone(&processes),
                dsh_host: Arc::new(dsh_host::DshHostState::default()),
                opencode_server: Arc::new(engine::opencode_server::OpencodeServerState::default()),
                omp_daemon: Arc::clone(&omp_daemon),
                local_server: Default::default(),
            });
            app.manage(history::history_state(
                Arc::clone(&db),
                Arc::clone(&sink),
                Arc::clone(&processes),
                omp_daemon,
            ));
            app.manage(thock_git::GitState {
                db: Arc::clone(&db),
                sink: Arc::clone(&sink),
                worktree_creations: git_worktree::CreationRegistry::default(),
                clones: git_worktree::CreationRegistry::default(),
            });
            app.manage(terminal::TerminalState {
                terminals: terminal::TerminalRegistry::default(),
                output: event_sink::EventSink::with_name(
                    emitters.clone(),
                    terminal::TERMINAL_OUTPUT_EVENT,
                ),
            });
            app.manage(artifact::ArtifactState(Default::default()));
            app.manage(codex_login::CodexLoginState(Default::default()));
            app.manage(app_update::AppUpdateState::default());
            // Accesso in LAN (thock-remote).
            app.manage(web::WebAccessState::default());
            let scan_db = Arc::clone(&db);
            let scan_sink = Arc::clone(&sink);
            // Cambio della home di Codex nelle impostazioni: rilancia la scansione.
            let scan_handle = app.handle().clone();
            settings::on_codex_home_changed(move || {
                if let Some(state) = scan_handle.try_state::<history::HistoryState>() {
                    history::scanner::spawn_scan(Arc::clone(&state.db), Arc::clone(&state.sink));
                }
            });
            // Provider commands inject State<'_, ConfigStore>: without it every
            // provider mutation panics with "state() called before manage()".
            app.manage(config::ConfigStore::default());
            // Settings → MCP server: managed before the window exists, which reads its
            // status on the settings page; comes back on when left on.
            app.manage(mcp_server::McpServerState::default());
            mcp_server::spawn_autostart(app.handle());
            app_link::start(app.handle());
            app.manage(metrics::MetricsState::load().map_err(std::io::Error::other)?);
            // Initial history scan, non-blocking.
            history::scanner::spawn_scan(scan_db, scan_sink);
            // DSH host autostart: adopt-or-spawn in the background only when
            // the switch is on, the engine is enabled and `dsh` is installed
            // (dsh_host::autostart_allowed) — otherwise port 3080 is not even
            // probed. Failures are logged, never fatal to startup.
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let settings = settings::read_settings().unwrap_or_default();
                    if !dsh_host::autostart_allowed(&settings) {
                        return;
                    }
                    let state = handle.state::<engine::EngineHostState>();
                    if let Err(error) = dsh_host::ensure_host(&state.dsh_host, &settings).await {
                        eprintln!("[dsh] autostart failed: {error}");
                    }
                });
            }
            // Web access autostart (Settings → Remote access → LAN access: start with the app)
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let settings = settings::read_settings().unwrap_or_default();
                    if settings.web_access_auto_start == Some(true) {
                        match web::web_access_start(handle).await {
                            Ok(info) => println!("[web] autostart: {}", info.url),
                            Err(error) => eprintln!("[web] autostart failed: {error}"),
                        }
                    }
                });
            }
            // Dev convenience: `THOCK_WEB_AUTOSTART=1 pnpm dev` starts the LAN
            // bridge at launch and prints the URL, so the web build can be
            // exercised without clicking the settings toggle.
            #[cfg(debug_assertions)]
            if std::env::var_os("THOCK_WEB_AUTOSTART").is_some() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    match web::web_access_start(handle).await {
                        Ok(info) => println!("[web] dev autostart: {}", info.url),
                        Err(error) => eprintln!("[web] autostart failed: {error}"),
                    }
                });
            }
            // The window is created at the end of setup (tauri.conf.json no longer declares
            // windows) so the persisted settings can decide decorations: Windows can opt
            // into a mac-like custom title bar (decorations=false + shadow, keeping the DWM
            // shadow and edge resizing), macOS keeps Overlay + the native traffic lights
            // (same as the old config). It comes after manage(state): the window invokes
            // commands as soon as it starts loading the frontend, so state must already be
            // in place. Changing the setting requires an app restart.
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            let settings = settings::read_settings().unwrap_or_default();
            // Linux: transparent only when the setting is on and the display
            // composites (window_chrome.rs); the page asks for this snapshot
            // as soon as it loads, so it is managed before the window exists.
            #[cfg(target_os = "linux")]
            let chrome = window_chrome::linux::initial(settings.window_transparency);
            #[cfg(not(target_os = "linux"))]
            let chrome = window_chrome::WindowChrome::opaque();
            #[cfg(target_os = "linux")]
            let build_transparent = chrome.built_transparent;
            app.manage(window_chrome::WindowChromeState::new(chrome));
            // Window size/position/maximized/fullscreen remembered across launches
            // (issue #1381). The window is built hidden, geometry and state are applied
            // first and then it is shown, avoiding a flash of the default size.
            let (window_restore, saved_window) = window_state::restore_plan(app.handle());
            let mut window_builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Kitsubi")
            .inner_size(1400.0, 900.0)
            .min_inner_size(900.0, 600.0)
            // Build hidden, set geometry, then show: maximizing must happen after the
            // geometry, otherwise the OS records the build-time default as the "restore
            // rectangle" and un-maximizing jumps back to the wrong size.
            .visible(false);
            #[cfg(target_os = "macos")]
            {
                // Formerly in tauri.conf.json: titleBarStyle "Overlay" + hiddenTitle true.
                window_builder = window_builder
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true);
            }
            #[cfg(target_os = "linux")]
            {
                // Thock draws its own title bar on Linux (window-controls.tsx):
                // the system one repeated the window title over a sheet that
                // already has its own header. Transparent so the page can round
                // the corners and keep the frame slightly translucent, unless
                // the user turned that off or nothing composites (X11 without
                // a compositor shows black there): then square and opaque.
                window_builder = window_builder
                    .decorations(false)
                    .transparent(build_transparent);
            }
            #[cfg(target_os = "windows")]
            {
                let mac_like = settings.titlebar == "mac";
                window_builder = window_builder.decorations(!mac_like);
                if mac_like {
                    // Undecorated windows have no DWM shadow by default; enable it to keep the shadow (and native edge resizing).
                    window_builder = window_builder.shadow(true);
                }
            }
            // Shown once the page has loaded (window_state::RevealGate): showing the
            // hidden window before that paints an empty white webview, and on X11 the
            // first paint of a still loading page stalls WebKit's main thread.
            let reveal = Arc::new(window_state::RevealGate::<RevealPlan>::new());
            window_builder = window_builder.on_page_load({
                let reveal = Arc::clone(&reveal);
                move |window, payload| {
                    // Loaded again, Kitsubi's page forgets the engine it had warmed.
                    #[cfg(target_os = "linux")]
                    if payload.event() == tauri::webview::PageLoadEvent::Started {
                        if let Err(error) = site_view::site_view_warm(false) {
                            eprintln!("[site-view] {error}");
                        }
                    }
                    if payload.event() == tauri::webview::PageLoadEvent::Finished {
                        if let Some(plan) = reveal.loaded() {
                            reveal_main_window(&window, plan);
                        }
                    }
                }
            });
            let main_window = window_builder
                .build()
                .expect("failed to create main window");
            // Room for a page of the web beside Kitsubi's own (Browser panel), while
            // the window is still hidden. Without it only that panel is missing.
            #[cfg(target_os = "linux")]
            if let Err(error) = site_view::prepare(&main_window) {
                eprintln!("[site-view] {error}");
            }
            // Compositor started/stopped, button layout changed in the desktop
            // settings: GTK signals, no polling (window_chrome.rs).
            #[cfg(target_os = "linux")]
            window_chrome::linux::watch(app.handle());
            match window_state::apply(&main_window, &window_restore) {
                Ok(()) => {
                    if let Some(plan) = reveal.prepared((window_restore, saved_window)) {
                        reveal_main_window(&main_window, plan);
                    }
                }
                Err(error) => {
                    eprintln!("[window] restore failed, showing default window: {error}");
                    if reveal.fallback().is_some() {
                        let _ = main_window.show();
                    }
                }
            }
            // Fallback: a frontend that never finishes loading still gets a visible
            // window, where the boot watchdog reports what went wrong.
            {
                let reveal = Arc::clone(&reveal);
                let window = main_window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(REVEAL_FALLBACK).await;
                    let Some(plan) = reveal.fallback() else {
                        return;
                    };
                    eprintln!("[window] page still loading after {REVEAL_FALLBACK:?}, showing the window");
                    let target = window.clone();
                    let _ = window.run_on_main_thread(move || match plan {
                        Some(plan) => reveal_main_window(&target, plan),
                        None => {
                            let _ = target.show();
                        }
                    });
                });
            }
            // Replace the automatic macOS menu with the same one minus its
            // Close Window (⌘W) item; the frontend shortcut runtime owns that
            // key and closes the tab in view (see app_menu.rs).
            if let Err(error) = app_menu::install(app.handle()) {
                eprintln!("[menu] install failed: {error}");
            }
            // Cmd+Q / AppleScript `quit` bypass both the window X's
            // CloseRequested and Tauri's ExitRequested on macOS; without
            // this hook one stray quit kills every live engine run with no
            // dialog (see quit_guard.rs).
            quit_guard::install(app.handle());
            // The companion is a separate transparent native window. It is
            // created only when its setting is on; the default is off.
            companion_overlay::init(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                // The companion and the tasks are secondary windows. They must
                // not run the main window's process/terminal teardown, and the
                // main window must destroy them before the app can exit.
                if window.label() != "main" {
                    return;
                }
                if let Some(companion) = window.app_handle().get_webview_window(companion_overlay::LABEL) {
                    let _ = companion.destroy();
                }
                tray::destroy_window(window.app_handle());
                reap_children(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_info::host_app_version,
            // app updates (#121): desktop only, never in web/dispatch.rs.
            app_update::app_update_info,
            app_update::app_update_check,
            app_update::app_update_install,
            // window
            settings::restart_app,
            window_chrome::get_window_chrome,
            // Desktop only, never in web/dispatch.rs: they are about this computer.
            autostart::autostart_get,
            autostart::autostart_set,
            keep_awake::keep_awake,
            // A page of the web in the Browser panel (Linux).
            site_view::site_view_open,
            site_view::site_view_place,
            site_view::site_view_go,
            site_view::site_view_close,
            site_view::site_view_warm,
            site_view::site_view_clear_cache,
            tray::tray_available,
            tray::tray_show,
            tray::tray_hide,
            tray::tasks_window_hide,
            tray::main_window_show,
            // config
            config::get_cli_config,
            config::upsert_provider,
            config::delete_provider,
            config::set_current_provider,
            provider_files::provider_file_paths,
            provider_files::official_config_read,
            provider_files::official_config_write,
            config::reorder_providers,
            config::set_engine_enabled,
            provider_models::fetch_provider_models,
            // settings
            settings::get_app_settings,
            settings::update_app_settings,
            settings::set_workspace_default_engine,
            settings::set_window_theme,
            // uploaded font files (Settings → Appearance font row)
            fonts::read_font_file,
            fonts::list_system_fonts,
            // desktop companion: desktop only, never in web/dispatch.rs
            companion_overlay::companion_update,
            // the user's browser in Claude chats: desktop only too
            claude_browser::claude_browser_set,
            app_link::app_control_set,
            app_link::app_read_pages_set,
            app_link::app_use_pages_set,
            app_link::app_site_set,
            app_link::app_file_allow,
            site_act::site_act_stop,
            companion_overlay::companion_set_shown,
            companion_overlay::companion_set_hit_areas,
            companion_overlay::companion_place,
            companion_overlay::companion_moved,
            history::reader::record_accepted_internal_frame,
            history::reader::record_accepted_internal_frames,
            usage_limits::consent::cli_credential_consent_get,
            usage_limits::consent::cli_credential_consent_set,
            usage_limits::consent::cli_credential_sources,
            // engine
            engine::send_message,
            // context map: the last two change files, desktop only.
            engine::claude_context::context_usage,
            engine::claude_context::context_messages,
            engine::claude_context::context_summary,
            engine::claude_context::context_summary_cancel,
            engine::claude_context::commit_message,
            engine::side_question::side_question,
            engine::claude_context::context_read_instructions,
            engine::claude_context::context_set_project,
            engine::claude_context::context_write_instructions,
            engine::interrupt_session,
            engine::prewarm_omp_session,
            engine::close_omp_session,
            engine::run_activity,
            engine::close_idle_process,
            engine::live_runs,
            engine::answer_question,
            engine::stop_task,
            engine::task_output,
            engine::steer_session,
            engine::respond_plan_review,
            engine::list_plan_reviews,
            engine::list_pending_plan_reviews,
            engine::list_engines,
            engine::models::list_engine_models,
            pi_family_auth_list,
            pi_family_auth_set_api_key,
            pi_family_auth_delete_credential,
            pi_family_models_config_read,
            pi_family_models_config_write,
            engine::images::save_pasted_image,
            engine::images::import_attachments,
            // clipboard file lists (paste of Finder/Explorer copies, and the
            // file tree's Copy/Paste round trip)
            clipboard::clipboard_file_snapshot,
            clipboard::clipboard_change_count,
            clipboard::clipboard_set_file_paths,
            clipboard_paste::clipboard_paste_paths,
            // MCP inventory (Settings → Extensions → MCP); desktop-only — the
            // web bridge intentionally does not dispatch these.
            mcp_host::mcp_inventory,
            mcp::mcp_set_enabled,
            mcp::mcp_set_launch_mode,
            mcp::mcp_get_raw_entry,
            mcp::mcp_create_entry,
            mcp::mcp_update_entry,
            mcp::mcp_delete_entry,
            mcp::mcp_set_access,
            mcp_host::mcp_login,
            mcp_host::mcp_login_cancel,
            mcp_host::mcp_login_link,
            mcp_host::mcp_login_answer,
            mcp_host::mcp_logout,
            mcp::probe::mcp_probe,
            mcp::probe::mcp_probe_plan,
            // skills hub (Settings → Extensions → Skills)
            skills_hub::skills_hub_query,
            skills_hub::skills_hub_mutate,
            // history
            history::reader::list_sessions,
            history::reader::list_archived_sessions,
            history::reader::archive_session,
            history::reader::restore_session,
            history::reader::load_session_page,
            history::reader::load_session_image,
            history::edit::read_session_file,
            history::edit::write_session_file,
            history::edit::open_session_file_in_default_editor,
            history::search::search_messages,
            history::reader::delete_session,
            history::reader::apply_to_sessions,
            history::reader::pin_session,
            history::reader::rename_session,
            // Session fork: resolve the fork point, allocate a new id, and **immediately** write the inherited prefix transcript and register the `sessions` row (persisted on click, not in two steps)
            engine::fork::fork_session,
            history::reader::remember_session_model,
            history::reader::remember_session_effort,
            history::reader::remember_session_provider,
            history::reader::rescan_sessions,
            history::reader::list_workspaces,
            history::reader::add_workspace,
            history::reader::reorder_workspaces,
            history::reader::set_workspace_pinned,
            history::reader::remove_workspace,
            history::reader::set_workspace_group,
            // files
            files::list_dir,
            files::read_file,
            files::read_file_part,
            // HTML preview roots (desktop only; same boundary as read_file)
            preview_protocol::preview_open,
            files::write_file,
            files::create_dir,
            files::rename_item,
            files::trash_item,
            files::duplicate_item,
            files::paste_item,
            files::paste_clipboard_items,
            files::create_file,
            // desktop only: the dialog is the user's yes for the path
            save_text::save_text_as,
            search::search_text,
            search::search_names,
            files::list_file_index,
            // composer `/` slash-command picker
            slash_commands::list_slash_commands,
            // agents & prompts (composer `#`/`!` pickers)
            bots::bot_list,
            bots::bot_create,
            bots::bot_update,
            bots::bot_delete,
            bots::bot_duplicate,
            // Memory (Settings → Agents → Memory tab)
            memory::commands::memory_list,
            memory::commands::memory_add,
            memory::commands::memory_update,
            memory::commands::memory_remove,
            memory::commands::memory_clear,
            memory::commands::memory_pending_approve,
            memory::commands::memory_pending_reject,
            memory::commands::memory_review,
            // built-in agent catalog (agency-agents pack)
            agent_catalog::list_built_in_agents,
            agent_catalog::set_built_in_agent_enabled,
            agent_catalog::set_built_in_agent_division_enabled,
            agent_catalog::get_built_in_agent_prompt,
            agent_catalog::resolve_enabled_built_in_agent,
            prompts::prompts_list,
            prompts::prompts_dirs,
            prompts::prompts_create,
            prompts::prompts_update,
            prompts::prompts_delete,
            prompts::prompts_move,
            // On-demand directory grants (desktop-only — see grant_root).
            files::grant_scope,
            files::grant_root,
            files::list_granted_roots,
            files::revoke_granted_root,
            // git
            git::git_status,
            git::git_repository_summaries,
            git::git_workspace_owners,
            thock_git::issues::read::git_github_issues,
            thock_git::issues::read::git_github_issue,
            thock_git::issues::read::git_github_issue_search,
            // Issue edits and their choices (desktop-only: not in web/dispatch.rs).
            thock_git::issues::edit::git_github_issue_create,
            thock_git::issues::edit::git_github_issue_update,
            thock_git::issues::edit::git_github_issue_comment,
            thock_git::issues::edit::git_github_issue_relation,
            thock_git::issues::read::git_github_choices,
            // The sidebar's pull requests and issues (desktop-only: they need the gh login).
            thock_git::issues::mine::git_github_mine,
            // "Add project" (desktop-only: it writes a new folder on this computer).
            thock_git::issues::repos::github_repos,
            thock_git::clone::project_clone,
            thock_git::clone::project_clone_cancel,
            // gh login for the Tracker (desktop-only: not in web/dispatch.rs).
            thock_git::gh_login::gh_login_get,
            thock_git::gh_login::gh_login_set,
            thock_git::avatar::git_workspace_avatar,
            git::git_file_colors,
            git::git_tree_status,
            git::git_diff,
            git::git_diff_images,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_commit,
            git::git_push,
            git::git_pull,
            git::git_fetch,
            thock_git::history::git_log,
            thock_git::history::git_commit_files,
            thock_git::history::git_commit_diff,
            thock_git::history::git_commit_images,
            thock_git::history::git_branch_at,
            thock_git::rewrite::git_cherry_pick,
            thock_git::rewrite::git_revert,
            thock_git::rewrite::git_update_from,
            thock_git::rewrite::git_rebase,
            thock_git::rewrite::git_rebase_steps,
            thock_git::rewrite::git_amend,
            thock_git::rewrite::git_reword,
            thock_git::rewrite::git_reset,
            thock_git::refs::git_add_branch,
            thock_git::refs::git_delete_branch,
            thock_git::refs::git_rename_branch,
            thock_git::refs::git_delete_remote_branch,
            thock_git::refs::git_force_push,
            thock_git::refs::git_add_tag,
            thock_git::refs::git_delete_tag,
            thock_git::refs::git_push_tag,
            thock_git::refs::git_file_log,
            thock_git::refs::git_reflog,
            thock_git::stash::git_stash_list,
            thock_git::stash::git_stash_save,
            thock_git::stash::git_stash_apply,
            thock_git::stash::git_stash_drop,
            git::git_branches,
            git::git_heads,
            git::git_checkout,
            git::git_create_branch,
            git::git_init,
            git_worktree::git_worktree_list,
            git_worktree::git_look_at_worktree,
            git_worktree::git_worktree_create,
            git_worktree::git_worktree_create_cancel,
            git_worktree::git_worktree_remove,
            git_worktree::git_branch_merged,
            git_worktree::git_resolve_pr,
            // open-app
            open_app::open_workspace_in,
            open_app::open_custom_program,
            open_app::get_program_icon,
            open_app::reveal_in_file_manager,
            open_app::browser::open_in_browser,
            open_app::browser::open_external,
            // publish as artifact: desktop only, never in web/dispatch.rs.
            artifact::artifact_inspect,
            artifact::artifact_publish,
            artifact::artifact_cancel,
            artifact::artifact_list,
            artifact::artifact_track,
            artifact::artifact_scan,
            artifact::artifact_restore,
            artifact::artifact_version_open,
            artifact::artifact_forget,
            // sign-in to Codex: desktop only, never in web/dispatch.rs.
            codex_login::codex_account,
            codex_login::codex_login,
            codex_login::codex_login_cancel,
            // terminal
            terminal::terminal_host_info,
            terminal::terminal_shells,
            terminal::terminal_open,
            terminal::terminal_input_mode,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            // usage and cost (ticket #7)
            usage_cost::usage_summary,
            usage_cost::usage_session_total,
            tasks::tasks_list,
            tasks::tasks_add,
            tasks::tasks_update,
            tasks::tasks_set_done,
            tasks::tasks_remove,
            tasks::tasks_restore,
            tasks::tasks_claim_due,
            // metrics
            metrics::app_metrics,
            metrics::performance_diagnostics,
            metrics::performance_diagnostics_enabled,
            metrics::performance_diagnostics_set_enabled,
            // web access
            web::web_access_start,
            web::web_access_stop,
            web::web_access_status,
            web::web_access_bind_options,
            web::web_access_rotate_token,
            // MCP server: desktop only, never in web/dispatch.rs.
            mcp_server::mcp_server_status,
            mcp_server::mcp_server_set_enabled,
            mcp_server::mcp_server_rotate_token,
            mcp_server::mcp_server_reply,
            // dsh host + managed-CLI lifecycle
            dsh_host_status,
            dsh_host_start,
            dsh_host_stop,
            cli_lifecycle::cli_version_status,
            cli_lifecycle::cli_update_plan,
            cli_lifecycle::cli_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                // A login shell still running (hung rc file) dies with the app,
                // and a CLI spawn still waiting for its PATH stops waiting.
                thock_core::process::login_path::cancel();
                mcp::login::cancel_all();
                // On macOS, an idle ⌘Q / Dock quit skips the window's CloseRequested /
                // Destroyed (see quit_guard.rs) and only reaches here: persist the last
                // window change as a fallback. Other platforms already flushed on window
                // close; writing the same snapshot again here is harmless.
                window_state::flush();
                if let Some(artifact) = app.try_state::<artifact::ArtifactState>() {
                    artifact.0.kill_all();
                }
                if let Some(codex) = app.try_state::<codex_login::CodexLoginState>() {
                    codex.0.kill_all();
                }
                if let Some(metrics) = app.try_state::<metrics::MetricsState>() {
                    metrics.stop();
                }
            }
        });
}
/// Stop every process this app started (engine runs, DSH/opencode/omp
/// daemons, the local model server, artifact servers, terminals). Run when the main window is
/// destroyed and before an update restarts the app.
pub(crate) fn reap_children<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    mcp::login::cancel_all();
    if let Some(state) = app.try_state::<engine::EngineHostState>() {
        state.processes.kill_all();
        state.dsh_host.kill_spawned();
        state.opencode_server.kill_spawned();
        state.omp_daemon.kill_spawned();
        state.local_server.kill_spawned();
    }
    if let Some(artifact) = app.try_state::<artifact::ArtifactState>() {
        artifact.0.kill_all();
    }
    if let Some(codex) = app.try_state::<codex_login::CodexLoginState>() {
        codex.0.kill_all();
    }
    if let Some(terminal) = app.try_state::<terminal::TerminalState>() {
        tauri::async_runtime::block_on(terminal::kill_all(&terminal.terminals));
    }
}

/// Restore decision for the main window, applied when it is shown.
type RevealPlan = (window_state::Resolution, Option<window_state::SavedState>);

/// How long the main window may stay hidden waiting for the page to load.
const REVEAL_FALLBACK: std::time::Duration = std::time::Duration::from_secs(3);

fn reveal_main_window(window: &tauri::WebviewWindow, (resolution, saved): RevealPlan) {
    if let Err(error) = window_state::show_and_track(window, &resolution, saved) {
        eprintln!("[window] restore failed, showing default window: {error}");
        let _ = window.show();
    }
}

// ==================== Comandi dei crate motore: PI / OMP ====================
// thock-engine-pi non dipende da tauri né dall'host: qui i comandi delle
// credenziali e di models.json, e l'invalidazione del catalogo dei modelli
// (engine::models) dopo una scrittura delle credenziali.

#[tauri::command]
fn pi_family_auth_list(engine: String) -> Result<crate::engine::pi_family_auth::AuthListResult, String> {
    crate::engine::pi_family_auth::pi_family_auth_list(engine)
}

#[tauri::command]
fn pi_family_auth_set_api_key(engine: String, provider_id: String, key: String) -> Result<(), String> {
    crate::engine::pi_family_auth::pi_family_auth_set_api_key(engine.clone(), provider_id, key)?;
    // Credentials decide which providers' models the CLI lists.
    crate::engine::models::invalidate_local_catalog(&engine);
    Ok(())
}

#[tauri::command]
fn pi_family_auth_delete_credential(engine: String, provider_id: String) -> Result<(), String> {
    crate::engine::pi_family_auth::pi_family_auth_delete_credential(engine.clone(), provider_id)?;
    crate::engine::models::invalidate_local_catalog(&engine);
    Ok(())
}

#[tauri::command]
fn pi_family_models_config_read(
    engine: String,
) -> Result<crate::engine::pi_family_auth::ModelsConfigReadResult, String> {
    crate::engine::pi_family_auth::pi_family_models_config_read(engine)
}

#[tauri::command]
fn pi_family_models_config_write(engine: String, text: String) -> Result<(), String> {
    crate::engine::pi_family_auth::pi_family_models_config_write(engine, text)
}

// ==================== Comandi dei crate motore: host DSH ====================
// thock-engine-dsh non conosce lo stato dei motori né cli_lifecycle: qui lo stato
// dell'host e la sonda della versione del CLI `dsh`.

async fn probe_dsh_cli(bin: String) -> dsh_host::CliVersion {
    let probe = cli_lifecycle::probe_local_version(&bin).await;
    dsh_host::CliVersion {
        installed: probe.installed,
        version: probe.version,
    }
}

#[tauri::command]
async fn dsh_host_status(state: tauri::State<'_, engine::EngineHostState>) -> Result<dsh_host::DshHostStatus, String> {
    dsh_host::dsh_host_status(&state.dsh_host, probe_dsh_cli).await
}

#[tauri::command]
async fn dsh_host_start(state: tauri::State<'_, engine::EngineHostState>) -> Result<dsh_host::DshHostStatus, String> {
    dsh_host::dsh_host_start(&state.dsh_host, probe_dsh_cli).await
}

#[tauri::command]
async fn dsh_host_stop(state: tauri::State<'_, engine::EngineHostState>) -> Result<dsh_host::OkResult, String> {
    dsh_host::dsh_host_stop(&state.dsh_host).await
}
