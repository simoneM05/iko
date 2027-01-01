//! The hand on a page drawn for real, beside a page that stands for Kitsubi's own.
//! It needs a display, so it is not in the usual run. Never on the desktop in
//! use: under a headless compositor, with `--ignored on_a_page`.
//! `KITSUBI_TEST_CODEMIRROR`: a script that puts a CodeMirror 6 with `mk(element)`.

use super::platform::{came_back, kept_in, Hand};
use super::{Action, STOPS};
use gtk::{cairo, glib, prelude::*};
use javascriptcore::ValueExt;
use serde_json::{json, Value};
use std::time::Duration;
use webkit2gtk::{NavigationPolicyDecision, NavigationPolicyDecisionExt, PolicyDecisionExt, URIRequestExt, WebView, WebViewExt};

const APP: &str = "<!doctype html><textarea id=c></textarea><script>window.keys=[];addEventListener('keydown',e=>keys.push(e.key),true);c.focus()</script>";
const PAGE: &str = r#"<!doctype html><title>Test</title><style>*{font:14px sans-serif}</style><body>
<label>Name <input id=name></label> <input id=pass type=password aria-label=Password> <input id=otp name=user_pin>
<button id=go onclick="out.textContent += ' clicked:' + event.isTrusted + event.detail">Go</button>
<select id=pick aria-label=Pick onchange="out.textContent += ' chose:' + value"><option value=1>One<option value=2>Two</select>
<div id=rich contenteditable aria-label=Rich style="border:1px solid;height:30px"></div>
<div id=cm style="height:100px;width:400px"></div>
<p id=out>Out:</p>
<iframe id=same srcdoc="<button onclick=&quot;parent.out.textContent += ' framed'&quot;>Inside</button>" style="height:60px"></iframe>
<div style="position:relative;height:40px"><button>Under</button><div style="position:absolute;inset:0;background:#eee">Over</div></div>
<div id=around onclick="out.textContent += ' around'" style="cursor:pointer;width:300px">Pay<iframe id=other sandbox tabindex=0 title=Foreign srcdoc="<body style='background:#cde'>" style="display:block;width:300px;height:60px"></iframe></div>
<a href="mailto:ada@page.test">Mail us</a>
<div id=fields></div><div id=host></div>
<div style="height:3000px"></div><button onclick="out.textContent += ' far'">Far</button>
<script>
window.got = [];
for (const name of ['keydown', 'paste']) addEventListener(name, (e) => got.push(name + ':' + (e.key ?? e.clipboardData.getData('text')) + ':' + e.isTrusted), true);
addEventListener('keydown', (e) => { if (e.key === 'F5') { e.preventDefault(); out.textContent += ' ran'; } });
</script>"#;

async fn run(web: &WebView, script: &str) -> String {
    web.evaluate_javascript_future(script, None, None).await.unwrap().to_str().to_string()
}

/// "Mine": for the user to write. "Free": for anybody, though it sounds alike.
const FIELDS: &str = r#"fields.innerHTML = `
<select aria-label="Mine month" autocomplete=cc-exp-month><option>1</select> <input type=month aria-label="Mine expiry" autocomplete=cc-exp>
<input title="Mine verification code"> <span id=by>Mine login code</span><input aria-labelledby=by>`
+ ['ccnum', 'cardNo', 'cardNumber', 'authCode', 'sms_code', 'totp', '2fa', 'user-pin', 'csc'].map((name) => `<input aria-label="Mine ${name}">`).join('')
+ ['6-digit code', 'codice a 6 cifre', 'codice di verifica', 'codice di sicurezza', 'código de verificación', 'numero della carta', 'scadenza carta', 'mot de passe', 'contraseña', 'Kennwort'].map((name) => `<input placeholder="Mine ${name}">`).join('')
+ ['postal code', 'country code', 'discount code', 'author code', 'scadenza', 'codice fiscale', 'card holder', 'spinning', 'account number', 'shipping'].map((name) => `<input aria-label="Free ${name}">`).join('')
+ '<select aria-label="Free credit card or transfer"><option>1</select><input type=checkbox aria-label="Free show password">'; 1"#;

struct Trial {
    page: WebView,
}

impl Trial {
    async fn act(&self, args: Value) -> Result<String, String> {
        Hand::new(self.page.clone(), "https://page.test".into(), &|| Ok(())).act(Action::parse(&args).unwrap()).await
    }

    /// The reference of the first element found with these words.
    async fn find(&self, words: &str) -> String {
        let listed = self.act(json!({ "action": "elements", "find": words })).await.unwrap();
        let line = listed.lines().find(|line| line.contains("] ") && line.contains(words)).unwrap_or_else(|| panic!("no {words} in {listed}"));
        line[1..line.find(']').unwrap()].to_string()
    }

    /// How many fields of FIELDS are the user's, and how many are not.
    async fn count(&self) -> (usize, usize) {
        let counted = self.see("[fields.querySelectorAll('input, select').length, (fields.innerHTML.match(/Free /g)).length].join()").await;
        let (all, free) = counted.split_once(',').unwrap();
        let (all, free): (usize, usize) = (all.parse().unwrap(), free.parse().unwrap());
        (all - free, free)
    }

    async fn see(&self, script: &str) -> String {
        run(&self.page, script).await
    }
}

/// The colour at a place of the view as the user sees it: red, green, blue.
fn seen_at(web: &WebView, (x, y): (f64, f64)) -> [u8; 3] {
    let mut surface = cairo::ImageSurface::create(cairo::Format::ARgb32, web.allocated_width(), web.allocated_height()).unwrap();
    web.draw(&cairo::Context::new(&surface).unwrap());
    let at = y as usize * surface.stride() as usize + x as usize * 4;
    let data = surface.data().unwrap();
    [data[at + 2], data[at + 1], data[at]]
}

const POINTER: [u8; 3] = [124, 92, 255];

#[test]
#[ignore = "needs a display: run it under a headless compositor"]
fn on_a_page() {
    gtk::init().unwrap();
    let window = gtk::Window::new(gtk::WindowType::Toplevel);
    window.set_default_size(1200, 900);
    let across = gtk::Box::new(gtk::Orientation::Horizontal, 0);
    let (app, page) = (WebView::new(), WebView::new());
    across.pack_start(&app, true, true, 0);
    across.pack_start(&page, true, true, 0);
    window.add(&across);
    window.connect_key_press_event(|_, event| if came_back(event) { glib::Propagation::Stop } else { glib::Propagation::Proceed });
    window.connect_key_release_event(|_, event| if came_back(event) { glib::Propagation::Stop } else { glib::Propagation::Proceed });
    window.show_all();
    // What Kitsubi's own handler asks (site_view.rs, `guard`).
    let asked = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let noted = asked.clone();
    page.connect_decide_policy(move |web, decision, _| {
        let Some(action) = decision.downcast_ref::<NavigationPolicyDecision>().and_then(|asked| asked.navigation_action()) else { return false };
        let url = action.request().and_then(|request| request.uri()).unwrap_or_default().to_string();
        if !url.starts_with("mailto:") {
            return false;
        }
        noted.borrow_mut().push((url, action.is_user_gesture(), kept_in(web, false)));
        decision.ignore();
        true
    });
    app.load_html(APP, Some("https://app.test/"));
    page.load_html(PAGE, Some("https://page.test/"));
    glib::MainContext::default().block_on(async move {
        while app.is_loading() || page.is_loading() || !page.is_mapped() {
            glib::timeout_future(Duration::from_millis(50)).await;
        }
        app.grab_focus();
        let trial = Trial { page };

        let all = trial.act(json!({ "action": "elements" })).await.unwrap();
        eprintln!("{all}");
        for line in ["field \"Name\" (empty)", "button \"Go\"", "button \"Inside\"", "\"Password\" (the user writes this one)"] {
            assert!(all.contains(line), "{line}");
        }

        // A click the page takes as one of the user's, with the pointer there.
        let go = trial.find("\"Go\"").await;
        let middle = trial.see("(() => { const at = go.getBoundingClientRect(); return [at.x + at.width / 2, at.y + at.height / 2, innerWidth].join() })()").await;
        let middle: Vec<f64> = middle.split(',').map(|each| each.parse().unwrap()).collect();
        let size = f64::from(trial.page.allocated_width()) / middle[2];
        // Inside the arrow, whose tip is in the middle.
        let there = (middle[0] * size + 3.0, middle[1] * size + 8.0);
        assert_ne!(seen_at(&trial.page, there), POINTER);
        let said = trial.act(json!({ "action": "click", "ref": go })).await.unwrap();
        assert_eq!(seen_at(&trial.page, there), POINTER);
        // Where the page steps aside for Kitsubi, so does the pointer.
        let visible = std::rc::Rc::new(std::cell::RefCell::new(Some(cairo::Region::create_rectangle(&cairo::RectangleInt::new(0, 0, 1, 1)))));
        crate::site_view::cut_out(&trial.page, &visible);
        assert_ne!(seen_at(&trial.page, there), POINTER);
        *visible.borrow_mut() = None;
        assert_eq!(seen_at(&trial.page, there), POINTER);
        crate::site_pointer::hide();
        assert_ne!(seen_at(&trial.page, there), POINTER);
        assert!(said.contains("Out: clicked:true1"), "{said}");
        let said = trial.act(json!({ "action": "click", "ref": go })).await.unwrap();
        assert!(said.contains("clicked:true1 clicked:true1"), "two clicks are not a double one: {said}");
        trial.act(json!({ "action": "click", "ref": trial.find("Inside").await })).await.unwrap();
        trial.act(json!({ "action": "click", "ref": trial.find("Far").await })).await.unwrap();
        let out = trial.see("out.textContent").await;
        assert!(out.contains("framed") && out.contains("far"), "{out}");
        let covered = trial.act(json!({ "action": "click", "ref": trial.find("Under").await })).await.unwrap_err();
        assert!(covered.contains("covered"), "{covered}");

        // Writing.
        let name = trial.find("Name").await;
        let said = trial.act(json!({ "action": "type", "ref": name, "text": "caffè 日本" })).await.unwrap();
        assert!(said.contains("holds exactly") && !said.contains("caffè"), "{said}");
        trial.act(json!({ "action": "type", "ref": name, "text": "Ada" })).await.unwrap();
        trial.act(json!({ "action": "type", "ref": name, "text": " L", "add": true })).await.unwrap();
        assert_eq!(trial.see("document.getElementById('name').value").await, "Ada L");
        let rich = trial.find("Rich").await;
        trial.act(json!({ "action": "type", "ref": rich, "text": "first" })).await.unwrap();
        trial.act(json!({ "action": "type", "ref": rich, "text": "second" })).await.unwrap();
        assert_eq!(trial.see("rich.textContent").await, "second");
        trial.act(json!({ "action": "type", "ref": trial.find("Pick").await, "text": "two" })).await.unwrap();
        assert!(trial.see("out.textContent").await.contains("chose:2"));

        // What is the user's to write.
        trial.see("pass.value = 'hunter2'; otp.value = '4711'").await;
        for words in ["Password", "user_pin"] {
            let secret = trial.find(words).await;
            for action in [json!({ "action": "type", "ref": secret, "text": "x" }), json!({ "action": "press", "ref": secret, "key": "x" }), json!({ "action": "press", "ref": secret, "key": "Ctrl+C" }), json!({ "action": "press", "ref": secret, "key": "Ctrl+V", "text": "x" })] {
                let refused = trial.act(action.clone()).await.unwrap_err();
                assert!(refused.contains("for the user to write"), "{action}: {refused}");
            }
        }
        assert_eq!(trial.see("pass.value + otp.value").await, "hunter24711");
        let all = trial.act(json!({ "action": "elements" })).await.unwrap();
        assert!(!all.contains("hunter2") && !all.contains("4711"));
        // Shown by the page, it is still a password.
        trial.see("pass.type = 'text'").await;
        assert!(trial.act(json!({ "action": "type", "ref": trial.find("Password").await, "text": "x" })).await.is_err());

        // So is one the page changes later, in a component or in a frame of its own.
        trial.see("host.attachShadow({ mode: 'open' }).innerHTML = '<button>In a component</button>'").await;
        trial.act(json!({ "action": "elements" })).await.unwrap();
        trial.see("host.shadowRoot.innerHTML = '<input id=deep type=password aria-label=Deep>'; same.contentDocument.body.insertAdjacentHTML('beforeend', '<input id=framed type=password aria-label=Framed>')").await;
        trial.see("host.shadowRoot.getElementById('deep').type = same.contentDocument.getElementById('framed').type = 'text'").await;
        for words in ["Deep", "Framed"] {
            let refused = trial.act(json!({ "action": "type", "ref": trial.find(words).await, "text": "x" })).await;
            assert!(refused.as_ref().is_err_and(|said| said.contains("for the user to write")), "{words}: {refused:?}");
        }
        // Fields known by their words, whatever draws them.
        trial.see(FIELDS).await;
        let all = trial.act(json!({ "action": "elements" })).await.unwrap();
        for line in all.lines() {
            let theirs = line.contains("the user writes this one");
            assert!(!(line.contains("Mine ") && !theirs) && !(line.contains("Free ") && theirs), "{line}");
        }
        assert_eq!((all.matches("Mine ").count(), all.matches("Free ").count()), trial.count().await);
        trial.see("fields.innerHTML = ''").await;

        // A part of another site is not to click, whatever is around it.
        let around = trial.find("Pay").await;
        trial.act(json!({ "action": "click", "ref": around })).await.unwrap_err();
        trial.see("other.style.width = '60px'").await;
        trial.act(json!({ "action": "click", "ref": around })).await.unwrap();
        assert!(trial.see("out.textContent").await.contains("around"));
        trial.see("other.style.width = '300px'").await;
        let refused = trial.act(json!({ "action": "click", "ref": around })).await.unwrap_err();
        assert!(refused.contains("another site") && !refused.contains("covered"), "{refused}");
        assert!(!trial.act(json!({ "action": "elements" })).await.unwrap().contains("Foreign"));
        trial.see("other.focus()").await;
        assert!(trial.act(json!({ "action": "press", "key": "Enter" })).await.unwrap_err().contains("another site"));
        trial.see("around.remove(); 1").await;

        // A link that would open another program is left to the user.
        let said = trial.act(json!({ "action": "click", "ref": trial.find("Mail us").await })).await.unwrap();
        assert_eq!(asked.take(), [("mailto:ada@page.test".to_string(), true, true)], "address, gesture, kept");
        assert!(said.contains("was not opened"), "{said}");
        assert!(!trial.act(json!({ "action": "click", "ref": go })).await.unwrap().contains("was not opened"));

        // Keys, and what replaces the clipboard of the user.
        trial.see("got.length = 0").await;
        let said = trial.act(json!({ "action": "press", "ref": name, "key": "F5" })).await.unwrap();
        assert!(said.contains(" ran"), "{said}");
        assert_eq!(trial.see("out.textContent.length > 0 && got[0]").await, "keydown:F5:true", "the page was not loaded again");
        trial.act(json!({ "action": "press", "ref": name, "key": "Ctrl+a" })).await.unwrap();
        trial.act(json!({ "action": "press", "key": "Ctrl+x" })).await.unwrap();
        assert_eq!(trial.see("document.getElementById('name').value").await, "");
        trial.act(json!({ "action": "press", "key": "Ctrl+v" })).await.unwrap();
        trial.act(json!({ "action": "press", "key": "Ctrl+v", "text": "!" })).await.unwrap();
        assert_eq!(trial.see("document.getElementById('name').value").await, "Ada L!");
        trial.act(json!({ "action": "press", "key": "Backspace", "times": 2 })).await.unwrap();
        assert_eq!(trial.see("document.getElementById('name').value").await, "Ada ");

        if let Ok(script) = std::env::var("KITSUBI_TEST_CODEMIRROR").map(|file| std::fs::read_to_string(file).unwrap()) {
            trial.see(&format!("{script};window.view = window.mk(cm); 1")).await;
            let editor = trial.find("code editor").await;
            for text in ["SELECT 1;\nSELECT 2;", "SELECT 3;"] {
                let said = trial.act(json!({ "action": "type", "ref": editor, "text": text })).await.unwrap();
                eprintln!("{said}");
                assert_eq!(trial.see("view.state.doc.toString()").await, text);
            }
            trial.act(json!({ "action": "type", "ref": editor, "text": " --x", "add": true })).await.unwrap();
            trial.act(json!({ "action": "press", "key": "Ctrl+V", "text": "\nY" })).await.unwrap();
            assert_eq!(trial.see("view.state.doc.toString()").await, "SELECT 3; --x\nY");
        } else {
            eprintln!("CodeMirror not tried");
        }

        // Scrolling and waiting.
        let said = trial.act(json!({ "action": "scroll", "to": "bottom" })).await.unwrap();
        assert!(said.contains("100%"), "{said}");
        trial.act(json!({ "action": "scroll", "to": "top" })).await.unwrap();
        assert_eq!(trial.see("scrollY").await, "0");
        trial.see("setTimeout(() => { out.textContent += ' <b>late'; }, 700); 1").await;
        let said = trial.act(json!({ "action": "wait", "text": "LATE", "seconds": 5 })).await.unwrap();
        assert!(said.starts_with("It is there.") && said.contains("<b>late"), "{said}");
        assert!(trial.act(json!({ "action": "wait", "text": "never", "seconds": 0.3 })).await.unwrap().starts_with("It is not there yet."));

        // The window's focus, and what the user writes, stayed with Kitsubi.
        for _ in 0..12 {
            trial.act(json!({ "action": "press", "key": "Tab", "times": 3 })).await.unwrap();
        }
        assert!(app.has_focus(), "the page took the focus of the window");
        assert_eq!(run(&app, "JSON.stringify([keys, c.value, document.activeElement.id])").await, r#"[[],"","c"]"#);

        // Off the screen in the middle of an action, it goes no further.
        let hide = async {
            glib::timeout_future(Duration::from_millis(300)).await;
            trial.page.hide();
        };
        let (waited, ()) = tokio::join!(trial.act(json!({ "action": "wait", "seconds": 1 })), hide);
        assert!(waited.unwrap_err().contains("on screen"));
        trial.page.show();

        // Stopped, or on another site, nothing more happens.
        let before = trial.see("out.textContent").await;
        let stopped = || Err("stopped".to_string());
        let click = Action::parse(&json!({ "action": "click", "ref": go })).unwrap();
        assert_eq!(Hand::new(trial.page.clone(), "https://page.test".into(), &stopped).act(click.clone()).await.unwrap_err(), "stopped");
        let elsewhere = Hand::new(trial.page.clone(), "https://other.test".into(), &|| Ok(())).act(click).await.unwrap_err();
        assert!(elsewhere.contains("https://page.test"), "{elsewhere}");
        assert_eq!(trial.see("out.textContent").await, before);
    });
    assert_eq!(STOPS.load(std::sync::atomic::Ordering::SeqCst), 0);
}
