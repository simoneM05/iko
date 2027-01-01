//! A page of the web in the Browser panel (Linux).
//!
//! A page such as claude.ai refuses to be framed, and in a frame a site of this
//! computer could not sign in. So each gets a web view of its own, drawn over
//! the place the panel keeps for it (SitePanel.tsx).
//!
//! What keeps that page apart from Kitsubi (AGENTS.md: remote code never runs in a
//! context that can call IPC):
//!
//! - it is a plain WebKitGTK view, not a Tauri one: no IPC handler, none of the app's protocols (`asset:`, `thock-preview:`).
//!   The only scripts of ours are the ones that read the page for an agent, or
//!   help it use the page, in worlds the page cannot reach, after the user
//!   allowed its site (site_read.rs, site_act.rs);
//! - it has its own WebKit context: other processes, cookies and cache, kept in
//!   `site-view/` of the app home. A sign-in made there stays there; no other
//!   browser's data is read;
//! - only https pages and sites of this computer load, never Kitsubi's own web
//!   access: there an agent allowed to use the page would use Kitsubi. A link to anything else goes to the system browser,
//!   and only when it was clicked;
//! - camera, microphone, position and notifications are refused, and so are
//!   downloads.
//!
//! Nothing loads before someone asks for an address: with an empty tab on
//! screen the engine is started, without a page (`site_view_warm`). Every tab of the panel has
//! a view of its own and only the one in front has a place. While the panel is
//! hidden, or shows another project, they stay open without a place and muted:
//! coming back does not load them again. They end with their tab.
//!
//! The commands are desktop only, never in web/dispatch.rs.

use serde::{Deserialize, Serialize};

/// Emitted to the main window with a [`SiteViewState`] whenever it changes.
pub const CHANGED_EVENT: &str = "site-view://changed";
/// Emitted to the main window with a [`NewTab`]: a page asked for one.
pub const NEW_TAB_EVENT: &str = "site-view://new-tab";
/// A title is written by the page: no more of it than a tab can use.
const MAX_TITLE: usize = 120;

/// The place the panel keeps for the page, measured by Kitsubi's own page.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// How wide Kitsubi's page is in the same units: the user can zoom it, and the
    /// window is always in its own units.
    page_width: f64,
}

/// x, y, width and height in the units of the window.
type Place = (i32, i32, i32, i32);

impl Area {
    /// The same place in a window `window_width` wide. None when there is
    /// nothing to show.
    fn in_window(self, window_width: i32) -> Option<Place> {
        let Self { x, y, width, height, page_width } = self;
        let scale = f64::from(window_width) / page_width;
        if ![x, y, width, height, scale].iter().all(|n| n.is_finite()) || scale <= 0.0 {
            return None;
        }
        // The edges are rounded, not the size: no gap and no overlap of a pixel.
        let edge = |at: f64| (at * scale).round() as i32;
        let (left, top) = (edge(x), edge(y));
        let (width, height) = (edge(x + width) - left, edge(y + height) - top);
        (width > 0 && height > 0).then_some((left, top, width, height))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteViewState {
    /// The number the panel gave this view: news of an earlier one can still be
    /// on its way when the next is opened.
    pub view: u32,
    /// The page on screen: links and redirects change it.
    pub url: String,
    /// What the page calls itself; empty when it does not say.
    pub title: String,
    pub loading: bool,
    /// The page started to draw: before that the view would be a white square.
    pub ready: bool,
    pub failed: bool,
    pub can_go_back: bool,
    /// How much of it has arrived, 0 to 100 in steps of 5.
    pub progress: u8,
}

/// A page says how far it is at every piece that arrives.
#[cfg(any(target_os = "linux", test))]
const PROGRESS_STEP: f64 = 5.0;

#[cfg(any(target_os = "linux", test))]
fn progress(loaded: f64) -> u8 {
    ((loaded.clamp(0.0, 1.0) * 100.0 / PROGRESS_STEP).floor() * PROGRESS_STEP) as u8
}

/// A link of `view` that belongs in a tab of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTab {
    pub view: u32,
    pub url: String,
    /// Shown at once; otherwise it waits behind (middle click).
    pub front: bool,
}

/// What a page may ask to load.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Target {
    Here,
    /// Not for this view; the system knows what opens it.
    SystemBrowser,
    Refused,
}

/// https, or a site of this computer (`http://localhost:5173`,
/// `http://shop.localhost`), which may sign in through another.
fn is_page(url: &str) -> bool {
    is_page_beside(url, crate::web::running_port())
}

/// `own`: the port of Kitsubi's web access. It answers to every name of this computer.
fn is_page_beside(url: &str, own: Option<u16>) -> bool {
    const TAURIS: [&str; 4] = ["tauri.localhost", "ipc.localhost", "asset.localhost", "thock-preview.localhost"];
    tauri::Url::parse(url).is_ok_and(|parsed| match parsed.scheme() {
        "https" => true,
        "http" => {
            parsed.username().is_empty()
                && (own.is_none() || parsed.port_or_known_default() != own)
                && parsed.host_str().is_some_and(|host| {
                    matches!(host, "localhost" | "127.0.0.1") || (host.ends_with(".localhost") && !TAURIS.contains(&host))
                })
        }
        _ => false,
    })
}

fn target(url: &str) -> Target {
    // What a page builds for itself (frames, workers): no address of its own.
    if url.is_empty() || ["about:", "data:"].iter().any(|own| url.starts_with(own)) || is_page(url.strip_prefix("blob:").unwrap_or(url)) {
        return Target::Here;
    }
    match tauri::Url::parse(url) {
        Ok(parsed) => match parsed.scheme() {
            "http" | "mailto" => Target::SystemBrowser,
            _ => Target::Refused,
        },
        Err(_) => Target::Refused,
    }
}

/// An address the panel may ask for: a page, a host, no name or password in it.
fn page_address(url: &str) -> Result<String, String> {
    let parsed = tauri::Url::parse(url).map_err(|error| format!("not an address: {error}"))?;
    if !is_page(url) || parsed.host_str().is_none() || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("only https pages, and sites of this computer, open here".into());
    }
    Ok(parsed.into())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    Back,
    Reload,
    Mute,
    Unmute,
}

/// Load a page. The view stays hidden until it is given a place.
#[tauri::command]
pub fn site_view_open(app: tauri::AppHandle, view: u32, url: String) -> Result<(), String> {
    platform::open(&app, view, &page_address(&url)?)
}

/// Where the page goes, None to hide it, and what of Kitsubi's is in front of it
/// (a menu, another panel): the page is above the whole window, so there it
/// leaves both the picture and the clicks to Kitsubi.
#[tauri::command]
pub fn site_view_place(view: u32, area: Option<Area>, in_front: Vec<Area>) -> Result<(), String> {
    platform::place(view, area, &in_front)
}

#[tauri::command]
pub fn site_view_go(view: u32, step: Step) -> Result<(), String> {
    platform::go(view, step)
}

#[tauri::command]
pub fn site_view_close(view: u32) -> Result<(), String> {
    platform::close(view)
}

/// Start the engine for the page about to be asked for, or let it go: it takes
/// half the wait off the first page, and about 110 MB. No request leaves.
#[tauri::command]
pub fn site_view_warm(on: bool) -> Result<(), String> {
    platform::warm(on)
}

/// Forget the copies of pages kept on this computer. Cookies, and so the
/// sign-ins, stay.
#[tauri::command]
pub async fn site_view_clear_cache(app: tauri::AppHandle) -> Result<(), String> {
    let (done, cleared) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || platform::clear_cache(done)).map_err(|error| error.to_string())?;
    cleared.await.map_err(|_| "the cache was not cleared".to_string())?
}

#[cfg(target_os = "linux")]
pub use platform::{page_to_read, prepare};
#[cfg(all(test, target_os = "linux"))]
pub(crate) use platform::cut_out;

#[cfg(not(target_os = "linux"))]
mod platform {
    use super::{Area, Step};

    const ONLY_LINUX: &str = "pages of the web open in the system browser here";

    pub fn open(_: &tauri::AppHandle, _: u32, _: &str) -> Result<(), String> {
        Err(ONLY_LINUX.into())
    }
    pub fn place(_: u32, _: Option<Area>, _: &[Area]) -> Result<(), String> {
        Err(ONLY_LINUX.into())
    }
    pub fn go(_: u32, _: Step) -> Result<(), String> {
        Err(ONLY_LINUX.into())
    }
    pub fn close(_: u32) -> Result<(), String> {
        Ok(())
    }
    pub fn warm(_: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn clear_cache(done: tokio::sync::oneshot::Sender<Result<(), String>>) {
        let _ = done.send(Err(ONLY_LINUX.into()));
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::{is_page, progress, target, Area, NewTab, Place, SiteViewState, Step, Target, CHANGED_EVENT, MAX_TITLE, NEW_TAB_EVENT};
    use gtk::{cairo, gdk, gio, glib, prelude::*};
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeMap;
    use std::rc::Rc;
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use webkit2gtk::{
        ContextMenuAction, ContextMenuExt, ContextMenuItemExt, CookieAcceptPolicy, CookieManager, CookieManagerExt, CookiePersistentStorage, DownloadExt, LoadEvent,
        NavigationAction, NavigationPolicyDecision, NavigationPolicyDecisionExt, NavigationType, NetworkError, PermissionRequestExt, PolicyDecisionExt,
        PolicyDecisionType, PolicyError, ResponsePolicyDecision, ResponsePolicyDecisionExt, URIRequestExt, WebContext, WebContextExt,
        WebView, WebViewExt, WebsiteDataManager, WebsiteDataManagerExt, WebsiteDataManagerExtManual, WebsiteDataTypes,
    };

    /// The windows a page opened to sign in, closed together with it.
    type Popups = Rc<RefCell<Vec<gtk::Window>>>;

    struct SiteView {
        web: WebView,
        overlay: gtk::Overlay,
        place: Rc<Cell<Option<gdk::Rectangle>>>,
        /// The part of it the page draws, when Kitsubi has something in front.
        visible: Rc<RefCell<Option<cairo::Region>>>,
        /// What was asked for: a page that never loaded has no address yet.
        asked: String,
        failed: Rc<Cell<bool>>,
        popups: Popups,
    }

    // GTK objects belong to the main thread, where these commands run.
    thread_local! {
        static OPEN: RefCell<BTreeMap<u32, SiteView>> = const { RefCell::new(BTreeMap::new()) };
        /// One for the life of the app: cookies and cache are shared by the
        /// pages opened one after the other.
        static CONTEXT: RefCell<Option<WebContext>> = const { RefCell::new(None) };
        /// A view with its engine started and no page: the next one opened.
        static READY: RefCell<Option<WebView>> = const { RefCell::new(None) };
    }

    fn on_main_thread() -> Result<(), String> {
        if gtk::is_initialized_main_thread() {
            Ok(())
        } else {
            Err("the page can only be moved from the main thread".into())
        }
    }

    pub fn open(app: &AppHandle, view: u32, url: &str) -> Result<(), String> {
        on_main_thread()?;
        // The panel only counts up: a number that is not new means Kitsubi's page
        // was loaded again, and nobody closed the views it had.
        let forgotten: Vec<u32> = OPEN.with(|open| open.borrow().range(view..).map(|(old, _)| *old).collect());
        if !forgotten.is_empty() {
            close_all()?;
        }
        let overlay = layers(app)?;
        let web = match READY.with(|ready| ready.borrow_mut().take()) {
            Some(ready) => ready,
            None => WebView::with_context(&context()?),
        };
        let failed = Rc::new(Cell::new(false));
        let popups = Popups::default();
        guard(app, &web, &popups, Some(view));
        report(app, view, &web, url, &failed);

        let visible = Rc::new(RefCell::new(None::<cairo::Region>));
        cut_out(&web, &visible);
        web.set_no_show_all(true);
        overlay.add_overlay(&web);
        // The box GTK puts around it takes no clicks of its own: where the page
        // steps aside they reach Kitsubi.
        overlay.set_overlay_pass_through(&web, true);
        web.load_uri(url);
        let opened = SiteView { web, overlay, place: Rc::default(), visible, asked: url.to_string(), failed, popups };
        OPEN.with(|open| open.borrow_mut().insert(view, opened));
        Ok(())
    }

    pub fn warm(on: bool) -> Result<(), String> {
        on_main_thread()?;
        if !on {
            READY.with(|ready| ready.replace(None));
            return Ok(());
        }
        if READY.with(|ready| ready.borrow().is_some()) {
            return Ok(());
        }
        let web = WebView::with_context(&context()?);
        // Something to run starts the engine. An empty page would do it too,
        // but it would stay in the history and "back" would lead there.
        web.evaluate_javascript("0", None, None, gio::Cancellable::NONE, |_| {});
        // Ended while it waited: the next page starts its own.
        web.connect_web_process_terminated(|web, _| {
            let _ = READY.try_with(|ready| {
                if let Ok(mut ready) = ready.try_borrow_mut() {
                    if ready.as_ref() == Some(web) {
                        ready.take();
                    }
                }
            });
        });
        READY.with(|ready| ready.replace(Some(web)));
        Ok(())
    }

    pub fn clear_cache(done: tokio::sync::oneshot::Sender<Result<(), String>>) {
        let data = on_main_thread().and_then(|()| context()).and_then(|context| context.website_data_manager().ok_or_else(|| "the Browser keeps no data".into()));
        match data {
            Ok(data) => data.clear(WebsiteDataTypes::MEMORY_CACHE | WebsiteDataTypes::DISK_CACHE, glib::TimeSpan(0), gio::Cancellable::NONE, move |result| {
                let _ = done.send(result.map_err(|error| error.to_string()));
            }),
            Err(error) => {
                let _ = done.send(Err(error));
            }
        }
    }

    pub fn place(view: u32, area: Option<Area>, in_front: &[Area]) -> Result<(), String> {
        on_main_thread()?;
        let Some((web, overlay, place, visible)) = OPEN.with(|open| {
            open.borrow().get(&view).map(|view| (view.web.clone(), view.overlay.clone(), Rc::clone(&view.place), Rc::clone(&view.visible)))
        }) else {
            return Ok(());
        };
        let window_width = overlay.allocated_width();
        let next = area.and_then(|area| area.in_window(window_width));
        let in_front: Vec<_> = in_front.iter().filter_map(|area| area.in_window(window_width)).collect();
        let left = next.map(|page| uncovered(page, &in_front)).transpose()?;
        let shown = left.as_ref().is_some_and(|left| !left.is_empty());
        if !shown && web.has_focus() {
            focus_kitsubi(&overlay);
        }
        place.set(next.filter(|_| shown).map(|(x, y, w, h)| gdk::Rectangle::new(x, y, w, h)));
        web.set_visible(shown);
        if let (Some(window), Some(left)) = (web.window(), left.as_ref().filter(|_| shown)) {
            window.input_shape_combine_region(left, 0, 0);
        }
        visible.replace(left.filter(|_| shown && !in_front.is_empty()));
        overlay.queue_resize();
        web.queue_draw();
        Ok(())
    }

    /// Draws only the `visible` part of the page; all of it when that is None.
    pub(crate) fn cut_out(web: &WebView, visible: &Rc<RefCell<Option<cairo::Region>>>) {
        let visible = Rc::clone(visible);
        // Not `connect_draw`: GTK saves and restores the picture around a
        // handler connected that way, so WebKit would draw without the clip.
        web.connect_local("draw", false, move |values| {
            if let (Some(visible), Ok(picture)) = (visible.borrow().as_ref(), values[1].get::<cairo::Context>()) {
                for part in (0..visible.num_rectangles()).map(|i| visible.rectangle(i)) {
                    picture.rectangle(part.x().into(), part.y().into(), part.width().into(), part.height().into());
                }
                picture.clip();
            }
            Some(false.to_value())
        });
    }

    /// What is left of a page once the places of `in_front` are taken out of
    /// it, from its own corner. All in the units of the window.
    pub(super) fn uncovered(page: Place, in_front: &[Place]) -> Result<cairo::Region, String> {
        let (x, y, width, height) = page;
        let left = cairo::Region::create_rectangle(&cairo::RectangleInt::new(0, 0, width, height));
        for (fx, fy, w, h) in in_front {
            left.subtract_rectangle(&cairo::RectangleInt::new(fx - x, fy - y, *w, *h)).map_err(|error| format!("page shape: {error}"))?;
        }
        Ok(left)
    }

    pub fn go(view: u32, step: Step) -> Result<(), String> {
        on_main_thread()?;
        let Some((web, asked, failed)) =
            OPEN.with(|open| open.borrow().get(&view).map(|view| (view.web.clone(), view.asked.clone(), Rc::clone(&view.failed))))
        else {
            return Ok(());
        };
        match step {
            Step::Back => web.go_back(),
            // A page that did not load has nothing to reload.
            Step::Reload if failed.get() => {
                let url = web.uri().filter(|uri| is_page(uri)).map(|uri| uri.to_string());
                web.load_uri(&url.unwrap_or(asked));
            }
            Step::Reload => web.reload(),
            Step::Mute => web.set_is_muted(true),
            Step::Unmute => web.set_is_muted(false),
        }
        Ok(())
    }

    /// The page of `view`, for site_read.rs and site_act.rs.
    pub fn page_to_read(view: u32) -> Result<WebView, String> {
        on_main_thread()?;
        OPEN.with(|open| match open.borrow().get(&view) {
            Some(view) if !view.failed.get() => Ok(view.web.clone()),
            Some(_) => Err("That page did not open.".into()),
            None => Err("That page is not open any more.".into()),
        })
    }

    fn close_all() -> Result<(), String> {
        let views: Vec<u32> = OPEN.with(|open| open.borrow().keys().copied().collect());
        views.into_iter().try_for_each(close)
    }

    pub fn close(view: u32) -> Result<(), String> {
        on_main_thread()?;
        let Some(view) = OPEN.with(|open| open.borrow_mut().remove(&view)) else {
            return Ok(());
        };
        for popup in view.popups.take() {
            // Not `close`: that does nothing to a window not on screen yet.
            // SAFETY: the list was the last to hold it, and is empty now.
            unsafe { popup.destroy() };
        }
        if view.web.has_focus() {
            focus_kitsubi(&view.overlay);
        }
        view.web.stop_loading();
        view.overlay.remove(&view.web);
        Ok(())
    }

    fn focus_kitsubi(overlay: &gtk::Overlay) {
        if let Some(page) = overlay.child() {
            page.grab_focus();
        }
    }

    /// Kitsubi's page and, over it, room for the other one. Done once, before the
    /// window is on screen: a page moved to another container while it is being
    /// drawn can stay blank.
    pub fn prepare(window: &WebviewWindow) -> Result<(), String> {
        let column = window.default_vbox().map_err(|error| format!("main window: {error}"))?;
        let page = column.children().into_iter().find(|child| child.is::<WebView>()).ok_or("Kitsubi's own page was not found")?;
        let at = column.child_position(&page);
        let overlay = gtk::Overlay::new();
        overlay.connect_get_child_position(|_, child| {
            OPEN.with(|open| open.borrow().values().find(|view| view.web.upcast_ref::<gtk::Widget>() == child).and_then(|view| view.place.get()))
        });
        column.remove(&page);
        overlay.add(&page);
        column.pack_start(&overlay, true, true, 0);
        column.reorder_child(&overlay, at);
        overlay.show();
        // A key an agent pressed in a page never ends in the composer.
        let main = window.gtk_window().map_err(|error| format!("main window: {error}"))?;
        let ours = |event: &gdk::EventKey| if crate::site_act::came_back(event) { glib::Propagation::Stop } else { glib::Propagation::Proceed };
        main.connect_key_press_event(move |_, event| ours(event));
        main.connect_key_release_event(move |_, event| ours(event));
        Ok(())
    }

    fn layers(app: &AppHandle) -> Result<gtk::Overlay, String> {
        let window = app.get_webview_window("main").ok_or("the main window is closed")?;
        let column = window.default_vbox().map_err(|error| format!("main window: {error}"))?;
        let overlay = column.children().into_iter().find_map(|child| child.downcast::<gtk::Overlay>().ok());
        overlay.ok_or_else(|| "the window has no room for another page".to_string())
    }

    fn context() -> Result<WebContext, String> {
        if let Some(context) = CONTEXT.with(|kept| kept.borrow().clone()) {
            return Ok(context);
        }
        let dir = thock_core::paths::app_home().join("site-view");
        std::fs::create_dir_all(&dir).map_err(|error| format!("create {}: {error}", dir.display()))?;
        let at = |name: &str| dir.join(name).to_string_lossy().into_owned();
        let data = WebsiteDataManager::builder().base_data_directory(at("data")).base_cache_directory(at("cache")).build();
        let context = WebContext::with_website_data_manager(&data);
        if let Some(cookies) = data.cookie_manager() {
            keep_cookies(&cookies, &at("cookies.sqlite"));
        }
        context.connect_download_started(|_, download| download.cancel());
        CONTEXT.with(|kept| kept.replace(Some(context.clone())));
        Ok(context)
    }

    /// Every cookie is kept, those of the sites inside a page too, as Chrome
    /// does. WebKitGTK refuses these by default, and what Claude published is
    /// such a site inside claude.ai: without its cookie it does not load.
    pub(super) fn keep_cookies(cookies: &CookieManager, file: &str) {
        cookies.set_accept_policy(CookieAcceptPolicy::Always);
        cookies.set_persistent_storage(file, CookiePersistentStorage::Sqlite);
    }

    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum Aside {
        TabBehind,
        SystemBrowser,
    }

    /// Where a click on a link sends it when not to the page itself: Ctrl+click
    /// goes out, as everywhere in Kitsubi (`open-link.ts`), a middle click behind.
    pub(super) fn aside(button: u32, modifiers: u32) -> Option<Aside> {
        if modifiers & gdk::ModifierType::CONTROL_MASK.bits() != 0 {
            Some(Aside::SystemBrowser)
        } else {
            (button == gdk::BUTTON_MIDDLE).then_some(Aside::TabBehind)
        }
    }

    fn asked_aside(action: &NavigationAction) -> Option<Aside> {
        let clicked = action.navigation_type() == NavigationType::LinkClicked && action.is_user_gesture();
        clicked.then(|| aside(action.mouse_button(), action.modifiers())).flatten()
    }

    /// `popup`: a window of a page, not a page of the panel.
    fn open_outside(web: &WebView, popup: bool, url: &str) {
        if crate::site_act::kept_in(web, popup) {
            return;
        }
        if let Err(error) = crate::open_app::browser::open_link(url) {
            eprintln!("[site-view] link not opened in the system browser: {error}");
        }
    }

    fn new_tab(app: &AppHandle, view: u32, url: &str, front: bool) {
        if let Err(error) = app.emit_to("main", NEW_TAB_EVENT, NewTab { view, url: url.to_string(), front }) {
            eprintln!("[site-view] new tab not delivered: {error}");
        }
    }

    /// The limits of a page, the same for the windows it opens. `view`: the tab
    /// it is in, None for one of those windows.
    fn guard(app: &AppHandle, web: &WebView, popups: &Popups, view: Option<u32>) {
        web.connect_permission_request(|_, request| {
            request.deny();
            true
        });
        web.connect_context_menu(|_, menu, _, _| {
            for item in menu.items() {
                if matches!(
                    item.stock_action(),
                    ContextMenuAction::DownloadLinkToDisk
                        | ContextMenuAction::DownloadImageToDisk
                        | ContextMenuAction::DownloadVideoToDisk
                        | ContextMenuAction::DownloadAudioToDisk
                ) {
                    menu.remove(&item);
                }
            }
            false
        });
        web.connect_decide_policy({
            let app = app.clone();
            move |web, decision, kind| {
                if kind == PolicyDecisionType::Response {
                    let shown = decision.downcast_ref::<ResponsePolicyDecision>().is_none_or(|response| response.is_mime_type_supported());
                    if !shown {
                        decision.ignore();
                    }
                    return !shown;
                }
                let Some(action) = decision.downcast_ref::<NavigationPolicyDecision>().and_then(|asked| asked.navigation_action()) else {
                    decision.ignore();
                    return true;
                };
                let url = action.request().and_then(|request| request.uri()).unwrap_or_default();
                match (target(&url), view) {
                    // Only an address the panel itself could be given.
                    (Target::Here, Some(view)) if is_page(&url) => match asked_aside(&action) {
                        Some(Aside::TabBehind) => new_tab(&app, view, &url, false),
                        Some(Aside::SystemBrowser) => open_outside(web, false, &url),
                        None => return false,
                    },
                    (Target::Here, _) => return false,
                    (Target::SystemBrowser, _) if action.is_user_gesture() => open_outside(web, view.is_none(), &url),
                    (Target::SystemBrowser | Target::Refused, _) => {}
                }
                decision.ignore();
                true
            }
        });
        web.connect_create({
            let app = app.clone();
            // The windows are listed here, and each one's page is guarded by a
            // closure that lists them too: weak, or none would ever be freed.
            let popups = Rc::downgrade(popups);
            move |web, action| {
                let action = action.clone();
                let url = action.request().and_then(|request| request.uri()).unwrap_or_default();
                if !action.is_user_gesture() || target(&url) != Target::Here {
                    return None;
                }
                // A link to a new tab. A sign-in window has none: it follows it.
                if action.navigation_type() == NavigationType::LinkClicked {
                    match view {
                        Some(view) if is_page(&url) => new_tab(&app, view, &url, true),
                        _ => web.load_uri(&url),
                    }
                    return None;
                }
                Some(popup(&app, web, &popups.upgrade()?).upcast())
            }
        });
    }

    /// The window a page opens to sign in ("Continue with Google"): it answers
    /// to the page that opened it, so it has to be a real one.
    fn popup(app: &AppHandle, opener: &WebView, popups: &Popups) -> WebView {
        let web = WebView::with_related_view(opener);
        guard(app, &web, popups, None);
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        window.set_default_size(520, 680);
        window.set_position(gtk::WindowPosition::CenterOnParent);
        let main = opener.toplevel().and_then(|top| top.downcast::<gtk::Window>().ok());
        window.set_transient_for(main.as_ref());
        window.set_destroy_with_parent(true);
        window.add(&web);
        // Whose window it is, never what the page says of itself.
        web.connect_uri_notify({
            let window = window.downgrade();
            move |web| {
                let host = web.uri().and_then(|uri| tauri::Url::parse(&uri).ok()).and_then(|url| url.host_str().map(str::to_string));
                if let Some(window) = window.upgrade() {
                    window.set_title(&host.unwrap_or_default());
                }
            }
        });
        web.connect_ready_to_show({
            let window = window.downgrade();
            move |_| {
                if let Some(window) = window.upgrade() {
                    window.show_all();
                    window.present();
                }
            }
        });
        web.connect_close({
            let window = window.downgrade();
            move |_| {
                if let Some(window) = window.upgrade() {
                    window.close();
                }
            }
        });
        window.connect_destroy({
            let popups = Rc::downgrade(popups);
            move |closed| {
                if let Some(mut popups) = popups.upgrade().as_ref().and_then(|popups| popups.try_borrow_mut().ok()) {
                    popups.retain(|window| window != closed);
                }
            }
        });
        popups.borrow_mut().push(window);
        web
    }

    /// Tells the panel what the page does.
    fn report(app: &AppHandle, view: u32, web: &WebView, asked: &str, failed: &Rc<Cell<bool>>) {
        let ready = Rc::new(Cell::new(false));
        let last = Rc::new(RefCell::new(None::<SiteViewState>));
        let tell = Rc::new({
            let (app, asked) = (app.clone(), asked.to_string());
            let (failed, ready) = (Rc::clone(failed), Rc::clone(&ready));
            move |web: &WebView| {
                let state = SiteViewState {
                    view,
                    url: web.uri().map(|uri| uri.to_string()).filter(|uri| is_page(uri)).unwrap_or_else(|| asked.clone()),
                    title: web.title().map(|title| title.trim().chars().take(MAX_TITLE).collect()).unwrap_or_default(),
                    loading: web.is_loading(),
                    ready: ready.get(),
                    failed: failed.get(),
                    can_go_back: web.can_go_back(),
                    progress: progress(web.estimated_load_progress()),
                };
                if last.borrow().as_ref() == Some(&state) {
                    return;
                }
                last.replace(Some(state.clone()));
                if let Err(error) = app.emit_to("main", CHANGED_EVENT, state) {
                    eprintln!("[site-view] change not delivered: {error}");
                }
            }
        });
        web.connect_load_changed({
            let (tell, ready, failed) = (Rc::clone(&tell), Rc::clone(&ready), Rc::clone(failed));
            move |web, event| {
                match event {
                    LoadEvent::Started => failed.set(false),
                    LoadEvent::Committed => ready.set(true),
                    _ => {}
                }
                tell(web);
            }
        });
        web.connect_load_failed({
            let (tell, failed) = (Rc::clone(&tell), Rc::clone(failed));
            move |web, _, _, error| {
                // Stopped on purpose: by another address, or by `guard`.
                if !error.matches(NetworkError::Cancelled) && !error.matches(PolicyError::FrameLoadInterruptedByPolicyChange) {
                    failed.set(true);
                    tell(web);
                }
                true
            }
        });
        web.connect_web_process_terminated({
            let (tell, failed) = (Rc::clone(&tell), Rc::clone(failed));
            move |web, _| {
                failed.set(true);
                tell(web);
            }
        });
        web.connect_uri_notify({
            let tell = Rc::clone(&tell);
            move |web| tell(web)
        });
        web.connect_title_notify({
            let tell = Rc::clone(&tell);
            move |web| tell(web)
        });
        web.connect_estimated_load_progress_notify({
            let tell = Rc::clone(&tell);
            move |web| tell(web)
        });
        web.connect_is_loading_notify(move |web| tell(web));
    }

}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: f64, y: f64, width: f64, height: f64, page_width: f64) -> Area {
        Area { x, y, width, height, page_width }
    }

    #[test]
    fn the_place_follows_the_zoom_of_kitsubis_page() {
        assert_eq!(area(700.0, 80.0, 600.0, 700.0, 1400.0).in_window(1400), Some((700, 80, 600, 700)));
        // At 125% the same window is 1120 units wide for the page.
        assert_eq!(area(560.0, 64.0, 480.0, 560.0, 1120.0).in_window(1400), Some((700, 80, 600, 700)));
    }

    #[test]
    fn neighbours_neither_gap_nor_overlap_at_any_zoom() {
        for percent in 50..=200 {
            let page = 1400.0 * 100.0 / f64::from(percent);
            for step in 0..40 {
                let cut = 100.3 + f64::from(step) * 1.7;
                let above = area(10.0, 0.0, 300.0, cut, page).in_window(1400).unwrap();
                let below = area(10.0, cut, 300.0, 200.0, page).in_window(1400).unwrap();
                assert_eq!(above.1 + above.3, below.1, "{percent}% at {cut}");
            }
        }
    }

    #[test]
    fn a_place_that_makes_no_sense_shows_nothing() {
        for place in [
            area(0.0, 0.0, 0.0, 100.0, 1400.0),
            area(0.0, 0.0, 100.0, -1.0, 1400.0),
            area(0.0, 0.0, 100.0, 100.0, 0.0),
            area(f64::NAN, 0.0, 100.0, 100.0, 1400.0),
            area(0.0, 0.0, f64::INFINITY, 100.0, 1400.0),
        ] {
            assert_eq!(place.in_window(1400), None, "{place:?}");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn ctrl_click_goes_out_and_a_middle_click_behind() {
        use gtk::gdk::ModifierType;
        use platform::{aside, Aside};
        let ctrl = ModifierType::CONTROL_MASK.bits();
        assert_eq!(aside(1, 0), None);
        assert_eq!(aside(1, ModifierType::SHIFT_MASK.bits()), None);
        assert_eq!(aside(1, ctrl), Some(Aside::SystemBrowser));
        assert_eq!(aside(2, 0), Some(Aside::TabBehind));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_page_leaves_exactly_what_is_in_front_of_it() {
        let page = (700, 80, 600, 500);
        let free = |in_front: &[Place], x, y| platform::uncovered(page, in_front).unwrap().contains_point(x - 700, y - 80);
        // A menu half over the page: only that half is given up.
        let menu = (1200, 100, 200, 50);
        for (x, y, page_there) in [(700, 80, true), (1199, 120, true), (1200, 120, false), (1299, 149, false), (1250, 99, true), (1250, 150, true)] {
            assert_eq!(free(&[menu], x, y), page_there, "{x},{y}");
        }
        // Two of them, one over the other; and one somewhere else.
        assert!(!free(&[menu, (1100, 90, 150, 30)], 1100, 95) && free(&[(0, 0, 100, 100)], 700, 80));
        assert!(platform::uncovered(page, &[(0, 0, 1400, 900)]).unwrap().is_empty(), "under a dialog there is no page");
    }

    /// Asks WebKit itself: its default refuses the cookies of a site inside a
    /// page, and pages published on claude.ai then say "allow cookies".
    #[cfg(target_os = "linux")]
    #[test]
    fn a_site_inside_a_page_keeps_its_cookies() {
        use webkit2gtk::{CookieAcceptPolicy, CookieManagerExt, WebsiteDataManager, WebsiteDataManagerExt};
        // SAFETY: no window is made here, so no display is needed; this is the
        // only test of the usual run that uses GTK, all of it on this thread.
        unsafe { gtk::set_initialized() };
        let dir = std::env::temp_dir().join(format!("thock-site-view-{}", uuid::Uuid::new_v4()));
        let at = |name: &str| dir.join(name).to_string_lossy().into_owned();
        let data = WebsiteDataManager::builder().base_data_directory(at("data")).base_cache_directory(at("cache")).build();
        let cookies = data.cookie_manager().unwrap();
        platform::keep_cookies(&cookies, &at("cookies.sqlite"));
        let policy = gtk::glib::MainContext::default().block_on(cookies.accept_policy_future());
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(policy.unwrap(), CookieAcceptPolicy::Always);
    }

    #[test]
    fn progress_goes_in_steps_and_never_past_its_ends() {
        for (loaded, said) in [(0.0, 0), (0.1, 10), (0.449, 40), (0.999, 95), (1.0, 100), (1.7, 100), (-1.0, 0), (f64::NAN, 0)] {
            assert_eq!(progress(loaded), said, "{loaded}");
        }
    }

    #[test]
    fn only_https_pages_can_be_asked_for() {
        assert_eq!(page_address("https://claude.ai/artifact/abc#page-x").unwrap(), "https://claude.ai/artifact/abc#page-x");
        for url in [
            "http://claude.ai", "file:///etc/passwd", "javascript:alert(1)", "about:blank", "data:text/html,x", "tauri://localhost",
            "asset://localhost/etc/passwd", "thock-preview://localhost/x", "https://user@claude.ai", "https://:x@example.com", "claude.ai", "",
        ] {
            assert!(page_address(url).is_err(), "{url}");
        }
    }

    #[test]
    fn a_site_of_this_computer_is_a_page_and_so_is_its_sign_in() {
        for url in ["http://localhost:5173/", "http://127.0.0.1:8080/a", "http://shop.localhost/", "http://id.shop.localhost:8080/authorize?a=b"] {
            assert_eq!(page_address(url).unwrap(), url);
            assert_eq!(target(url), Target::Here, "{url}");
        }
        assert_eq!(target("blob:http://shop.localhost/1"), Target::Here);
        for url in ["http://tauri.localhost/", "http://ipc.localhost/x", "http://asset.localhost/etc/passwd", "http://user@shop.localhost/", "http://shop.localhost.example.com/", "http://localhost.example.com/", "http://user@localhost:5173/", "http://192.168.1.1/"] {
            assert!(page_address(url).is_err(), "{url}");
            assert_ne!(target(url), Target::Here, "{url}");
        }
    }

    #[test]
    fn kitsubis_own_web_access_is_no_page_by_any_name() {
        for url in ["http://localhost:8765/?token=x", "http://127.0.0.1:8765/", "http://kitsubi.localhost:8765/"] {
            assert!(!is_page_beside(url, Some(8765)), "{url}");
            assert!(is_page_beside(url, Some(8766)) && is_page_beside(url, None), "{url}");
        }
        assert!(!is_page_beside("http://localhost/", Some(80)));
        assert!(is_page_beside("https://example.com:8765/", Some(8765)));
    }

    #[test]
    fn a_page_reaches_neither_files_nor_kitsubis_own_addresses() {
        for url in ["https://claude.ai/login", "about:blank", "about:srcdoc", "blob:https://claude.ai/1", "data:text/html,x", ""] {
            assert_eq!(target(url), Target::Here, "{url}");
        }
        for url in ["http://example.com/", "mailto:someone@example.com"] {
            assert_eq!(target(url), Target::SystemBrowser, "{url}");
        }
        for url in [
            "file:///etc/passwd", "tauri://localhost/", "ipc://localhost/x", "asset://localhost/etc/passwd", "thock-preview://localhost/x",
            "blob:tauri://localhost/1", "vscode://file/x", "javascript:alert(1)", "not an address",
        ] {
            assert_eq!(target(url), Target::Refused, "{url}");
        }
    }

    #[test]
    fn the_panel_reads_the_state_in_camel_case() {
        let state = SiteViewState { view: 3, url: "https://claude.ai/".into(), title: "Claude".into(), loading: true, ready: false, failed: false, can_go_back: true, progress: 40 };
        let json = serde_json::to_value(state).unwrap();
        assert_eq!(json, serde_json::json!({ "view": 3, "url": "https://claude.ai/", "title": "Claude", "loading": true, "ready": false, "failed": false, "canGoBack": true, "progress": 40 }));
        let tab = NewTab { view: 3, url: "https://claude.ai/new".into(), front: true };
        assert_eq!(serde_json::to_value(tab).unwrap(), serde_json::json!({ "view": 3, "url": "https://claude.ai/new", "front": true }));
        let place: Area = serde_json::from_str(r#"{"x":1,"y":2,"width":3,"height":4,"pageWidth":5}"#).unwrap();
        assert_eq!(place, area(1.0, 2.0, 3.0, 4.0, 5.0));
    }
}
