//! Motore Qoder: le due distribuzioni (Global `qodercli`, CN `qoderclicn`)
//! sono lo stesso `QoderEngine` con una `QoderDistribution` diversa. Il turno
//! ACP (`qoder_session::run_acp_turn`) sta in thock-acp e lo lancia l'host.
//! Livello: motore (thock-engine-api; thock-acp solo nei test).

pub mod qoder;

// Alias nascosti: `qoder.rs` continua a scrivere `super::…` come quando stava
// in engine/mod.rs dell'app.
#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::EngineEvent;
#[doc(hidden)]
pub(crate) use thock_engine_api::plan_review;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{BuiltCommand, SendRequest};
