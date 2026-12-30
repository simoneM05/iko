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

/// The answer of a permission card: `{"decision":"allow"}`, or nothing for a no.
pub fn allowed_by(answer: Option<&serde_json::Value>) -> Result<bool, String> {
    match answer {
        None => Ok(false),
        Some(value) if *value == serde_json::json!({ "decision": "allow" }) => Ok(true),
        Some(_) => Err("invalid tool permission decision".into()),
    }
}

/// Claude stream-json `control_response` for a `can_use_tool` request: reply
/// using the exact input parked by the host.
pub fn tool_permission_response(
    request_id: &str,
    tool_name: &str,
    reply: Result<&serde_json::Value, ToolDenial>,
) -> serde_json::Value {
    let response = match reply {
        Ok(input) => serde_json::json!({ "behavior": "allow", "updatedInput": input }),
        Err(denial) => {
            let message = match denial {
                ToolDenial::User => format!("The user denied permission for this {tool_name} call."),
                ToolDenial::Timeout => format!(
                    "Nobody answered the permission prompt for this {tool_name} call in time, so it was denied. Work around it, or tell the user what you would have run so they can approve it."
                ),
                ToolDenial::Unshown => format!(
                    "The {tool_name} call was denied automatically because its permission request could not be shown to the user. Work around it, or tell the user what you would have run so they can approve it another way."
                ),
            };
            serde_json::json!({ "behavior": "deny", "message": message })
        }
    };
    serde_json::json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": response },
    })
}
