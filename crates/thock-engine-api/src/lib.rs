//! API dei motori (livello 1: usa solo thock-core): eventi normalizzati,
//! attività delle run, tipi della revisione dei piani, richiesta di invio e
//! trait `Engine` che ogni crate motore implementa, voci MCP «su richiesta»
//! (`on_demand`) e permessi degli strumenti (`permission`).
pub mod activity;
pub mod engine;
pub mod events;
pub mod on_demand;
pub mod permission;
pub mod plan_review;
pub mod request;
