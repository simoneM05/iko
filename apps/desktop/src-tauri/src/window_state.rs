//! Main window geometry and state persistence (upstream issue #1381).
//!
//! Window size/position/maximized/fullscreen were lost on exit, and reopening always fell
//! back to the hardcoded 1400×900 and a system-chosen position. Here a separate
//! `window-state.json` remembers this state, decoupled from `settings.json`: window
//! geometry changes several times per second while dragging, and settings.json writes
//! are a globally serialized read-modify-write; mixing the two raises the risk of lost fields.
//!
//! Four key semantics:
//! - **Maximized/fullscreen never overwrite normal geometry**: when maximized, `inner_size()`
//!   returns the screen size; saving it as the normal size means the user can never get back
//!   to the original window size;
//! - **Out of bounds means discard**: the saved rect must intersect some monitor's work area
//!   enough, otherwise that secondary monitor is gone (or resolution/scale changed), and the
//!   default centered window is restored;
//! - **Coordinate units follow the platform**: Windows/Linux store physical pixels, macOS
//!   stores logical points (see [`LOGICAL_UNITS`]), so the window and every monitor are
//!   compared and placed in the same coordinate space;
//! - **Throttled disk writes**: Resized/Moved only update the in-memory snapshot, written
//!   500 ms after the last change, flushed immediately on exit. Writes reuse
//!   `settings::atomic_write`, so a crash never leaves half-written JSON.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize, WebviewWindow};

/// Default window size (logical pixels), matching the initial value at window creation.
const DEFAULT_WIDTH: f64 = 1400.0;
const DEFAULT_HEIGHT: f64 = 900.0;
/// Kept in sync with `min_inner_size` at window creation.
const MIN_WIDTH: f64 = 900.0;
const MIN_HEIGHT: f64 = 600.0;
/// Wait this long after the last geometry change before writing, to avoid frequent writes while dragging.
const DEBOUNCE: Duration = Duration::from_millis(500);
/// Minimum intersection between the window rect and a monitor work area: at least this many
/// physical pixels in width and height, and an area ratio of at least 20%. Below the threshold
/// the monitor is considered unavailable (secondary unplugged, resolution/scale changed).
const MIN_INTERSECT_PX: i64 = 120;
const MIN_INTERSECT_RATIO: f64 = 0.2;
/// Clearly unreasonable stored records (beyond monitor size limits) are treated as corrupt.
const MAX_DIMENSION: u32 = 20_000;

/// Coordinate unit used for recording, validation and placement: logical points on macOS,
/// physical pixels elsewhere.
///
/// Physical pixels on Windows (per-monitor DPI aware) and Linux form one unified virtual
/// screen space, so the window and monitors can be compared directly. macOS is different: tao
/// converts points to physical pixels using the factor of the screen the window is currently
/// on, and each monitor uses its own factor. With a Retina built-in display (2x) plus a regular
/// external display (1x), the same physical coordinate means different places on each: restoring
/// in physical pixels divides a window on the external display by the built-in factor, so it
/// lands on the built-in display at half size. macOS global coordinates are in points anyway,
/// so there we always store logical points.
const LOGICAL_UNITS: bool = cfg!(target_os = "macos");

/// Coordinate rect (units: see [`LOGICAL_UNITS`]), plain data so unit tests need no real window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Rect {
    fn right(&self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }
    fn bottom(&self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }
    fn area(&self) -> f64 {
        f64::from(self.width) * f64::from(self.height)
    }
    /// `(width overlap, height overlap)`, both non-negative.
    fn intersection(&self, other: &Rect) -> (i64, i64) {
        let w = self.right().min(other.right()) - i64::from(self.x).max(i64::from(other.x));
        let h = self.bottom().min(other.bottom()) - i64::from(self.y).max(i64::from(other.y));
        (w.max(0), h.max(0))
    }
}

/// A monitor's work area plus the "logical pixel -> coordinate unit" factor: in physical
/// pixel coordinates it is that monitor's own scale factor, in logical point coordinates always 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Display {
    pub area: Rect,
    pub scale: f64,
}

/// Scale factor fallback: treat missing or abnormal values as 1, avoiding division by zero and NaN.
fn valid_scale(scale_factor: f64) -> f64 {
    if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    }
}

/// Physical pixel rect reported by tauri -> the coordinate unit used for records.
///
/// When `logical` is true, divide by `scale_factor` back to logical points: on macOS tauri
/// multiplies points into physical pixels with that same factor (the window uses its own
/// screen's, a monitor uses its own).
fn to_record_units(rect: Rect, scale_factor: f64, logical: bool) -> Rect {
    if !logical {
        return rect;
    }
    let scale = valid_scale(scale_factor);
    let points = |value: f64| (value / scale).round();
    Rect {
        x: points(f64::from(rect.x)) as i32,
        y: points(f64::from(rect.y)) as i32,
        width: points(f64::from(rect.width)) as u32,
        height: points(f64::from(rect.height)) as u32,
    }
}

/// Builds a [`Display`] from tauri's monitor work area (physical pixels) and that screen's scale factor.
fn display_from(work_area: Rect, scale_factor: f64, logical: bool) -> Display {
    Display {
        area: to_record_units(work_area, scale_factor, logical),
        scale: if logical {
            1.0
        } else {
            valid_scale(scale_factor)
        },
    }
}

/// Persisted content. Size is `inner_size()`, position is `outer_position()`; units: see
/// [`LOGICAL_UNITS`] (logical points on macOS, physical pixels elsewhere).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedState {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    /// Diagnostics only (basis for converting physical pixels to logical size across DPI monitors).
    #[serde(default)]
    pub scale_factor: f64,
    #[serde(default)]
    pub maximized: bool,
    #[serde(default)]
    pub fullscreen: bool,
}

impl SavedState {
    fn geometry(&self) -> Rect {
        Rect {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }

    /// Structurally looks like a usable record: size within a sane range, position not clearly overflowing.
    fn is_plausible(&self) -> bool {
        self.width >= 1
            && self.height >= 1
            && self.width <= MAX_DIMENSION
            && self.height <= MAX_DIMENSION
            && self.x.abs() < MAX_DIMENSION as i32
            && self.y.abs() < MAX_DIMENSION as i32
    }
}

/// How to place the window at startup.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Placement {
    /// A usable record exists: apply the saved geometry.
    Restore(Rect),
    /// No record / corrupt record / record on a monitor that no longer exists: default size,
    /// centered in the work area of the primary monitor (displays[0]). Position and size are
    /// computed explicitly rather than letting the system decide where the window goes: system
    /// placement is unreliable with multiple mixed-DPI monitors.
    Default(Rect),
}

/// Restore decision: geometry + two state flags.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Resolution {
    pub placement: Placement,
    pub maximized: bool,
    pub fullscreen: bool,
}

/// Default placement: logical 1400×900 shrunk to fit the primary monitor's work area, centered.
fn default_placement(displays: &[Display]) -> Rect {
    let scale = displays.first().map_or(1.0, |primary| primary.scale).max(1.0);
    let width = (DEFAULT_WIDTH * scale).round() as u32;
    let height = (DEFAULT_HEIGHT * scale).round() as u32;
    let Some(primary) = displays.first().map(|display| display.area) else {
        return Rect { x: 0, y: 0, width, height };
    };
    let width = width.min(primary.width);
    let height = height.min(primary.height);
    Rect {
        x: primary.x + (i64::from(primary.width) - i64::from(width)).max(0) as i32 / 2,
        y: primary.y + (i64::from(primary.height) - i64::from(height)).max(0) as i32 / 2,
        width,
        height,
    }
}

impl Resolution {
    fn fallback(displays: &[Display]) -> Self {
        Self {
            placement: Placement::Default(default_placement(displays)),
            maximized: false,
            fullscreen: false,
        }
    }
}

/// Whether the saved rect intersects some monitor's work area enough. Too small an overlap
/// means that screen is unavailable; restoring there would yield an invisible window that
/// cannot be dragged back.
fn visible_enough(rect: &Rect, displays: &[Display]) -> bool {
    displays.iter().any(|display| {
        let (w, h) = rect.intersection(&display.area);
        if w < MIN_INTERSECT_PX || h < MIN_INTERSECT_PX {
            return false;
        }
        let area = f64::from(w as u32) * f64::from(h as u32);
        area >= rect.area() * MIN_INTERSECT_RATIO
    })
}

/// Clamp the restored size between the target monitor's work area and the minimum size.
///
/// The target monitor is the one with the largest overlap with the rect (`visible_enough`
/// already guarantees at least one has enough). The logical minimum size is converted with
/// **the target monitor's own** factor: after restore the window is on that screen, and the
/// system enforces the minimum size by its DPI. Using the primary monitor's factor would, with
/// mixed DPI, inflate a legitimately small window on the secondary (primary 150%, secondary
/// 100%: 1000×700 on the secondary would be raised to 1350×900). The work area always wins over
/// the minimum size: on a high-DPI screen 900×600 logical can convert to a physical size larger
/// than the screen; then yield to the screen, otherwise the restored window would be bigger than
/// the monitor.
fn clamp_size(rect: Rect, displays: &[Display]) -> Rect {
    let target = displays
        .iter()
        .max_by_key(|display| {
            let (w, h) = rect.intersection(&display.area);
            w.saturating_mul(h)
        })
        .copied();
    let scale = target.map_or(1.0, |display| display.scale).max(1.0);
    let min_w = (MIN_WIDTH * scale).round() as u32;
    let min_h = (MIN_HEIGHT * scale).round() as u32;
    let (max_w, max_h) = target
        .map(|display| (display.area.width, display.area.height))
        .unwrap_or((MAX_DIMENSION, MAX_DIMENSION));
    let clamp_axis = |value: u32, min: u32, max: u32| value.max(min.min(max)).min(max);
    Rect {
        width: clamp_axis(rect.width, min_w, max_w),
        height: clamp_axis(rect.height, min_h, max_h),
        ..rect
    }
}

/// Parse + validate + clamp, producing an applicable decision. Pure function; unit tests feed
/// it synthetic monitors. `displays[0]` is the primary monitor (default placement centers on it).
pub(crate) fn resolve(saved: Option<&SavedState>, displays: &[Display]) -> Resolution {
    let Some(saved) = saved.filter(|state| state.is_plausible()) else {
        return Resolution::fallback(displays);
    };
    if displays.is_empty() || !visible_enough(&saved.geometry(), displays) {
        // Without monitor info, don't risk restoring: better to center by default than put the window somewhere unknown.
        return Resolution::fallback(displays);
    }
    Resolution {
        placement: Placement::Restore(clamp_size(saved.geometry(), displays)),
        maximized: saved.maximized,
        fullscreen: saved.fullscreen,
    }
}

/// Event-driven snapshot update rule.
///
/// While maximized/fullscreen `inner_size()` is the screen size and must not overwrite the
/// normal geometry; the flags themselves are always recorded. Returns the new snapshot (`None`
/// means this event is not worth tracking).
pub(crate) fn state_after_event(
    previous: &SavedState,
    size: (u32, u32),
    position: (i32, i32),
    maximized: bool,
    fullscreen: bool,
    scale_factor: f64,
) -> SavedState {
    let mut next = previous.clone();
    if !maximized && !fullscreen && size.0 > 0 && size.1 > 0 {
        next.width = size.0;
        next.height = size.1;
        next.x = position.0;
        next.y = position.1;
        next.scale_factor = scale_factor;
    }
    next.maximized = maximized;
    next.fullscreen = fullscreen;
    next
}

// ==================== Disk ====================

pub(crate) fn state_path() -> PathBuf {
    crate::paths::app_home().join("window-state.json")
}

fn read_at(path: &Path) -> Option<SavedState> {
    let text = std::fs::read_to_string(path).ok()?;
    match serde_json::from_str::<SavedState>(&text) {
        Ok(state) if state.is_plausible() => Some(state),
        Ok(_) => {
            eprintln!("[window] ignoring implausible window-state.json");
            None
        }
        Err(error) => {
            eprintln!("[window] ignoring unreadable window-state.json: {error}");
            None
        }
    }
}

fn write_at(path: &Path, state: &SavedState) {
    let Ok(json) = serde_json::to_string_pretty(state) else {
        return;
    };
    if let Err(error) = crate::settings::atomic_write(path, &format!("{json}\n")) {
        eprintln!("[window] failed to persist window state: {error}");
    }
}

// ==================== Runtime tracking ====================

struct Tracker {
    window: WebviewWindow,
    path: PathBuf,
    state: SavedState,
    dirty: bool,
    last_change: Instant,
}

static TRACKER: parking_lot::Mutex<Option<Tracker>> = parking_lot::Mutex::new(None);

/// The window's current geometry (content size + outer position, already converted to the
/// record coordinate unit) and scale factor. Returns `None` when the window is already destroyed
/// and geometry cannot be read.
fn measure(window: &WebviewWindow) -> Option<(Rect, f64)> {
    let (Ok(size), Ok(position)) = (window.inner_size(), window.outer_position()) else {
        return None;
    };
    let scale_factor = window.scale_factor().unwrap_or(1.0);
    let physical = Rect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };
    Some((
        to_record_units(physical, scale_factor, LOGICAL_UNITS),
        scale_factor,
    ))
}

/// Place the window in record coordinate units: position first, then size.
///
/// If the size is changed first, the system computes constraints from the old position/old
/// monitor's work area, the window size then gets shrunk and diverges from the record. macOS
/// places in logical points, independent of which screen the window is on and its factor.
fn place(window: &WebviewWindow, rect: Rect) -> Result<(), String> {
    if LOGICAL_UNITS {
        window
            .set_position(LogicalPosition::new(f64::from(rect.x), f64::from(rect.y)))
            .map_err(|e| format!("set window position: {e}"))?;
        window
            .set_size(LogicalSize::new(f64::from(rect.width), f64::from(rect.height)))
            .map_err(|e| format!("set window size: {e}"))
    } else {
        window
            .set_position(PhysicalPosition::new(rect.x, rect.y))
            .map_err(|e| format!("set window position: {e}"))?;
        window
            .set_size(PhysicalSize::new(rect.width, rect.height))
            .map_err(|e| format!("set window size: {e}"))
    }
}

/// Merge the snapshot using the window's **current** state.
///
/// Timing of the read is key: on Windows, when maximizing/restoring the `Resized` event fires
/// before the window flags are updated, so reading `is_maximized()` in the event callback gets
/// false, records the screen size as the normal size, and un-maximizing can no longer return to
/// the original window size. So geometry and flags are always resampled right before writing
/// (after events have been quiet for 500 ms), not at event time.
/// When the window is already destroyed geometry can't be read: returns `None` and the caller
/// keeps the old snapshot. (A flush also runs after `Destroyed`; then `is_maximized()` errors and
/// is treated as false, so sampling as usual would erase the "maximized" flag.)
fn sample(window: &WebviewWindow, previous: &SavedState) -> Option<SavedState> {
    let (rect, scale_factor) = measure(window)?;
    Some(state_after_event(
        previous,
        (rect.width, rect.height),
        (rect.x, rect.y),
        window.is_maximized().unwrap_or(false),
        window.is_fullscreen().unwrap_or(false),
        scale_factor,
    ))
}

/// Take a sampling job outside the lock: window handle + current snapshot. Window APIs wait
/// synchronously on the main thread, so they must be called after releasing the tracker lock,
/// otherwise the main thread handling window events would contend for the same lock and deadlock.
fn take_job() -> Option<(WebviewWindow, SavedState, PathBuf, Instant, bool)> {
    let guard = TRACKER.lock();
    let tracker = guard.as_ref()?;
    Some((
        tracker.window.clone(),
        tracker.state.clone(),
        tracker.path.clone(),
        tracker.last_change,
        tracker.dirty,
    ))
}

/// Write back after sampling. `expected` is the snapshot when sampling started: if a new event
/// changed the snapshot meanwhile, this sample is stale, so stay dirty and retry next round.
fn commit(job_state: SavedState, next: SavedState) -> Option<(PathBuf, SavedState)> {
    let mut guard = TRACKER.lock();
    let tracker = guard.as_mut()?;
    if tracker.state != job_state {
        return None;
    }
    tracker.dirty = false;
    if next == job_state {
        // Nothing changed after sampling (e.g. an event triggered just by mouse hover): don't write.
        return None;
    }
    tracker.state = next.clone();
    Some((tracker.path.clone(), next))
}

/// The writer thread is started only on first tracking; every 200 ms it checks whether "the
/// last change has been quiet for more than DEBOUNCE" and only then writes, so dragging causes
/// no write amplification.
fn ensure_writer() {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        std::thread::Builder::new()
            .name("window-state-writer".into())
            .spawn(|| loop {
                std::thread::sleep(Duration::from_millis(200));
                let Some((window, previous, _path, last_change, dirty)) = take_job() else {
                    continue;
                };
                if !dirty || last_change.elapsed() < DEBOUNCE {
                    continue;
                }
                // Resample before writing: by now the maximized/fullscreen flags are stable.
                let Some(next) = sample(&window, &previous) else {
                    continue;
                };
                if let Some((path, state)) = commit(previous, next) {
                    write_at(&path, &state);
                }
            })
            .ok();
    });
}

/// Events only mark "something changed"; actual sampling happens right before writing (see `sample`).
fn mark_dirty() {
    let mut guard = TRACKER.lock();
    if let Some(tracker) = guard.as_mut() {
        tracker.dirty = true;
        tracker.last_change = Instant::now();
    }
}

/// Exit path: resample first (the window is usually still readable), then write synchronously.
pub(crate) fn flush() {
    let Some((window, previous, path, _, _)) = take_job() else {
        return;
    };
    let next = sample(&window, &previous);
    let pending = {
        let mut guard = TRACKER.lock();
        match guard.as_mut() {
            Some(tracker) => {
                // Use the new snapshot only if no new event overwrote it during sampling; otherwise keep the latest.
                // When the window is destroyed (sampling returns None) likewise only write the existing snapshot.
                if let Some(next) = next.filter(|_| tracker.state == previous) {
                    tracker.state = next;
                }
                tracker.dirty = false;
                Some((path, tracker.state.clone()))
            }
            None => None,
        }
    };
    if let Some((path, state)) = pending {
        write_at(&path, &state);
    }
}

/// Call right after window creation: apply the restore decision to the still hidden window.
///
/// The window is created with `visible(false)`; geometry and flags are applied before `show()`
/// (see [`show_and_track`]), to avoid flashing the default size before jumping to the target
/// position.
pub(crate) fn apply(window: &WebviewWindow, resolution: &Resolution) -> Result<(), String> {
    let rect = match resolution.placement {
        Placement::Restore(rect) | Placement::Default(rect) => rect,
    };
    place(window, rect)?;
    #[cfg(not(target_os = "macos"))]
    {
        window
            .set_fullscreen(resolution.fullscreen)
            .map_err(|e| format!("set fullscreen: {e}"))?;
    }
    // Maximize before show: geometry is already in place, so the "restore rect" the system records
    // is the saved normal geometry; maximizing after show would briefly flash the normal size.
    if resolution.maximized && !resolution.fullscreen {
        window
            .maximize()
            .map_err(|e| format!("maximize window: {e}"))?;
    }
    Ok(())
}

/// Show the window prepared by [`apply`], then track later changes.
///
/// macOS native fullscreen needs a visible window to run the space animation, so there
/// fullscreen is toggled after show.
pub(crate) fn show_and_track(
    window: &WebviewWindow,
    resolution: &Resolution,
    saved: Option<SavedState>,
) -> Result<(), String> {
    let scale_factor = window.scale_factor().unwrap_or(1.0);
    window.show().map_err(|e| format!("show window: {e}"))?;
    #[cfg(target_os = "macos")]
    {
        window
            .set_fullscreen(resolution.fullscreen)
            .map_err(|e| format!("set fullscreen: {e}"))?;
    }

    // The tracker's initial snapshot is the actual state after restore. With a usable record, reuse
    // its normal geometry directly: what is measured while maximized/fullscreen is the screen size and
    // must not be written back as the normal size.
    let initial = saved
        .filter(|state| state.is_plausible())
        .map(|state| SavedState {
            maximized: resolution.maximized,
            fullscreen: resolution.fullscreen,
            scale_factor,
            ..state
        })
        .unwrap_or_else(|| {
            let (rect, _) = measure(window).unwrap_or((
                Rect {
                    x: 0,
                    y: 0,
                    width: 0,
                    height: 0,
                },
                scale_factor,
            ));
            SavedState {
                width: rect.width,
                height: rect.height,
                x: rect.x,
                y: rect.y,
                scale_factor,
                maximized: resolution.maximized,
                fullscreen: resolution.fullscreen,
            }
        });
    {
        let mut guard = TRACKER.lock();
        *guard = Some(Tracker {
            window: window.clone(),
            path: state_path(),
            state: initial,
            dirty: false,
            last_change: Instant::now(),
        });
    }
    ensure_writer();
    // Restore requests don't necessarily take effect as-is: the system may clamp size to the work
    // area; on macOS tao's set_position / set_size / maximize / set_fullscreen are also dispatched
    // asynchronously to the main queue, so sampling right now reads the default creation geometry
    // and "not maximized" — that would overwrite the normal geometry, then the window gets
    // maximized and this default geometry is kept as the normal size forever.
    // So only mark a change here; the writer thread resamples once geometry is quiet for 500 ms.
    mark_dirty();

    window.on_window_event(|event| match event {
        // Only mark a change: geometry and maximized/fullscreen flags are resampled right before
        // writing, avoiding flags and geometry out of sync at event time (`is_maximized()` becomes
        // true one step late when maximizing).
        tauri::WindowEvent::Resized(_)
        | tauri::WindowEvent::Moved(_)
        | tauri::WindowEvent::ScaleFactorChanged { .. } => mark_dirty(),
        tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed => flush(),
        _ => {}
    });
    Ok(())
}

/// Startup entry point: read the record, validate against monitors, return the restore decision (call before creating the window).
pub(crate) fn restore_plan(app: &tauri::AppHandle) -> (Resolution, Option<SavedState>) {
    let saved = read_at(&state_path());
    let display = |monitor: &tauri::Monitor| {
        let area = monitor.work_area();
        let work_area = Rect {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        };
        display_from(work_area, monitor.scale_factor(), LOGICAL_UNITS)
    };
    // displays[0] must be the primary monitor: default placement centers on it.
    let mut displays: Vec<Display> = app
        .primary_monitor()
        .ok()
        .flatten()
        .iter()
        .map(display)
        .collect();
    for monitor in app.available_monitors().unwrap_or_default() {
        let next = display(&monitor);
        if !displays.iter().any(|known| known.area == next.area) {
            displays.push(next);
        }
    }
    let resolution = resolve(saved.as_ref(), &displays);
    (resolution, saved)
}

/// When to show the main window: once its geometry is in place ([`RevealGate::prepared`]) and
/// the page has finished loading ([`RevealGate::loaded`]), whichever comes last, or when the
/// fallback timer fires ([`RevealGate::fallback`]). Exactly one of the calls hands back the
/// plan to show; every other call returns `None`.
///
/// Showing only after the page loaded means the first frame the user sees is the boot splash
/// (or the app), never an empty white webview. The fallback keeps a frontend that never
/// finishes loading visible, so its boot watchdog can report the problem.
pub(crate) struct RevealGate<T> {
    state: parking_lot::Mutex<RevealState<T>>,
}

struct RevealState<T> {
    prepared: Option<T>,
    loaded: bool,
    shown: bool,
}

impl<T> RevealGate<T> {
    pub(crate) fn new() -> Self {
        Self {
            state: parking_lot::Mutex::new(RevealState {
                prepared: None,
                loaded: false,
                shown: false,
            }),
        }
    }

    /// The window is ready to be shown with `plan`; returns it back if the page already loaded.
    pub(crate) fn prepared(&self, plan: T) -> Option<T> {
        let mut state = self.state.lock();
        if state.shown {
            return None;
        }
        if state.loaded {
            state.shown = true;
            return Some(plan);
        }
        state.prepared = Some(plan);
        None
    }

    /// The page finished loading; returns the plan if the window was already prepared.
    pub(crate) fn loaded(&self) -> Option<T> {
        let mut state = self.state.lock();
        state.loaded = true;
        if state.shown {
            return None;
        }
        let plan = state.prepared.take()?;
        state.shown = true;
        Some(plan)
    }

    /// Show now whatever happened: `Some(plan)` if prepared, `Some(None)` to show the window
    /// as it is, `None` if it was already shown.
    pub(crate) fn fallback(&self) -> Option<Option<T>> {
        let mut state = self.state.lock();
        if state.shown {
            return None;
        }
        state.shown = true;
        Some(state.prepared.take())
    }
}

#[cfg(test)]
mod reveal_gate_tests {
    use super::RevealGate;

    #[test]
    fn shows_on_whichever_of_prepared_and_loaded_comes_last() {
        let gate = RevealGate::new();
        assert_eq!(gate.prepared(1), None);
        assert_eq!(gate.loaded(), Some(1));

        let gate = RevealGate::new();
        assert_eq!(gate.loaded(), None);
        assert_eq!(gate.prepared(2), Some(2));
    }

    #[test]
    fn shows_exactly_once_across_reloads_and_the_fallback() {
        let gate = RevealGate::new();
        gate.prepared(1);
        assert_eq!(gate.loaded(), Some(1));
        // A frontend reload fires Finished again; the fallback fires later still.
        assert_eq!(gate.loaded(), None);
        assert_eq!(gate.fallback(), None);
    }

    #[test]
    fn fallback_shows_a_page_that_never_finishes_loading() {
        let gate = RevealGate::new();
        gate.prepared(1);
        assert_eq!(gate.fallback(), Some(Some(1)));
        assert_eq!(gate.loaded(), None);

        // Fallback before the geometry is in place: show as is, never again.
        let gate = RevealGate::<i32>::new();
        assert_eq!(gate.fallback(), Some(None));
        assert_eq!(gate.prepared(1), None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(x: i32, y: i32, width: u32, height: u32) -> Display {
        Display {
            area: Rect { x, y, width, height },
            scale: 1.0,
        }
    }

    fn state(width: u32, height: u32, x: i32, y: i32) -> SavedState {
        SavedState {
            width,
            height,
            x,
            y,
            scale_factor: 1.0,
            maximized: false,
            fullscreen: false,
        }
    }

    #[test]
    fn restore_keeps_geometry_on_a_visible_monitor() {
        let monitors = [monitor(0, 0, 1920, 1080)];
        let saved = state(1600, 900, 100, 80);
        let resolution = resolve(Some(&saved), &monitors);
        assert_eq!(
            resolution.placement,
            Placement::Restore(Rect { x: 100, y: 80, width: 1600, height: 900 })
        );
    }

    #[test]
    fn restore_discards_geometry_on_a_disconnected_monitor() {
        // Saved position is on an unplugged secondary: with only the 1920×1080 primary left it must not be restored.
        let monitors = [monitor(0, 0, 1920, 1080)];
        let saved = state(1200, 800, 3000, 200);
        assert!(matches!(
            resolve(Some(&saved), &monitors).placement,
            Placement::Default { .. }
        ));
    }

    #[test]
    fn restore_discards_geometry_when_no_monitor_information() {
        let saved = state(1200, 800, 0, 0);
        assert!(matches!(
            resolve(Some(&saved), &[]).placement,
            Placement::Default { .. }
        ));
    }

    #[test]
    fn restore_clamps_oversized_window_to_the_work_area() {
        let monitors = [monitor(0, 0, 1920, 1040)];
        let saved = state(3000, 2000, 0, 0);
        let Placement::Restore(rect) = resolve(Some(&saved), &monitors).placement else {
            panic!("expected restore");
        };
        assert_eq!((rect.width, rect.height), (1920, 1040));
    }

    #[test]
    fn default_size_shrinks_to_the_work_area() {
        // A 1440×900 screen minus the taskbar leaves only 852 height: the default 900 height would go under the taskbar.
        let monitors = [monitor(0, 0, 1440, 852)];
        assert_eq!(
            resolve(None, &monitors).placement,
            Placement::Default(Rect { x: 20, y: 0, width: 1400, height: 852 })
        );
        // On a large screen keep the default size, don't enlarge, and center.
        assert_eq!(
            resolve(None, &[monitor(0, 0, 2560, 1400)]).placement,
            Placement::Default(Rect { x: 580, y: 250, width: 1400, height: 900 })
        );
    }

    #[test]
    fn restore_raises_undersized_window_to_the_minimum() {
        let monitors = [monitor(0, 0, 1920, 1080)];
        let saved = state(320, 200, 10, 10);
        let Placement::Restore(rect) = resolve(Some(&saved), &monitors).placement else {
            panic!("expected restore");
        };
        assert_eq!((rect.width, rect.height), (900, 600));
    }

    #[test]
    fn implausible_records_fall_back_to_default() {
        for saved in [
            state(0, 900, 0, 0),
            state(1400, 0, 0, 0),
            state(50_000, 900, 0, 0),
            state(1400, 900, 99_999, 0),
        ] {
            assert!(
                matches!(
                    resolve(Some(&saved), &[monitor(0, 0, 1920, 1080)]).placement,
                    Placement::Default { .. }
                ),
                "{saved:?}"
            );
        }
    }

    #[test]
    fn maximized_never_overwrites_the_normal_geometry() {
        let previous = state(1200, 800, 50, 40);
        // While maximized inner_size is the full screen size, and position often becomes 0,0.
        let next = state_after_event(&previous, (1920, 1040), (0, 0), true, false, 1.0);
        assert_eq!((next.width, next.height), (1200, 800));
        assert_eq!((next.x, next.y), (50, 40));
        assert!(next.maximized);
        // After un-maximizing the normal geometry record is restored.
        let restored = state_after_event(&next, (1200, 800), (50, 40), false, false, 1.0);
        assert_eq!((restored.width, restored.height), (1200, 800));
        assert!(!restored.maximized);
    }

    #[test]
    fn fullscreen_also_preserves_the_normal_geometry() {
        let previous = state(1400, 900, 10, 20);
        let next = state_after_event(&previous, (2560, 1440), (0, 0), false, true, 1.0);
        assert_eq!((next.width, next.height), (1400, 900));
        assert!(next.fullscreen);
    }

    #[test]
    fn resolution_flags_round_trip_through_resolve() {
        let monitors = [monitor(0, 0, 1920, 1080)];
        let mut saved = state(1400, 900, 20, 30);
        saved.maximized = true;
        saved.fullscreen = false;
        let resolution = resolve(Some(&saved), &monitors);
        assert!(resolution.maximized);
        assert!(!resolution.fullscreen);
    }

    #[test]
    fn state_file_round_trips_and_recovers_from_corruption() {
        let dir = std::env::temp_dir().join(format!(
            "thock-window-state-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("window-state.json");
        let saved = SavedState {
            width: 1600,
            height: 1000,
            x: -40,
            y: 60,
            scale_factor: 1.25,
            maximized: true,
            fullscreen: false,
        };
        write_at(&path, &saved);
        assert_eq!(read_at(&path), Some(saved));
        // A corrupt file is treated as no record; after writing it back it becomes usable again.
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(read_at(&path), None);
        let fallback = state(1400, 900, 0, 0);
        write_at(&path, &fallback);
        assert_eq!(read_at(&path), Some(fallback));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn minimum_size_follows_the_target_display_scale() {
        // Physical pixel coordinates (Windows): primary at 150%, secondary on the right at 100%.
        let displays = [
            display_from(monitor(0, 0, 2880, 1680).area, 1.5, false),
            display_from(monitor(2880, 0, 1920, 1040).area, 1.0, false),
        ];
        // 1000×700 physical on the secondary = 1000×700 logical, above the minimum, restored as-is;
        // must not be raised to 1350×900 using the primary's factor.
        let saved = state(1000, 700, 3000, 100);
        let Placement::Restore(rect) = resolve(Some(&saved), &displays).placement else {
            panic!("expected restore");
        };
        assert_eq!((rect.width, rect.height), (1000, 700));
        // The same physical size on the 150% primary is only ~667×467 logical: raised to the minimum using the primary's factor.
        let saved = state(1000, 700, 100, 100);
        let Placement::Restore(rect) = resolve(Some(&saved), &displays).placement else {
            panic!("expected restore");
        };
        assert_eq!((rect.width, rect.height), (1350, 900));
    }

    #[test]
    fn default_size_scales_with_the_primary_display() {
        let displays = [
            display_from(monitor(0, 0, 2880, 1680).area, 1.5, false),
            display_from(monitor(2880, 0, 1920, 1040).area, 1.0, false),
        ];
        assert_eq!(
            resolve(None, &displays).placement,
            Placement::Default(Rect { x: 390, y: 165, width: 2100, height: 1350 })
        );
    }

    #[test]
    fn mac_mixed_dpi_restores_on_the_saved_display_in_points() {
        // MacBook built-in display 2x (1728×1117 points) + external 1x display on the right (1920×1080
        // points). The work areas tauri gives are physical pixels per screen's own factor: built-in is 3456
        // wide, external starts at 1728, so the two screens' physical coordinates overlap and misalign.
        // Only after converting back to points do they share one coordinate sheet.
        let displays = [
            display_from(Rect { x: 0, y: 0, width: 3456, height: 2234 }, 2.0, true),
            display_from(Rect { x: 1728, y: 0, width: 1920, height: 1080 }, 1.0, true),
        ];
        assert_eq!(displays[0].area, Rect { x: 0, y: 0, width: 1728, height: 1117 });
        assert_eq!(displays[0].scale, 1.0);
        // Window on the built-in display (2x): measured physical pixels divided back to points by the window's own factor.
        assert_eq!(
            to_record_units(Rect { x: 400, y: 200, width: 2800, height: 1800 }, 2.0, true),
            Rect { x: 200, y: 100, width: 1400, height: 900 }
        );
        // Window on the external display (1x): point coordinates restored as-is, still on the external
        // display, size not halved and not raised to the minimum.
        let measured = Rect { x: 1900, y: 100, width: 1600, height: 1000 };
        let window = to_record_units(measured, 1.0, true);
        let saved = state(window.width, window.height, window.x, window.y);
        let Placement::Restore(rect) = resolve(Some(&saved), &displays).placement else {
            panic!("expected restore");
        };
        assert_eq!(rect, Rect { x: 1900, y: 100, width: 1600, height: 1000 });
        assert_eq!(rect.intersection(&displays[0].area), (0, 1000));
        assert_eq!(rect.intersection(&displays[1].area), (1600, 980));
    }

    #[test]
    fn invalid_scale_factor_does_not_break_unit_conversion() {
        let rect = Rect { x: 10, y: 20, width: 300, height: 400 };
        for scale in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert_eq!(to_record_units(rect, scale, true), rect, "{scale}");
            assert_eq!(display_from(rect, scale, false).scale, 1.0, "{scale}");
        }
    }
}
