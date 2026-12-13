//! API dei motori (livello 1: usa solo thock-core): eventi normalizzati,
//! attività delle run, tipi della revisione dei piani, richiesta di invio e
//! trait `Engine` che ogni crate motore implementa.
pub mod activity;
pub mod events;
pub mod plan_review;
pub mod request;
