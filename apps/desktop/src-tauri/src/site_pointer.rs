//! The pointer of the agent, over the page it uses in the Browser panel
//! (Linux): the user sees where it goes and where it clicks.
//!
//! It is drawn over the view, not in the page: the page cannot see it, move it
//! or cover it, and it is not in the picture an agent gets (`page_image`). The
//! pointer of the user is another one, and stays where it is.

use gtk::{cairo, glib, prelude::*};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::{Duration, Instant};
use webkit2gtk::WebView;

type Spot = (f64, f64);

/// How long it stays after the last thing done: as long as the panel says that
/// an agent is at work (SitePanel.tsx).
const REST: Duration = Duration::from_secs(30);
const FADE: Duration = Duration::from_millis(300);
const RING: Duration = Duration::from_millis(350);
/// The widest it draws around its place.
const REACH: f64 = 30.0;
/// The arrow, from its tip.
const ARROW: [Spot; 7] = [(0.0, 0.0), (0.0, 19.0), (4.6, 15.0), (7.6, 22.0), (11.0, 20.5), (8.0, 13.8), (14.0, 13.8)];
/// Kitsubi's own colour, that of the ring in `site_act.js`.
const COLOUR: (f64, f64, f64) = (124.0 / 255.0, 92.0 / 255.0, 1.0);

#[derive(Clone, Copy)]
struct Motion {
    from: Spot,
    to: Spot,
    began: Instant,
    lasts: Duration,
    clicked: Option<Instant>,
    /// When it last did something, or will have.
    used: Instant,
}

/// How far along, from 0 to 1.
fn part(now: Instant, began: Instant, lasts: Duration) -> f64 {
    if lasts.is_zero() {
        return 1.0;
    }
    (now.saturating_duration_since(began).as_secs_f64() / lasts.as_secs_f64()).min(1.0)
}

fn time_for(from: Spot, to: Spot) -> Duration {
    let far = (to.0 - from.0).hypot(to.1 - from.1);
    if far < 1.0 { Duration::ZERO } else { Duration::from_millis((120.0 + far * 0.35).min(420.0) as u64) }
}

impl Motion {
    fn place(&self, now: Instant) -> Spot {
        let at = part(now, self.began, self.lasts);
        let at = at * at * (3.0 - 2.0 * at);
        (self.from.0 + (self.to.0 - self.from.0) * at, self.from.1 + (self.to.1 - self.from.1) * at)
    }

    fn strength(&self, now: Instant) -> f64 {
        1.0 - part(now, self.used + REST, FADE)
    }

    /// How far the ring of a click is.
    fn ring(&self, now: Instant) -> Option<f64> {
        self.clicked.map(|at| part(now, at, RING)).filter(|at| *at < 1.0)
    }

    fn still(&self, now: Instant) -> bool {
        let fading = self.strength(now);
        part(now, self.began, self.lasts) >= 1.0 && self.ring(now).is_none() && (fading == 1.0 || fading == 0.0)
    }
}

struct Pointer {
    web: glib::WeakRef<WebView>,
    motion: Cell<Option<Motion>>,
    /// Where it was last drawn, to be cleaned.
    drawn: Cell<Option<Spot>>,
    moving: Cell<bool>,
}

thread_local! {
    static POINTERS: RefCell<Vec<Rc<Pointer>>> = const { RefCell::new(Vec::new()) };
}

/// Sends it to a place of the view; how long it takes to be there. It is there
/// by then also when nothing is drawn, as with the window covered.
pub fn glide(web: &WebView, to: Spot) -> Duration {
    let pointer = of(web);
    let now = Instant::now();
    let shown = pointer.motion.get().filter(|motion| motion.strength(now) > 0.0);
    let from = shown.map_or((f64::from(web.allocated_width()) / 2.0, f64::from(web.allocated_height()) / 2.0), |motion| motion.place(now));
    let lasts = if animated() { time_for(from, to) } else { Duration::ZERO };
    pointer.go(Motion { from, to, began: now, lasts, clicked: shown.and_then(|motion| motion.clicked), used: now + lasts });
    lasts
}

/// Shows it where it is, for something done without a place of its own.
pub fn stay(web: &WebView) {
    let now = Instant::now();
    let at = of(web).motion.get().filter(|motion| motion.strength(now) > 0.0).map(|motion| motion.to);
    glide(web, at.unwrap_or((f64::from(web.allocated_width()) / 2.0, f64::from(web.allocated_height()) / 2.0)));
}

/// It clicks at `at`.
pub fn click(web: &WebView, at: Spot) {
    let now = Instant::now();
    of(web).go(Motion { from: at, to: at, began: now, lasts: Duration::ZERO, clicked: animated().then_some(now), used: now });
}

/// The user stopped the agents. Of the main thread, where the views are.
pub fn hide() {
    let all = POINTERS.with(|pointers| pointers.borrow().clone());
    for pointer in all {
        pointer.motion.set(None);
        pointer.redraw();
    }
}

fn animated() -> bool {
    gtk::Settings::default().is_none_or(|settings| settings.is_gtk_enable_animations())
}

fn of(web: &WebView) -> Rc<Pointer> {
    let known = POINTERS.with(|pointers| {
        let mut pointers = pointers.borrow_mut();
        pointers.retain(|pointer| pointer.web.upgrade().is_some());
        pointers.iter().find(|pointer| pointer.web.upgrade().as_ref() == Some(web)).cloned()
    });
    if let Some(pointer) = known {
        return pointer;
    }
    let pointer = Rc::new(Pointer { web: web.downgrade(), motion: Cell::default(), drawn: Cell::default(), moving: Cell::default() });
    let drawing = pointer.clone();
    // After WebKit has drawn the page, and inside what site_view.rs leaves of
    // it: never over a menu or a window of Kitsubi.
    web.connect_local("draw", true, move |values| {
        if let Ok(picture) = values[1].get::<cairo::Context>() {
            drawing.draw(&picture);
        }
        Some(false.to_value())
    });
    POINTERS.with(|pointers| pointers.borrow_mut().push(pointer.clone()));
    pointer
}

impl Pointer {
    fn go(self: &Rc<Self>, motion: Motion) {
        self.motion.set(Some(motion));
        self.animate();
        let pointer = Rc::downgrade(self);
        // It rests without a single redraw, then goes away.
        glib::timeout_add_local_once(motion.used.saturating_duration_since(Instant::now()) + REST + Duration::from_millis(20), move || {
            if let Some(pointer) = pointer.upgrade() {
                pointer.animate();
            }
        });
    }

    fn animate(self: &Rc<Self>) {
        self.redraw();
        let Some(web) = self.web.upgrade() else { return };
        if self.moving.replace(true) {
            return;
        }
        let pointer = Rc::downgrade(self);
        web.add_tick_callback(move |_, _| {
            let Some(pointer) = pointer.upgrade() else { return glib::ControlFlow::Break };
            pointer.redraw();
            if pointer.motion.get().is_some_and(|motion| !motion.still(Instant::now())) {
                return glib::ControlFlow::Continue;
            }
            pointer.moving.set(false);
            glib::ControlFlow::Break
        });
    }

    /// Only around where it was and where it is.
    fn redraw(&self) {
        let Some(web) = self.web.upgrade() else { return };
        let now = self.motion.get().map(|motion| motion.place(Instant::now()));
        for (x, y) in [self.drawn.get(), now].into_iter().flatten() {
            let side = 2 * REACH as i32 + 2;
            web.queue_draw_area((x - REACH) as i32 - 1, (y - REACH) as i32 - 1, side, side);
        }
    }

    fn draw(&self, picture: &cairo::Context) {
        let now = Instant::now();
        self.drawn.set(None);
        let Some(motion) = self.motion.get() else { return };
        let (strength, (x, y)) = (motion.strength(now), motion.place(now));
        if strength <= 0.0 || picture.save().is_err() {
            return;
        }
        self.drawn.set(Some((x, y)));
        let (red, green, blue) = COLOUR;
        picture.translate(x, y);
        if let Some(at) = motion.ring(now) {
            picture.arc(0.0, 0.0, 5.0 + 20.0 * at, 0.0, std::f64::consts::TAU);
            picture.set_line_width(3.0);
            picture.set_source_rgba(red, green, blue, strength * (1.0 - at));
            let _ = picture.stroke();
        }
        for (across, down) in ARROW {
            picture.line_to(across, down);
        }
        picture.close_path();
        picture.set_line_join(cairo::LineJoin::Round);
        // Two borders, or it is lost on a page as light, or as dark, as one.
        for (width, shade, alpha) in [(4.5, 0.0, 0.3), (3.0, 1.0, 1.0)] {
            picture.set_line_width(width);
            picture.set_source_rgba(shade, shade, shade, alpha * strength);
            let _ = picture.stroke_preserve();
        }
        picture.set_source_rgba(red, green, blue, strength);
        let _ = picture.fill();
        let _ = picture.restore();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn ms(time: u64) -> Duration {
        Duration::from_millis(time)
    }

    #[test]
    fn it_goes_to_its_place_and_is_there_in_time() {
        let began = Instant::now();
        let motion = Motion { from: (0.0, 100.0), to: (200.0, 0.0), began, lasts: ms(200), clicked: None, used: began + ms(200) };
        assert_eq!(motion.place(began), (0.0, 100.0));
        assert_eq!(motion.place(began + ms(100)), (100.0, 50.0));
        assert_eq!(motion.place(began + ms(5000)), (200.0, 0.0));
        assert!(!motion.still(began + ms(100)) && motion.still(began + ms(200)));
        assert_eq!(time_for((5.0, 5.0), (5.0, 5.0)), Duration::ZERO);
        assert!(time_for((0.0, 0.0), (10.0, 0.0)) < time_for((0.0, 0.0), (400.0, 0.0)));
        assert_eq!(time_for((0.0, 0.0), (4000.0, 3000.0)), ms(420));
    }

    #[test]
    fn it_rests_and_then_goes_away() {
        let began = Instant::now();
        let motion = Motion { from: (1.0, 1.0), to: (1.0, 1.0), began, lasts: Duration::ZERO, clicked: Some(began), used: began };
        assert_eq!(motion.ring(began), Some(0.0));
        assert_eq!(motion.ring(began + RING), None);
        assert_eq!((motion.strength(began), motion.strength(began + REST)), (1.0, 1.0));
        assert!(motion.still(began + REST) && !motion.still(began + REST + FADE / 2));
        assert_eq!(motion.strength(began + REST + FADE), 0.0);
        assert!(motion.still(began + REST + FADE));
    }
}
