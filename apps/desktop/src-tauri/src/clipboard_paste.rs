//! What a paste holds when the page cannot see it (Linux).
//!
//! WebKitGTK gives the page a paste event with nothing in it when the clipboard
//! holds an image, and no path for files copied in the file manager. The
//! composer then asks here, for that one paste: the clipboard is read in
//! process through GTK, only on the user's paste. macOS and Windows expose
//! images in the event and files through `clipboard_file_snapshot`.

/// Paths of what is on the clipboard: the files copied, or the image, saved
/// among the pasted ones. Empty when it holds neither.
#[tauri::command]
pub async fn clipboard_paste_paths(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    #[cfg(target_os = "linux")]
    {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            gtk_clipboard::read(move |content| {
                let _ = sender.send(content);
            })
        })
        .map_err(|e| format!("cannot reach the main thread: {e}"))?;
        let content = receiver
            .await
            .map_err(|_| "the clipboard read was dropped".to_string())?;
        match content {
            gtk_clipboard::Content::Files(paths) => Ok(paths),
            gtk_clipboard::Content::Image { bytes, extension } => {
                crate::engine::images::store_image_bytes(&bytes, extension).map(|path| vec![path])
            }
            gtk_clipboard::Content::Nothing => Ok(Vec::new()),
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Ok(Vec::new())
    }
}

#[cfg(target_os = "linux")]
mod gtk_clipboard {
    use crate::engine::images::MAX_PASTED_IMAGE_BYTES;
    use gtk::prelude::*;
    use gtk::{gdk, gio};

    pub enum Content {
        Files(Vec<String>),
        Image { bytes: Vec<u8>, extension: &'static str },
        Nothing,
    }

    /// Main thread only. Requests, not waits: a slow owner of the clipboard
    /// never stops the window.
    pub fn read(done: impl FnOnce(Content) + 'static) {
        let clipboard = gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD);
        clipboard.request_contents(&gdk::Atom::intern("text/uri-list"), |clipboard, data| {
            let paths = local_paths(data.uris().iter().map(|uri| uri.as_str()));
            if !paths.is_empty() {
                return done(Content::Files(paths));
            }
            // The bytes as they are when they are PNG: a screenshot always is.
            clipboard.request_contents(&gdk::Atom::intern("image/png"), |clipboard, data| {
                let bytes = data.data();
                if !bytes.is_empty() && bytes.len() <= MAX_PASTED_IMAGE_BYTES {
                    return done(Content::Image { bytes, extension: "png" });
                }
                // Another format, or too big for an engine: a JPEG of it.
                clipboard.request_image(|_, image| done(image.map_or(Content::Nothing, jpeg)));
            });
        });
    }

    fn jpeg(image: &gtk::gdk_pixbuf::Pixbuf) -> Content {
        match image.save_to_bufferv("jpeg", &[("quality", "90")]) {
            Ok(bytes) => Content::Image { bytes, extension: "jpg" },
            Err(error) => {
                eprintln!("[clipboard] cannot encode the pasted image: {error}");
                Content::Nothing
            }
        }
    }

    pub(super) fn local_paths<'a>(uris: impl Iterator<Item = &'a str>) -> Vec<String> {
        uris.filter(|uri| uri.starts_with("file:"))
            .filter_map(|uri| gio::File::for_uri(uri).path())
            .map(|path| path.to_string_lossy().into_owned())
            .collect()
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::gtk_clipboard::{local_paths, read, Content};
    use gtk::{gdk, gdk_pixbuf, glib};

    #[test]
    fn only_local_files_become_paths() {
        let uris = ["file:///tmp/a%20b.png", "https://example.com/x.png", "file:///home/ada/note.md"];
        assert_eq!(local_paths(uris.into_iter()), ["/tmp/a b.png", "/home/ada/note.md"]);
    }

    /// Replaces the clipboard of the display it runs on: use an isolated one.
    /// `broadwayd :7 & GDK_BACKEND=broadway BROADWAY_DISPLAY=:7 cargo test … -- --ignored`
    #[test]
    #[ignore = "needs its own display"]
    fn reads_an_image_copied_by_another_program() {
        assert_eq!(std::env::var("GDK_BACKEND").as_deref(), Ok("broadway"), "never on a real clipboard");
        gtk::init().unwrap();
        let image = gdk_pixbuf::Pixbuf::new(gdk_pixbuf::Colorspace::Rgb, false, 8, 40, 30).unwrap();
        image.fill(0x3355aaff);
        gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD).set_image(&image);
        let main = glib::MainLoop::new(None, false);
        let found = std::rc::Rc::new(std::cell::RefCell::new(None));
        read({
            let (main, found) = (main.clone(), found.clone());
            move |content| {
                *found.borrow_mut() = Some(content);
                main.quit();
            }
        });
        if found.borrow().is_none() {
            main.run();
        }
        let content = found.borrow_mut().take();
        match content {
            Some(Content::Image { bytes, extension }) => {
                assert_eq!(extension, "png");
                assert!(bytes.starts_with(b"\x89PNG"));
            }
            _ => panic!("no image read"),
        }
    }
}
