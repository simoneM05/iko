//! The hand on a page drawn for real, beside a page that stands for Iko's own.
//! It needs a display, so it is not in the usual run. Never on the desktop in
//! use: under a headless compositor, with `--ignored on_a_page`.
//! `IKO_TEST_CODEMIRROR`: a script that puts a CodeMirror 6 with `mk(element)`.

use super::platform::{came_back, Hand};
use super::{Action, STOPS};
use gtk::{glib, prelude::*};
use javascriptcore::ValueExt;
use serde_json::{json, Value};
use std::time::Duration;
use webkit2gtk::{WebView, WebViewExt};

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
<div style="height:3000px"></div><button onclick="out.textContent += ' far'">Far</button>
<script>
window.got = [];
for (const name of ['keydown', 'paste']) addEventListener(name, (e) => got.push(name + ':' + (e.key ?? e.clipboardData.getData('text')) + ':' + e.isTrusted), true);
addEventListener('keydown', (e) => { if (e.key === 'F5') { e.preventDefault(); out.textContent += ' ran'; } });
</script>"#;

async fn run(web: &WebView, script: &str) -> String {
    web.evaluate_javascript_future(script, None, None).await.unwrap().to_str().to_string()
}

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

    async fn see(&self, script: &str) -> String {
        run(&self.page, script).await
    }
}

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

        // A click the page takes as one of the user's.
        let go = trial.find("\"Go\"").await;
        let said = trial.act(json!({ "action": "click", "ref": go })).await.unwrap();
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

        if let Ok(script) = std::env::var("IKO_TEST_CODEMIRROR").map(|file| std::fs::read_to_string(file).unwrap()) {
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

        // The window's focus, and what the user writes, stayed with Iko.
        for _ in 0..12 {
            trial.act(json!({ "action": "press", "key": "Tab", "times": 3 })).await.unwrap();
        }
        assert!(app.has_focus(), "the page took the focus of the window");
        assert_eq!(run(&app, "JSON.stringify([keys, c.value, document.activeElement.id])").await, r#"[[],"","c"]"#);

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
