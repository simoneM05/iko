//! API dei motori (livello 1: usa solo thock-core): eventi normalizzati,
//! attività delle run, tipi della revisione dei piani, richiesta di invio e
//! trait `Engine` che ogni crate motore implementa, voci MCP «su richiesta»
//! (`on_demand`), permessi degli strumenti (`permission`) e registro dei
//! processi vivi dei motori (`registry`, con il pool dei processi CodeBuddy inattivi).
pub mod activity;
pub mod engine;
pub mod events;
pub mod on_demand;
pub mod permission;
pub mod plan_review;
pub mod redact;
pub mod registry;
pub mod request;
