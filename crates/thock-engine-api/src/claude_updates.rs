//! What a Claude `thinking` block with text is: reasoning, or a sentence the
//! model writes for the user while it works (#163).
//!
//! With `display: "updates"` the reasoning comes back empty and only those
//! sentences have text; with `"summarized"` nothing tells the two apart. The
//! CLI names the mode on the first line of a response in the stream
//! (`thinking_display`) and on every line of the transcript
//! (`thinkingDisplay`), so a conversation reads the same when it is opened
//! again. An older CLI names none: its text stays reasoning.

/// Asks the CLI for `updates`, whatever its own default becomes. Its
/// `showThinkingSummaries` setting still wins; an older CLI ignores it.
pub const LAUNCH_ENV: &str = "CLAUDE_CODE_THINKING_DISPLAY_UPDATES";

/// Whether `thinking` text of this response is for the user. The mode is what
/// the CLI asked for: a channel can serve another maker's model, which sends
/// its reasoning in clear all the same.
pub fn for_the_user(display: Option<&str>, model: Option<&str>) -> bool {
    display == Some("updates") && model.is_some_and(|model| model.contains("claude-"))
}

#[cfg(test)]
mod tests {
    use super::for_the_user;

    #[test]
    fn only_a_claude_model_asked_for_updates_writes_to_the_user() {
        assert!(for_the_user(Some("updates"), Some("claude-opus-5-6")));
        assert!(for_the_user(Some("updates"), Some("us.anthropic.claude-opus-5-6")));
        for (display, model) in [
            (Some("summarized"), Some("claude-opus-5-6")),
            (Some("omitted"), Some("claude-opus-5-6")),
            (None, Some("claude-opus-5-6")),
            (Some("updates"), Some("glm-5")),
            (Some("updates"), None),
        ] {
            assert!(!for_the_user(display, model), "{display:?} {model:?}");
        }
    }
}
