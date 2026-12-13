//! Permessi degli strumenti chiesti dal motore durante un turno.

/// Why the host denied a tool call. The model reads the deny text and its next
/// step differs: the user said no, nobody answered, or nobody was asked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ToolDenial {
    /// The user pressed Deny on the approval card.
    User,
    /// The card got no answer before the host's deadline.
    Timeout,
    /// No card was shown: no chat UI, plan exit, or the visible turn had ended.
    Unshown,
}
