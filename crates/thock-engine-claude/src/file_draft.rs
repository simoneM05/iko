//! The text of a page while Claude writes it.
//!
//! A `Write` call's input streams in as `input_json_delta` pieces of one JSON
//! object, `{"file_path": "...", "content": "..."}`. The artifact panel shows
//! a new HTML page's code as it arrives (packages/chat/src/features/chat/
//! artifact-panel), so this reads the `content` string as far as it has come
//! and hands out only the part decoded since the last piece. It never touches
//! the disk and never runs anything: the frontend shows the text as text.

/// Past this many bytes without the path or the start of the content (the
/// model wrote the keys in another order), the call is not followed: looking
/// again at every piece would cost the whole input each time.
const SEARCH_LIMIT: usize = 8 * 1024;

/// Decoding state of one streamed `Write` input.
#[derive(Default)]
pub(crate) struct FileDraft {
    path: Option<String>,
    /// Byte offset in the JSON up to which `content` is decoded; `None` until
    /// the content string has started.
    at: Option<usize>,
    /// The content ended, or the call is not followed: nothing more to say.
    done: bool,
}

impl FileDraft {
    /// The page's path and the text decoded since the last call, once the
    /// path is known and names an HTML page. `json` is the whole input so far.
    pub(crate) fn next(&mut self, json: &str) -> Option<(String, String)> {
        if self.done {
            return None;
        }
        if self.path.is_none() {
            let Some(path) = string_field(json, "file_path") else {
                self.done = json.len() > SEARCH_LIMIT;
                return None;
            };
            if !is_page(&path) {
                self.done = true;
                return None;
            }
            self.path = Some(path);
        }
        let from = match self.at {
            Some(at) => at,
            None => {
                let Some(at) = field_start(json, "content") else {
                    self.done = json.len() > SEARCH_LIMIT;
                    return None;
                };
                at
            }
        };
        let (text, used, ended) = decode(&json[from..]);
        self.at = Some(from + used);
        self.done = ended;
        if text.is_empty() {
            return None;
        }
        self.path.clone().map(|path| (path, text))
    }
}

fn is_page(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".html") || lower.ends_with(".htm")
}

/// The whole string value of top-level `key`, once it is complete.
fn string_field(json: &str, key: &str) -> Option<String> {
    let start = field_start(json, key)?;
    let end = string_end(json.as_bytes(), start)?;
    serde_json::from_str(&json[start - 1..=end]).ok()
}

/// Byte offset just past the opening quote of the top-level string value of
/// `key`. `None` while the object has not got that far, or when the value is
/// not a string.
fn field_start(json: &str, key: &str) -> Option<usize> {
    let bytes = json.as_bytes();
    let mut depth = 0usize;
    let mut key_next = false;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'{' => {
                depth += 1;
                key_next = depth == 1;
                i += 1;
            }
            b'[' => {
                depth += 1;
                i += 1;
            }
            b'}' | b']' => {
                depth = depth.saturating_sub(1);
                i += 1;
            }
            b',' => {
                key_next = depth == 1;
                i += 1;
            }
            b'"' => {
                let end = string_end(bytes, i + 1)?;
                if depth == 1 && key_next {
                    key_next = false;
                    let colon = skip_space(bytes, end + 1);
                    if bytes.get(colon) != Some(&b':') {
                        return None;
                    }
                    let value = skip_space(bytes, colon + 1);
                    // Keys are plain ASCII here: no escapes to decode.
                    if &json[i + 1..end] == key {
                        return (bytes.get(value) == Some(&b'"')).then_some(value + 1);
                    }
                    i = value;
                } else {
                    i = end + 1;
                }
            }
            _ => i += 1,
        }
    }
    None
}

/// Index of the quote closing the string that starts at `i`.
fn string_end(bytes: &[u8], mut i: usize) -> Option<usize> {
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'"' => return Some(i),
            _ => i += 1,
        }
    }
    None
}

fn skip_space(bytes: &[u8], mut i: usize) -> usize {
    while bytes.get(i).is_some_and(u8::is_ascii_whitespace) {
        i += 1;
    }
    i
}

/// Decodes the inside of a JSON string as far as it is complete: the text,
/// how many bytes it used, and whether the closing quote was reached. An
/// escape cut in half by the stream is left for the next piece.
fn decode(s: &str) -> (String, usize, bool) {
    let bytes = s.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => return (out, i + 1, true),
            b'\\' => {
                let Some(&kind) = bytes.get(i + 1) else { break };
                let simple = match kind {
                    b'"' => Some('"'),
                    b'\\' => Some('\\'),
                    b'/' => Some('/'),
                    b'b' => Some('\u{8}'),
                    b'f' => Some('\u{c}'),
                    b'n' => Some('\n'),
                    b'r' => Some('\r'),
                    b't' => Some('\t'),
                    b'u' => None,
                    _ => {
                        // Not JSON: skip the whole character after the backslash.
                        let len = s[i + 1..].chars().next().map_or(1, char::len_utf8);
                        out.push(char::REPLACEMENT_CHARACTER);
                        i += 1 + len;
                        continue;
                    }
                };
                if let Some(c) = simple {
                    out.push(c);
                    i += 2;
                    continue;
                }
                match unicode_escape(bytes, i) {
                    Escape::Incomplete => break,
                    Escape::Char(c, used) => {
                        out.push(c);
                        i += used;
                    }
                }
            }
            _ => {
                // `i` is always on a character boundary: escapes are ASCII.
                let c = s[i..].chars().next().expect("a character at a boundary");
                out.push(c);
                i += c.len_utf8();
            }
        }
    }
    (out, i, false)
}

enum Escape {
    Incomplete,
    Char(char, usize),
}

/// `\uXXXX` at `i`, with its low half when it is a surrogate pair.
fn unicode_escape(bytes: &[u8], i: usize) -> Escape {
    let Some(unit) = hex4(bytes, i + 2) else {
        return if bytes.len() < i + 6 {
            Escape::Incomplete
        } else {
            Escape::Char(char::REPLACEMENT_CHARACTER, 2)
        };
    };
    if !(0xD800..=0xDBFF).contains(&unit) {
        let c = char::from_u32(u32::from(unit)).unwrap_or(char::REPLACEMENT_CHARACTER);
        return Escape::Char(c, 6);
    }
    // A high surrogate: its pair follows as another escape.
    if bytes.len() < i + 8 {
        return Escape::Incomplete;
    }
    if bytes[i + 6] != b'\\' || bytes[i + 7] != b'u' {
        return Escape::Char(char::REPLACEMENT_CHARACTER, 6);
    }
    let Some(low) = hex4(bytes, i + 8) else {
        return if bytes.len() < i + 12 {
            Escape::Incomplete
        } else {
            Escape::Char(char::REPLACEMENT_CHARACTER, 6)
        };
    };
    if !(0xDC00..=0xDFFF).contains(&low) {
        return Escape::Char(char::REPLACEMENT_CHARACTER, 6);
    }
    let code = 0x10000 + ((u32::from(unit) - 0xD800) << 10) + (u32::from(low) - 0xDC00);
    Escape::Char(char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER), 12)
}

fn hex4(bytes: &[u8], at: usize) -> Option<u16> {
    let digits = std::str::from_utf8(bytes.get(at..at + 4)?).ok()?;
    u16::from_str_radix(digits, 16).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Feeds `json` in pieces of `size` bytes (on character boundaries) and
    /// joins what comes out.
    fn stream(json: &str, size: usize) -> (Option<String>, String) {
        let mut draft = FileDraft::default();
        let mut buffer = String::new();
        let mut path = None;
        let mut text = String::new();
        let mut rest = json;
        while !rest.is_empty() {
            let mut cut = size.min(rest.len());
            while !rest.is_char_boundary(cut) {
                cut += 1;
            }
            buffer.push_str(&rest[..cut]);
            rest = &rest[cut..];
            if let Some((p, piece)) = draft.next(&buffer) {
                path = Some(p);
                text.push_str(&piece);
            }
        }
        (path, text)
    }

    #[test]
    fn hands_out_the_content_of_a_page_piece_by_piece_whatever_the_cuts() {
        let content = "<!doctype html>\n<title>Casco \"3D\" · città 🪖</title>\n<script>/*BUNDLE*/</script>\\end\t";
        let json = serde_json::json!({ "file_path": "/ws/src/index.html", "content": content }).to_string();
        // Escapes written the long way round must decode the same.
        let long = json.replace('🪖', "\\ud83e\\ude96").replace('à', "\\u00e0");
        for size in [1, 2, 3, 5, 7, 64, json.len()] {
            for input in [&json, &long] {
                let (path, text) = stream(input, size);
                assert_eq!(path.as_deref(), Some("/ws/src/index.html"), "size {size}");
                assert_eq!(text, content, "size {size}");
            }
        }
    }

    #[test]
    fn says_nothing_for_other_files_or_an_unexpected_order() {
        let json = serde_json::json!({ "file_path": "/ws/app.ts", "content": "x" }).to_string();
        assert_eq!(stream(&json, 3), (None, String::new()));
        // Content before the path: nothing is shown, and the search stops.
        let late = format!(r#"{{"content":"{}","file_path":"/ws/a.html"}}"#, "x".repeat(SEARCH_LIMIT * 2));
        let mut draft = FileDraft::default();
        assert_eq!(draft.next(&late[..SEARCH_LIMIT + 10]), None);
        assert!(draft.done);
        // A key inside the content does not count as one.
        let inner = r#"{"file_path":"/ws/b.HTM","content":"\"content\":\"no\""}"#;
        assert_eq!(stream(inner, 4), (Some("/ws/b.HTM".into()), "\"content\":\"no\"".into()));
    }

    #[test]
    fn a_broken_escape_becomes_a_replacement_and_never_stalls() {
        let (_, text) = stream(r#"{"file_path":"a.html","content":"x\q\uZZZZ\ud800y\é"}"#, 1);
        // A bad `\u` escape becomes one replacement; the rest stays as text.
        // `\q` -> one, `\u` + bad hex -> one (the hex stays text), lone `\ud800` -> one, `\é` -> one.
        assert_eq!(text, "x\u{FFFD}\u{FFFD}ZZZZ\u{FFFD}y\u{FFFD}");
    }
}
