//! The desktop companion's own window: transparent, without a frame, always
//! on top, never focused. It exists only while the companion is on; the main
//! window decides what it shows and when (`packages/pet`, CompanionRuntime).
//!
//! The window is larger than the companion, to leave room for a jump and for
//! the card beside it. Everything else must let clicks through:
//!
//! - Linux: the window takes input only inside the areas the page reports
//!   (`companion_set_hit_areas`), through GTK's input shape. No polling, and
//!   it works on Wayland too, where nobody may ask where the pointer is.
//! - Windows and macOS have no such shape: while the window is visible the
//!   pointer position is compared with the same areas. That is a plain read,
//!   it needs no permission and stops with the window.
//!
//! On Wayland a window neither knows nor chooses its place, and a hidden one
//! loses it: there it stays open and empty instead of hiding, and nothing is
//! saved. "Always on top" is also up to the compositor.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

use crate::settings::{
    persist_settings_committed, read_settings, settings_write_lock, CompanionPosition,
    CompanionSettings,
};

pub const LABEL: &str = "companion";

/// From the bottom of the window to the feet, before the size applies. Same
/// numbers as `stageOf` in packages/pet (overlay-layout.ts).
const GROUND: f64 = 28.0;
const SCENE_HEIGHT: f64 = 380.0;
const HALF_BODY: f64 = 108.0;
const CARD_WIDTH: f64 = 312.0;
/// The tallest body, its buddy and the longest card above them.
const BODY_HEIGHT: f64 = 240.0;
const CARD_HEIGHT: f64 = 210.0;

/// A page reports the body and the card; anything longer is a mistake.
const MAX_AREAS: usize = 4;

fn size_factor(size: &str) -> f64 {
    match size {
        "small" => 0.72,
        "large" => 1.25,
        _ => 1.0,
    }
}

/// Logical size of the window for a size choice.
fn window_size(size: &str) -> (f64, f64) {
    let z = size_factor(size);
    (
        (2.0 * (HALF_BODY * z + CARD_WIDTH)).round(),
        (SCENE_HEIGHT * z).max(BODY_HEIGHT * z + CARD_HEIGHT).round(),
    )
}

/// From the window's top left corner to the feet, in physical pixels.
fn feet_offset(size: &str, scale: f64) -> (f64, f64) {
    let (width, height) = window_size(size);
    (width / 2.0 * scale, (height - GROUND * size_factor(size)) * scale)
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Screen {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    scale: f64,
}

impl Screen {
    fn holds(&self, x: f64, y: f64) -> bool {
        x >= self.left && x <= self.right && y >= self.top && y <= self.bottom
    }

    fn new(position: PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>, scale: f64) -> Self {
        let (left, top) = (f64::from(position.x), f64::from(position.y));
        Self {
            left,
            top,
            right: left + f64::from(size.width),
            bottom: top + f64::from(size.height),
            scale,
        }
    }

    fn whole(monitor: &tauri::Monitor) -> Self {
        Self::new(*monitor.position(), *monitor.size(), monitor.scale_factor())
    }

    /// Without the system's own bars.
    fn free(monitor: &tauri::Monitor) -> Self {
        let area = monitor.work_area();
        Self::new(area.position, area.size, monitor.scale_factor())
    }
}

/// Where the feet go: the saved place while a connected screen still holds it
/// (a transparent window off screen could never be found again), else the
/// bottom right corner of the main screen.
fn feet_on(screens: &[Screen], main: Screen, saved: Option<CompanionPosition>) -> (Screen, f64, f64) {
    if let Some(place) = saved {
        if let Some(screen) = screens.iter().find(|screen| screen.holds(place.x, place.y)) {
            return (*screen, place.x, place.y);
        }
    }
    (main, main.right - 130.0 * main.scale, main.bottom - 24.0 * main.scale)
}

/// Where the companion stands on its screen, for the side its card opens on.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionPlace {
    /// Room on each side of the feet, in logical pixels.
    pub left: f64,
    pub right: f64,
}

/// An area of the window that takes clicks, in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct HitArea {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl HitArea {
    fn is_sound(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite() && value.abs() < 10_000.0)
            && self.width > 0.0
            && self.height > 0.0
    }

    #[cfg(any(not(target_os = "linux"), test))]
    fn holds(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

/// Answered once at startup, on the main thread: GDK may not be asked elsewhere.
static WAYLAND: OnceLock<bool> = OnceLock::new();
static SHOWN: AtomicBool = AtomicBool::new(false);
static AREAS: Mutex<Vec<HitArea>> = Mutex::new(Vec::new());
/// Creating, resizing and destroying the window never overlap.
static WINDOW_LOCK: Mutex<()> = Mutex::new(());

fn on_wayland() -> bool {
    WAYLAND.get().copied().unwrap_or(false)
}

/// Opens the window at startup if the companion is on. Main thread only.
pub fn init(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    {
        use gtk::gdk::prelude::DisplayExtManual;
        let display = gtk::gdk::Display::default();
        let _ = WAYLAND.set(display.is_some_and(|display| display.backend().is_wayland()));
    }
    let Ok(settings) = read_settings() else { return };
    if let Err(error) = apply(app, &settings.companion) {
        eprintln!("[companion] startup failed: {error}");
    }
}

/// Makes the window match the settings: there or not, and how large.
fn apply(app: &AppHandle, settings: &CompanionSettings) -> Result<(), String> {
    let _guard = WINDOW_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let open = app.get_webview_window(LABEL);
    match (settings.enabled, open) {
        (false, None) => Ok(()),
        (false, Some(window)) => {
            SHOWN.store(false, Ordering::SeqCst);
            window.destroy().map_err(|e| format!("close the companion window: {e}"))
        }
        (true, None) => create(app, settings),
        (true, Some(window)) => fit(&window, settings),
    }
}

/// Built hidden: the page shows it once it has something to draw.
fn create(app: &AppHandle, settings: &CompanionSettings) -> Result<(), String> {
    if let Ok(mut areas) = AREAS.lock() {
        areas.clear();
    }
    SHOWN.store(false, Ordering::SeqCst);
    let (width, height) = window_size(&settings.size);
    let window = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::App("index.html".into()))
        // Set before the page's own scripts run: with an eval after the build
        // it could boot the whole app for a moment, listeners included.
        .initialization_script("window.location.hash = '#/companion';")
        .title("Kitsubi Companion")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .focusable(false)
        .inner_size(width, height)
        .visible(false)
        .build()
        .map_err(|e| format!("create the companion window: {e}"))?;
    #[cfg(not(target_os = "linux"))]
    window
        .set_ignore_cursor_events(true)
        .map_err(|e| format!("let clicks through the companion window: {e}"))?;
    fit(&window, settings)
}

fn fit(window: &WebviewWindow, settings: &CompanionSettings) -> Result<(), String> {
    let (width, height) = window_size(&settings.size);
    #[cfg(target_os = "linux")]
    {
        let target = window.clone();
        window
            .run_on_main_thread(move || {
                use gtk::prelude::{GtkWindowExt, WidgetExt};
                let Ok(widget) = target.gtk_window() else { return };
                // A window that cannot be resized by hand takes its size from here.
                widget.set_size_request(width as i32, height as i32);
                widget.resize(width as i32, height as i32);
                widget.input_shape_combine_region(Some(&input_region()));
            })
            .map_err(|e| format!("resize the companion window: {e}"))?;
        if on_wayland() {
            return Ok(());
        }
    }
    let Some((screen, x, y)) = feet_place(window, settings.position) else {
        return Ok(());
    };
    #[cfg(not(target_os = "linux"))]
    window
        .set_size(tauri::PhysicalSize::new(
            (width * screen.scale).round() as u32,
            (height * screen.scale).round() as u32,
        ))
        .map_err(|e| format!("resize the companion window: {e}"))?;
    let (dx, dy) = feet_offset(&settings.size, screen.scale);
    window
        .set_position(PhysicalPosition::new((x - dx).round() as i32, (y - dy).round() as i32))
        .map_err(|e| format!("place the companion window: {e}"))
}

fn screens_of(window: &WebviewWindow) -> Vec<Screen> {
    window
        .available_monitors()
        .map(|monitors| monitors.iter().map(Screen::whole).collect())
        .unwrap_or_default()
}

fn feet_place(window: &WebviewWindow, saved: Option<CompanionPosition>) -> Option<(Screen, f64, f64)> {
    let screens = screens_of(window);
    let main = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| Screen::free(&monitor))
        .or_else(|| screens.first().copied())?;
    Some(feet_on(&screens, main, saved))
}

#[cfg(target_os = "linux")]
fn input_region() -> gtk::cairo::Region {
    let areas = AREAS.lock().map(|areas| areas.clone()).unwrap_or_default();
    let rectangles: Vec<gtk::cairo::RectangleInt> = areas
        .iter()
        .map(|area| {
            gtk::cairo::RectangleInt::new(
                area.x.floor() as i32,
                area.y.floor() as i32,
                area.width.ceil() as i32,
                area.height.ceil() as i32,
            )
        })
        .collect();
    gtk::cairo::Region::create_rectangles(&rectangles)
}

/// Desktop pointer position in physical pixels.
#[cfg(windows)]
fn pointer(_window: &WebviewWindow) -> Option<(f64, f64)> {
    let mut point = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point).ok()? };
    Some((f64::from(point.x), f64::from(point.y)))
}

/// macOS answers in points from the bottom of the main screen; tao's window
/// positions are points from its top, times the window's scale.
#[cfg(target_os = "macos")]
fn pointer(window: &WebviewWindow) -> Option<(f64, f64)> {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        fn CGDisplayPixelsHigh(display: u32) -> usize;
    }
    let point = objc2_app_kit::NSEvent::mouseLocation();
    let height = unsafe { CGDisplayPixelsHigh(CGMainDisplayID()) } as f64;
    let scale = window.scale_factor().ok()?;
    Some((point.x * scale, (height - point.y) * scale))
}

#[cfg(not(target_os = "linux"))]
fn pointer_over(window: &WebviewWindow) -> Option<bool> {
    let origin = window.outer_position().ok()?;
    let scale = window.scale_factor().ok()?;
    let (x, y) = pointer(window)?;
    let (x, y) = ((x - f64::from(origin.x)) / scale, (y - f64::from(origin.y)) / scale);
    let areas = AREAS.lock().ok()?;
    Some(areas.iter().any(|area| area.holds(x, y)))
}

/// Lets clicks reach the companion while the pointer is over it. Runs only
/// while the window is visible.
#[cfg(not(target_os = "linux"))]
fn watch_pointer(window: WebviewWindow) {
    static WATCHING: AtomicBool = AtomicBool::new(false);
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let app = window.app_handle().clone();
        drop(window);
        let mut over = None;
        while SHOWN.load(Ordering::SeqCst) {
            let Some(window) = app.get_webview_window(LABEL) else { break };
            let now = pointer_over(&window).unwrap_or(false);
            if over != Some(now) {
                match window.set_ignore_cursor_events(!now) {
                    Ok(()) => over = Some(now),
                    Err(error) => eprintln!("[companion] click-through failed: {error}"),
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(33)).await;
        }
        WATCHING.store(false, Ordering::SeqCst);
        // Shown again while this was stopping: the new call saw it still running.
        if SHOWN.load(Ordering::SeqCst) {
            if let Some(window) = app.get_webview_window(LABEL) {
                watch_pointer(window);
            }
        }
    });
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct CompanionPatch {
    enabled: Option<bool>,
    selected: Option<String>,
    when: Option<String>,
    answer: Option<bool>,
    size: Option<String>,
    motion: Option<String>,
}

impl CompanionPatch {
    fn apply_to(self, settings: &mut CompanionSettings) {
        fn set<T>(target: &mut T, value: Option<T>) {
            if let Some(value) = value {
                *target = value;
            }
        }
        set(&mut settings.enabled, self.enabled);
        set(&mut settings.selected, self.selected);
        set(&mut settings.when, self.when);
        set(&mut settings.answer, self.answer);
        set(&mut settings.size, self.size);
        set(&mut settings.motion, self.motion);
    }
}

fn write(change: impl FnOnce(&mut CompanionSettings)) -> Result<CompanionSettings, String> {
    let _guard = settings_write_lock();
    let mut settings = read_settings()?;
    change(&mut settings.companion);
    // A warning is about some other field; ours is on disk by then.
    if let Some(warning) = persist_settings_committed(&mut settings)? {
        eprintln!("[companion] settings saved with a warning: {warning}");
    }
    Ok(settings.companion)
}

/// Saves what changed and applies it to the window at once. Off the main
/// thread: building a window inside a synchronous command deadlocks on Windows.
#[tauri::command(async)]
pub fn companion_update(app: AppHandle, patch: CompanionPatch) -> Result<CompanionSettings, String> {
    let window_changes = patch.enabled.is_some() || patch.size.is_some();
    let settings = write(|settings| patch.apply_to(settings))?;
    let _ = app.emit("settings://changed", ());
    if window_changes {
        apply(&app, &settings)?;
    }
    Ok(settings)
}

fn window_of(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(LABEL).ok_or_else(|| "the companion is off".to_string())
}

#[tauri::command(async)]
pub fn companion_set_shown(app: AppHandle, shown: bool) -> Result<(), String> {
    let _guard = WINDOW_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let window = window_of(&app)?;
    if SHOWN.swap(shown, Ordering::SeqCst) == shown {
        return Ok(());
    }
    if !shown {
        if on_wayland() {
            return Ok(()); // The page is empty now, see the module note.
        }
        return window.hide().map_err(|e| format!("hide the companion: {e}"));
    }
    window.show().map_err(|e| format!("show the companion: {e}"))?;
    // Some window managers place a window anew each time it is shown.
    fit(&window, &read_settings()?.companion)?;
    #[cfg(not(target_os = "linux"))]
    watch_pointer(window);
    Ok(())
}

#[tauri::command(async)]
pub fn companion_set_hit_areas(app: AppHandle, areas: Vec<HitArea>) -> Result<(), String> {
    if areas.len() > MAX_AREAS || !areas.iter().all(HitArea::is_sound) {
        return Err("invalid companion areas".to_string());
    }
    *AREAS.lock().map_err(|_| "companion areas lock poisoned")? = areas;
    #[cfg(target_os = "linux")]
    {
        let window = window_of(&app)?;
        let target = window.clone();
        window
            .run_on_main_thread(move || {
                use gtk::prelude::WidgetExt;
                if let Ok(widget) = target.gtk_window() {
                    widget.input_shape_combine_region(Some(&input_region()));
                }
            })
            .map_err(|e| format!("shape the companion window: {e}"))?;
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
    Ok(())
}

/// Room around the companion; None where the system does not tell (Wayland).
#[tauri::command(async)]
pub fn companion_place(app: AppHandle) -> Result<Option<CompanionPlace>, String> {
    let settings = read_settings()?.companion;
    Ok(current_feet(&window_of(&app)?, &settings).map(|(place, _)| place))
}

fn current_feet(window: &WebviewWindow, settings: &CompanionSettings) -> Option<(CompanionPlace, CompanionPosition)> {
    if on_wayland() {
        return None;
    }
    let origin = window.outer_position().ok()?;
    let (dx, dy) = feet_offset(&settings.size, window.scale_factor().ok()?);
    let feet = CompanionPosition { x: f64::from(origin.x) + dx, y: f64::from(origin.y) + dy };
    let screen = screens_of(window).into_iter().find(|screen| screen.holds(feet.x, feet.y))?;
    let place = CompanionPlace {
        left: (feet.x - screen.left) / screen.scale,
        right: (screen.right - feet.x) / screen.scale,
    };
    Some((place, feet))
}

/// The user dropped it somewhere: remember the place. Dropped outside every
/// screen it is not saved, so the next start brings it back in view.
#[tauri::command(async)]
pub fn companion_moved(app: AppHandle) -> Result<Option<CompanionPlace>, String> {
    let window = window_of(&app)?;
    let Some((place, feet)) = current_feet(&window, &read_settings()?.companion) else {
        return Ok(None);
    };
    write(|settings| settings.position = Some(feet))?;
    Ok(Some(place))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Screen = Screen { left: 0.0, top: 0.0, right: 1920.0, bottom: 1040.0, scale: 1.0 };
    const SECOND: Screen = Screen { left: 1920.0, top: 0.0, right: 5760.0, bottom: 2160.0, scale: 2.0 };

    #[test]
    fn a_saved_place_is_kept_on_the_screen_that_holds_it() {
        let saved = Some(CompanionPosition { x: 2500.0, y: 1800.0 });
        assert_eq!(feet_on(&[MAIN, SECOND], MAIN, saved), (SECOND, 2500.0, 1800.0));
    }

    #[test]
    fn without_a_reachable_place_it_starts_on_the_main_screen() {
        let unplugged = Some(CompanionPosition { x: 2500.0, y: 1800.0 });
        for saved in [None, unplugged, Some(CompanionPosition { x: -9000.0, y: 10.0 })] {
            let (screen, x, y) = feet_on(&[MAIN], MAIN, saved);
            assert_eq!(screen, MAIN);
            assert!(MAIN.holds(x, y));
        }
    }

    #[test]
    fn the_feet_stay_inside_the_window_at_every_size() {
        for size in ["small", "medium", "large", "unknown"] {
            let (width, height) = window_size(size);
            let (x, y) = feet_offset(size, 1.0);
            assert_eq!(x, width / 2.0);
            assert!(y > 0.0 && y < height);
            assert_eq!(feet_offset(size, 2.0), (x * 2.0, y * 2.0));
        }
    }

    #[test]
    fn areas_are_checked_before_they_shape_the_window() {
        let area = HitArea { x: 10.0, y: 20.0, width: 30.0, height: 40.0 };
        assert!(area.is_sound());
        assert!(area.holds(10.0, 59.9));
        assert!(!area.holds(40.0, 30.0));
        assert!(!HitArea { width: 0.0, ..area }.is_sound());
        assert!(!HitArea { x: f64::NAN, ..area }.is_sound());
        assert!(!HitArea { height: 1e9, ..area }.is_sound());
    }

    #[test]
    fn a_patch_changes_only_what_it_names() {
        let patch: CompanionPatch = serde_json::from_str(r#"{"when":"always","answer":false}"#).unwrap();
        let mut settings = CompanionSettings::default();
        patch.apply_to(&mut settings);
        assert_eq!(
            settings,
            CompanionSettings { when: "always".into(), answer: false, ..CompanionSettings::default() }
        );
        assert!(serde_json::from_str::<CompanionPatch>(r#"{"position":{"x":1,"y":2}}"#).is_err());
    }
}
