//! Variazioni di un motore sul driver ACP nativo condiviso (oggi grok_acp,
//! usato da grok e kimi). Il driver resta di un solo motore; l'host gli passa
//! il dialetto dell'altro, così i due crate motore non si conoscono.

use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::AtomicBool;

use serde_json::Value;
use thock_engine_api::request::SendRequest;
use thock_engine_api::turn::{TurnCore, TurnState};

use crate::qoder_session::{initialize_params, AcpProcess};

/// Esito dell'aggancio della sessione: (id di sessione, sforzo applicato davvero).
pub type AttachFuture<'a> =
    Pin<Box<dyn Future<Output = Result<(String, Option<String>), String>> + Send + 'a>>;

pub trait AcpDialect: Send + Sync {
    /// Modello da annunciare per questo invio, visto il comando preparato.
    fn selected_model(&self, model: Option<&str>, _command: &tokio::process::Command) -> Option<String> {
        model.map(str::to_string)
    }
    /// Parametri di `initialize`.
    fn initialization(&self) -> Value {
        initialize_params()
    }
    /// `Some`: il dialetto fa da sé l'aggancio della sessione (new/load +
    /// configurazione). `None`: lo fa il driver.
    fn attach_session<'a>(
        &'a self,
        _acp: &'a mut AcpProcess,
        _req: &'a SendRequest,
        _killed: &'a AtomicBool,
    ) -> Option<AttachFuture<'a>> {
        None
    }
    /// Consumo riportato da una notifica `session/update`, se il dialetto lo conosce.
    fn usage(&self, _params: &Value) -> Option<Value> {
        None
    }
    /// `Some(risposta)`: il dialetto gestisce questa richiesta dell'agente
    /// (`Some(None)` = parcheggiata per l'utente). `None`: decide il driver.
    fn agent_request(
        &self,
        _core: &TurnCore,
        _state: &mut TurnState,
        _id: &Value,
        _method: &str,
        _params: &Value,
    ) -> Option<Option<Value>> {
        None
    }
}

/// Il driver così com'è, senza variazioni.
pub struct NativeDialect;

impl AcpDialect for NativeDialect {}
