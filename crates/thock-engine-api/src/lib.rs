//! API dei motori (livello 1: usa solo thock-core): eventi normalizzati,
//! attività delle run, tipi della revisione dei piani, richiesta di invio,
//! trait `Engine` che ogni crate motore implementa, voci MCP «su richiesta»
//! (`on_demand`), forma del server MCP `memory` (`memory_mcp`), permessi degli strumenti (`permission`), registro dei
//! processi vivi (`registry`), stato e smistamento dei turni (`turn`, con gli
//! agganci `TurnObserver`/`PlanStore` che l'host installa) e mascheramento
//! delle credenziali (`redact`), uso e costo dei turni (`usage`: limiti
//! d'abbonamento, listino prezzi, conteggio dei token), messaggi arrivati da
//! fuori mentre il modello lavora (`arrivals`), frasi per l'utente nei blocchi
//! `thinking` di Claude (`claude_updates`).
pub mod activity;
pub mod arrivals;
pub mod claude_updates;
pub mod engine;
pub mod events;
pub mod images;
pub mod memory_mcp;
pub mod models;
pub mod app_link;
pub mod app_mcp;
pub mod on_demand;
pub mod permission;
pub mod pi_family;
pub mod plan_review;
pub mod prelude;
pub mod qoder;
pub mod redact;
pub mod registry;
pub mod request;
pub mod session_images;
pub mod tasks;
pub mod turn;
pub mod usage;
