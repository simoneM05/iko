//! What the hidden terminal shows, as plain text, and artifact links in it.
//!
//! The screen only drives the dialogs that come before the session starts.
//! The link comes from the session transcript (see `transcript.rs`); the
//! screen is the fallback for a CLI that writes none.

/// Enough for every dialog; a page echoed by the CLI must not pile up.
const MAX_SCREEN_BYTES: usize = 256 * 1024;

#[derive(Default)]
enum State {
    #[default]
    Text,
    Escape,
    Charset,
    Csi(String),
    /// OSC/DCS/APC payload: ignored up to BEL or ST.
    Payload { escape: bool },
}

#[derive(Default)]
pub struct Screen {
    state: State,
    text: Vec<u8>,
}

impl Screen {
    pub fn feed(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            self.state = match std::mem::take(&mut self.state) {
                State::Text if byte == 0x1b => State::Escape,
                State::Text => {
                    match byte {
                        b'\r' => self.newline(),
                        b'\n' | b'\t' | 0x20.. => self.text.push(byte),
                        _ => {}
                    }
                    State::Text
                }
                State::Escape => match byte {
                    b'[' => State::Csi(String::new()),
                    b']' | b'P' | b'_' | b'^' | b'X' => State::Payload { escape: false },
                    b'(' | b')' | b'*' | b'+' => State::Charset,
                    _ => State::Text,
                },
                State::Charset => State::Text,
                State::Csi(mut params) => {
                    if (0x40..=0x7e).contains(&byte) {
                        self.csi(byte, &params);
                        State::Text
                    } else {
                        if params.len() < 32 {
                            params.push(byte as char);
                        }
                        State::Csi(params)
                    }
                }
                State::Payload { escape } => match byte {
                    0x07 => State::Text,
                    b'\\' if escape => State::Text,
                    _ => State::Payload { escape: byte == 0x1b },
                },
            };
        }
        if self.text.len() > MAX_SCREEN_BYTES {
            self.text.drain(..self.text.len() - MAX_SCREEN_BYTES / 2);
        }
    }

    fn newline(&mut self) {
        if self.text.last() != Some(&b'\n') {
            self.text.push(b'\n');
        }
    }

    fn csi(&mut self, kind: u8, params: &str) {
        match kind {
            // Cursor forward stands for spaces.
            b'C' => {
                let count = params.parse::<usize>().unwrap_or(1).clamp(1, 500);
                self.text.resize(self.text.len() + count, b' ');
            }
            // Any other movement starts a new piece of text.
            b'A' | b'B' | b'D' | b'E' | b'F' | b'G' | b'H' | b'd' | b'f' => self.newline(),
            _ => {}
        }
    }

    /// Forget what was shown, so an answered dialog is not seen again.
    pub fn clear(&mut self) {
        self.text.clear();
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.text).into_owned()
    }
}

/// The whole string is the link of an artifact on claude.ai, nothing else:
/// no other host, user info, port, query or fragment.
pub fn artifact_url(text: &str) -> Option<String> {
    let id = text
        .strip_prefix("https://claude.ai/code/artifact/")
        .filter(|id| is_uuid(id))
        .or_else(|| {
            text.strip_prefix("https://claude.ai/artifact/").filter(|id| {
                (8..=128).contains(&id.len())
                    && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })
        });
    id.map(|_| text.to_string())
}

/// Two links to the same artifact (claude.ai has two forms of them).
pub fn same_artifact(a: &str, b: &str) -> bool {
    browser_url(a) == browser_url(b)
}

/// The form of the link that opens in a browser. The CLI prints
/// `/code/artifact/<uuid>`; the page lives at `/artifact/<id>`, where the id is
/// the same UUID in base58, padded to 22 digits. Any other link stays as is.
pub fn browser_url(url: &str) -> String {
    const DIGITS: &[u8; 58] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let Some(number) = url
        .strip_prefix("https://claude.ai/code/artifact/")
        .filter(|id| is_uuid(id))
        .and_then(|id| u128::from_str_radix(&id.replace('-', ""), 16).ok())
    else {
        return url.to_string();
    };
    let mut rest = number;
    let mut id = [b'1'; 22];
    for digit in id.iter_mut().rev() {
        *digit = DIGITS[(rest % 58) as usize];
        rest /= 58;
    }
    format!("https://claude.ai/artifact/{}", String::from_utf8_lossy(&id))
}

fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

/// Link from the CLI's own "Created ⧉ <url>" / "Updated ⧉ <url>" line. Other
/// links on screen may be echoed page content. A link cut by a line break is
/// put back together only when the result is a complete one.
pub fn published_url(screen: &str) -> Option<String> {
    let lines: Vec<&str> = screen.lines().map(str::trim).collect();
    lines.iter().enumerate().rev().find_map(|(i, line)| {
        let rest = line.strip_prefix("Created ⧉").or_else(|| line.strip_prefix("Updated ⧉"))?;
        let mut candidate = rest.split_whitespace().next().unwrap_or("").to_string();
        if let Some(url) = artifact_url(&candidate) {
            return Some(url);
        }
        for next in lines[i + 1..].iter().take(3) {
            candidate.push_str(next.split_whitespace().next().unwrap_or(""));
            if let Some(url) = artifact_url(&candidate) {
                return Some(url);
            }
        }
        None
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "https://claude.ai/code/artifact/05f2520e-059b-4eef-9098-b9ffe8cf94d3";

    fn clean(raw: &str) -> String {
        let mut screen = Screen::default();
        screen.feed(raw.as_bytes());
        screen.text()
    }

    #[test]
    fn finds_the_link_through_colors_hyperlinks_and_split_reads() {
        let raw = format!(
            "\x1b[?25l\x1b[2mtool\x1b[0m\r\nCreated \x1b[38;5;12m⧉ \x1b]8;;{URL}\x07{}\x1b[1m{}\x1b]8;;\x1b\\\x1b[0m\r\n",
            &URL[..40],
            &URL[40..]
        );
        assert_eq!(published_url(&clean(&raw)).as_deref(), Some(URL));
        // Same bytes, one at a time: sequences and UTF-8 straddle reads.
        let mut screen = Screen::default();
        for byte in raw.as_bytes() {
            screen.feed(&[*byte]);
        }
        assert_eq!(published_url(&screen.text()).as_deref(), Some(URL));
        assert_eq!(clean("a\x1b[3Cb\x1b(Bc"), "a   bc");
    }

    #[test]
    fn joins_a_link_wrapped_at_any_column() {
        for cut in 1..URL.len() {
            let raw = format!("Updated ⧉ {}\r\n  {}\r\ndone", &URL[..cut], &URL[cut..]);
            assert_eq!(published_url(&clean(&raw)).as_deref(), Some(URL), "cut {cut}");
        }
    }

    #[test]
    fn no_link_or_a_foreign_one_is_no_result() {
        for text in [
            "",
            "Created ⧉",
            "Created ⧉ https://claude.ai/code/artifact/05f2520e",
            "Created ⧉ https://evil.example/code/artifact/05f2520e-059b-4eef-9098-b9ffe8cf94d3",
        ] {
            assert_eq!(published_url(text), None, "{text}");
        }
        // Echoed by the page or the model, not printed by the tool.
        assert_eq!(published_url(&format!("claude: Created ⧉ {URL}\nsee {URL}")), None);
    }

    #[test]
    fn accepts_only_artifact_links_on_claude_ai() {
        assert!(artifact_url(URL).is_some());
        assert!(artifact_url("https://claude.ai/artifact/AbC_123-xyz").is_some());
        for bad in [
            "http://claude.ai/code/artifact/05f2520e-059b-4eef-9098-b9ffe8cf94d3",
            "https://claude.ai.evil.com/artifact/AbC_123-xyz",
            "https://claude.ai@evil.com/artifact/AbC_123-xyz",
            "https://claude.ai:8443/artifact/AbC_123-xyz",
            "https://claude.ai/chat/AbC_123-xyz",
            "https://claude.ai/artifact/../settings",
            "https://claude.ai/artifact/AbC_123-xyz?next=//evil",
            "https://claude.ai/artifact/AbC_123-xyz\nhttps://evil",
        ] {
            assert_eq!(artifact_url(bad), None, "{bad}");
        }
    }

    #[test]
    fn links_are_shown_in_the_form_a_browser_opens() {
        // Pairs as claude.ai itself lists them.
        let short = "https://claude.ai/artifact/1jbD8r6gtpZ9bEYTqKr8PL";
        assert_eq!(browser_url(URL), short);
        assert_eq!(browser_url(short), short);
        assert_eq!(
            browser_url("https://claude.ai/code/artifact/8783fbdf-6871-43e0-9de8-25d8fbf7b4de"),
            "https://claude.ai/artifact/HjaJtAmdChjzrA52C5LxbP"
        );
        assert!(same_artifact(URL, short));
        assert!(!same_artifact(URL, &short.to_lowercase()));
    }
}
