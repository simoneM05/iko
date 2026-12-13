//! Tutto ciò che un file motore trovava in `engine/mod.rs` dell'app e che non
//! dipende dall'host. Un crate motore nuovo mette nel suo lib.rs
//!
//! ```ignore
//! #[doc(hidden)]
//! pub(crate) use thock_engine_api::prelude::*;
//! ```
//!
//! così i `use super::{…}` e i `super::nome(…)` dei file spostati continuano
//! a risolvere senza riscriverli.

pub use crate::engine::Engine;
pub use crate::events::*;
pub use crate::models::EngineModel;
pub use crate::on_demand::OnDemandServer;
pub use crate::permission::{tool_permission_response, ToolDenial};
pub use crate::plan_review::{PlanApproval, PlanReview, PlanReviewKind};
pub use crate::redact::redact_secrets;
pub use crate::registry::{
    active_run_count, kill_process_group, next_virtual_pid, ChildEntry, FollowupPrefs,
    ProcessRegistry,
};
pub use crate::request::*;
pub use crate::turn::{expire_parked_plans, TurnCore, TurnState, VirtualRunGuard};
pub use crate::{activity, events, images, memory_mcp, on_demand, plan_review, registry, session_images, turn};

pub use thock_core::homes::{engine_home, fallback_home};
pub use thock_core::process::io::{
    read_line_capped, ring_push, spawn_reusable_stderr_capture, spawn_stderr_capture,
    spawn_stdin_writer, LineRead, StderrReset, MAX_LINE_BYTES,
};
pub use thock_core::process::{command_for_binary, resolve, shell_env};
#[cfg(windows)]
pub use thock_core::process::{hide_console, job};
pub use thock_core::{event_sink, mcp_inject, paths};
