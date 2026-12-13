//! Residuo del vecchio installatore della skill «thock-plugin-creator».
//!
//! Il sistema plugin e la skill di creazione plugin sono stati rimossi: l'app
//! non installa più nulla nelle cartelle skills delle CLI. Restano solo i due
//! simboli che `skills_hub` (lasciato intatto di proposito) usa ancora per
//! trattare come «integrata» (sola lettura) una copia già installata in
//! passato da versioni precedenti.

use std::path::PathBuf;

/// Nome della cartella della vecchia skill integrata.
pub const SKILL_ID: &str = "thock-plugin-creator";

/// Radici skills delle CLI installate (stessa tabella di `skills_hub`).
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn engine_skill_roots() -> Vec<PathBuf> {
    crate::skills_hub::installed_engine_skill_roots()
}
