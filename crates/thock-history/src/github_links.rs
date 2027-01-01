//! The issue a conversation is about and the pull request it opened, read from
//! its own transcript while it is scanned. No network and no `gh`: only what
//! the conversation itself says.

use serde_json::Value;

const COMMAND: &str = "gh pr create";
const HOST: &str = "https://github.com/";
/// How many lines after `gh pr create` its answer may come: a tool's result can
/// follow a few records of the CLI's own.
const ANSWER_WITHIN: u8 = 8;

/// The first address of an issue in `text`, without what follows the number.
pub(super) fn issue_in(text: &str) -> Option<String> {
    addresses(text, "issues").next().map(|(_, url)| url.to_string())
}

/// Every `https://github.com/<owner>/<repo>/<kind>/<number>`, with where it starts.
fn addresses<'a>(text: &'a str, kind: &'a str) -> impl Iterator<Item = (usize, &'a str)> {
    text.match_indices(HOST).filter_map(move |(start, _)| {
        let rest = &text[start + HOST.len()..];
        let mut parts = rest.splitn(4, '/');
        let named = |part: &str| {
            !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        };
        let (owner, repo, found, tail) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
        if !named(owner) || !named(repo) || found != kind {
            return None;
        }
        let digits = tail.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 {
            return None;
        }
        let end = start + HOST.len() + owner.len() + repo.len() + found.len() + 3 + digits;
        Some((start, &text[start..end]))
    })
}

/// Follows a transcript line by line and keeps the last pull request opened.
#[derive(Default)]
pub(super) struct PullWatch {
    waiting: u8,
    pub(super) pull: Option<String>,
}

impl PullWatch {
    pub(super) fn line(&mut self, engine: &str, value: &Value) {
        // Claude Code writes down itself each pull request it opens.
        if engine == "claude" {
            if value.get("type").and_then(Value::as_str) == Some("pr-link") {
                let url = value.get("prUrl").and_then(Value::as_str).unwrap_or_default();
                if let Some((_, url)) = addresses(url, "pull").next() {
                    self.pull = Some(url.to_string());
                }
            }
            return;
        }
        // The other agents: the command, then its answer, in the same record
        // or in one that follows. The command's own text may name other pull
        // requests, in the description it writes.
        if any_text(value, &mut |text| text.contains(COMMAND)) {
            self.waiting = ANSWER_WITHIN;
        } else if self.waiting == 0 {
            return;
        } else {
            self.waiting -= 1;
        }
        let mut opened = None;
        any_text(value, &mut |text| {
            if !text.contains(COMMAND) {
                opened = printed_pull(text);
            }
            opened.is_some()
        });
        if opened.is_some() {
            self.waiting = 0;
            self.pull = opened;
        }
    }
}

/// `gh pr create` prints the address on a line of its own. Some CLIs keep the
/// output as JSON inside a string, where the line ends are escaped.
fn printed_pull(text: &str) -> Option<String> {
    addresses(text, "pull").find_map(|(start, url)| {
        let before = &text[..start];
        let after = &text[start + url.len()..];
        let alone = (before.is_empty() || before.ends_with(['\n', '"']) || before.ends_with("\\n"))
            && (after.is_empty() || after.starts_with(['\n', '\r', '"', '\\']));
        alone.then(|| url.to_string())
    })
}

/// Whether `test` holds for any text inside `value`; stops at the first.
fn any_text(value: &Value, test: &mut dyn FnMut(&str) -> bool) -> bool {
    match value {
        Value::String(text) => test(text),
        Value::Array(items) => items.iter().any(|item| any_text(item, test)),
        Value::Object(fields) => fields.values().any(|field| any_text(field, test)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn watched(engine: &str, lines: &[Value]) -> Option<String> {
        let mut watch = PullWatch::default();
        for line in lines {
            watch.line(engine, line);
        }
        watch.pull
    }

    #[test]
    fn an_issue_is_read_without_what_follows_it() {
        assert_eq!(
            issue_in("**#12 Title**\nhttps://github.com/o/my-repo.js/issues/12#issuecomment-3").as_deref(),
            Some("https://github.com/o/my-repo.js/issues/12")
        );
        for text in ["#12", "https://github.com/o/r/pull/12", "https://github.com/o/r/issues/", "https://github.com/o/r/issues", "https://github.com/o r/x/issues/3"] {
            assert_eq!(issue_in(text), None, "{text}");
        }
    }

    #[test]
    fn claude_says_which_pulls_it_opened_and_the_last_one_counts() {
        let link = |n: u32| json!({"type": "pr-link", "prNumber": n, "prUrl": format!("https://github.com/o/r/pull/{n}")});
        let talk = json!({"type": "user", "message": {"content": "gh pr create"}});
        let other = json!({"type": "assistant", "message": {"content": "https://github.com/o/r/pull/9"}});
        assert_eq!(watched("claude", &[link(1), link(2), talk, other]).as_deref(), Some("https://github.com/o/r/pull/2"));
    }

    #[test]
    fn other_engines_are_read_from_the_answer_to_the_command() {
        let command = json!({"type": "call", "arguments": "gh pr create --body 'After https://github.com/o/r/pull/1'"});
        let noise = json!({"type": "event", "text": "see https://github.com/o/r/pull/2 too"});
        let answer = json!({"type": "output", "output": "{\"output\":\"Creating\\nhttps://github.com/o/r/pull/3\\n\"}"});
        assert_eq!(watched("codex", &[command.clone(), noise.clone(), answer.clone()]).as_deref(), Some("https://github.com/o/r/pull/3"));
        // One record holds both.
        let both = json!({"input": {"command": "gh pr create --fill"}, "output": "https://github.com/o/r/pull/4\n"});
        assert_eq!(watched("opencode", &[both]).as_deref(), Some("https://github.com/o/r/pull/4"));
        // Read, not opened: no command before it, or too long before.
        assert_eq!(watched("codex", &[answer.clone()]), None);
        let mut late = vec![command];
        late.extend(std::iter::repeat_n(noise, ANSWER_WITHIN as usize));
        late.push(answer);
        assert_eq!(watched("codex", &late), None);
    }
}
