//! Native side of the main window's chrome (issue #79).
//!
//! Linux draws its own title bar on an undecorated window (lib.rs,
//! `window-controls.tsx`). Two things the page cannot find out by itself are
//! read here, in process, through GTK:
//!
//! - whether the display composites, i.e. can blend a transparent window. On
//!   X11 without a compositor a transparent window shows black where the page
//!   is see-through, so the window is then built opaque, whatever the
//!   setting says (`build_transparent`).
//! - the desktop's title-bar button layout (`gtk-decoration-layout`, e.g.
//!   `appmenu:close` on GNOME, `:minimize,maximize,close` or
//!   `close,minimize,maximize:` elsewhere; KDE writes it to mirror KWin), so
//!   Thock's buttons follow the side and order the user chose.
//!
//! Both can change while the app runs (a compositor started or stopped, the
//! layout changed in the desktop settings): GTK signals update the state and
//! [`CHANGED_EVENT`] carries the new snapshot. Nothing polls, nothing spawns a
//! process, nothing outside this process is read.
//!
//! Windows and macOS keep their opaque windows (see docs/ui-ux-spec.md, "Window
//! transparency"): the snapshot there is fixed and opaque.

use serde::Serialize;
use std::sync::Mutex;

/// Emitted with the new [`WindowChrome`] whenever it changes.
pub const CHANGED_EVENT: &str = "window-chrome://changed";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowChrome {
    /// The native window was created transparent. Fixed for the process
    /// lifetime: changing it needs a restart.
    pub built_transparent: bool,
    /// The display can blend a transparent window right now.
    pub compositing: bool,
    /// What the page may paint: see-through only when both hold.
    pub transparent: bool,
    /// GTK `gtk-decoration-layout`; None when unknown or not on Linux (the
    /// frontend then uses its own default order).
    pub button_layout: Option<String>,
}

impl WindowChrome {
    pub fn new(built_transparent: bool, compositing: bool, button_layout: Option<String>) -> Self {
        Self {
            built_transparent,
            compositing,
            transparent: effective_transparent(built_transparent, compositing),
            button_layout,
        }
    }

    /// Windows / macOS: an ordinary opaque window, no layout to follow.
    pub fn opaque() -> Self {
        Self::new(false, true, None)
    }

    pub fn set_compositing(&mut self, compositing: bool) {
        self.compositing = compositing;
        self.transparent = effective_transparent(self.built_transparent, compositing);
    }
}

/// Whether to create the window transparent: the user wants it and the
/// display can show it.
pub fn build_transparent(setting: bool, compositing: bool) -> bool {
    setting && compositing
}

/// Whether the page may be see-through. A window built transparent on a
/// display that stops compositing would show black in every see-through
/// pixel, so the page goes opaque until compositing comes back.
pub fn effective_transparent(built_transparent: bool, compositing: bool) -> bool {
    built_transparent && compositing
}

/// Current snapshot, shared between the command and the GTK signal handlers.
pub struct WindowChromeState(Mutex<WindowChrome>);

impl WindowChromeState {
    pub fn new(chrome: WindowChrome) -> Self {
        Self(Mutex::new(chrome))
    }

    pub fn snapshot(&self) -> WindowChrome {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Applies `change` and returns the new snapshot when it differs.
    pub fn update(&self, change: impl FnOnce(&mut WindowChrome)) -> Option<WindowChrome> {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let before = guard.clone();
        change(&mut *guard);
        (*guard != before).then(|| guard.clone())
    }
}

/// The main window's chrome as the page should draw it.
#[tauri::command]
pub fn get_window_chrome(state: tauri::State<'_, WindowChromeState>) -> WindowChrome {
    state.snapshot()
}

#[cfg(target_os = "linux")]
pub mod linux {
    use super::{WindowChrome, WindowChromeState, CHANGED_EVENT};
    use gtk::prelude::GtkSettingsExt;
    use tauri::{Emitter, Manager};

    /// Whether the default screen composites and offers an RGBA visual (tao
    /// needs one to make the window transparent). Main thread, after GTK
    /// init: called from the Tauri setup hook.
    pub fn compositing() -> bool {
        gtk::gdk::Screen::default()
            .map(|screen| screen_composites(&screen))
            .unwrap_or(false)
    }

    fn screen_composites(screen: &gtk::gdk::Screen) -> bool {
        screen.is_composited() && screen.rgba_visual().is_some()
    }

    /// `gtk-decoration-layout` of the desktop, None when GTK has no value.
    pub fn button_layout() -> Option<String> {
        gtk::Settings::default()
            .and_then(|settings| settings.gtk_decoration_layout())
            .map(|layout| layout.to_string())
    }

    /// Initial snapshot: reads the display and the layout once.
    pub fn initial(setting: bool) -> WindowChrome {
        let compositing = compositing();
        WindowChrome::new(
            super::build_transparent(setting, compositing),
            compositing,
            button_layout(),
        )
    }

    /// Follows compositor and layout changes for the app's lifetime. The
    /// handlers live as long as the default screen and GTK settings, which
    /// is the process; they only touch the managed state and emit.
    pub fn watch<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
        if let Some(screen) = gtk::gdk::Screen::default() {
            let handle = app.clone();
            screen.connect_composited_changed(move |screen| {
                let compositing = screen_composites(screen);
                publish(&handle, |chrome| chrome.set_compositing(compositing));
            });
        }
        if let Some(settings) = gtk::Settings::default() {
            let handle = app.clone();
            settings.connect_gtk_decoration_layout_notify(move |settings| {
                let layout = settings.gtk_decoration_layout().map(|l| l.to_string());
                publish(&handle, |chrome| chrome.button_layout = layout);
            });
        }
    }

    fn publish<R: tauri::Runtime>(
        app: &tauri::AppHandle<R>,
        change: impl FnOnce(&mut WindowChrome),
    ) {
        let Some(state) = app.try_state::<WindowChromeState>() else {
            return;
        };
        if let Some(next) = state.update(change) {
            if let Err(error) = app.emit(CHANGED_EVENT, next) {
                eprintln!("[window] chrome change not delivered: {error}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The window is see-through only when the user wants it and the display
    /// can show it; every other combination is an opaque window.
    #[test]
    fn transparent_window_needs_both_the_setting_and_a_compositor() {
        assert!(build_transparent(true, true));
        assert!(!build_transparent(true, false), "no compositor: opaque fallback");
        assert!(!build_transparent(false, true), "setting off: opaque");
        assert!(!build_transparent(false, false));
    }

    #[test]
    fn page_goes_opaque_when_compositing_stops_and_back_when_it_returns() {
        let mut chrome = WindowChrome::new(true, true, None);
        assert!(chrome.transparent);
        chrome.set_compositing(false);
        assert!(!chrome.transparent, "a window built transparent shows black without a compositor");
        assert!(chrome.built_transparent, "the native window itself does not change");
        chrome.set_compositing(true);
        assert!(chrome.transparent);
    }

    #[test]
    fn an_opaque_window_never_becomes_transparent_at_runtime() {
        let mut chrome = WindowChrome::new(false, false, None);
        chrome.set_compositing(true);
        assert!(!chrome.transparent, "an opaque native window cannot turn see-through without a restart");
        assert!(!WindowChrome::opaque().transparent);
    }

    #[test]
    fn update_reports_only_real_changes() {
        let state = WindowChromeState::new(WindowChrome::new(true, true, Some(":close".into())));
        assert_eq!(state.update(|c| c.set_compositing(true)), None, "same value: no event");
        let next = state.update(|c| c.button_layout = Some("close:".into())).expect("changed");
        assert_eq!(next.button_layout.as_deref(), Some("close:"));
        assert_eq!(state.snapshot(), next);
    }

    #[test]
    fn snapshot_serializes_in_camel_case() {
        let json = serde_json::to_value(WindowChrome::new(true, false, Some("appmenu:close".into()))).unwrap();
        assert_eq!(json["builtTransparent"], true);
        assert_eq!(json["compositing"], false);
        assert_eq!(json["transparent"], false);
        assert_eq!(json["buttonLayout"], "appmenu:close");
    }
}
