//! Distribuzioni di Qoder (Global/CN): stanno qui perché anche la cronologia
//! (thock-history) le usa senza dipendere dal crate motore.

/// Qoder ships two distributions with independent binaries and config dirs
/// (reference qoder_provider_profile.rs): Global (`qodercli`, `~/.qoder`)
/// and CN (`qoderclicn`, `~/.qoder-cn`). Each is a sibling engine id sharing
/// the one ACP driver — the pi/omp family pattern: sessions key off the
/// engine id, so `qoder/<id>` and `qoder-cn/<id>` never collide and no
/// profile-qualified identity is needed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QoderDistribution {
    Global,
    Cn,
}

impl QoderDistribution {
    pub fn engine_id(self) -> &'static str {
        match self {
            Self::Global => "qoder",
            Self::Cn => "qoder-cn",
        }
    }

    /// CLI binary behind the engine id (the `qoder` binary is the IDE
    /// launcher and speaks no ACP).
    pub fn cli_name(self) -> &'static str {
        match self {
            Self::Global => "qodercli",
            Self::Cn => "qoderclicn",
        }
    }

    /// Default config/session home (the CLI's own default; sessions are
    /// scanned from `<home>/projects`).
    pub fn default_config_dir_name(self) -> &'static str {
        match self {
            Self::Global => ".qoder",
            Self::Cn => ".qoder-cn",
        }
    }
}
