//! Kitsubi in the computer's own bar: the menu bar on macOS, the notification area
//! on Windows, the StatusNotifier area on Linux (GNOME through its extension,
//! KDE, the bars of tiling desktops). One icon that opens a small window with
//! the tasks. Off until the user adds it; the main window decides (packages/
//! workbench, features/tray) and passes the menu's words, already translated.
//!
//! - macOS and Windows: a click opens the window next to the icon.
//! - Linux: a click always opens the menu, the icon reports nothing else, and
//!   on Wayland a window cannot choose its place: the menu opens the window at
//!   the centre of the screen.
//!
//! The icon lives as long as the app. Desktop only: not in web/dispatch.rs.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Deserialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, Rect, WebviewWindow};

/// The window with the tasks: page `#/tasks`, capabilities/tasks.json.
pub const LABEL: &str = "tasks";

const ICON_ID: &str = "kitsubi";
const OPEN_TASKS: &str = "tasks";
const OPEN_APP: &str = "app";

const WIDTH: f64 = 404.0;
const HEIGHT: f64 = 560.0;

/// A click on the icon first takes the focus from the window, which closes it:
/// that same click must not open it again.
const SAME_CLICK: Duration = Duration::from_millis(300);
static HIDDEN_AT: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Debug, Deserialize)]
pub struct TrayLabels {
    tasks: String,
    app: String,
}

/// Whether this desktop has a place for the icon.
#[tauri::command(async)]
pub fn tray_available() -> bool {
    platform::available()
}

/// Adds the icon, or renames its menu if it is there. Not async: it must run on
/// the main thread, like every change to a native menu.
#[tauri::command]
pub fn tray_show(app: AppHandle, labels: TrayLabels) -> Result<(), String> {
    let menu = menu(&app, &labels).map_err(|e| e.to_string())?;
    if let Some(icon) = app.tray_by_id(ICON_ID) {
        return icon.set_menu(Some(menu)).map_err(|e| e.to_string());
    }
    // On Linux a missing appindicator library is a panic in its binding.
    catch_unwind(AssertUnwindSafe(|| add_icon(&app, &menu)))
        .map_err(|_| "the system library for the icon is missing".to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tray_hide(app: AppHandle) {
    app.remove_tray_by_id(ICON_ID);
    destroy_window(&app);
}

#[tauri::command(async)]
pub fn tasks_window_hide(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    *HIDDEN_AT.lock() = Some(Instant::now());
    window.hide().map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn main_window_show(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("no main window")?;
    window
        .unminimize()
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus())
        .map_err(|e| e.to_string())
}

/// With the main window gone nothing else may keep the app running.
pub fn destroy_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

fn menu(app: &AppHandle, labels: &TrayLabels) -> tauri::Result<Menu<tauri::Wry>> {
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, OPEN_TASKS, &labels.tasks, true, None::<&str>)?,
            &MenuItem::with_id(app, OPEN_APP, &labels.app, true, None::<&str>)?,
        ],
    )
}

fn add_icon(app: &AppHandle, menu: &Menu<tauri::Wry>) -> tauri::Result<()> {
    TrayIconBuilder::with_id(ICON_ID)
        .icon(platform::ICON)
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("Kitsubi")
        .menu(menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_TASKS => in_background(app, |app| open(app, None)),
            OPEN_APP => in_background(app, |app| main_window_show(app.clone())),
            _ => {}
        })
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                in_background(icon.app_handle(), move |app| toggle(app, rect));
            }
        })
        .build(app)
        .map(|_| ())
}

/// Building a window inside an event handler deadlocks on Windows.
fn in_background(app: &AppHandle, work: impl FnOnce(&AppHandle) -> Result<(), String> + Send + 'static) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = work(&app) {
            eprintln!("[tray] {error}");
        }
    });
}

fn toggle(app: &AppHandle, icon: Rect) -> Result<(), String> {
    let shown = app
        .get_webview_window(LABEL)
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    if shown {
        return tasks_window_hide(app.clone());
    }
    if HIDDEN_AT.lock().is_some_and(|at| at.elapsed() < SAME_CLICK) {
        return Ok(());
    }
    open(app, Some(icon))
}

fn open(app: &AppHandle, icon: Option<Rect>) -> Result<(), String> {
    let window = match app.get_webview_window(LABEL) {
        Some(window) => window,
        None => create(app)?,
    };
    match icon.and_then(|icon| beside(&window, icon)) {
        Some(place) => window.set_position(place),
        None => window.center(),
    }
    .and_then(|()| window.show())
    .and_then(|()| window.set_focus())
    .map_err(|e| format!("show the tasks window: {e}"))
}

/// Built hidden at the first use, then kept: opening it again is immediate.
fn create(app: &AppHandle) -> Result<WebviewWindow, String> {
    tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::App("index.html".into()))
        // Before the page's own scripts: it must never boot the whole app.
        .initialization_script("window.location.hash = '#/tasks';")
        .title("Kitsubi")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .inner_size(WIDTH, HEIGHT)
        .visible(false)
        .build()
        .map_err(|e| format!("create the tasks window: {e}"))
}

/// Physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Area {
    fn center(&self) -> (f64, f64) {
        (self.x + self.width / 2.0, self.y + self.height / 2.0)
    }

    fn holds(&self, (x, y): (f64, f64)) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

/// Top left corner of a window of `size` beside the icon: centred on it, on the
/// side where the screen is, and never out of the free part of the screen.
fn place(icon: Area, size: (f64, f64), screen: Area, free: Area) -> (f64, f64) {
    let (center, middle) = (icon.center(), screen.center());
    let y = if center.1 < middle.1 { icon.y + icon.height } else { icon.y - size.1 };
    let within = |value: f64, start: f64, room: f64| value.min(start + room).max(start);
    (
        within(center.0 - size.0 / 2.0, free.x, free.width - size.0),
        within(y, free.y, free.height - size.1),
    )
}

/// None when the icon is on no known screen.
fn beside(window: &WebviewWindow, icon: Rect) -> Option<PhysicalPosition<i32>> {
    window.available_monitors().ok()?.iter().find_map(|monitor| {
        let scale = monitor.scale_factor();
        let (at, size) = (icon.position.to_physical::<f64>(scale), icon.size.to_physical::<f64>(scale));
        let icon = Area { x: at.x, y: at.y, width: size.width, height: size.height };
        let screen = area(*monitor.position(), *monitor.size());
        if !screen.holds(icon.center()) {
            return None;
        }
        let free = monitor.work_area();
        let (x, y) = place(icon, (WIDTH * scale, HEIGHT * scale), screen, area(free.position, free.size));
        Some(PhysicalPosition::new(x.round() as i32, y.round() as i32))
    })
}

fn area(at: PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>) -> Area {
    Area {
        x: at.x.into(),
        y: at.y.into(),
        width: size.width.into(),
        height: size.height.into(),
    }
}

#[cfg(target_os = "macos")]
mod platform {
    /// Black on nothing: the menu bar colours it itself.
    pub const ICON: tauri::image::Image<'_> = tauri::include_image!("icons/tray-template.png");

    pub fn available() -> bool {
        true
    }
}

#[cfg(windows)]
mod platform {
    pub const ICON: tauri::image::Image<'_> = tauri::include_image!("icons/tray.png");

    pub fn available() -> bool {
        true
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use gtk::gio::{bus_get_sync, BusType, Cancellable, DBusCallFlags};
    use gtk::glib::prelude::ToVariant;

    /// On its own dark ground: bars are light or dark and do not say which.
    pub const ICON: tauri::image::Image<'_> = tauri::include_image!("icons/tray.png");

    /// Whoever draws these icons owns this name.
    const WATCHER: &str = "org.kde.StatusNotifierWatcher";
    const TIMEOUT_MS: i32 = 2000;

    pub fn available() -> bool {
        let Ok(bus) = bus_get_sync(BusType::Session, Cancellable::NONE) else {
            return false;
        };
        bus.call_sync(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            "org.freedesktop.DBus",
            "NameHasOwner",
            Some(&(WATCHER,).to_variant()),
            None,
            DBusCallFlags::NONE,
            TIMEOUT_MS,
            Cancellable::NONE,
        )
        .ok()
        .and_then(|reply| reply.get::<(bool,)>())
        .is_some_and(|(owned,)| owned)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
    const SIZE: (f64, f64) = (400.0, 560.0);

    fn icon(x: f64, y: f64) -> Area {
        Area { x, y, width: 24.0, height: 24.0 }
    }

    #[test]
    fn opens_under_an_icon_at_the_top_and_over_one_at_the_bottom() {
        let under_bar = Area { y: 24.0, height: 1056.0, ..SCREEN };
        assert_eq!(place(icon(1000.0, 0.0), SIZE, SCREEN, under_bar), (812.0, 24.0));
        let over_bar = Area { height: 1040.0, ..SCREEN };
        assert_eq!(place(icon(1000.0, 1048.0), SIZE, SCREEN, over_bar), (812.0, 480.0));
    }

    #[test]
    fn stays_on_the_screen_of_the_icon() {
        let second = Area { x: 1920.0, ..SCREEN };
        for x in [1920.0, 2500.0, 3816.0] {
            for y in [0.0, 1056.0] {
                let (left, top) = place(icon(x, y), SIZE, second, second);
                assert!(left >= 1920.0 && left + SIZE.0 <= 3840.0, "{x} {left}");
                assert!(top >= 0.0 && top + SIZE.1 <= 1080.0, "{y} {top}");
            }
        }
    }

    #[test]
    fn a_window_larger_than_the_screen_keeps_its_top_left_corner() {
        let small = Area { width: 300.0, height: 200.0, ..SCREEN };
        assert_eq!(place(icon(100.0, 0.0), SIZE, small, small), (0.0, 0.0));
    }
}
